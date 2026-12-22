import { unwiredEffectJournal } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { BUILTIN_TOOLS } from './builtins.js';
import { ToolArgsInvalidError, ToolPolicyError, ToolUnavailableError } from './errors.js';
import { createToolRegistry } from './registry.js';
import type { FileRead, FsCapability, ToolDispatchContext, ToolHost } from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const source: FileRead = {
  content: 'observed',
  mimeType: 'text/plain',
  sizeBytes: 8,
  lastModified: 't',
};
const stats = {
  entriesVisited: 1,
  filesScanned: 1,
  bytesScanned: 8,
  skippedBinary: 0,
  skippedOversize: 0,
  unreadable: 0,
  incomplete: false,
};

function context(overrides: Partial<ToolDispatchContext> = {}): ToolDispatchContext {
  return {
    nodeId: 'n',
    grantedToolIds: new Set(['read_file', 'search_files', 'find_files']),
    config: {},
    toolPolicy: {},
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: unwiredEffectJournal(),
    effectSlot: 0,
    readScope: {},
    ...overrides,
  };
}

function filesystem(overrides: Partial<FsCapability> = {}): FsCapability {
  return {
    readFile: () => Promise.resolve(source),
    writeFile: () => {
      throw new Error('unexpected write');
    },
    listDirectory: () => Promise.resolve({ entries: [] }),
    ...overrides,
  };
}

describe('bounded file tools at the actual registry boundary', () => {
  it('forwards exact source ranges without approval or effect work', async () => {
    const readFile = vi.fn<FsCapability['readFile']>(() => Promise.resolve(source));
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: { fs: filesystem({ readFile }) },
    });
    const range = { unit: 'bytes', start: 0, end: 8 } as const;
    await registry.dispatch(
      { type: 'tool_call', id: 'r', name: 'read_file', args: { path: 'a', range } },
      context(),
    );
    expect(readFile).toHaveBeenCalledWith('a', { glob: undefined, range }, undefined);
  });

  it.each([
    { range: { unit: 'lines', start: 0, end: 1 } },
    { range: { unit: 'bytes', start: 3, end: 2 } },
    { range: { unit: 'bytes', start: -1, end: 2 } },
    { range: { unit: 'bytes', start: 0.5, end: 2 } },
    { glob: true, range: { unit: 'lines', start: 1, end: 2 } },
  ])('refuses an invalid range before host work: %j', async (args) => {
    const readFile = vi.fn<FsCapability['readFile']>(() => Promise.resolve(source));
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: { fs: filesystem({ readFile }) },
    });
    await expect(
      registry.dispatch(
        { type: 'tool_call', id: 'r', name: 'read_file', args: { path: 'a', ...args } },
        context(),
      ),
    ).rejects.toBeInstanceOf(ToolArgsInvalidError);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('passes a hostile-looking literal as data and retains discovery metadata', async () => {
    const result = { matches: [{ path: 'a', line: 1, content: '(a+)+$', omittedBytes: 0 }], stats };
    const searchFiles = vi.fn<NonNullable<FsCapability['searchFiles']>>(() =>
      Promise.resolve(result),
    );
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: { fs: filesystem({ searchFiles }) },
    });
    const outcome = await registry.dispatch(
      {
        type: 'tool_call',
        id: 's',
        name: 'search_files',
        args: { pattern: '(a+)+$', wholeWord: true },
      },
      context(),
    );
    expect(searchFiles).toHaveBeenCalledWith(
      '.',
      { pattern: '(a+)+$', wholeWord: true, caseSensitive: undefined, glob: undefined },
      undefined,
    );
    expect(outcome.output).toBe(result);
    expect(outcome.truncated).toBe(false);
  });

  // P1-8 (PR #102 review): the search reads one line at a time, so a pattern with a line break matches nothing, and a complete-looking
  // "no match" would call a literal absent that was never looked for. The schema refuses it before the host is asked.
  it.each([
    ['LF', 'alpha\nbeta'],
    ['CRLF', 'alpha\r\nbeta'],
    ['lone CR', 'alpha\rbeta'],
    ['a leading LF', '\nalpha'],
    ['only a LF', '\n'],
  ])('refuses a search pattern with a line break (%s) before host work', async (_name, pattern) => {
    const searchFiles = vi.fn<NonNullable<FsCapability['searchFiles']>>(() =>
      Promise.resolve({ matches: [], stats }),
    );
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: { fs: filesystem({ searchFiles }) },
    });
    const refused = registry.dispatch(
      { type: 'tool_call', id: 's', name: 'search_files', args: { pattern } },
      context(),
    );
    await expect(refused).rejects.toBeInstanceOf(ToolArgsInvalidError);
    await expect(refused).rejects.toMatchObject({ fields: ['pattern'] });
    expect(searchFiles).not.toHaveBeenCalled();
  });

  it('names the reason in a fixed sentence and does not echo the pattern', () => {
    const tool = BUILTIN_TOOLS.find((candidate) => candidate.id === 'search_files');
    let thrown: unknown;
    try {
      tool?.parseArgs({ pattern: 'secret-line\nsecond' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(z.ZodError);
    const message = thrown instanceof z.ZodError ? (thrown.issues[0]?.message ?? '') : '';
    expect(message).toMatch(/one line at a time/);
    expect(JSON.stringify(thrown)).not.toContain('secret-line');
  });

  it.each(['alpha\tbeta', 'alpha\u2028beta', 'a line with spaces', '(a+)+$'])(
    'still accepts a single-line pattern: %j',
    async (pattern) => {
      const searchFiles = vi.fn<NonNullable<FsCapability['searchFiles']>>(() =>
        Promise.resolve({ matches: [], stats }),
      );
      const registry = createToolRegistry({
        tools: BUILTIN_TOOLS,
        host: { fs: filesystem({ searchFiles }) },
      });
      await registry.dispatch(
        { type: 'tool_call', id: 's', name: 'search_files', args: { pattern } },
        context(),
      );
      expect(searchFiles).toHaveBeenCalledOnce();
    },
  );

  it('tells the model, in the argument description, that the search is per line', () => {
    const params = BUILTIN_TOOLS.find(
      (candidate) => candidate.id === 'search_files',
    )?.llmVisibleParams;
    const properties: unknown = params?.['properties'];
    const pattern: unknown = isRecord(properties) ? properties['pattern'] : undefined;
    const description: unknown = isRecord(pattern) ? pattern['description'] : undefined;
    const text = typeof description === 'string' ? description : '';
    expect(text).toMatch(/one line at a time/);
    expect(text).toMatch(/line break/);
  });

  it.each(['find_files', 'search_files'])('keeps the grant authoritative for %s', async (name) => {
    const searchFiles = vi.fn<NonNullable<FsCapability['searchFiles']>>(() =>
      Promise.resolve({ matches: [], stats }),
    );
    const findFiles = vi.fn<NonNullable<FsCapability['findFiles']>>(() =>
      Promise.resolve({ files: [], stats }),
    );
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: { fs: filesystem({ searchFiles, findFiles }) },
    });
    await expect(
      registry.dispatch(
        { type: 'tool_call', id: 's', name, args: { pattern: 'x', glob: '*' } },
        context({ grantedToolIds: new Set() }),
      ),
    ).rejects.toBeInstanceOf(ToolPolicyError);
    expect(searchFiles).not.toHaveBeenCalled();
    expect(findFiles).not.toHaveBeenCalled();
  });

  it.each([
    ['find_files', { glob: '**/*' }],
    ['search_files', { pattern: 'x' }],
  ])('refuses an unwired filesystem sub-capability: %s', async (name, args) => {
    const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: { fs: filesystem() } });
    await expect(
      registry.dispatch({ type: 'tool_call', id: 's', name, args }, context()),
    ).rejects.toBeInstanceOf(ToolUnavailableError);
  });

  it('stages only exact untruncated read objects and explicitly releases their scope', async () => {
    const acknowledgeReadResult = vi.fn();
    const promoteReadScope = vi.fn();
    const releaseReadScope = vi.fn();
    const host: ToolHost = {
      fs: filesystem({ acknowledgeReadResult, promoteReadScope, releaseReadScope }),
    };
    const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host });
    const scope = {};
    const ctx = context({ readScope: scope });
    await registry.dispatch(
      { type: 'tool_call', id: 'r', name: 'read_file', args: { path: 'a' } },
      ctx,
    );
    expect(acknowledgeReadResult).toHaveBeenCalledExactlyOnceWith(scope, source);
    expect(promoteReadScope).not.toHaveBeenCalled();
    acknowledgeReadResult.mockClear();
    await registry.dispatch(
      { type: 'tool_call', id: 'r2', name: 'read_file', args: { path: 'a' } },
      { ...ctx, limits: { maxBytes: 4, maxLines: 1 } },
    );
    expect(acknowledgeReadResult).not.toHaveBeenCalled();
    registry.promoteReadScope?.(scope);
    registry.releaseReadScope?.(scope);
    expect(promoteReadScope).toHaveBeenCalledExactlyOnceWith(scope);
    expect(releaseReadScope).toHaveBeenCalledExactlyOnceWith(scope);
  });
});

it('keeps opaque output references out of built-in read display projections', async () => {
  const ref = 'output://session/private';
  const readFile = vi.fn<FsCapability['readFile']>(() => Promise.resolve(source));
  const events: unknown[] = [];
  const registry = createToolRegistry({
    tools: BUILTIN_TOOLS,
    host: { fs: filesystem({ readFile }) },
  });
  const result = await registry.dispatch(
    { type: 'tool_call', id: 'r', name: 'read_file', args: { path: ref } },
    context({ onToolLiveEvent: (event) => events.push(event) }),
  );
  expect(readFile).toHaveBeenCalledWith(ref, { glob: undefined, range: undefined }, undefined);
  expect(JSON.stringify(events)).not.toContain(ref);
  expect(JSON.stringify(result.events.call.toolInput)).not.toContain(ref);
});

it('keeps filesystem paths and same-named non-builtin tool inputs visible', async () => {
  const ref = 'output://session/private';
  const builtin = BUILTIN_TOOLS.find((tool) => tool.id === 'read_file');
  if (builtin === undefined) throw new Error('missing read_file');
  const events: unknown[] = [];
  const host = { fs: filesystem() };
  const ordinary = createToolRegistry({ tools: [builtin], host });
  const result = await ordinary.dispatch(
    { type: 'tool_call', id: 'r', name: 'read_file', args: { path: 'file.txt' } },
    context({ onToolLiveEvent: (event) => events.push(event) }),
  );
  expect(JSON.stringify(events)).toContain('file.txt');
  expect(result.events.call.toolInput['path']).toBe('file.txt');
  const other = createToolRegistry({ tools: [{ ...builtin, source: 'mcp' }], host });
  const otherResult = await other.dispatch(
    { type: 'tool_call', id: 'r', name: 'read_file', args: { path: ref } },
    context(),
  );
  expect(otherResult.events.call.toolInput['path']).toBe(ref);
});

it('bounds write, edit and list path and glob in UTF-8 bytes', () => {
  const cases = [
    { id: 'write_file', args: { path: 'a', content: '' } },
    { id: 'edit_file', args: { path: 'a', old_string: 'x', new_string: '' } },
    { id: 'list_directory', args: { path: 'a', glob: '' } },
  ];
  for (const { id, args } of cases) {
    const tool = BUILTIN_TOOLS.find((entry) => entry.id === id);
    if (tool === undefined) throw new Error('missing tool');
    expect(() => tool.parseArgs({ ...args, path: 'é'.repeat(2048) })).not.toThrow();
    expect(() => tool.parseArgs({ ...args, path: 'é'.repeat(2048) + 'x' })).toThrow();
    if (id === 'list_directory') {
      expect(() => tool.parseArgs(args)).not.toThrow();
      expect(() => tool.parseArgs({ ...args, glob: 'é'.repeat(2048) })).not.toThrow();
      expect(() => tool.parseArgs({ ...args, glob: 'é'.repeat(2048) + 'x' })).toThrow();
    }
  }
});

it.each(['find_files', 'search_files', 'list_directory'])(
  'shows the selected directory and recursive examples for %s in both layers of model help',
  (name) => {
    const tool = BUILTIN_TOOLS.find((candidate) => candidate.id === name);
    const properties: unknown = tool?.llmVisibleParams?.['properties'];
    const glob = isRecord(properties) ? properties['glob'] : undefined;
    for (const help of [tool?.description, isRecord(glob) ? glob['description'] : undefined]) {
      expect(help).toContain('SKILL.md');
      expect(help).toContain('**/SKILL.md');
      expect(help).toMatch(/SKILL\.md .*\*\*\/SKILL\.md/);
      if (name === 'list_directory') expect(help).toContain('recursive');
    }
  },
);

it('projects the scan before mapping and clipping while keeping both delivery paths intact', async () => {
  const result = {
    matches: [{ path: 'one', line: 1, content: 'observed text', omittedBytes: 0 }],
    stats: {
      ...stats,
      filesScanned: 3,
      matchingLines: 1,
      matchingFiles: 1,
      textFilesSearched: 1,
      incomplete: true,
      skippedHardLink: 1,
      skippedBinary: 1,
    },
  };
  const searchFiles = vi.fn<NonNullable<FsCapability['searchFiles']>>(() =>
    Promise.resolve(result),
  );
  const registry = createToolRegistry({
    tools: BUILTIN_TOOLS,
    host: { fs: filesystem({ searchFiles }) },
  });
  const call = {
    type: 'tool_call' as const,
    name: 'search_files',
    id: 's',
    args: { pattern: 'observed', glob: '*.ts' },
  };
  const config = context({
    config: { outputMapping: { selected: 'matches' } },
    limits: { maxBytes: 40, maxLines: 1 },
  });
  const withoutObserver = await registry.dispatch(call, config);
  let live: string | undefined;
  const observed = await registry.dispatch(call, {
    ...config,
    onToolLiveEvent: (event) => {
      if (event.phase === 'completed') live = event.summary;
    },
  });
  expect(searchFiles).toHaveBeenCalledTimes(2);
  expect(observed).toEqual(withoutObserver);
  expect(observed.truncated).toBe(true);
  expect(observed.output).toEqual({ selected: result.matches });
  expect(live).toContain('Partial scan');
  expect(live).toContain('Candidates 3');
  expect(live).toContain('Hard links skipped 1');
  expect(live).toContain('shortened');
  expect(live).not.toMatch(/observed|\*\.ts|total|Stopped/);
});

it('omits unmeasured counters and does not copy a host hint into live details', async () => {
  const registry = createToolRegistry({
    tools: BUILTIN_TOOLS,
    host: {
      fs: filesystem({
        searchFiles: () => Promise.resolve({ matches: [], stats, scopeHint: 'host free text' }),
      }),
    },
  });
  let live: string | undefined;
  await registry.dispatch(
    { type: 'tool_call', id: 's', name: 'search_files', args: { pattern: 'missing' } },
    context({
      onToolLiveEvent: (event) => {
        if (event.phase === 'completed') live = event.summary;
      },
    }),
  );
  expect(live).toContain('No glob filter');
  expect(live).toContain('Candidates 1');
  expect(live).not.toMatch(/host free text|Text files fully searched|Distinct files/);
});

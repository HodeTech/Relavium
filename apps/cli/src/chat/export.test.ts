import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { seedProjectExport } from './export-fixture.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ADMISSION_CEILINGS, parseWorkflow } from '@relavium/core';
import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import { AgentSchema, type AgentSessionRecord, type SessionMessage } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isCliError } from '../process/errors.js';
import { exportSession, prepareSessionExport } from './export.js';

vi.mock('node:fs', async (original) => {
  const native = await original<typeof import('node:fs')>();
  return { ...native, writeFileSync: vi.fn(native.writeFileSync) };
});

const ISO = '2026-06-25T00:00:00.000Z';
const CTX = { workingDir: '/workspace', fsScopeTier: 'sandboxed' as const };
const AGENT = AgentSchema.parse({
  id: 'coder',
  model: 'claude-opus-4-8',
  provider: 'anthropic',
  system_prompt: 'You are concise.',
});

function record(overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    id: 's1',
    agentSlug: AGENT.id,
    agentSnapshot: AGENT,
    title: 'My Session',
    context: CTX,
    status: 'active',
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostMicrocents: 0,
    totalConservativeMicrocents: 0,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

const message = (seq: number, role: 'user' | 'assistant', text: string): SessionMessage => ({
  id: `m${seq}`,
  sessionId: 's1',
  sequenceNumber: seq,
  role,
  content: [{ type: 'text', text }],
  timestamp: ISO,
});

describe('exportSession (2.P)', () => {
  let client: DbClient;
  let store: ReturnType<typeof createSessionStore>;
  let cwd: string;
  /** A temporary operator home: the path rules read it, so no test reaches the real one. */
  let homeDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    client = createClient(':memory:');
    runMigrations(client.db);
    store = createSessionStore(client.db);
    cwd = mkdtempSync(join(tmpdir(), 'relavium-export-'));
    homeDir = mkdtempSync(join(tmpdir(), 'relavium-export-home-'));
  });
  afterEach(() => {
    client.sqlite.close();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  function seedOneTurn(): void {
    store.createSession(record());
    store.appendMessage(message(0, 'user', 'hello'));
    store.appendMessage(message(1, 'assistant', 'hi there'));
  }

  it.each(['admission', 'staging'])(
    'refuses shell export on loss of its writer during %s',
    (at) => {
      seedOneTurn();
      let calls = 0;
      const ownsWriter = () => ++calls === 1 && at === 'staging';
      expect(() =>
        exportSession({ store, sessionId: 's1', cwd, homeDir, force: false, ownsWriter }),
      ).toThrow('The chat or its workspace changed');
      expect(calls).toBe(at === 'staging' ? 2 : 1);
      expect(existsSync(join(cwd, 's1.relavium.yaml'))).toBe(false);
    },
  );

  it('writes a .relavium.yaml scaffold named from the UNIQUE session id, and returns the path', () => {
    seedOneTurn();
    const result = exportSession({ store, sessionId: 's1', cwd, homeDir, force: false });

    expect(result.workflowId).toBe('my-session'); // the IN-FILE id is the title-slug (renameable on the canvas)
    expect(result.path).toBe(join(cwd, 's1.relavium.yaml')); // the FILENAME is the collision-free session id
    expect(result.sequenceNumber).toBe(2); // one past the persisted MAX (1)
    expect(existsSync(result.path)).toBe(true);

    const yaml = readFileSync(result.path, 'utf8');
    expect(yaml).toContain('schema_version:');
    expect(yaml).toContain('id: my-session');
    expect(yaml).toContain('type: agent'); // the one completed turn becomes an agent node
    expect(yaml).toContain('relaviumExport'); // the full transcript is preserved in metadata
    expect(yaml).toContain('hello'); // the transcript is in the metadata
  });

  it('refuses to publish or preview a conversation that exceeds the workflow node ceiling', () => {
    seedProjectExport(client, store, cwd, record());
    for (let turn = 0; turn < ADMISSION_CEILINGS.nodes - 1; turn += 1) {
      store.appendMessage(message(turn * 2, 'user', 'hello'));
      store.appendMessage(message(turn * 2 + 1, 'assistant', 'hi'));
    }
    const opts = { store, sessionId: 's1', cwd, homeDir };
    const hint = `A workflow supports up to ${ADMISSION_CEILINGS.nodes}.`;
    expect(() => exportSession({ ...opts, force: false })).toThrow(hint);
    expect(() => prepareSessionExport({ ...opts, projectConfigDir: undefined })).toThrow(hint);
    expect(existsSync(join(cwd, 's1.relavium.yaml'))).toBe(false);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    expect(store.loadFull('s1')?.messages).toHaveLength((ADMISSION_CEILINGS.nodes - 1) * 2);
  });

  it('preserves authored agent literals and retained conversation archive for review without reconstructing memory', () => {
    const agent = AgentSchema.parse({
      ...AGENT,
      system_prompt: 'AUTHORED_LITERAL_SENTINEL sk-test-authored-sensitive-string',
    });
    store.createSession(record({ agentSnapshot: agent }));
    const messages: SessionMessage[] = [
      message(0, 'user', 'USER_SENTINEL @-attached FILE_SENTINEL !-shell SHELL_SENTINEL'),
      message(1, 'assistant', 'ASSISTANT_SENTINEL'),
      {
        ...message(2, 'user', 'COMPACTION_SUMMARY_SENTINEL'),
        role: 'system',
        compaction: { droppedThroughSequence: 1 },
      },
    ];
    for (const row of messages) store.appendMessage(row);
    const result = exportSession({ store, sessionId: 's1', cwd, homeDir, force: false });
    const workflow = parseWorkflow(readFileSync(result.path, 'utf8')).workflow;
    expect(workflow.agents, 'W2_EXPORT_FAITHFUL_LITERALS').toEqual([agent]);
    expect(workflow.metadata?.['relaviumExport']).toMatchObject({ messages });
    const nodes = JSON.stringify(workflow.nodes);
    expect(nodes).toContain('USER_SENTINEL');
    expect(nodes).not.toContain('COMPACTION_SUMMARY_SENTINEL');
    expect(store.loadFull('s1')?.messages).toEqual(messages);
  });

  it('keys the default filename on the session id, so same-titled sessions never collide', () => {
    store.createSession(record({ id: 's1', title: 'Same Title' }));
    store.createSession(record({ id: 's2', title: 'Same Title' }));
    const a = exportSession({ store, sessionId: 's1', cwd, homeDir, force: false });
    const b = exportSession({ store, sessionId: 's2', cwd, homeDir, force: false });
    expect(a.path).toBe(join(cwd, 's1.relavium.yaml'));
    expect(b.path).toBe(join(cwd, 's2.relavium.yaml'));
    expect(a.path).not.toBe(b.path); // distinct files despite the shared title — no silent clobber
  });

  it('honors --out (relative to cwd) and auto-creates the parent directory', () => {
    seedOneTurn();
    const result = exportSession({
      store,
      sessionId: 's1',
      cwd,
      homeDir,
      outPath: 'flows/out.yaml',
      force: false,
    });
    expect(result.path).toBe(join(cwd, 'flows/out.yaml'));
    expect(existsSync(result.path)).toBe(true); // the missing flows/ dir was created (mkdir -p)
  });

  it('writes to an absolute --out path', () => {
    seedOneTurn();
    const out = join(cwd, 'explicit.relavium.yaml');
    const result = exportSession({
      store,
      sessionId: 's1',
      cwd,
      homeDir,
      outPath: out,
      force: false,
    });
    expect(result.path).toBe(out);
    expect(existsSync(out)).toBe(true);
  });

  it('refuses to overwrite an existing file without force (exit-2 fault)', () => {
    seedOneTurn();
    const path = join(cwd, 's1.relavium.yaml');
    writeFileSync(path, 'pre-existing', 'utf8');
    vi.mocked(writeFileSync).mockClear();
    expect(() => exportSession({ store, sessionId: 's1', cwd, homeDir, force: false })).toThrow(
      /already exists — pass --force/,
    );
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe('pre-existing'); // untouched
  });

  it('overwrites an existing file with force', () => {
    seedOneTurn();
    const path = join(cwd, 's1.relavium.yaml');
    writeFileSync(path, 'pre-existing', 'utf8');
    exportSession({ store, sessionId: 's1', cwd, homeDir, force: true });
    expect(readFileSync(path, 'utf8')).toContain('schema_version:'); // replaced with the scaffold
  });

  it.skipIf(process.platform === 'win32')(
    'never writes THROUGH a link at the target under --force (review P0-1): refused in fixed words, the file it leads to untouched',
    () => {
      seedOneTurn();
      const victim = join(homeDir, 'victim.txt');
      writeFileSync(victim, 'precious\n', 'utf8');
      const link = join(cwd, 's1.relavium.yaml');
      symlinkSync(victim, link);
      for (const outPath of [undefined, 'via-out.yaml']) {
        if (outPath !== undefined) symlinkSync(victim, join(cwd, outPath));
        let thrown: unknown;
        try {
          exportSession({
            store,
            sessionId: 's1',
            cwd,
            homeDir,
            ...(outPath === undefined ? {} : { outPath }),
            force: true,
          });
        } catch (err) {
          thrown = err;
        }
        expect(isCliError(thrown) && thrown.message, String(outPath)).toBe(
          'The target exists and is a link or not a regular file, so nothing was written. Remove it or choose another path, then retry.',
        );
      }
      expect(readFileSync(victim, 'utf8'), 'nothing reached the file the link leads to').toBe(
        'precious\n',
      );
      expect(lstatSync(link).isSymbolicLink(), 'the link was left as it was').toBe(true);
    },
  );

  it('rejects an unknown sessionId as a clean exit-2 invocation fault', () => {
    expect(() => exportSession({ store, sessionId: 'ghost', cwd, homeDir, force: false })).toThrow(
      /no session found with id ghost/,
    );
  });

  it('remaps a directory target (EISDIR under --force) to a clean exit-2 fault, not a raw crash', () => {
    seedOneTurn();
    mkdirSync(join(cwd, 's1.relavium.yaml')); // occupy the default path with a DIRECTORY
    let thrown: unknown;
    try {
      exportSession({ store, sessionId: 's1', cwd, homeDir, force: true });
    } catch (err) {
      thrown = err;
    }
    expect(isCliError(thrown)).toBe(true); // a typed invocation fault (exit 2), not a raw EISDIR (exit 1)
    expect(isCliError(thrown) && thrown.message).toMatch(/not a file/);
  });

  it('remaps a file-as-path-component target (ENOTDIR under --out) to a clean exit-2 fault, not a raw crash', () => {
    seedOneTurn();
    writeFileSync(join(cwd, 'conflict'), 'x', 'utf8'); // a regular FILE used as a NON-terminal path component
    let thrown: unknown;
    try {
      // mkdirSync(dirname(path)) on `<cwd>/conflict/deeper` must traverse THROUGH the file `conflict` ⇒ ENOTDIR
      // (a file as the terminal component would be EEXIST instead — the middle component is what forces ENOTDIR).
      exportSession({
        store,
        sessionId: 's1',
        cwd,
        homeDir,
        outPath: 'conflict/deeper/sub.yaml',
        force: true,
      });
    } catch (err) {
      thrown = err;
    }
    expect(isCliError(thrown)).toBe(true); // the mkdir's ENOTDIR maps to exit 2, like EISDIR
    // Named for what is wrong: a PARENT is a file (the mkdir's own catch, MVP-A3), not the target.
    expect(isCliError(thrown) && thrown.message).toMatch(
      /a parent of the target path is not a directory/,
    );
  });

  it('exports a session with no completed turns as a minimal input→output scaffold', () => {
    store.createSession(record({ id: 's1', title: 'Empty' }));
    const result = exportSession({ store, sessionId: 's1', cwd, homeDir, force: false });
    expect(result.sequenceNumber).toBe(0); // empty transcript ⇒ next seq 0
    const yaml = readFileSync(result.path, 'utf8');
    expect(yaml).toContain('type: input');
    expect(yaml).toContain('type: output');
    expect(yaml).not.toContain('type: agent'); // no completed turn ⇒ no agent node
  });
  it('wraps unexpected write failure as fixed infrastructure 9 and preserves cause', () => {
    store.createSession(record());
    const cause = new Error(`private native destination ${cwd}`);
    vi.mocked(writeFileSync).mockImplementationOnce(() => {
      throw cause;
    });
    try {
      exportSession({
        store,
        sessionId: 's1',
        cwd,
        homeDir,
        outPath: 'exports/fault.yaml',
        force: false,
      });
      expect.fail('native write failure must refuse');
    } catch (error) {
      expect(isCliError(error)).toBe(true);
      if (!isCliError(error)) throw error;
      expect(error.code).toBe('cli_internal');
      expect(error.exitCode).toBe(9);
      expect(error.cause).toBe(cause);
      expect(error.message).not.toContain(join('exports', 'fault.yaml'));
      expect(error.message).not.toContain(cwd);
      expect(error.message).not.toContain('private native');
    }
  });
  it.each(['EACCES', 'EPERM', 'ENOSPC', 'EROFS'])(
    'projects owned native export write %s to fixed storage 1',
    (code) => {
      store.createSession(record());
      const cause = Object.assign(new Error('PRIVATE_WRITE_BYTES'), { code });
      vi.mocked(writeFileSync).mockImplementationOnce(() => {
        throw cause;
      });
      try {
        exportSession({ store, sessionId: 's1', cwd, homeDir, force: false });
        expect.fail('write must refuse');
      } catch (error) {
        expect(isCliError(error)).toBe(true);
        if (!isCliError(error)) throw error;
        expect(error.code, 'CLI_ORIGIN_EXPORT_STORAGE').toBe('storage_unavailable');
        expect(error.exitCode).toBe(1);
        expect(error.cause).toBe(cause);
        expect(error.message).not.toContain('PRIVATE_');
        expect(error.message).not.toContain(cwd);
      }
    },
  );

  it('does not promote an errno-shaped store failure outside its owned write boundary', () => {
    const failure = Object.assign(new Error('PRIVATE_STORE_FAILURE'), { code: 'ENOSPC' });
    vi.spyOn(store, 'loadFull').mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => exportSession({ store, sessionId: 's1', cwd, homeDir, force: false })).toThrow(
      failure,
    );
    expect(vi.mocked(writeFileSync)).not.toHaveBeenCalled();
  });
});

import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { countYamlTokens, parseWorkflow } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_CATALOG_FILES, MAX_CATALOG_SCAN_TOKENS, readWorkflowNames } from './catalog.js';

vi.mock('@relavium/core', async (original) => {
  const core = await original<typeof import('@relavium/core')>();
  return {
    ...core,
    countYamlTokens: vi.fn(core.countYamlTokens),
    parseWorkflow: vi.fn(core.parseWorkflow),
  };
});

function workflow(slug: string): string {
  return `schema_version: '1.0'
workflow:
  id: ${slug}
  name: Private title
  nodes:
    - { id: one, type: input }
    - { id: two, type: output }
  edges:
    - { from: one, to: two }
`;
}

const WITH_AGENT = `schema_version: '1.0'
workflow:
  id: recap
  agents:
    - $ref: ../agents/summary.agent.yaml
  nodes:
    - { id: summary, type: agent, agent_ref: summary }
  edges: []
`;

const AGENT = `id: summary
model: fixture-model
provider: anthropic
system_prompt: Summarize the input.
`;

describe('project workflow name selection', () => {
  let root: string;
  let cwd: string;
  let homeDir: string;
  let projectConfigDir: string;
  let dir: string;
  const read = () => readWorkflowNames({ cwd, projectConfigDir, homeDir });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-name-selection-'));
    cwd = join(root, 'project');
    homeDir = join(root, 'home');
    projectConfigDir = join(cwd, '.relavium');
    dir = join(projectConfigDir, 'workflows');
    mkdirSync(homeDir);
    mkdirSync(dir, { recursive: true });
  });
  afterEach(() => {
    vi.resetAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('returns only declared ids in code-unit order with stable opaque digests', async () => {
    writeFileSync(join(dir, 'a.yml'), workflow('zebra'));
    writeFileSync(join(dir, 'b.relavium.yaml'), workflow('ant'));
    writeFileSync(join(dir, 'broken.yaml'), 'invalid');
    writeFileSync(join(dir, 'cycle.yml'), workflow('cycle').replace('to: two', 'to: one'));
    writeFileSync(join(dir, 'key.yaml'), workflow(`xai-${'x'.repeat(24)}`));
    writeFileSync(join(dir, 'masked.yaml'), workflow(`sk-proj-${'z'.repeat(24)}`));
    const global = join(homeDir, '.relavium', 'workflows');
    mkdirSync(global, { recursive: true });
    writeFileSync(join(global, 'private.yaml'), workflow('private'));
    const first = await read();
    expect([...(first?.keys() ?? [])]).toEqual(['ant', 'zebra']);
    for (const item of first?.values() ?? []) expect(item.digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(await read()).toEqual(first);
  });

  it('rejects duplicate declarations and conflicting file stems, including invalid case variants', async () => {
    writeFileSync(join(dir, 'one.yml'), workflow('duplicate'));
    writeFileSync(join(dir, 'two.yml'), workflow('duplicate'));
    writeFileSync(join(dir, 'three.yml'), workflow('shadow'));
    writeFileSync(join(dir, 'SHADOW.relavium.yaml'), 'invalid');
    writeFileSync(join(dir, 'upper.yml'), workflow('mixed'));
    writeFileSync(join(dir, 'mixed.YAML'), 'invalid');
    writeFileSync(join(dir, 'four.yml'), workflow('clash'));
    writeFileSync(join(dir, 'clash.yaml'), workflow('safe'));
    writeFileSync(join(dir, 'five.yml'), workflow('recap'));
    writeFileSync(join(dir, 'six.yml'), WITH_AGENT);
    expect([...((await read()) ?? new Map()).keys()]).toEqual(['safe']);
  });

  it('binds exact source text, canonical path and physical file identity', async () => {
    const file = join(dir, 'start.yaml');
    const replacement = join(dir, 'replacement');
    const changed = workflow('start') + '# same definition\n';
    const identities = new Set<string | undefined>();
    writeFileSync(file, workflow('start'));
    identities.add((await read())?.get('start')?.digest);
    writeFileSync(file, changed);
    identities.add((await read())?.get('start')?.digest);
    writeFileSync(replacement, changed);
    renameSync(replacement, file);
    identities.add((await read())?.get('start')?.digest);
    renameSync(file, join(dir, 'renamed.yaml'));
    identities.add((await read())?.get('start')?.digest);
    expect(identities.has(undefined)).toBe(false);
    expect(identities.size).toBe(4);
  });

  it('validates and binds the admitted references and charges them to the same scan', async () => {
    writeFileSync(join(dir, 'recap.yaml'), WITH_AGENT);
    const agents = join(projectConfigDir, 'agents');
    const file = join(agents, 'summary.agent.yaml');
    mkdirSync(agents);
    expect(await read()).toEqual(new Map());
    writeFileSync(file, AGENT.replace('id: summary', 'id: wrong'));
    expect(await read()).toEqual(new Map());
    writeFileSync(file, AGENT);
    const digest = (await read())?.get('recap')?.digest;
    expect(digest).toBeDefined();
    writeFileSync(file, AGENT + '# edited\n');
    const next = (await read())?.get('recap')?.digest;
    expect(next).toBeDefined();
    expect(next).not.toEqual(digest);
    vi.mocked(countYamlTokens).mockReturnValue(MAX_CATALOG_SCAN_TOKENS / 2 + 1);
    expect(await read()).toBeUndefined();
  });

  it('distinguishes a missing catalog from a stale project or a directory fault', async () => {
    expect(await read()).toEqual(new Map());
    rmSync(dir, { recursive: true });
    expect(await read()).toEqual(new Map());
    writeFileSync(dir, 'unavailable');
    expect(await read()).toBeUndefined();
    rmSync(projectConfigDir, { recursive: true });
    expect(await read()).toBeUndefined();
    expect(await readWorkflowNames({ cwd, projectConfigDir: undefined, homeDir })).toEqual(
      new Map(),
    );
  });

  it('rejects a stale parent catalog after the working directory gains a nearer project', async () => {
    writeFileSync(join(dir, 'old.yaml'), workflow('old'));
    cwd = join(cwd, 'child');
    mkdirSync(cwd);
    expect((await read())?.has('old')).toBe(true);
    mkdirSync(join(cwd, '.relavium'));
    expect(await read()).toBeUndefined();
  });

  it('refuses a partial scan when a source changes during parsing', async () => {
    const core = await vi.importActual<typeof import('@relavium/core')>('@relavium/core');
    const file = join(dir, 'first.yaml');
    writeFileSync(file, workflow('first'));
    vi.mocked(parseWorkflow).mockImplementationOnce((...args) => {
      writeFileSync(file, workflow('changed'));
      return core.parseWorkflow(...args);
    });
    expect(await read()).toBeUndefined();
  });

  it('returns no prefix when a file cannot be decoded or a scan runs out of tokens', async () => {
    writeFileSync(join(dir, 'a.yaml'), workflow('first'));
    writeFileSync(join(dir, 'b.yaml'), Buffer.from([0xff]));
    expect(await read()).toBeUndefined();
    writeFileSync(join(dir, 'b.yaml'), workflow('second'));
    vi.mocked(countYamlTokens).mockReturnValue(MAX_CATALOG_SCAN_TOKENS / 2 + 1);
    expect(await read()).toBeUndefined();
  });

  it('refuses overfull directories before parsing any file', async () => {
    for (let i = 0; i <= MAX_CATALOG_FILES; i += 1)
      writeFileSync(join(dir, String(i) + '.yaml'), workflow('example'));
    expect(await read()).toBeUndefined();
    expect(parseWorkflow).not.toHaveBeenCalled();
  });

  it('cannot admit a personal file through a hard link', async () => {
    const global = join(homeDir, 'personal.yaml');
    writeFileSync(global, workflow('private'));
    linkSync(global, join(dir, 'private.yaml'));
    expect(await read()).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'refuses links even to another catalog file or directory',
    async () => {
      const source = join(dir, 'a.yaml');
      writeFileSync(source, workflow('example'));
      symlinkSync(source, join(dir, 'b.yaml'));
      expect(await read()).toBeUndefined();
      rmSync(dir, { recursive: true });
      const alternate = join(projectConfigDir, 'other');
      mkdirSync(alternate);
      writeFileSync(join(alternate, 'example.yaml'), workflow('example'));
      symlinkSync(alternate, dir);
      expect(await read()).toBeUndefined();
    },
  );
});

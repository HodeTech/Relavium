import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectAndParse, serializeAuthored } from '@relavium/authoring';
import { AUTHORING_EXAMPLE } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PrivateDraftReceipt } from './private-drafts.js';
import { PrivateDraftStore } from './private-drafts-store.js';
import { PersonalDraftLibrary, type PersonalLibraryRecord } from './personal-library-store.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { instructionStateChild, instructionStateDirectory } from '../instructions/owned-state.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';

const agentSource =
  'id: report\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Summarize supplied text.\ntools: []\n';

function receipt(text = agentSource, kind: 'agent' | 'workflow' = 'agent'): PrivateDraftReceipt {
  const parsed = detectAndParse(
    text,
    'fixture',
    kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
  );
  const content = serializeAuthored(parsed);
  return {
    id: randomUUID(),
    digest: workflowSourceDigest(content),
    draft: {
      kind,
      content,
      slug: parsed.slug,
      generated: true,
      reviewOnly: true,
      tools: [],
      routes: [],
      notices: [],
    },
  };
}

describe('operator-owned personal template custody', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-personal-library-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const library = (canKeep = true, root = home) =>
    new PersonalDraftLibrary({
      home: root,
      assertAdmitting: () => undefined,
      canKeep: () => canKeep,
    });
  const folder = () => join(home, '.relavium', 'library-v1');
  const current = () => join(folder(), 'templates.json');
  const pending = () => join(folder(), '.templates.pending');
  const snapshot = (drafts: readonly PersonalLibraryRecord[], before: string | null) =>
    JSON.stringify({ version: 1, before, drafts });

  it('reports same-process claim contention as busy without changing the templates', () => {
    const saved = library().keep('session-a', receipt());
    const owner = instructionStateDirectory(home, false);
    const folder = owner && instructionStateChild(owner, 'library-v1', false);
    if (!folder) throw new Error('Missing library');
    withOwnedStateClaim(folder, '.claim', () => {
      expect(() => library().list()).toThrow(
        'Another Relavium process is updating personal templates',
      );
    });
    expect(library().list()).toEqual([saved]);
  });

  it('is lazy, operator-scoped, distinct from private session ownership, and never overwrites', () => {
    const source = receipt();
    expect(library().list()).toEqual([]);
    expect(library(false).list()).toEqual([]);
    expect(() => library(false).keep('session-a', source)).toThrow(/Plan/);
    expect(existsSync(join(home, '.relavium'))).toBe(false);
    const copied = library().keep('session-a', source);
    expect(copied).toMatchObject({
      kind: 'agent',
      slug: 'report',
      content: source.draft.content,
      digest: source.digest,
      origin: { ownerSessionId: 'session-a', id: source.id, digest: source.digest },
      ceiling: 'generated-tool-free-v1',
    });
    expect(copied.id).not.toBe(source.id);
    expect(library().list()).toEqual([copied]);
    expect(library(false).list()).toEqual([copied]);
    expect(existsSync(join(home, '.relavium', 'artifacts-v1'))).toBe(false);
    const privateStore = new PrivateDraftStore({
      home,
      ownerSessionId: 'session-a',
      assertAdmitting: () => undefined,
      canKeep: () => true,
    });
    expect(privateStore.list()).toEqual([]);
    privateStore.keep(source);
    expect(privateStore.list()).toHaveLength(1);
    const same = library().keep('session-a', source);
    expect(same).toEqual(copied);
    expect(() => library().keep('session-b', source)).toThrow(/unavailable/);
    const changed = receipt(
      agentSource.replace('Summarize supplied text.', 'Classify supplied text.'),
    );
    expect(() => library().keep('session-a', { ...changed, id: source.id })).toThrow(/unavailable/);
    const again = library().keep('session-b', receipt());
    expect(again.id).not.toBe(copied.id);
    expect(library().list()).toEqual([copied, again]);
    const otherHome = join(home, 'other-operator');
    mkdirSync(otherHome, { mode: 0o700 });
    expect(library(true, otherHome).list()).toEqual([]);
    expect(() => library().discard(source.id, source.digest)).toThrow(/changed/);
    expect(() => library().discard(copied.id, 'stale')).toThrow(/changed/);
    expect(() => library(false).discard(copied.id, copied.digest)).toThrow(/Plan/);
    library().discard(copied.id, copied.digest);
    expect(library().list()).toEqual([again]);
    expect(privateStore.list()).toHaveLength(1);
    if (process.platform !== 'win32') {
      expect(statSync(folder()).mode & 0o777).toBe(0o700);
      expect(statSync(current()).mode & 0o777).toBe(0o600);
    }
  });

  it('an inspect-only listing never provisions a missing coordinator in an interrupted directory', () => {
    mkdirSync(join(home, '.relavium'), { mode: 0o700 });
    mkdirSync(folder(), { mode: 0o700 });
    expect(() => library(false).list()).toThrow(/recovery/);
    expect(existsSync(join(folder(), '.claim'))).toBe(false);
    expect(existsSync(current())).toBe(false);
  });

  it('validates exact canonical bytes and tool-free generated policy for both kinds', () => {
    const good = receipt();
    for (const bad of [
      { ...good, digest: '0'.repeat(64) },
      { ...good, draft: { ...good.draft, slug: 'other' } },
      { ...good, draft: { ...good.draft, generated: false } },
      { ...good, draft: { ...good.draft, tools: ['read_file'] } },
      {
        ...good,
        digest: workflowSourceDigest(good.draft.content + '\n'),
        draft: { ...good.draft, content: good.draft.content + '\n' },
      },
      receipt(agentSource.replace('tools: []', 'tools: [read_file]')),
      receipt(agentSource.replace('tools: []\n', '')),
      receipt(AUTHORING_EXAMPLE.replace('tools: []', 'tools: [read_file]'), 'workflow'),
    ]) {
      expect(() => library().keep('session-a', bad)).toThrow(/exact reviewed tool-free/);
      expect(existsSync(join(home, '.relavium'))).toBe(false);
    }
    const workflow = receipt(AUTHORING_EXAMPLE, 'workflow');
    const kept = library().keep('session-a', workflow);
    expect(kept.kind).toBe('workflow');
    expect(kept.content).toBe(workflow.draft.content);
    expect(library().list()).toEqual([kept]);
  });

  it('recovers only an exact checked stage, and leaves ambiguous or Plan recovery untouched', () => {
    const first = library().keep('session-a', receipt());
    const saved = readFileSync(current(), 'utf8');
    const second = {
      ...first,
      id: randomUUID(),
      origin: { ...first.origin, id: randomUUID() },
    };
    const staged = snapshot([first, second], workflowSourceDigest(saved));
    writeFileSync(pending(), staged, { mode: 0o600 });
    expect(() => library(false).list()).toThrow(/recovery/);
    expect(readFileSync(current(), 'utf8')).toBe(saved);
    expect(readFileSync(pending(), 'utf8')).toBe(staged);
    expect(library().list()).toEqual([first, second]);
    expect(existsSync(pending())).toBe(false);
    const corrupt = snapshot([], '0'.repeat(64));
    const before = readFileSync(current(), 'utf8');
    writeFileSync(pending(), corrupt, { mode: 0o600 });
    expect(() => library().list()).toThrow(/recovery/);
    expect(() => library().keep('session-a', receipt())).toThrow(/recovery/);
    expect(readFileSync(pending(), 'utf8')).toBe(corrupt);
    expect(readFileSync(current(), 'utf8')).toBe(before);
  });

  it.skipIf(process.platform === 'win32')(
    'refuses symlinked namespace and snapshot paths without altering their targets',
    () => {
      const operator = join(home, '.relavium');
      const outside = join(home, 'outside');
      mkdirSync(operator, { mode: 0o700 });
      mkdirSync(outside, { mode: 0o700 });
      symlinkSync(outside, folder(), 'dir');
      expect(() => library().list()).toThrow(/unavailable/);
      expect(() => library().keep('session-a', receipt())).toThrow(/unavailable/);
      expect(existsSync(join(outside, 'templates.json'))).toBe(false);
      rmSync(folder());
      library().keep('session-a', receipt());
      const target = join(outside, 'outside.json');
      writeFileSync(target, 'outside fixture', { mode: 0o600 });
      rmSync(current());
      symlinkSync(target, current());
      expect(() => library().list()).toThrow(/unavailable/);
      expect(() => library().keep('session-a', receipt())).toThrow(/unavailable/);
      expect(readFileSync(target, 'utf8')).toBe('outside fixture');
    },
  );

  it('refuses new private and personal retention of recognized credential-shaped data consistently', () => {
    const suspicious = receipt(
      agentSource.replace(
        'Summarize supplied text.',
        'https://example.invalid/?client_secret=synthetic-example',
      ),
    );
    const privateStore = new PrivateDraftStore({
      home,
      ownerSessionId: 'session-a',
      assertAdmitting: () => undefined,
      canKeep: () => true,
    });
    expect(() => privateStore.keep(suspicious)).toThrow(/safe content bounds/);
    expect(() => library().keep('session-a', suspicious)).toThrow(/exact reviewed tool-free/);
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('enforces logical record capacity and bounded snapshot bytes without eviction', () => {
    const first = library().keep('session-a', receipt());
    const records = [
      first,
      ...Array.from({ length: 127 }, () => ({
        ...first,
        id: randomUUID(),
        origin: { ...first.origin, id: randomUUID() },
      })),
    ];
    const full = snapshot(records, null);
    writeFileSync(current(), full, { mode: 0o600 });
    expect(library().list()).toHaveLength(128);
    expect(() => library().keep('session-a', receipt())).toThrow(/capacity/);
    expect(readFileSync(current(), 'utf8')).toBe(full);
    expect(existsSync(pending())).toBe(false);
    // Sparse oversized staging is refused without loading or deleting it.
    writeFileSync(pending(), '', { mode: 0o600 });
    truncateSync(pending(), 64 * 1024 * 1024 + 1);
    expect(() => library().list()).toThrow(/recovery/);
    expect(statSync(pending()).size).toBe(64 * 1024 * 1024 + 1);
    expect(readFileSync(current(), 'utf8')).toBe(full);
  });
});

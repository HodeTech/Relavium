import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PrivateDraftStore } from './private-drafts-store.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import type { PrivateDraftReceipt } from './private-drafts.js';

const content =
  'id: report\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Summarize text.\ntools: []\n';
const receipt = (): PrivateDraftReceipt => ({
  id: randomUUID(),
  digest: workflowSourceDigest(content),
  draft: {
    content,
    kind: 'agent',
    slug: 'report',
    generated: true,
    reviewOnly: true,
    tools: [],
    routes: [],
    notices: [],
  },
});

describe('kept private definition custody', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-private-custody-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  function owner(ownerSessionId: string, canKeep = true) {
    return new PrivateDraftStore({
      home,
      ownerSessionId,
      canKeep: () => canKeep,
      assertAdmitting: () => undefined,
    });
  }

  it('does not provision on read or Plan refusal; explicit keep reopens only for its owner', () => {
    const draft = receipt();
    expect(owner('session-a').list()).toEqual([]);
    expect(() => owner('session-a', false).keep(draft)).toThrow(/Plan/);
    expect(existsSync(join(home, '.relavium'))).toBe(false);
    owner('session-a').keep(draft);
    expect(owner('session-a').list()).toEqual([
      { id: draft.id, owner: 'session-a', kind: 'agent', content, digest: draft.digest },
    ]);
    expect(owner('session-b').list()).toEqual([]);
    expect(() => owner('session-b').discard(draft.id, draft.digest)).toThrow(/not owned/);
    expect(() => owner('session-b').keep(draft)).toThrow(/unavailable/);
    owner('session-a').keep(draft);
    expect(owner('session-a').list()).toHaveLength(1);
    if (process.platform !== 'win32') {
      const folder = join(home, '.relavium', 'artifacts-v1');
      expect(statSync(folder).mode & 0o777).toBe(0o700);
      expect(statSync(join(folder, 'kept-drafts.json')).mode & 0o777).toBe(0o600);
    }
    expect(() => owner('session-a').discard(draft.id, 'wrong')).toThrow(/changed/);
    owner('session-a').discard(draft.id, draft.digest);
    expect(owner('session-a').list()).toEqual([]);
  });

  it('settles an interrupted checked publication and refuses mismatched recovery without deleting it', () => {
    const first = receipt();
    owner('session-a').keep(first);
    const folder = join(home, '.relavium', 'artifacts-v1');
    const current = join(folder, 'kept-drafts.json');
    const pending = join(folder, '.kept-drafts.pending');
    const saved = readFileSync(current, 'utf8');
    const retained = owner('session-a').list();
    const second = receipt();
    const entry = {
      id: second.id,
      owner: 'session-a',
      kind: 'agent',
      content,
      digest: second.digest,
    };
    writeFileSync(
      pending,
      JSON.stringify({
        version: 1,
        before: workflowSourceDigest(saved),
        drafts: [...retained, entry],
      }),
      { mode: 0o600 },
    );
    expect(owner('session-a').list()).toHaveLength(2);
    expect(existsSync(pending)).toBe(false);
    const corrupt = JSON.stringify({ version: 1, before: '0'.repeat(64), drafts: [] });
    writeFileSync(pending, corrupt, { mode: 0o600 });
    expect(() => owner('session-a').list()).toThrow(/recovery/);
    expect(readFileSync(pending, 'utf8')).toBe(corrupt);
  });
});

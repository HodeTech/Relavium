import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivateDraftStore } from './private-drafts-store.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { preparePrivateDraft, type PrivateDraftReceipt } from './private-drafts.js';
import * as quota from './private-artifact-quota.js';
import * as sanitize from '../render/sanitize.js';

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

  it('keeps legacy definitions inspectable and discardable after an admission policy change', () => {
    const draft = receipt();
    const store = owner('session-a');
    store.keep(draft);
    // Simulate a future screening rule on ordinary fixture text. No secret
    // or credential-filter bypass is needed to exercise compatibility.
    const oldFilter = sanitize.redactSourceExcerpt;
    const nextFilter = vi
      .spyOn(sanitize, 'redactSourceExcerpt')
      .mockImplementation((text, end) => (text === content ? '[REDACTED]' : oldFilter(text, end)));
    try {
      expect(store.list()).toEqual([
        { id: draft.id, owner: 'session-a', kind: 'agent', content, digest: draft.digest },
      ]);
      expect(() =>
        preparePrivateDraft('agent', content, {
          home,
          parentGrants: () => new Set<string>(),
          assertAdmitting: () => undefined,
        }),
      ).toThrow(/credential-shaped/);
      expect(() => store.keep({ ...draft, id: randomUUID() })).toThrow(/safe content bounds/);
      store.discard(draft.id, draft.digest);
      expect(store.list()).toEqual([]);
    } finally {
      nextFilter.mockRestore();
    }
  });

  it('ignores an interrupted uncommitted snapshot stage', () => {
    const first = receipt();
    const store = owner('session-a');
    store.keep(first);
    const staged = join(home, '.relavium', 'artifacts-v1', '.kept-drafts.pending.stage');
    writeFileSync(staged, '{"version":', { mode: 0o600 });
    expect(store.list()).toHaveLength(1);
    store.keep(receipt());
    expect(store.list()).toHaveLength(2);
    expect(existsSync(staged)).toBe(false);
  });

  it('permits retirement despite an unavailable unrelated temporary quota scan', () => {
    const first = receipt();
    const store = owner('session-a');
    store.keep(first);
    // A storage read failure is represented without changing any draft or authority.
    const scanFailure = vi.spyOn(quota, 'measureTemporaryArtifacts').mockImplementation(() => {
      throw new Error('unavailable');
    });
    try {
      expect(() => store.keep(receipt())).toThrow(/recovery/);
      store.discard(first.id, first.digest);
      expect(store.list()).toHaveLength(0);
    } finally {
      scanFailure.mockRestore();
    }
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
    expect(() => owner('session-a', false).list()).toThrow(/recovery/);
    expect(existsSync(pending)).toBe(true);
    expect(readFileSync(current, 'utf8')).toBe(saved);
    expect(owner('session-a').list()).toHaveLength(2);
    expect(existsSync(pending)).toBe(false);
    const corrupt = JSON.stringify({ version: 1, before: '0'.repeat(64), drafts: [] });
    writeFileSync(pending, corrupt, { mode: 0o600 });
    expect(() => owner('session-a').list()).toThrow(/recovery/);
    expect(readFileSync(pending, 'utf8')).toBe(corrupt);
  });
});

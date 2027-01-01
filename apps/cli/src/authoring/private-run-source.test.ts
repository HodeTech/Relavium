import { createRunHistoryStore } from '@relavium/db';
import { reviewPrivateClosure } from '../run-core/private-close.js';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { detectAndParse, serializeAuthored } from '@relavium/authoring';
import { AUTHORING_EXAMPLE } from '@relavium/core';
import { createClient, createPrivateRunCustody, runMigrations } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createProviderResolver, type ProviderResolver } from '../engine/providers.js';
import { instructionStateChild, instructionStateDirectory } from '../instructions/owned-state.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import * as preflight from './preflight.js';
import { measureTemporaryArtifacts, PRIVATE_ASSOCIATION_BYTES } from './private-artifact-quota.js';
import { PrivateDraftStore } from './private-drafts-store.js';
import type { PrivateDraftReceipt } from './private-drafts.js';
import { isIssuedPrivateSourceForRun, PrivateRunSourceStore } from './private-run-source.js';

const canonical = (text: string) =>
  serializeAuthored(detectAndParse(text, 'draft', 'draft.relavium.yaml'));
const receipt = (content = canonical(AUTHORING_EXAMPLE)): PrivateDraftReceipt => ({
  id: randomUUID(),
  digest: workflowSourceDigest(content),
  draft: {
    content,
    kind: 'workflow',
    slug: 'report',
    privateOrigin: 'pasted',
    generated: true,
    reviewOnly: true,
    tools: [],
    routes: [],
    notices: [],
  },
});

describe('private temporary workflow source custody', () => {
  let home: string;
  let workspace: string;
  let current: PrivateDraftReceipt;
  let providers: ProviderResolver;
  let canPrepare: boolean;
  const keyFor = vi.fn(() => {
    throw new Error('No key access allowed during review or custody.');
  });
  beforeEach(() => {
    home = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-private-source-')));
    workspace = join(home, 'workspace');
    mkdirSync(workspace);
    current = receipt();
    keyFor.mockClear();
    providers = { ...createProviderResolver({}), keyFor };
    canPrepare = true;
    vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
      action({
        unwired: [],
        catalog: () => ({
          tools: true,
          streaming: true,
          parallelToolCalls: true,
          vision: false,
          reasoning: false,
          promptCache: false,
          media: {
            surface: 'chat',
            input: { image: false, audio: false, video: false, document: false },
            outputCombinations: [],
          },
        }),
      }),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(home, { recursive: true, force: true });
  });
  const folder = () => join(home, '.relavium', 'artifacts-v1');
  const store = (ownerSessionId = 'owner-a') =>
    new PrivateRunSourceStore({
      home,
      ownerSessionId,
      workspaceDir: () => workspace,
      currentDraft: () => current,
      canPrepare: () => canPrepare,
      assertAdmitting: () => undefined,
      providers: () => providers,
    });

  it.each(['failed', 'cancelled'] as const)(
    'releases private custody after a direct %s without an admission append',
    async (status) => {
      const path = join(home, 'history.db');
      const client = createClient(path);
      const owner = store();
      const runId = randomUUID();
      const ownerSessionId = 'owner-a';
      const source = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
      try {
        runMigrations(client.db);
        client.sqlite
          .prepare(
            "INSERT INTO agent_sessions (id,agent_slug,working_dir,created_at,updated_at) VALUES (?,'default',?,1,1)",
          )
          .run(ownerSessionId, workspace);
        const { definitionJson, artifactId, binding } = source;
        const inputs = { text: 'review' };
        owner.reserve(client.db, source, runId, inputs);
        const history = createRunHistoryStore(client.db, {
          uuid: randomUUID,
          now: Date.now,
          projectRoot: workspace,
          workflow: { slug: 'short-summary', name: 'Short summary', definitionJson },
        });
        const workflowId = await history.resolveWorkflowId('short-summary');
        history.armCatalogAdmission({
          version: 2,
          definitionJson,
          privateAuthority: binding,
          privateOwner: { ownerSessionId, runId, artifactId },
        });
        const base = { runId, timestamp: new Date().toISOString() };
        await history.persistEvent({
          ...base,
          type: 'run:started',
          executionMode: 'local',
          workflowId,
          inputs,
          sequenceNumber: 0,
        });
        const lease = history.leases.acquire(runId, 'test', 30000);
        if (!lease) throw new Error('missing lease');
        const fence = { ownerId: lease.ownerId, generation: lease.generation };
        await history.persistEvent(
          status === 'failed'
            ? {
                ...base,
                type: 'run:failed',
                sequenceNumber: 2,
                error: { code: 'internal', message: 'Interrupted', retryable: false },
                partialOutputs: {},
              }
            : { ...base, type: 'run:cancelled', sequenceNumber: 2 },
          { fence },
        );
        history.leases.release(runId, lease.ownerId, lease.generation);
      } finally {
        client.sqlite.close();
      }
      rmSync(workspace, { recursive: true });
      const reopened = createClient(path);
      try {
        const closure = reviewPrivateClosure(reopened.db, home, runId, ownerSessionId, () => {});
        expect(closure.card.action).toBe('Remove delivery');
        await closure.close(new AbortController().signal);
        expect(existsSync(source.binding.source.path)).toBe(false);
        expect(createPrivateRunCustody(reopened.db).pending(ownerSessionId)).toEqual([]);
        expect(reopened.sqlite.prepare('SELECT status FROM runs WHERE id=?').get(runId)).toEqual({
          status,
        });
        expect(keyFor).not.toHaveBeenCalled();
      } finally {
        reopened.sqlite.close();
      }
    },
  );

  it('keeps library and legacy definitions review-only through private storage', () => {
    const owner = store();
    const kept = () =>
      new PrivateDraftStore({
        home,
        ownerSessionId: 'owner-a',
        assertAdmitting: () => undefined,
        canKeep: () => true,
      });
    for (const origin of ['library', undefined] as const) {
      const { privateOrigin, ...draft } = receipt().draft;
      expect(privateOrigin).toBe('pasted');
      current = { ...receipt(), draft: { ...draft, ...(origin ? { privateOrigin: origin } : {}) } };
      expect(() => owner.review(current)).toThrow();
      kept().keep(current);
      const row = kept()
        .list()
        .find((r) => r.id === current.id);
      if (!row) throw new Error('missing kept receipt');
      expect(row.origin).toBe(origin);
      current = {
        ...current,
        draft: { ...draft, ...(row.origin ? { privateOrigin: row.origin } : {}) },
      };
      expect(() => owner.review(current)).toThrow();
      expect(() =>
        kept().keep({ ...current, draft: { ...current.draft, privateOrigin: 'generated' } }),
      ).toThrow();
    }
    expect(keyFor).not.toHaveBeenCalled();
  });

  it('prepares a checked owner-only source only after one exact confirmation', () => {
    const owner = store();
    const review = owner.review(current);
    expect(review).toMatchObject({
      kind: 'private-text-review',
      digest: current.digest,
      fsScope: 'sandboxed',
      tools: [],
      routes: [{ provider: 'anthropic', model: 'claude-sonnet-4-6', endpointKind: 'official' }],
    });
    expect(existsSync(folder())).toBe(false);
    const source = owner.confirm({ kind: 'run-temporarily', review });
    expect(source.binding).toMatchObject({
      version: 1,
      fsScope: 'sandboxed',
      tools: [],
      roots: [],
      source: { kind: 'private', digest: current.digest },
      workspace: review.workspace,
      definitionDigest: workflowSourceDigest(source.definitionJson),
    });
    expect(source.binding.source.path).toContain('temporary-runs');
    expect(readFileSync(source.binding.source.path, 'utf8')).toBe(current.draft.content);
    expect(store().reopen(source.artifactId, source.digest)).toEqual(source);
    expect(() => store('owner-b').reopen(source.artifactId, source.digest)).toThrow(/unavailable/);
    expect(() => owner.confirm({ kind: 'run-temporarily', review })).toThrow(/confirm/);
    expect(existsSync(join(workspace, '.relavium'))).toBe(false);
    if (process.platform !== 'win32') {
      expect(statSync(source.binding.source.path).mode & 0o777).toBe(0o600);
      expect(statSync(join(folder(), 'temporary-runs', source.artifactId)).mode & 0o777).toBe(
        0o700,
      );
    }
    expect(keyFor).not.toHaveBeenCalled();
  });

  it('refuses stale/forged reviews, Plan, noncanonical definitions, changed route or workspace before allocation', () => {
    const owner = store();
    const review = owner.review(current);
    expect(() => owner.confirm({ kind: 'run-temporarily', review: { ...review } })).toThrow(
      /confirm/,
    );
    const second = owner.review(current);
    current = receipt();
    expect(() => owner.confirm({ kind: 'run-temporarily', review: second })).toThrow(/changed/);
    canPrepare = false;
    expect(() => owner.review(current)).toThrow(/mode/);
    canPrepare = true;
    const third = owner.review(current);
    providers = { ...providers, endpointKind: () => 'custom' };
    expect(() => owner.confirm({ kind: 'run-temporarily', review: third })).toThrow(/qualify/);
    providers = { ...createProviderResolver({}), keyFor };
    const fourth = owner.review(current);
    renameSync(workspace, join(home, 'previous-workspace'));
    mkdirSync(workspace);
    expect(() => owner.confirm({ kind: 'run-temporarily', review: fourth })).toThrow(/changed/);
    current = receipt(AUTHORING_EXAMPLE + '\n');
    expect(() => owner.review(current)).toThrow(/canonical/);
    expect(existsSync(folder())).toBe(false);
    expect(keyFor).not.toHaveBeenCalled();
  });

  it('refuses owner/digest/inode alterations and preserves uncertain source bytes', () => {
    const owner = store();
    const source = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    expect(() => owner.reopen(source.artifactId, '0'.repeat(64))).toThrow(/unavailable/);
    const path = source.binding.source.path;
    renameSync(path, path + '.original');
    writeFileSync(path, current.draft.content, { mode: 0o600 });
    expect(() => owner.reopen(source.artifactId, source.digest)).toThrow(/unavailable/);
    expect(() =>
      owner.discardUnlaunched({
        kind: 'discard-unlaunched',
        artifactId: source.artifactId,
        digest: source.digest,
      }),
    ).toThrow(/unavailable/);
    expect(readFileSync(path, 'utf8')).toBe(current.draft.content);
    expect(readFileSync(path + '.original', 'utf8')).toBe(current.draft.content);
  });

  it('allows explicitly discarding unassociated custody even with lost route, never associated work', () => {
    const owner = store();
    const first = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const second = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const runId = randomUUID();
    expect(isIssuedPrivateSourceForRun(second, runId)).toBe(false);
    const associated = owner.associate(second.artifactId, second.digest, runId);
    expect(isIssuedPrivateSourceForRun(associated, runId)).toBe(true);
    expect(isIssuedPrivateSourceForRun({ ...associated }, runId)).toBe(false);
    expect(isIssuedPrivateSourceForRun(owner.reopen(second.artifactId, second.digest), runId)).toBe(
      false,
    );
    const otherWorkspace = join(home, 'other-workspace');
    mkdirSync(otherWorkspace);
    const originalWorkspace = workspace;
    workspace = otherWorkspace;
    expect(
      isIssuedPrivateSourceForRun(
        store().reopenAssociated(second.artifactId, second.digest, runId),
        runId,
      ),
    ).toBe(true);
    workspace = originalWorkspace;
    expect(() => owner.reopenAssociated(second.artifactId, second.digest, randomUUID())).toThrow(
      /unavailable/,
    );
    expect(() => owner.associate(second.artifactId, second.digest, randomUUID())).toThrow(
      /already associated/,
    );
    providers = { ...providers, endpointKind: () => 'custom' };
    expect(() => owner.reopen(first.artifactId, first.digest)).toThrow(/qualify/);
    const remove = (source: typeof first) =>
      owner.discardUnlaunched({
        kind: 'discard-unlaunched',
        artifactId: source.artifactId,
        digest: source.digest,
      });
    remove(first);
    expect(existsSync(first.binding.source.path)).toBe(false);
    expect(() => remove(second)).toThrow(/associated/);
    expect(existsSync(second.binding.source.path)).toBe(true);
    expect(keyFor).not.toHaveBeenCalled();
  });

  it.each(['reserved', 'associated', 'moved', 'removed'] as const)(
    'finishes only the original cancelled start across interruption at %s',
    async (point) => {
      const path = join(home, 'history.db');
      const first = createClient(path);
      const owner = store();
      const runId = randomUUID();
      const source = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
      const artifactId = source.artifactId;
      const parent = join(folder(), 'temporary-runs');
      const artifact = join(parent, artifactId);
      const intent = join(parent, `.retire-${artifactId}.json`);
      try {
        runMigrations(first.db);
        first.sqlite
          .prepare(
            "INSERT INTO agent_sessions (id, agent_slug, working_dir, created_at, updated_at) VALUES (?, 'default', ?, 1, 1)",
          )
          .run('owner-a', workspace);
        const custody = createPrivateRunCustody(first.db);
        if (point === 'reserved') {
          custody.reserve(
            { artifactId, ownerSessionId: 'owner-a', runId },
            source.binding,
            source.definitionJson,
            {},
          );
        } else {
          owner.reserve(first.db, source, runId, {});
        }
        const [pending] = custody.pending('owner-a');
        if (!pending) throw new Error('missing receipt');
        await expect(store('owner-b').settle(first.db, pending, 'cancel-start')).rejects.toThrow();
        await expect(
          owner.settle(first.db, { ...pending, runId: randomUUID() }, 'cancel-start'),
        ).rejects.toThrow();
        expect(existsSync(source.binding.source.path)).toBe(true);
        if (point === 'moved' || point === 'removed') {
          await custody.retire(pending, 'cancel-start', () => undefined);
          renameSync(join(artifact, 'receipt.json'), intent);
          if (point === 'removed') {
            rmSync(artifact, { recursive: true });
            rmSync(intent);
          }
        }
      } finally {
        first.sqlite.close();
      }
      const reopened = createClient(path);
      try {
        providers = { ...providers, endpointKind: () => 'custom' };
        const custody = createPrivateRunCustody(reopened.db);
        const [entry] = custody.pending('owner-a');
        if (!entry) throw new Error('lost receipt');
        await store().settle(
          reopened.db,
          entry,
          entry.state === 'retiring' ? 'finish-retirement' : 'cancel-start',
        );
        expect(custody.pending('owner-a')).toEqual([]);
        expect(existsSync(intent)).toBe(false);
        expect(existsSync(artifact)).toBe(false);
        expect(keyFor).not.toHaveBeenCalled();
      } finally {
        reopened.sqlite.close();
      }
    },
  );

  it('does not treat an incomplete association stage as a committed association', () => {
    const owner = store();
    const source = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const staged = join(folder(), 'temporary-runs', source.artifactId, '.association.stage');
    writeFileSync(staged, '{"version":', { mode: 0o600 });
    const runId = randomUUID();
    const associated = owner.associate(source.artifactId, source.digest, runId);
    expect(isIssuedPrivateSourceForRun(associated, runId)).toBe(true);
    expect(existsSync(staged)).toBe(false);
  });

  it('finishes a previously checked retirement after an interrupted removal', () => {
    const owner = store();
    const source = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const parent = join(folder(), 'temporary-runs');
    const artifact = join(parent, source.artifactId);
    // Model the completed intent publication and first removal of this same source.
    renameSync(join(artifact, 'receipt.json'), join(parent, `.retire-${source.artifactId}.json`));
    rmSync(source.binding.source.path);
    owner.discardUnlaunched({
      kind: 'discard-unlaunched',
      artifactId: source.artifactId,
      digest: source.digest,
    });
    expect(existsSync(artifact)).toBe(false);
    expect(existsSync(join(parent, `.retire-${source.artifactId}.json`))).toBe(false);
  });

  it('inspects in Plan without creating the claim and isolates a damaged sibling', () => {
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const owner = store();
      const first = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
      const other = store('owner-b');
      const broken = other.confirm({ kind: 'run-temporarily', review: other.review(current) });
      writeFileSync(join(folder(), 'temporary-runs', broken.artifactId, 'receipt.json'), '{');
      const path = join(folder(), '.claim');
      rmSync(path, { force: true });
      canPrepare = false;
      const incomplete = vi.fn();
      expect(owner.unlaunched(client.db, incomplete)).toEqual([
        { artifactId: first.artifactId, digest: first.digest },
      ]);
      expect(incomplete).toHaveBeenCalledTimes(1);
      expect(existsSync(path)).toBe(false);
    } finally {
      client.sqlite.close();
    }
  });

  it('recovers an interrupted stage and finds only owned unlaunched publications', () => {
    const client = createClient(join(home, 'db.sqlite'));
    try {
      runMigrations(client.db);
      client.sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, agent_slug, working_dir, created_at, updated_at) VALUES (?, 'default', ?, 1, 1)",
        )
        .run('owner-a', workspace);
      const owner = store();
      const publish = () =>
        owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
      const first = publish();
      const parent = join(folder(), 'temporary-runs');
      const stage = join(parent, '.private-source.stage');
      mkdirSync(stage, { mode: 0o700 });
      writeFileSync(join(stage, 'workflow.relavium.yaml'), 'partial', { mode: 0o600 });
      const second = publish();
      expect(existsSync(stage)).toBe(false);
      expect(store('other').unlaunched(client.db)).toEqual([]);
      const loose = owner.unlaunched(client.db);
      expect(loose).toHaveLength(2);
      const saved = loose.find((v) => v.artifactId === second.artifactId);
      if (!saved) throw new Error('missing loose artifact');
      const runId = randomUUID();
      owner.reserve(client.db, second, runId, { text: 'review' });
      expect(() =>
        owner.discardUnlaunched({ kind: 'discard-unlaunched', db: client.db, ...saved }),
      ).toThrow();
      expect(owner.unlaunched(client.db)).toEqual([
        { artifactId: first.artifactId, digest: first.digest },
      ]);
      renameSync(
        join(parent, first.artifactId, 'receipt.json'),
        join(parent, '.retire-' + first.artifactId + '.json'),
      );
      expect(owner.unlaunched(client.db)).toEqual([
        { artifactId: first.artifactId, digest: first.digest },
      ]);
      owner.discardUnlaunched({
        kind: 'discard-unlaunched',
        db: client.db,
        artifactId: first.artifactId,
        digest: first.digest,
      });
      expect(owner.unlaunched(client.db)).toEqual([]);
    } finally {
      client.sqlite.close();
    }
  });

  it('enforces the shared operator-wide quota in both temporary and kept custody', () => {
    const kept = new PrivateDraftStore({
      home,
      ownerSessionId: 'owner-a',
      canKeep: () => true,
      assertAdmitting: () => undefined,
    });
    kept.keep(current);
    const keptFile = join(folder(), 'kept-drafts.json');
    const entries = Array.from({ length: 127 }, () => {
      const entry = receipt();
      return {
        id: entry.id,
        owner: 'owner-a',
        kind: entry.draft.kind,
        content: entry.draft.content,
        digest: entry.digest,
      };
    });
    writeFileSync(keptFile, JSON.stringify({ version: 1, before: null, drafts: entries }));
    const owner = store();
    const temporary = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    expect(() => owner.confirm({ kind: 'run-temporarily', review: owner.review(current) })).toThrow(
      /capacity/,
    );
    expect(() => kept.keep(receipt())).toThrow(/capacity/);
    const display = {
      kind: 'untrusted-private-result',
      owner: 'owner-a',
      operationId: randomUUID(),
      definitionDigest: 'a'.repeat(64),
      provider: 'local',
      model: 'text',
      effort: 'low',
      status: 'completed',
      clipped: false,
      costMicrocents: 0,
      usageComplete: true,
      text: 'done',
    } as const;
    const result = { display, digest: workflowSourceDigest(JSON.stringify(display)) };
    expect(() => kept.keepResult(result)).toThrow(/capacity/);
    owner.discardUnlaunched({
      kind: 'discard-unlaunched',
      artifactId: temporary.artifactId,
      digest: temporary.digest,
    });
    kept.keepResult(result);
    kept.keepResult(result);
    expect(kept.results()).toHaveLength(1);
    expect(() => kept.keep(receipt())).toThrow(/capacity/);
    expect(() => owner.confirm({ kind: 'run-temporarily', review: owner.review(current) })).toThrow(
      /capacity/,
    );
    kept.discardResult(display.operationId, result.digest);
    kept.keep(receipt());
    expect(kept.list()).toHaveLength(128);
  });

  it('accounts for an interrupted temporary publication without blocking unrelated checked operations', () => {
    const owner = store();
    const first = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const incompleteId = randomUUID();
    const incompleteFolder = join(folder(), 'temporary-runs', incompleteId);
    mkdirSync(incompleteFolder, { mode: 0o700 });
    // A process stopped after writing the definition, before publishing its receipt.
    const surviving = join(incompleteFolder, 'workflow.relavium.yaml');
    writeFileSync(surviving, current.draft.content, { mode: 0o600 });
    expect(() => owner.reopen(incompleteId, current.digest)).toThrow(/recovery/);
    expect(() =>
      owner.discardUnlaunched({
        kind: 'discard-unlaunched',
        artifactId: incompleteId,
        digest: current.digest,
      }),
    ).toThrow(/recovery/);

    const kept = new PrivateDraftStore({
      home,
      ownerSessionId: 'owner-a',
      canKeep: () => true,
      assertAdmitting: () => undefined,
    });
    kept.keep(current);
    kept.discard(current.id, current.digest);
    const second = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    expect(owner.associate(second.artifactId, second.digest, randomUUID())).toBeDefined();
    owner.discardUnlaunched({
      kind: 'discard-unlaunched',
      artifactId: first.artifactId,
      digest: first.digest,
    });
    expect(existsSync(first.binding.source.path)).toBe(false);
    expect(readFileSync(surviving, 'utf8')).toBe(current.draft.content);
    expect(kept.list()).toHaveLength(0);
  });

  it('keeps association capacity reserved across allocations and across reopen', () => {
    const owner = store();
    const source = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const state = instructionStateDirectory(home, false);
    if (state === undefined) throw new Error('Private store missing.');
    const artifacts = instructionStateChild(state, 'artifacts-v1', false);
    if (artifacts === undefined) throw new Error('Private artifacts missing.');
    const measure = () =>
      withOwnedStateClaim(artifacts, '.claim', () => measureTemporaryArtifacts(artifacts));
    const metaDir = join(folder(), 'temporary-runs', source.artifactId);
    const expectedBytes =
      statSync(source.binding.source.path).size +
      statSync(join(metaDir, 'receipt.json')).size +
      PRIVATE_ASSOCIATION_BYTES;
    expect(measure()).toEqual({ records: 1, bytes: expectedBytes });
    const second = owner.confirm({ kind: 'run-temporarily', review: owner.review(current) });
    const beforeAssociation = measure();
    store().associate(source.artifactId, source.digest, randomUUID());
    expect(statSync(join(metaDir, 'association.json')).size).toBe(PRIVATE_ASSOCIATION_BYTES);
    expect(measure()).toEqual(beforeAssociation);
    expect(existsSync(second.binding.source.path)).toBe(true);
  });
});

/**
 * In `auto` a nested instruction source that needs the person's approval does not stall the turn (ADR-0174 §3.6): the touch leaves it out and
 * names it, the session keeps the touched file, and the offer after the turn asks the question the turn did not. Everywhere else the touch
 * asks where it stands, as before.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import { readNestedInstruction } from '../instructions/discover.js';
import {
  AgentSession,
  ReviewRecord,
  unwrapUntrusted,
  createAbortController,
  type SessionStreamEvent,
} from '@relavium/core';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { scriptedProvider, textTurn } from './test-support.js';
import {
  captureReviewContext,
  instructionReviewRecord,
  reviewContextPort,
  type ReviewGuidance,
} from './review-guidance.js';
import { savedInstructionConsent, InstructionLedger } from '../instructions/ledger.js';
import { InstructionLoader, type InstructionConsentDelegate } from '../instructions/loader.js';
import { instructionsOptionFor } from '../instructions/options.js';
import { settleSkillsScan } from '../skills/inventory.js';
import { scanSkills } from '../skills/scan.js';
import { ChatSkills } from '../skills/session.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { createInstructionSession, nestedDeferredNotice } from './instruction-session.js';
import { createChatRequestContext } from './request-context-port.js';

const NOTHING_OFFERED = { activated: [], notices: [] };

let directory: string;
let cwd: string;
let home: string;
beforeEach(() => {
  directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-deferred-offers-')));
  cwd = join(directory, 'project');
  home = join(directory, 'operator');
  mkdirSync(join(cwd, '.git'), { recursive: true });
  mkdirSync(home, { mode: 0o700 });
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function nested(name: string): string {
  const folder = join(cwd, 'components', name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'AGENTS.md'), `Guidance of ${name}.`);
  return join(folder, 'index.ts');
}

function approvedParentWithInclude(name = 'billing'): string {
  const folder = join(cwd, 'components', name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'AGENTS.md'), `Guidance of ${name}.\n@include guide.md\n`);
  writeFileSync(join(folder, 'guide.md'), `The ${name} guide.\n`);
  const parent = readNestedInstruction(
    resolveWorkRoot(cwd, home),
    home,
    `components/${name}/AGENTS.md`,
    [],
  );
  if (parent === undefined) throw new Error('The fixture has no nested source.');
  expect(new InstructionLedger(home).approve([parent], 'sheet')).toBe('saved');
  return join(folder, 'index.ts');
}

/** Approved nested sources that all include one shared file, and the files that touch them. */
function approvedParentsSharingAnInclude(names: readonly string[]): string[] {
  mkdirSync(join(cwd, 'components'), { recursive: true });
  writeFileSync(join(cwd, 'components', 'shared.md'), 'The shared guide.\n');
  return names.map((name) => {
    const folder = join(cwd, 'components', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'AGENTS.md'), `Guidance of ${name}.\n@include ../shared.md\n`);
    const parent = readNestedInstruction(
      resolveWorkRoot(cwd, home),
      home,
      `components/${name}/AGENTS.md`,
      [],
    );
    if (parent === undefined) throw new Error('The fixture has no nested source.');
    expect(new InstructionLedger(home).approve([parent], 'sheet')).toBe('saved');
    return join(folder, 'index.ts');
  });
}

recordingCase(
  'records a loader fault without reporting cancellation as a configuration fault',
  async () => {
    const load = vi
      .spyOn(InstructionLoader.prototype, 'load')
      .mockRejectedValue(new Error('PRIVATE_instruction content'));
    try {
      await verifyRecording(['configuration_invalid'], async () => {
        for (const cancelled of [false, true]) {
          const controller = new AbortController();
          const onFault = vi.fn();
          const config = resolveConfig({});
          const session = createInstructionSession({
            cwd,
            home,
            now: () => 0,
            option: instructionsOptionFor(config.instructions, {}, undefined, config.skills),
            context: createChatRequestContext(cwd, () => 0, home, 'UTC'),
            signal: controller.signal,
            onFault,
          });
          const prepared = session.ready();
          if (cancelled) controller.abort();
          expect(await prepared).toBe(!cancelled);
          expect(onFault).toHaveBeenCalledTimes(cancelled ? 0 : 1);
        }
      });
    } finally {
      load.mockRestore();
    }
  },
);

async function open(
  answer: 'approve' | 'skip' = 'approve',
  mode: 'interactive' | 'headless' = 'interactive',
  maxTokens = 8000,
) {
  const confirm = vi.fn<InstructionConsentDelegate>(() => Promise.resolve(answer));
  const context = createChatRequestContext(cwd, () => 0, home, 'UTC');
  const actor = new ChatSkills(
    'deferred-offers',
    { maxFileTokens: 4000, maxTokens },
    500,
    context.frameSkill,
  );
  actor.bindStore({ load: () => [], commitIdle: vi.fn() });
  actor.setInventory(settleSkillsScan(scanSkills(resolveWorkRoot(cwd, home), home), new Set()));
  context.bindSkills(actor);
  const config = resolveConfig({});
  const onAdditionalNotice = vi.fn();
  const session = createInstructionSession({
    onAdditionalNotice,
    cwd,
    home,
    now: () => 0,
    context,
    option: instructionsOptionFor(
      config.instructions,
      {},
      mode === 'headless' ? undefined : confirm,
      config.skills,
    ),
    signal: new AbortController().signal,
    onFault: () => {
      throw new Error('The fixture context could not load.');
    },
  });
  await session.ready();
  actor.prepareTurn();
  return { session, actor, confirm, onAdditionalNotice };
}

describe('a nested instruction source that needs approval', () => {
  it.each(['full', 'unavailable'] as const)(
    'discloses a %s log on a nested approval after startup',
    async (result) => {
      const { session, onAdditionalNotice } = await open();
      const write = vi.spyOn(InstructionLedger.prototype, 'approve').mockReturnValueOnce(result);
      try {
        const touched = await session.touchFile(nested('account'), true);
        expect(touched?.activated).toMatchObject([{ kind: 'instructions' }]);
        expect(onAdditionalNotice).toHaveBeenCalledExactlyOnceWith({ kind: result });
      } finally {
        write.mockRestore();
      }
    },
  );
  it('is asked about where the touch stands when the chat is not in auto', async () => {
    const { session, confirm } = await open();
    const touched = await session.touchFile(nested('account'), true);
    expect(confirm).toHaveBeenCalledOnce();
    expect(touched).toMatchObject({ deferred: [], activated: [{ kind: 'instructions' }] });
  });

  it('is left out in auto: no question, no wait, the source named, the file kept for the offer', async () => {
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    const touched = await session.touchFile(nested('account'), true);
    expect(confirm).not.toHaveBeenCalled();
    expect(touched).toMatchObject({
      deferred: [{ path: 'components/account/AGENTS.md', queued: true }],
      activated: [],
      skipped: 1,
    });
  });

  it('is offered after the turn, asked as the turn would have, and active from the next turn', async () => {
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(nested('account'), true);
    session.setDeferNested(() => false);
    const { activated } = await session.offerDeferred();
    expect(confirm).toHaveBeenCalledOnce();
    expect(activated).toMatchObject([
      { kind: 'instructions', path: 'components/account/AGENTS.md' },
    ]);
    // The offer is spent: nothing is asked twice.
    expect(await session.offerDeferred()).toEqual(NOTHING_OFFERED);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('frees its room once offered: the sixteen of the next turn are kept again', async () => {
    const { session, confirm } = await open('skip');
    session.setDeferNested(() => true);
    for (let index = 0; index < 16; index += 1)
      await session.touchFile(nested(`first-${String(index)}`), true);
    await session.offerDeferred();
    for (let index = 0; index < 16; index += 1)
      await session.touchFile(nested(`second-${String(index)}`), true);
    await session.offerDeferred();
    expect(confirm).toHaveBeenCalledTimes(32);
  });

  it('names a source once however many files of its folder are touched, and again in the next turn', async () => {
    const { session } = await open('skip');
    session.setDeferNested(() => true);
    const file = nested('account');
    const second = join(cwd, 'components', 'account', 'other.ts');
    const third = join(cwd, 'components', 'account', 'third.ts');
    const named = async (path: string) => (await session.touchFile(path, true))?.deferred;
    expect(await named(file)).toEqual([{ path: 'components/account/AGENTS.md', queued: true }]);
    expect(await named(second)).toEqual([]);
    expect(await named(third)).toEqual([]);
    // A turn that ends names its sources afresh: the next turn names the source again.
    session.dropDeferred();
    expect(await named(second)).toEqual([{ path: 'components/account/AGENTS.md', queued: true }]);
    expect(await named(third)).toEqual([]);
  });

  it('stays out when the person declines the offer, and is not asked about again this process', async () => {
    const { session, confirm } = await open('skip');
    session.setDeferNested(() => true);
    const file = nested('account');
    await session.touchFile(file, true);
    expect(await session.offerDeferred()).toEqual(NOTHING_OFFERED);
    expect(confirm).toHaveBeenCalledOnce();
    await session.touchFile(file, true);
    expect(await session.offerDeferred()).toEqual(NOTHING_OFFERED);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('is not offered when the turn was stopped', async () => {
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(nested('account'), true);
    session.dropDeferred();
    expect(await session.offerDeferred()).toEqual(NOTHING_OFFERED);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('keeps at most sixteen touched files for the offer, and says of the rest that they will not be offered', async () => {
    const { session, confirm } = await open('skip');
    session.setDeferNested(() => true);
    const outcomes = [];
    for (let index = 0; index < 20; index += 1)
      outcomes.push(await session.touchFile(nested(`area-${String(index)}`), true));
    await session.offerDeferred();
    expect(confirm).toHaveBeenCalledTimes(16);
    expect(
      outcomes.flatMap((outcome) => outcome?.deferred ?? []).map(({ queued }) => queued),
    ).toEqual([
      ...Array.from({ length: 16 }, () => true),
      ...Array.from({ length: 4 }, () => false),
    ]);
  });

  it('leaves out an include of an approved nested source that still needs approval, and offers it after the turn', async () => {
    const file = approvedParentWithInclude();
    const { session, confirm, actor } = await open();
    session.setDeferNested(() => true);
    const touched = await session.touchFile(file, true);
    expect(confirm).not.toHaveBeenCalled();
    expect(touched).toMatchObject({
      activated: [{ kind: 'instructions', path: 'components/billing/AGENTS.md' }],
      deferred: [{ path: 'components/billing/guide.md', queued: true }],
    });
    const billing = () =>
      actor.projection().find(({ relPath }) => relPath === 'components/billing/AGENTS.md');
    expect(billing()?.included).toEqual([]);
    actor.commitIdle(1);
    actor.prepareTurn();
    session.setDeferNested(() => false);
    const { activated } = await session.offerDeferred();
    expect(confirm).toHaveBeenCalledOnce();
    // The approval takes effect: the source that was active without the include is built again with it.
    expect(activated).toMatchObject([
      { kind: 'instructions', path: 'components/billing/AGENTS.md' },
    ]);
    actor.commitIdle(2);
    expect(billing()?.included.map(({ text }) => text.trim())).toEqual(['The billing guide.']);
  });

  it('keeps at most sixteen includes for the offer too, and says of the rest that they will not be offered', async () => {
    const files = Array.from({ length: 20 }, (_, index) =>
      approvedParentWithInclude(`area-${String(index)}`),
    );
    const { session, confirm } = await open('skip');
    session.setDeferNested(() => true);
    const outcomes = [];
    for (const file of files) outcomes.push(await session.touchFile(file, true));
    await session.offerDeferred();
    // One sheet holds the sixteen includes that were kept.
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]?.[0].questions).toHaveLength(16);
    expect(
      outcomes.flatMap((outcome) => outcome?.deferred ?? []).map(({ queued }) => queued),
    ).toEqual([
      ...Array.from({ length: 16 }, () => true),
      ...Array.from({ length: 4 }, () => false),
    ]);
  });

  it('never defers in a headless run: nothing is asked and nothing waits for an offer', async () => {
    const { session, confirm } = await open('approve', 'headless');
    session.setDeferNested(() => true);
    const touched = await session.touchFile(nested('account'), true);
    expect(touched).toMatchObject({ deferred: [], activated: [], skipped: 1 });
    expect(await session.offerDeferred()).toEqual(NOTHING_OFFERED);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('rebuilding a source whose includes have not changed since it was built is not an activation', async () => {
    const file = approvedParentWithInclude();
    const { session, actor } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(file, true);
    actor.commitIdle(1);
    actor.prepareTurn();
    session.setDeferNested(() => false);
    await session.offerDeferred();
    actor.commitIdle(2);
    actor.prepareTurn();
    expect(actor.refreshNested()).toEqual({ refreshed: [], limited: [] });
  });

  it('does not rebuild a source whose include the person declined', async () => {
    const file = approvedParentWithInclude();
    const { session, actor } = await open('skip');
    session.setDeferNested(() => true);
    await session.touchFile(file, true);
    actor.commitIdle(1);
    actor.prepareTurn();
    expect(await session.offerDeferred()).toEqual(NOTHING_OFFERED);
    actor.commitIdle(2);
    expect(
      actor.projection().find(({ relPath }) => relPath === 'components/billing/AGENTS.md')
        ?.included,
    ).toEqual([]);
  });

  it('does not offer a deferred include after a stopped turn', async () => {
    const file = approvedParentWithInclude();
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(file, true);
    session.dropDeferred();
    await session.offerDeferred();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('applies one approved include to every active source that includes it, not to the first alone', async () => {
    const [first, second] = approvedParentsSharingAnInclude(['billing', 'invoicing']);
    if (first === undefined || second === undefined) throw new Error('The fixture has no sources.');
    const { session, confirm, actor } = await open();
    session.setDeferNested(() => true);
    const touched = [await session.touchFile(first, true), await session.touchFile(second, true)];
    expect(confirm).not.toHaveBeenCalled();
    // The shared file is named once for the turn, and queued once.
    expect(touched.flatMap((outcome) => outcome?.deferred ?? [])).toEqual([
      { path: 'components/shared.md', queued: true },
    ]);
    actor.commitIdle(1);
    actor.prepareTurn();
    session.setDeferNested(() => false);
    const { activated, notices } = await session.offerDeferred();
    expect(confirm).toHaveBeenCalledOnce();
    expect(notices).toEqual([]);
    expect(activated.map(({ path }) => path).sort()).toEqual([
      'components/billing/AGENTS.md',
      'components/invoicing/AGENTS.md',
    ]);
    actor.commitIdle(2);
    for (const name of ['billing', 'invoicing'])
      expect(
        actor
          .projection()
          .find(({ relPath }) => relPath === `components/${name}/AGENTS.md`)
          ?.included.map(({ text }) => text.trim()),
      ).toEqual(['The shared guide.']);
  });

  it('does not ask again, in this session, about an include the person approved: another source that includes it gets it at once', async () => {
    const [first, second] = approvedParentsSharingAnInclude(['billing', 'invoicing']);
    if (first === undefined || second === undefined) throw new Error('The fixture has no sources.');
    const { session, confirm, actor } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(first, true);
    actor.commitIdle(1);
    actor.prepareTurn();
    session.setDeferNested(() => false);
    await session.offerDeferred();
    expect(confirm).toHaveBeenCalledOnce();
    actor.commitIdle(2);
    actor.prepareTurn();
    session.setDeferNested(() => true);
    const touched = await session.touchFile(second, true);
    expect(touched?.deferred).toEqual([]);
    expect(touched?.activated).toMatchObject([
      { kind: 'instructions', path: 'components/invoicing/AGENTS.md' },
    ]);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('never activates a source by approving its include: only sources already active are built again', async () => {
    const { actor } = await open();
    expect(actor.refreshNested()).toEqual({ refreshed: [], limited: [] });
    expect(actor.projection()).toEqual([]);
  });

  it('says so when an approved include does not fit the active context, and keeps the earlier text', async () => {
    const [file] = approvedParentsSharingAnInclude(['billing']);
    if (file === undefined) throw new Error('The fixture has no source.');
    // The include is large: the source fits alone, and does not fit with it.
    writeFileSync(join(cwd, 'components', 'shared.md'), `${'The shared guide. '.repeat(400)}\n`);
    const { session, actor } = await open('approve', 'interactive', 300);
    session.setDeferNested(() => true);
    await session.touchFile(file, true);
    actor.commitIdle(1);
    actor.prepareTurn();
    session.setDeferNested(() => false);
    const { activated, notices } = await session.offerDeferred();
    expect(activated).toEqual([]);
    expect(notices).toEqual([
      'Active context is full: components/billing/AGENTS.md keeps its earlier text, without the include you approved · /context',
    ]);
    actor.commitIdle(2);
    expect(
      actor.projection().find(({ relPath }) => relPath === 'components/billing/AGENTS.md')
        ?.included,
    ).toEqual([]);
  });

  it('says when a source approved after the turn did not fit the activation limits', async () => {
    const { session, actor } = await open('approve', 'interactive', 1);
    session.setDeferNested(() => true);
    await session.touchFile(nested('account'), true);
    actor.commitIdle(1);
    actor.prepareTurn();
    session.setDeferNested(() => false);
    const { activated, notices } = await session.offerDeferred();
    expect(activated).toEqual([]);
    expect(notices).toEqual(['1 workspace context sources did not fit the activation limits.']);
  });

  it('reports whether a stopped turn left anything to take back, and only once', async () => {
    const { session } = await open();
    expect(session.dropDeferred()).toBe(false);
    session.setDeferNested(() => true);
    await session.touchFile(nested('account'), true);
    expect(session.dropDeferred()).toBe(true);
    expect(session.dropDeferred()).toBe(false);
  });

  it('says what it did not load in one sentence, and says so when it will not be offered', () => {
    expect(nestedDeferredNotice('components/account/AGENTS.md')).toBe(
      'Not loaded: components/account/AGENTS.md needs your approval. It will be offered after this turn.',
    );
    expect(nestedDeferredNotice('components/account/AGENTS.md', false)).toBe(
      'Not loaded: components/account/AGENTS.md needs your approval. It will not be offered after this turn: read a file in its folder again to be asked.',
    );
  });

  it('writes a folder name an untrusted repository chose as plain, bounded text', () => {
    const hostile = `components/\u001b[31mred\u202eevil\u0085x\n${'d'.repeat(200)}/sk-ant-api03-${'a'.repeat(40)}/AGENTS.md`;
    const notice = nestedDeferredNotice(hostile);
    for (const unsafe of ['\u001b', '\u202e', '\u0085', '\n', 'sk-ant-api03-aaaa'])
      expect(notice).not.toContain(unsafe);
    expect(notice.length).toBeLessThan(260);
    expect(notice).toMatch(/^Not loaded: components\/.*needs your approval\./u);
  });
});

it.each(['edit', 'withdraw'] as const)(
  'invalidates exactly one nested review premise after %s in Auto',
  async (change) => {
    const touched = nested('account');
    const ledger = new InstructionLedger(home, () => 0);
    const { session, actor, confirm } = await open();
    session.setDeferNested(() => true);
    const reader = {};
    const authorized: ReviewGuidance['authorized'] = function (this: object, item, owner) {
      return (
        !('denied' in this && this.denied === true) &&
        owner === reader &&
        item.path === 'components/account/AGENTS.md'
      );
    };
    const unrelated = {};
    const siblingRecord = new ReviewRecord({
      reader: unrelated,
      objective: 'Check other component',
      current: () => true,
      remaining: () => 1,
      resolve: () => false,
      supported: () => false,
    });
    const shared = {
      active: actor,
      enabled: () => true,
      memory: () => true,
      instructions: () => true,
      skills: () => false,
      current: () => session.canCapture(),
      method: () => undefined,
      tools: [],
      windowTokens: 32000,
      reservedTokens: 2048,
    };
    const isolated = captureReviewContext(
      {
        ...shared,
        record: siblingRecord,
        reader: unrelated,
        targets: ['other'],
        audience: 'review-worker',
        authorized: () => false,
      },
      [],
    );
    if (isolated.state !== 'ready') throw Error(isolated.reason);
    const sent: string[] = [];
    const provider = scriptedProvider([textTurn('Independent check')], 'anthropic', (request) =>
      sent.push(JSON.stringify(request)),
    );
    const agent = AgentSchema.parse({
      id: 'other',
      model: 'claude-haiku-4-5',
      provider: provider.id,
      system_prompt: 'Read the other component.',
    });
    const events: SessionStreamEvent[] = [];
    const worker = new AgentSession({
      sessionId: 'other',
      agentRef: agent.id,
      agent,
      context: SessionContextSchema.parse({ workingDir: cwd, fsScopeTier: 'sandboxed' }),
      deps: {
        ...reviewContextPort(isolated, unrelated, { ...agent, current: shared.current }),
        resolveProvider: () => provider,
        keyFor: () => 'fixture',
        tools: [],
        registry: {
          has: () => false,
          list: () => [],
          dispatch: () => Promise.reject(Error('Unexpected tool')),
        },
        newAbortController: createAbortController,
        sleep: () => Promise.resolve(),
        reserveEffectTurnKey: () => 1,
        emit: (e) => events.push(e),
      },
    });
    let record: ReviewRecord | undefined;
    try {
      const start = actor.projection();
      const pending = await session.touchFile(touched, true);
      expect(pending?.deferred).toMatchObject([
        { path: 'components/account/AGENTS.md', queued: true },
      ]);
      expect(confirm).not.toHaveBeenCalled();
      expect(actor.projection()).toEqual(start);
      worker.start();
      await worker.sendMessage('Check the other component');
      expect(sent).toHaveLength(1);
      expect(sent[0]).not.toContain('Guidance of account');
      expect(events.at(-1)).toMatchObject({ type: 'session:turn_completed', stopReason: 'stop' });
      expect(confirm).not.toHaveBeenCalled();
      expect(actor.projection()).toEqual(start);
      actor.commitIdle(1);
      actor.prepareTurn();
      const offer = await session.offerDeferred();
      expect(offer.activated).toMatchObject([
        { kind: 'instructions', path: 'components/account/AGENTS.md' },
      ]);
      expect(confirm).toHaveBeenCalledOnce();
      expect(actor.projection()).toEqual(start);
      actor.commitIdle(2);
      const [body] = actor.projection();
      if (!body) throw Error('Missing approved source');
      record = instructionReviewRecord(
        {
          reader,
          objective: 'Check both components',
          current: shared.current,
          remaining: () => 4,
          resolve: () => false,
          supported: (fact) =>
            fact.sources.every(
              (item) =>
                (item.member === 'account' && item.version === body.sha256) ||
                (item.member === 'other' && item.version === 'v1'),
            ),
        },
        { ...shared, authorized, reader, targets: ['account'], audience: 'root' },
        [{ member: 'account', body }],
      );
      const guidance: ReviewGuidance = {
        ...shared,
        reader,
        record,
        targets: ['account'],
        audience: 'root',
        authorized,
      };
      const sibling = {
        id: 'other',
        kind: 'observation',
        text: events
          .filter((e) => e.type === 'agent:token')
          .map((e) => e.token)
          .join(''),
        sources: [{ member: 'other', version: 'v1' }],
      };
      expect(sibling.text).toBe('Independent check');
      expect(
        record.apply(reader, { base: 0, put: [sibling], resolved: [], next: 'Check account' }),
      ).toBe('applied');
      expect(record.view(unrelated)).toBeUndefined();
      const decision = {
        id: 'account',
        kind: 'observation',
        text: 'Account premise',
        sources: [{ member: 'account', version: body.sha256 }],
      };
      expect(
        record.apply(reader, { base: 1, put: [decision], resolved: [], next: 'Compare results' }),
      ).toBe('applied');
      // Empty selections still carry the private findings. A narrower
      // recipient, host opt-out or lost source must block that path too.
      for (const narrowed of [
        { instructions: () => false },
        { authorized: () => false },
        { active: { projection: () => [] } },
        { targets: ['other'] },
        { audience: 'review-worker' as const },
      ])
        expect(captureReviewContext({ ...guidance, ...narrowed }, []).state).toBe('held');
      const narrowedReceiver = { ...guidance, denied: true };
      expect(captureReviewContext(narrowedReceiver, []).state).toBe('held');
      narrowedReceiver.denied = false;
      const scoped = captureReviewContext(narrowedReceiver, []);
      if (scoped.state !== 'ready') throw Error(scoped.reason);
      narrowedReceiver.denied = true;
      expect(scoped.project(reader)).toBeUndefined();
      const copy = { ...guidance };
      const factsOnly = captureReviewContext(copy, []);
      if (factsOnly.state !== 'ready') throw Error(factsOnly.reason);
      expect(factsOnly.project(reader)?.sections.map(unwrapUntrusted).join(' ')).toContain(
        'Account premise',
      );
      copy.authorized = () => false;
      expect(factsOnly.project(reader)).toBeUndefined();
      copy.authorized = authorized;
      expect(factsOnly.project(reader)).toBeUndefined();
      const selection = { body, targets: guidance.targets, mandatory: true, requiredTools: [] };
      const view = captureReviewContext(guidance, [selection]);
      if (view.state !== 'ready') throw Error(view.reason);
      expect(view.project(reader)).toBeDefined();
      if (change === 'edit') {
        writeFileSync(
          join(cwd, body.path),
          'New rule. See https://example.org/new for an exception.',
        );
        // The original capture is immutable until a reload observes new bytes.
        expect(view.project(reader)).toBeDefined();
        await session.reload();
      } else {
        const ids = savedInstructionConsent(ledger.read(), body)?.withdrawableIds;
        if (!ids?.length) throw Error('Missing instruction approval');
        expect(session.withdraw(body, ids)).toBe(true);
      }
      expect(actor.projection()).toEqual([]);
      expect(view.project(reader)).toBeUndefined();
      expect(captureReviewContext(guidance, [selection]).state).toBe('held');

      expect(record.view(reader)).toMatchObject({
        revision: 3,
        facts: [sibling],
        outstanding: ['account'],
      });
      expect(record.apply(reader, { base: 3, put: [decision], resolved: [], next: 'Repeat' })).toBe(
        'unsupported',
      );
      const fresh = captureReviewContext(guidance, []);
      if (fresh.state !== 'ready') throw Error(fresh.reason);
      const projection = fresh.project(reader)?.sections.map(unwrapUntrusted).join(' ');
      expect(projection).toContain('Independent check');
      expect(projection).toContain('account');
      expect(projection).not.toContain('Account premise');
      expect(projection).not.toContain('Guidance of account');
      expect(projection).not.toContain('New rule.');
      expect(isolated.current()).toBe(true);
      const another = await session.touchFile(touched, true);
      expect(another?.activated).toEqual([]);
      if (change === 'edit') expect(another?.deferred).toMatchObject([{ queued: true }]);
      expect(view.project(reader)).toBeUndefined();
    } finally {
      worker.cancel();
      siblingRecord.close();
      record?.close();
    }
  },
);

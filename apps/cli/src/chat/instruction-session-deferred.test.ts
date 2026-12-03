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
import { InstructionLedger } from '../instructions/ledger.js';
import { instructionsOptionFor } from '../instructions/options.js';
import { settleSkillsScan } from '../skills/inventory.js';
import { scanSkills } from '../skills/scan.js';
import { ChatSkills } from '../skills/session.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { createInstructionSession, nestedDeferredNotice } from './instruction-session.js';
import { createChatRequestContext } from './request-context-port.js';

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

function approvedParentWithInclude(): string {
  const folder = join(cwd, 'components', 'billing');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'AGENTS.md'), 'Guidance of billing.\n@include guide.md\n');
  writeFileSync(join(folder, 'guide.md'), 'The billing guide.\n');
  const parent = readNestedInstruction(
    resolveWorkRoot(cwd, home),
    home,
    'components/billing/AGENTS.md',
    [],
  );
  if (parent === undefined) throw new Error('The fixture has no nested source.');
  expect(new InstructionLedger(home).approve([parent], 'sheet')).toBe('saved');
  return join(folder, 'index.ts');
}

async function open(answer: 'approve' | 'skip' = 'approve') {
  const confirm = vi.fn(() => Promise.resolve(answer));
  const context = createChatRequestContext(cwd, () => 0, home, 'UTC');
  const actor = new ChatSkills(
    'deferred-offers',
    { maxFileTokens: 4000, maxTokens: 8000 },
    500,
    context.frameSkill,
  );
  actor.bindStore({ load: () => [], commitIdle: vi.fn() });
  actor.setInventory(settleSkillsScan(scanSkills(resolveWorkRoot(cwd, home), home), new Set()));
  context.bindSkills(actor);
  const config = resolveConfig({});
  const session = createInstructionSession({
    cwd,
    home,
    now: () => 0,
    context,
    option: instructionsOptionFor(config.instructions, {}, confirm, config.skills),
    signal: new AbortController().signal,
    onFault: () => {
      throw new Error('The fixture context could not load.');
    },
  });
  await session.ready();
  actor.prepareTurn();
  return { session, actor, confirm };
}

describe('a nested instruction source that needs approval', () => {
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
      deferred: ['components/account/AGENTS.md'],
      activated: [],
      skipped: 1,
    });
  });

  it('is offered after the turn, asked as the turn would have, and active from the next turn', async () => {
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(nested('account'), true);
    session.setDeferNested(() => false);
    const activated = await session.offerDeferred();
    expect(confirm).toHaveBeenCalledOnce();
    expect(activated).toMatchObject([
      { kind: 'instructions', path: 'components/account/AGENTS.md' },
    ]);
    // The offer is spent: nothing is asked twice.
    expect(await session.offerDeferred()).toEqual([]);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('stays out when the person declines the offer, and is not asked about again this process', async () => {
    const { session, confirm } = await open('skip');
    session.setDeferNested(() => true);
    const file = nested('account');
    await session.touchFile(file, true);
    expect(await session.offerDeferred()).toEqual([]);
    expect(confirm).toHaveBeenCalledOnce();
    await session.touchFile(file, true);
    expect(await session.offerDeferred()).toEqual([]);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('is not offered when the turn was stopped', async () => {
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    await session.touchFile(nested('account'), true);
    session.dropDeferred();
    expect(await session.offerDeferred()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('keeps at most sixteen touched files for the offer', async () => {
    const { session, confirm } = await open('skip');
    session.setDeferNested(() => true);
    for (let index = 0; index < 20; index += 1)
      await session.touchFile(nested(`area-${String(index)}`), true);
    await session.offerDeferred();
    expect(confirm).toHaveBeenCalledTimes(16);
  });

  it('leaves out an include of an approved nested source that still needs approval, and offers it after the turn', async () => {
    const file = approvedParentWithInclude();
    const { session, confirm } = await open();
    session.setDeferNested(() => true);
    const touched = await session.touchFile(file, true);
    expect(confirm).not.toHaveBeenCalled();
    expect(touched).toMatchObject({
      activated: [{ kind: 'instructions', path: 'components/billing/AGENTS.md' }],
      deferred: ['components/billing/guide.md'],
    });
    session.setDeferNested(() => false);
    await session.offerDeferred();
    expect(confirm).toHaveBeenCalledOnce();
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

  it('says what it did not load in one sentence', () => {
    expect(nestedDeferredNotice('components/account/AGENTS.md')).toBe(
      'Not loaded: components/account/AGENTS.md needs your approval. It will be offered after this turn.',
    );
  });
});

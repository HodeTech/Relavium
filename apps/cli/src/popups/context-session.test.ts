import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionActiveContextItem } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInstructionSession } from '../chat/instruction-session.js';
import { createChatRequestContext } from '../chat/request-context-port.js';
import { resolveConfig } from '../config/resolve.js';
import { checkInstructions } from '../instructions/doctor.js';
import type { InstructionConsentDelegate } from '../instructions/loader.js';
import {
  InstructionLedger,
  sourceConsentKey,
  savedInstructionConsent,
} from '../instructions/ledger.js';
import { instructionsOptionFor } from '../instructions/options.js';
import type { ClipboardWriter } from '../render/clipboard.js';
import { ChatSkills } from '../skills/session.js';
import { createContextPort, skillWithdrawal } from './context-port.js';
import { contextList, CONTEXT_STEP } from './context-popup.js';
import { popupLegend } from './popup-reducer.js';
import { popupBody, popupFrameLines } from './frame-model.js';
import { popupGeometry } from './geometry.js';
import { reportRig, settleWork } from './report.test-support.js';

function contextKeys(rig: ReturnType<typeof reportRig>): string {
  const frame = rig.host.getSnapshot().frame;
  const geometry = popupGeometry({
    columns: 80,
    rows: 24,
    kind: 'standard',
    placement: 'overlay',
    rail: true,
    bodyRows: 24,
  });
  if (!frame || !geometry.fits) throw new Error('Missing context frame');
  const body = popupBody(rig.content(), { offset: 0, selected: 0 }, geometry);
  const painted = popupFrameLines(
    {
      title: frame.spec.title,
      origin: 'chat',
      steps: frame.spec.steps.map((step) => step.name),
      stepIndex: frame.stepIndex,
      legend: popupLegend(frame, geometry.bodyRows, geometry.innerWidth),
    },
    body,
    geometry,
  );
  return painted.at(-2)?.text ?? '';
}

function inspectAutomaticFile(rig: ReturnType<typeof reportRig>) {
  for (let step = 0; step < 8 && !rig.controls().includes('a'); step++) {
    rig.press('', { downArrow: true });
    rig.show();
    rig.clock.advance(600);
  }
  expect(contextKeys(rig)).toMatch(/Enter.*\[a\] approve.*\[t\] withdraw.*Esc close/u);
  rig.press('', { return: true });
  expect(contextKeys(rig)).toMatch(/\[a\] approve.*\[t\] withdraw.*Esc back/u);
}

const ORIGINAL = 'Read fixture version A.\nKeep the example small.\nUse the regular test setup.\n';
const UPDATED = ORIGINAL.replace('version A', 'version B');
const now = () => Date.UTC(2026, 10, 30);

describe('/context over the session’s real instruction and consent state', () => {
  let temporary: string;
  let cwd: string;
  let home: string;
  let file: string;

  beforeEach(() => {
    temporary = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-context-report-')));
    cwd = join(temporary, 'project');
    home = join(temporary, 'users', 'operator');
    file = join(cwd, 'AGENTS.md');
    mkdirSync(cwd);
    mkdirSync(home, { recursive: true });
    writeFileSync(file, ORIGINAL);
  });
  afterEach(() => rmSync(temporary, { recursive: true, force: true }));

  function start(
    rig: ReturnType<typeof reportRig>,
    confirm: InstructionConsentDelegate,
    skills = false,
  ) {
    const context = createChatRequestContext(cwd, now, home, 'UTC');
    const config = resolveConfig({});
    const actor = skills
      ? new ChatSkills('skills-fixture', config.instructions, 0, context.frameSkill)
      : undefined;
    if (actor !== undefined) {
      let rows: readonly SessionActiveContextItem[] = [];
      actor.bindStore({
        load: () => rows,
        commitIdle: ({ next }) => {
          rows = next;
        },
      });
      context.bindSkills(actor);
    }
    const session = createInstructionSession({
      cwd,
      home,
      now,
      option: instructionsOptionFor(
        config.instructions,
        {},
        confirm,
        skills ? config.skills : undefined,
      ),
      context,
      signal: new AbortController().signal,
      onFault: () => {
        throw new Error('Test instruction session failed');
      },
    });
    const publish = vi.fn();
    const port = createContextPort(session, publish);
    if (port === undefined) throw new Error('Missing context port');
    const clipboard = vi.fn<ClipboardWriter>((text) => ({
      kind: 'written',
      characters: text.length,
    }));
    return {
      session,
      actor,
      port,
      publish,
      clipboard,
      open: async () => {
        expect(rig.open({ context: port, clipboard }, { kind: 'context' }).opened).toBe(true);
        await vi.waitFor(() => expect(rig.content().kind).not.toBe('loading'));
        rig.show();
        rig.clock.advance(600);
      },
    };
  }

  it('opens notes, skill coverage and undo from a compact report without enabling consent actions', async () => {
    unlinkSync(file);
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    const context = {
      ...app.port,
      read: async () => ({
        ...(await app.port.read()),
        environment: undefined,
        notes: {
          project: 3,
          global: 2,
          inbox: 4,
          tokens: 157,
          stale: 1,
          omitted: 2,
          form: 'full' as const,
        },
        skills: {
          catalog: 5,
          active: 2,
          activeRules: 1,
          tokens: 450,
          shortened: 1,
          omitted: 0,
          activeOmitted: new Set(['private-name']),
          invalid: 1,
          limited: true,
        },
        undo: {
          status: 'on',
          available: true,
          files: 3,
          turns: 2,
          bytes: 4321,
          maxSessionMb: 80,
          maxStoreMb: 320,
          retentionDays: 30,
          indexFull: false,
          cleanupIncomplete: true,
        },
      }),
    };
    rig.open({ context, clipboard: app.clipboard }, { kind: 'context' });
    await vi.waitFor(() => expect(rig.words()).toContain('Notes'));
    expect(rig.words()).not.toContain('Copies kept');
    expect(rig.words()).toContain('cleanup pending');
    for (const [i, label] of ['3 project', '1 active rule', '4,321 saved bytes'].entries()) {
      rig.show();
      rig.clock.advance(650);
      if (i > 0) {
        rig.press('', { downArrow: true });
        rig.show();
        rig.clock.advance(650);
      }
      rig.press('', { return: true });
      expect(rig.step()).toBe(CONTEXT_STEP.detail);
      expect(rig.words()).toContain(label);
      expect(rig.controls()).toEqual(['c']);
      rig.press('', { escape: true });
    }
    rig.show();
    rig.clock.advance(650);
    rig.press('c');
    await settleWork();
    const copy = app.clipboard.mock.lastCall?.[0];
    expect(copy).toContain('157');
    expect(copy).toContain('1 invalid');
    expect(copy).not.toContain('private-name');
    expect(copy).toContain('4,321 saved bytes');
  });

  it('checks the log afresh for both instructions and managed guidance without reloading either', async () => {
    const folder = join(cwd, '.agents', 'skills', 'release');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'SKILL.md'),
      '---\nname: release\ndescription: Review the release.\n---\nCheck fixtures.',
    );
    const rig = reportRig();
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const app = start(rig, ask, true);
    await app.session.ready();
    const log = join(home, '.relavium', 'instruction-consent.ndjson');
    const saved = readFileSync(log);
    writeFileSync(log, 'incomplete\n');
    await app.open();
    const warning = 'Saved approvals could not be checked.';
    expect(rig.words()).toContain(warning);
    expect(rig.controls()).not.toContain('t');
    rig.press('', { return: true });
    expect(rig.words()).toContain(warning);
    expect(rig.words()).toContain('Model-bound text');
    rig.press('', { escape: true });
    rig.show();
    rig.clock.advance(600);
    rig.press('', { downArrow: true });
    rig.show();
    rig.clock.advance(600);
    rig.press('', { return: true });
    expect(rig.words()).toContain('release/SKILL.md');
    expect(rig.words()).toContain(warning);
    expect(rig.controls()).not.toContain('t');
    rig.press('', { escape: true });
    rig.press('', { escape: true });
    writeFileSync(log, saved);
    await app.open();
    expect(rig.words()).not.toContain(warning);
    expect(rig.controls()).toContain('t');
    expect(ask).toHaveBeenCalledOnce();
  });

  it.each(['full', 'unavailable'] as const)(
    'reports the log status (%s) after a manual approval',
    async (failure) => {
      const rig = reportRig();
      const app = start(rig, () => Promise.resolve('approve'));
      await app.session.ready();
      writeFileSync(file, UPDATED);
      await app.session.reload();
      vi.spyOn(app.port, 'approve').mockResolvedValueOnce(failure);
      await app.open();
      rig.press('a');
      await vi.waitFor(() =>
        expect(rig.host.getSnapshot().notice).toContain(
          failure === 'full' ? 'log is full' : 'Approval unconfirmed',
        ),
      );
      expect(app.publish).not.toHaveBeenCalled();
    },
  );

  it.each([
    [true, 'skipped · parent instructions not sent'],
    [false, 'skipped · no room in the budget'],
  ] as const)(
    'explains which condition skipped a loaded instruction (parent skipped %s)',
    async (parentSkipped, expected) => {
      const app = start(reportRig(), () => Promise.resolve('approve'));
      const reading = await app.port.read();
      const source = reading.rows[0];
      if (!source || source.entry.status !== 'loaded')
        throw new Error('Expected instruction source');
      const content = contextList({
        ...reading,
        rows: [
          { ...source, omitted: true, ...(parentSkipped ? { parentSkipped: true as const } : {}) },
        ],
      });
      expect(content.kind === 'list' && content.rows.find((row) => row.id === '0')?.detail).toBe(
        expected,
      );
    },
  );

  it('keeps the changed-file status at the right edge ahead of the token estimate', async () => {
    const app = start(reportRig(), () => Promise.resolve('approve'));
    const reading = await app.port.read();
    const source = reading.rows[0];
    if (!source || source.entry.status !== 'loaded') throw new Error('Expected instruction source');
    const entry = {
      ...source.entry,
      source: { ...source.entry.source, path: 'app/experiments/services/api/AGENTS.md' },
    };
    const content = contextList({
      ...reading,
      rows: [{ ...source, entry, changed: true, modelTokens: 1000 }],
    });
    const geometry = popupGeometry({
      columns: 80,
      rows: 24,
      kind: 'standard',
      placement: 'overlay',
      rail: true,
      bodyRows: 24,
    });
    if (!geometry.fits) throw new Error('Missing popup geometry');
    const rendered = popupBody(content, { offset: 0, selected: 1 }, geometry);
    expect(
      rendered.lines.some(
        (row) => row.text.includes('AGENTS.md') && row.text.endsWith('changed on disk'),
      ),
    ).toBe(true);
  });

  it('shows held state and a numbered diff, and copies only report data', async () => {
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    await app.session.ready();
    writeFileSync(file, UPDATED);
    await app.open();
    const list = rig.content();
    if (list.kind !== 'list') throw new Error('Expected instructions');
    expect(list.rows.find((row) => row.id === '0')).toMatchObject({
      detail: 'approved',
      tag: 'changed on disk',
    });
    rig.press('', { return: true });
    expect(rig.words()).toContain('Disk text since approval');
    expect(rig.words().split('Model-bound text')[1]).toContain('Read fixture version A.');
    expect(rig.words().split('Model-bound text')[1]).not.toContain('Read fixture version B.');
    rig.press('', { escape: true });
    rig.show();
    rig.clock.advance(600);
    rig.press('r');
    await vi.waitFor(() => expect(rig.words()).toContain('auto-accepted +1 −1'));
    expect(app.publish).toHaveBeenCalledTimes(1);
    rig.show();
    rig.clock.advance(600);
    rig.press('c');
    await settleWork();
    expect(app.clipboard).toHaveBeenCalledOnce();
    const copied = String(app.clipboard.mock.lastCall?.[0] ?? '');
    expect(copied).toContain('AGENTS.md');
    expect(copied).not.toContain('fixture version');
    rig.clock.advance(600);
    rig.press('', { return: true });
    expect(rig.step()).toBe(CONTEXT_STEP.detail);
    expect(rig.words()).toContain('1  - Read fixture version A.');
    expect(rig.words()).toContain('1  + Read fixture version B.');
    expect(rig.words()).toContain('Model-bound text\nRead fixture version B.');
    expect(rig.words().split('Model-bound text')[1]).toContain('Use the regular test setup.');
  });

  it('shows which environment fields the provider receives even with no instruction files', async () => {
    unlinkSync(file);
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    await app.open();
    expect(rig.words()).toContain('Instructions · none found');
    expect(rig.words()).toContain('Environment');
    rig.press('', { return: true });
    expect(rig.step()).toBe(CONTEXT_STEP.detail);
    expect(rig.words()).toContain(
      'These host facts travel with the request to your model provider.',
    );
    expect(rig.words()).toContain('workspace: project');
    expect(rig.words()).toContain('directory: .');
    expect(rig.words()).not.toContain(temporary);
    rig.press('', { escape: true });
    rig.show();
    rig.clock.advance(600);
    rig.press('c');
    await settleWork();
    expect(app.clipboard.mock.lastCall?.[0]).toContain('Environment');
    expect(app.clipboard.mock.lastCall?.[0]).not.toContain('workspace: project');
  });

  it('refreshes the displayed work root when the user explicitly reloads', async () => {
    unlinkSync(file);
    const parent = cwd;
    cwd = join(parent, 'nested');
    mkdirSync(cwd);
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    await app.open();
    rig.press('', { return: true });
    expect(rig.words()).toContain('workspace: nested\ndirectory: .');
    rig.press('', { escape: true });
    mkdirSync(join(parent, '.git'));
    rig.show();
    rig.clock.advance(600);
    rig.press('r');
    await vi.waitFor(() =>
      expect(app.session.environmentBody).toContain('workspace: project\ndirectory: nested'),
    );
    await vi.waitFor(() => expect(rig.words()).toContain('Environment'));
    rig.show();
    rig.clock.advance(600);
    rig.press('', { return: true });
    expect(rig.words()).toContain('workspace: project\ndirectory: nested');
  });

  it('reports the bytes-derived estimate when a file is cut well below its reservation', async () => {
    writeFileSync(file, 'Read this.\n' + 'x'.repeat(20_000));
    const rig = reportRig();
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const app = start(rig, ask);
    await app.open();
    expect(ask.mock.lastCall?.[0].questions[0]?.tokensRead).toBe(3);
    const facts = app.session.facts();
    expect(facts.instructions).toMatchObject({ sources: 1, truncated: 1, skipped: 0 });
    expect(facts.instructions.tokens).toBeLessThan(40);
    expect(facts.instructions.tokens).toBeLessThan(facts.totalTokens);
    expect(rig.words()).toContain(`${String(facts.instructions.tokens)} / 8,000`);
    rig.press('', { return: true });
    expect(rig.words()).toContain('Model-bound text\nRead this.');
    expect(rig.words()).not.toContain('x'.repeat(120));
  });

  it('uses the bound model window in the consent sheet estimate', async () => {
    writeFileSync(file, 'Read fixture text and use ordinary words.\n'.repeat(210));
    const rig = reportRig();
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const app = start(rig, ask);
    app.session.bindWindow(4_096);
    await app.open();
    expect(ask.mock.lastCall?.[0].questions[0]?.tokensRead).toBe(0);
    expect(app.session.facts().instructions).toMatchObject({
      sources: 0,
      tokens: 0,
      truncated: 1,
      skipped: 0,
    });
  });

  it('withdraws only after the measured second step has settled and drops the next projection', async () => {
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    await app.open();
    rig.press('', { return: true });
    expect(rig.step()).toBe(CONTEXT_STEP.detail);
    rig.show();
    rig.clock.advance(2_100);
    rig.press('t');
    expect(rig.step()).toBe(CONTEXT_STEP.withdraw);
    rig.press('', { return: true });
    expect(app.session.facts().instructions.sources).toBe(1);
    // An early Enter disarms the confirmation line, as in /permissions.
    expect(rig.step()).toBe(CONTEXT_STEP.list);
    rig.show();
    rig.clock.advance(2_100);
    rig.press('t');
    expect(rig.step()).toBe(CONTEXT_STEP.withdraw);
    rig.show();
    rig.clock.advance(900);
    rig.press('', { return: true });
    await vi.waitFor(() => expect(rig.words()).toContain('withdrawn from this chat'));
    expect(app.session.facts().instructions).toMatchObject({
      sources: 0,
      skipped: 1,
      consent: 'declined',
    });
    expect(
      checkInstructions({
        cwd,
        home,
        config: resolveConfig({}).instructions,
        session: app.session,
      }).find(({ id }) => id === 'instructions-sources'),
    ).toMatchObject({
      status: 'warn',
      detail: '1 found, 0 loaded, 1 skipped (AGENTS.md · approval withdrawn)',
    });
    expect(app.publish).toHaveBeenCalledTimes(1);
  });

  it.each(['AGENTS.md', 'guide.md'])(
    'reviews an automatically accepted nested %s only against the active version',
    async (name) => {
      const folder = join(cwd, 'components', 'nested');
      const target = join(folder, 'index.ts');
      const rig = reportRig();
      mkdirSync(folder, { recursive: true });
      const write = (text: string) => {
        const body = text.replace('fixture', 'fixture ' + 'Named examples. '.repeat(48));
        writeFileSync(
          join(folder, 'AGENTS.md'),
          (name === 'AGENTS.md' ? body : 'Read local rules.\n') + '@include guide.md\n',
        );
        writeFileSync(
          join(folder, 'guide.md'),
          name === 'guide.md' ? body : 'Local conventions.\n',
        );
      };
      const prepare = async (host = reportRig()) => {
        const app = start(host, () => Promise.resolve('approve'), true);
        await app.session.ready();
        if (!app.actor) throw new Error('Missing nested guidance actor');
        app.actor.prepareTurn();
        await app.session.touchFile(target, true);
        app.actor.commitIdle(0);
        return app;
      };
      write(ORIGINAL);
      await prepare();
      write(UPDATED);
      const app = await prepare(rig);
      const read = async () =>
        (await app.port.read()).managed?.find((row) => row.source.path.endsWith('/' + name));
      const row = await read();
      expect(row).toMatchObject({
        status: 'active',
        automatic: { mayApprove: true, diff: { kind: 'known', changed: 1 } },
      });
      const source = row?.automatic?.entry.source;
      if (source?.kind !== 'source') throw new Error('Missing nested source');
      await app.open();
      inspectAutomaticFile(rig);
      expect(contextKeys(rig)).toContain('scroll');
      rig.show();
      rig.clock.advance(900);
      rig.press('a');
      await vi.waitFor(() =>
        expect(rig.host.getSnapshot().frame?.spec.title).toBe('Approve instructions'),
      );
      expect(rig.words()).toContain(name);
      rig.press('', { escape: true });
      await settleWork();
      const approve = () =>
        app.port.approve(source, () => Promise.resolve('approve'), new AbortController().signal);
      write(ORIGINAL);
      expect(await approve()).toBe('stale');
      write(UPDATED);
      expect(await approve()).toBe('saved');
      expect((await read())?.automatic?.mayApprove).toBe(false);
    },
  );

  it.each(['manifest', 'include'] as const)(
    'retains the exact automatic %s decision before and after activation',
    async (kind) => {
      const folder = join(cwd, '.agents', 'skills', 'release');
      mkdirSync(folder, { recursive: true });
      const manifest = join(folder, 'SKILL.md');
      const child = join(folder, 'guide.md');
      const header = '---\nname: release\ndescription: Review the release.\n---\n';
      const write = (body: string) => {
        writeFileSync(
          manifest,
          header + (kind === 'manifest' ? body : 'Use the guide.\n') + '@include guide.md\n',
        );
        writeFileSync(child, kind === 'include' ? body : 'Read the examples.\n');
      };
      write(ORIGINAL);
      const confirm = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
      const rig = reportRig();
      const app = start(rig, confirm, true);
      await app.session.ready();
      write(UPDATED);
      writeFileSync(join(cwd, 'AGENTS.local.md'), 'New local guidance.\n');
      confirm.mockResolvedValueOnce('skip');
      await app.session.reload();
      expect(confirm.mock.lastCall?.[0].available?.autoAccepted).toBe(1);
      const name = kind === 'manifest' ? 'SKILL.md' : 'guide.md';
      const managed = async () =>
        (await app.port.read()).managed?.find((item) => item.source.path.endsWith(name));
      expect(await managed()).toMatchObject({
        status: 'on request',
        automatic: { mayApprove: true, diff: { kind: 'known', changed: 1 } },
      });
      const unrelated = (await app.port.read()).rows.find(
        (row) => row.entry.source.path === 'AGENTS.md',
      );
      if (unrelated?.entry.source.kind !== 'source' || !unrelated.withdrawalIds)
        throw new Error('Missing unrelated file');
      expect(app.port.withdraw(unrelated.entry.source, unrelated.withdrawalIds)).toBe(true);
      if (!app.actor) throw new Error('Missing skill actor');
      app.actor.prepareTurn();
      expect(app.actor.stageSkill('release', true)).toBe('active');
      app.actor.commitIdle(0);
      const active = await managed();
      expect(active).toMatchObject({
        status: 'active',
        automatic: { mayApprove: true, diff: { kind: 'known', changed: 1 } },
      });
      await app.open();
      expect(rig.words()).toContain('auto-accepted');
      inspectAutomaticFile(rig);
      expect(rig.words()).toContain(name);
      expect(rig.words()).toContain('Drift +1 −1');
      expect(rig.words()).toContain('Read fixture version B.');
      rig.show();
      rig.clock.advance(600);
      rig.press('c');
      await settleWork();
      const copy = app.clipboard.mock.lastCall?.[0];
      expect(copy).toContain(name);
      expect(copy).not.toContain('Read fixture version');
      rig.show();
      rig.clock.advance(900);
      rig.press('a');
      await vi.waitFor(() => expect(rig.host.getSnapshot().frame?.spec.id).toBe('context-approve'));
      expect(rig.words()).toContain(name);
      rig.press('', { escape: true });
      await settleWork();
      const source = active?.automatic?.entry.source;
      if (source?.kind !== 'source') throw new Error('Missing review source');
      const signal = new AbortController().signal;
      write(ORIGINAL);
      expect(await app.port.approve(source, confirm, signal)).toBe('stale');
      expect((await managed())?.automatic?.mayApprove).not.toBe(true);
      write(UPDATED);
      expect(
        await app.port.approve(
          source,
          () => {
            write(ORIGINAL);
            return Promise.resolve('approve');
          },
          signal,
        ),
      ).toBe('stale');
      write(UPDATED);
      expect(await app.port.approve(source, confirm, signal)).toBe('saved');
      expect(await managed()).toMatchObject({
        automatic: { mayApprove: false, exact: { sha256: source.sha256 } },
      });
    },
  );

  it('retains the automatic acceptance of an include through withdrawal and offers approval of its current text', async () => {
    writeFileSync(file, '@include guide.md\n@include second.md\n');
    const child = join(cwd, 'guide.md');
    writeFileSync(child, ORIGINAL);
    writeFileSync(join(cwd, 'second.md'), 'More advice.\n');
    const confirm = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const rig = reportRig();
    const app = start(rig, confirm, true);
    await app.session.ready();
    writeFileSync(child, UPDATED);
    writeFileSync(join(cwd, 'AGENTS.local.md'), 'New local advice.\n');
    confirm.mockResolvedValueOnce('skip');
    await app.session.reload();
    expect(confirm.mock.lastCall?.[0].available).toEqual({
      owned: 0,
      approved: 2,
      autoAccepted: 1,
    });
    const report = await app.port.read();
    const row = report.rows.find((item) => item.entry.source.path === 'guide.md');
    expect(row).toMatchObject({
      entry: { status: 'loaded', verdict: { kind: 'auto_accepted' } },
      mayApprove: true,
      diff: { kind: 'known', changed: 1 },
    });
    const other = report.rows.find((item) => item.entry.source.path === 'second.md');
    if (other?.entry.source.kind !== 'source' || !other.withdrawalIds)
      throw new Error('Missing second include');
    expect(app.port.withdraw(other.entry.source, other.withdrawalIds)).toBe(true);
    const after = (await app.port.read()).rows.find(
      (item) => item.entry.source.path === 'guide.md',
    );
    expect(after).toMatchObject({
      entry: { status: 'loaded', verdict: { kind: 'auto_accepted' } },
      mayApprove: true,
      diff: { kind: 'known', changed: 1 },
    });
    await app.open();
    expect(rig.words()).toContain('auto-accepted');
    if (after?.entry.source.kind !== 'source') throw new Error('Missing automatic include');
    expect(await app.port.approve(after.entry.source, confirm, new AbortController().signal)).toBe(
      'saved',
    );
    const current = (await app.port.read()).rows.find(
      (item) => item.entry.source.path === 'guide.md',
    );
    expect(current?.exact?.sha256).toBe(after.entry.source.sha256);
    expect(current?.mayApprove).toBe(false);
  });

  it.each(['B', 'C'])(
    'compares held version B with the current approval from a second chat (%s)',
    async (version) => {
      const approve = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
      const rig = reportRig();
      const app = start(rig, approve);
      await app.session.ready();
      writeFileSync(file, UPDATED);
      await app.session.reload();
      const first = (await app.port.read()).rows[0];
      expect(first?.diff).toMatchObject({ kind: 'known', changed: 1 });
      writeFileSync(file, ORIGINAL.replace('version A', 'version ' + version));
      const other = start(reportRig(), approve);
      const source = (await other.port.read()).rows[0]?.entry.source;
      if (source?.kind !== 'source') throw new Error('Missing second source');
      expect(await other.port.approve(source, approve, new AbortController().signal)).toBe('saved');
      writeFileSync(file, UPDATED);
      const row = (await app.port.read()).rows[0];
      expect(row?.baseline?.sha256).toBe(source.sha256);
      if (version === 'B') {
        expect(row?.exact?.id).toBe(row?.baseline?.id);
        expect(row?.diff).toBeUndefined();
        await app.open();
        rig.press('', { return: true });
        expect(rig.words()).not.toMatch(
          /Loaded text since approval|Drift |unavailable for comparison/u,
        );
        return;
      }
      const expected = {
        kind: 'known',
        changed: 1,
        previousLines: [
          'Read fixture version C.',
          'Keep the example small.',
          'Use the regular test setup.',
        ],
      };
      expect(row?.diff).toMatchObject(expected);
      const held = row?.entry.source;
      if (held?.kind !== 'source') throw new Error('Missing held source');
      const inspect = vi.fn<InstructionConsentDelegate>().mockResolvedValue('skip');
      await app.port.approve(held, inspect, new AbortController().signal);
      expect(inspect.mock.calls[0]?.[0].questions[0]?.verdict.diff).toMatchObject(expected);
    },
  );

  it.each(['unchanged', 'other version', 'unreadable'])(
    'separates a withdrawal in this chat from a later %s approval record',
    async (mode) => {
      const rig = reportRig();
      const confirm = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
      const app = start(rig, confirm);
      const initial = (await app.port.read()).rows[0];
      if (initial?.entry.source.kind !== 'source' || !initial.withdrawalIds)
        throw new Error('Expected a grant');
      expect(app.port.withdraw(initial.entry.source, initial.withdrawalIds)).toBe(true);
      if (mode === 'other version') writeFileSync(file, UPDATED);
      if (mode === 'unreadable')
        writeFileSync(join(home, '.relavium', 'instruction-consent.ndjson'), 'incomplete');
      else await start(reportRig(), confirm).session.ready();
      await app.open();
      expect(app.session.facts().instructions.sources).toBe(0);
      const current = (await app.port.read()).rows[0];
      expect(current?.entry).toMatchObject({ status: 'skipped', reason: 'revoked' });
      expect(rig.words()).not.toContain('asks next time');
      expect(rig.words()).toContain('withdrawn from this chat');
      if (mode === 'unchanged') expect(rig.words()).toContain('approved again');
      else expect(rig.words()).not.toContain('approved again');
      if (mode === 'unreadable') expect(rig.controls()).not.toContain('t');
      else expect(rig.controls()).toContain('t');
    },
  );

  it('keeps a replacement approval if another chat changes it after the review opens', async () => {
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    await app.open();
    const source = (await app.port.read()).rows[0]?.entry.source;
    if (source?.kind !== 'source') throw new Error('Missing source');
    rig.press('t');
    expect(rig.step()).toBe(CONTEXT_STEP.withdraw);
    rig.show();
    const other = new InstructionLedger(home, now);
    expect(other.withdraw(sourceConsentKey(source))).toBe('withdrawn');
    expect(other.approve([source], 'sheet')).toBe('saved');
    const ids = savedInstructionConsent(other.read(), source)?.withdrawableIds;
    rig.clock.advance(2100);
    rig.press('', { return: true });
    await settleWork();
    expect(savedInstructionConsent(other.read(), source)?.withdrawableIds).toEqual(ids);
    expect(app.publish).not.toHaveBeenCalled();
  });

  it('withdraws the exact live skill in both the active context and future uses', async () => {
    unlinkSync(file);
    const folder = join(cwd, '.agents', 'skills', 'release');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'SKILL.md'),
      '---\nname: release\ndescription: Review the release.\n---\nUse the prepared fixtures.',
    );
    const app = start(reportRig(), () => Promise.resolve('approve'), true);
    await app.session.ready();
    if (!app.actor) throw new Error('Missing skill actor');
    app.actor.prepareTurn();
    expect(app.actor.stageSkill('release', true)).toBe('active');
    app.actor.commitIdle(0);
    const entry = app.actor.inventory?.skills[0];
    if (!entry) throw new Error('Missing release');
    const offer = skillWithdrawal(app.session, entry, app.publish);
    expect(offer?.source.path).toContain('release/SKILL.md');
    expect(offer?.withdraw()).toBe(true);
    expect(app.actor.claimChanged()).toEqual([]);
    expect(app.session.activeSources()).toEqual([]);
    expect((await app.port.read()).managed).toMatchObject([
      { status: 'not approved', mayWithdraw: false },
    ]);
    expect(skillWithdrawal(app.session, entry)).toBeUndefined();
    const next = start(reportRig(), () => Promise.resolve('skip'), true);
    await next.session.ready();
    expect(next.actor?.stageSkill('release', true)).not.toBe('active');
  });

  it.each([false, true])(
    'shows a saved skill approval separately after local withdrawal (changed %s)',
    async (changed) => {
      unlinkSync(file);
      const folder = join(cwd, '.agents', 'skills', 'release');
      mkdirSync(folder, { recursive: true });
      const manifest = join(folder, 'SKILL.md');
      const text =
        '---\nname: release\ndescription: Review the release.\n---\nUse the prepared fixtures.';
      writeFileSync(manifest, text);
      const rig = reportRig();
      const app = start(rig, () => Promise.resolve('approve'), true);
      await app.session.ready();
      const entry = app.actor?.inventory?.skills[0];
      if (!entry) throw new Error('Missing skill');
      expect(skillWithdrawal(app.session, entry, app.publish)?.withdraw()).toBe(true);
      if (changed) writeFileSync(manifest, text + ' More.');
      await start(reportRig(), () => Promise.resolve('approve'), true).session.ready();
      await app.open();
      expect(app.session.activeSources()).toEqual([]);
      expect(rig.words()).toContain('not approved in this chat');
      expect(rig.words().includes('exact approval saved')).toBe(!changed);
      expect(rig.controls()).toContain('t');
      rig.press('c');
      await settleWork();
      expect(app.clipboard.mock.lastCall?.[0]?.includes('exact approval saved')).toBe(!changed);
    },
  );

  it('reports a confirmed withdrawal even if saving the active context fails', async () => {
    unlinkSync(file);
    const folder = join(cwd, '.agents', 'skills', 'release');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'SKILL.md'),
      '---\nname: release\ndescription: Review the release.\n---\nUse the fixtures.',
    );
    const app = start(reportRig(), () => Promise.resolve('approve'), true);
    await app.session.ready();
    if (!app.actor) throw new Error('Missing skill actor');
    app.actor.prepareTurn();
    expect(app.actor.stageSkill('release', true)).toBe('active');
    app.actor.commitIdle(0);
    const entry = app.actor.inventory?.skills[0];
    if (!entry) throw new Error('Missing release');
    app.actor.bindStore({
      load: () => [],
      commitIdle: () => {
        throw new Error('Fixture store unavailable');
      },
    });
    const offer = skillWithdrawal(app.session, entry, app.publish);
    expect(offer?.withdraw()).toBe('refresh_failed');
    expect(app.session.activeSources()).toEqual([]);
    expect(new InstructionLedger(home).read()).toMatchObject({
      kind: 'ready',
      state: { withdrawableCount: 0 },
    });
    expect(app.publish).not.toHaveBeenCalled();
  });

  it('lets the user withdraw an active skill after its file is removed and copies only its status', async () => {
    unlinkSync(file);
    const folder = join(cwd, '.agents', 'skills', 'release');
    mkdirSync(folder, { recursive: true });
    const manifest = join(folder, 'SKILL.md');
    const privateText = 'Use the prepared sign-off fixtures.';
    writeFileSync(
      manifest,
      '---\nname: release\ndescription: Review the release.\n---\n' + privateText,
    );
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'), true);
    await app.session.ready();
    if (app.actor === undefined) throw new Error('Missing skill actor');
    app.actor.prepareTurn();
    expect(app.actor.stageSkill('release', true)).toBe('active');
    app.actor.commitIdle(0);
    unlinkSync(manifest);
    await app.open();
    const list = rig.content();
    if (list.kind !== 'list') throw new Error('Expected skill');
    expect(list.rows.find((row) => row.id === 'managed-0')?.tag).toBe('changed on disk');
    const managing = (await app.port.read()).managed;
    expect(managing).toMatchObject([{ status: 'active', changed: true, mayWithdraw: true }]);
    expect(managing?.[0]?.tokens).toBeGreaterThan(0);
    rig.press('c');
    await settleWork();
    expect(app.clipboard.mock.lastCall?.[0]).toContain('.agents/skills/release/SKILL.md');
    expect(app.clipboard.mock.lastCall?.[0]).not.toContain(privateText);
    rig.clock.advance(900);
    rig.press('t');
    expect(rig.step()).toBe(CONTEXT_STEP.withdraw);
    rig.show();
    rig.clock.advance(900);
    rig.press('', { return: true });
    await vi.waitFor(() => expect(rig.words()).toContain('not approved'));
    expect(app.session.activeSources()).toEqual([]);
    expect((await app.port.read()).managed).toMatchObject([
      { status: 'not approved', mayWithdraw: false },
    ]);
  });

  it('releases the report before requesting changed text consent and refreshes the held projection on skip', async () => {
    const rig = reportRig();
    const confirm = vi
      .fn<InstructionConsentDelegate>()
      .mockResolvedValueOnce('approve')
      .mockImplementationOnce(() => {
        expect(rig.host.getSnapshot().open).toBe(false);
        return Promise.resolve('skip');
      });
    const app = start(rig, confirm);
    await app.open();
    writeFileSync(file, ORIGINAL + 'New notes at https://example.org/guide.\n');
    rig.press('r');
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(app.session.facts().instructions.sources).toBe(0));
    expect(
      checkInstructions({
        cwd,
        home,
        config: resolveConfig({}).instructions,
        session: app.session,
      }).find(({ id }) => id === 'instructions-sources'),
    ).toMatchObject({
      status: 'warn',
      detail: '1 found, 0 loaded, 1 skipped (AGENTS.md · by choice)',
    });
    expect(rig.host.getSnapshot().open).toBe(false);
  });

  it('keeps the report open and saves approval only after the measured child flow', async () => {
    const rig = reportRig();
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const app = start(rig, ask);
    await app.session.ready();
    writeFileSync(file, UPDATED);
    await app.session.reload();
    await app.open();
    expect(rig.controls()).toContain('a');
    rig.press('a');
    await vi.waitFor(() => expect(rig.host.getSnapshot().frame?.spec.id).toBe('context-approve'));
    expect(rig.host.getSnapshot().depth).toBe(2);
    expect(rig.words()).toContain('File AGENTS.md');
    rig.press('', { return: true });
    expect(rig.step()).toBe(0);
    rig.press('', { escape: true });
    await settleWork();
    expect(rig.host.getSnapshot().frame?.spec.id).toBe('context');
    expect(app.publish).not.toHaveBeenCalled();

    rig.show();
    rig.clock.advance(2_100);
    rig.press('a');
    await vi.waitFor(() => expect(rig.host.getSnapshot().frame?.spec.id).toBe('context-approve'));
    const steps = rig.host.getSnapshot().frame?.spec.steps.length ?? 0;
    expect(steps).toBeGreaterThan(1);
    for (let index = 0; index < steps - 1; index += 1) {
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
      expect(rig.step()).toBe(index + 1);
    }
    expect(rig.words()).toContain('exact file and target');
    rig.show();
    rig.clock.advance(2_100);
    rig.press('y', { ctrl: true });
    await vi.waitFor(() => expect(rig.words()).toContain('approved'));
    expect(rig.host.getSnapshot().frame?.spec.id).toBe('context');
    expect(ask).toHaveBeenCalledOnce();
    expect(app.publish).toHaveBeenCalledOnce();
  });

  it('offers reload after a failed initial report read', async () => {
    const rig = reportRig();
    const app = start(rig, () => Promise.resolve('approve'));
    const read = vi.fn(app.port.read).mockRejectedValueOnce(new Error('Fixture read failed'));
    expect(rig.open({ context: { ...app.port, read } }, { kind: 'context' }).opened).toBe(true);
    await vi.waitFor(() => expect(rig.words()).toContain('could not be read'));
    rig.show();
    rig.clock.advance(900);
    expect(rig.controls()).toEqual(['r']);
    rig.press('r');
    await vi.waitFor(() => expect(rig.words()).toContain('approved'));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    'names a no-project directory in the report (global=%s)',
    async (global) => {
      const rig = reportRig();
      cwd = home;
      if (global) {
        const store = join(home, '.relavium');
        mkdirSync(store, { mode: 0o700 });
        writeFileSync(join(store, 'AGENTS.md'), 'Global fixture instructions.\n');
      }
      const app = start(rig, () => Promise.resolve('skip'));
      await app.open();
      expect(rig.words()).toContain('not a project folder');
      expect(rig.words()).toContain(global ? '1 loaded' : 'none found');
    },
  );
});

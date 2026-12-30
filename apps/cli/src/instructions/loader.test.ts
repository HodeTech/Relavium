import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { unwrapUntrusted } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reviewSources } from '../chat/review-method.js';
import { createInstructionSession } from '../chat/instruction-session.js';
import { createChatRequestContext } from '../chat/request-context-port.js';
import { resolveConfig } from '../config/resolve.js';
import { deferred } from '../popups/models.test-support.js';

import { settledSkill } from '../skills/inventory.js';
import { scanSkills } from '../skills/scan.js';
import {
  InstructionLoader,
  measureInstructions,
  type InstructionConsentDelegate,
  type InstructionConsentRequest,
} from './loader.js';
import { instructionsOptionFor } from './options.js';
import { createInstructionWriteFloor } from './write-floor.js';

const CONFIG = resolveConfig({}).instructions;
const SKILLS = resolveConfig({}).skills;
const getNow = () => Date.parse('2026-11-30T14:00:00Z');

describe('instruction build and reload decisions', () => {
  let sandbox: string;
  let home: string;
  let project: string;
  let state: string;
  let file: string;
  let signal: AbortSignal;

  beforeEach(() => {
    sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-instruction-loader-')));
    home = join(sandbox, 'home');
    project = join(home, 'repo');
    state = join(home, '.relavium');
    file = join(project, 'AGENTS.md');
    mkdirSync(project, { recursive: true });
    signal = new AbortController().signal;
  });
  afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

  function loader(): InstructionLoader {
    return new InstructionLoader(project, home, getNow);
  }

  it('keeps review sources in loader order and loses the old version on reload', async () => {
    writeFileSync(file, 'Check the duration.\n@include guide.md\n');
    writeFileSync(join(project, 'guide.md'), 'Check the exception.\n');
    writeFileSync(join(project, 'AGENT.md'), 'Use seconds.\n');
    const load = loader();
    const config = { ...CONFIG, extraFiles: ['AGENT.md'] };
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const options = instructionsOptionFor(config, {}, ask, SKILLS);
    await load.load(options, signal);
    const sources = reviewSources(load, { projection: () => [] });
    const first = sources.projection();
    expect(first.map((body) => body.path)).toEqual(['AGENTS.md', 'AGENT.md']);
    expect(first[0]?.included[0]?.text).toContain('exception');
    expect(sources.projection()[0]).toBe(first[0]);
    writeFileSync(join(project, 'guide.md'), 'Changed exception.\n');
    expect(sources.projection()[0]).toBe(first[0]);
    ask.mockResolvedValue('skip');
    await load.load(options, signal, true);
    expect(sources.projection()).not.toContain(first[0]);
    expect(sources.projection()[0]?.included[0]?.text).toContain('Changed exception');
    writeFileSync(join(project, 'guide.md'), 'See https://example.org/changed for the rule.\n');
    await load.load(options, signal, true);
    expect(ask.mock.lastCall?.[0].questions[0]?.source.path).toBe('guide.md');
    expect(sources.projection().filter((body) => body.path === 'AGENTS.md')).toEqual([]);
  });

  it('keeps the renewal decision and discloses changes since the expired approval', async () => {
    writeFileSync(file, 'Check the calendar for the next release.\n');
    const ask = vi
      .fn<InstructionConsentDelegate>()
      .mockResolvedValueOnce('approve')
      .mockResolvedValue('skip');
    const option = instructionsOptionFor({ ...CONFIG, reconfirmDays: 1 }, {}, ask);
    await loader().load(option, signal);
    const expired = new InstructionLoader(project, home, () => getNow() + 86_400_001);
    writeFileSync(file, 'Check https://example.org/guide instead.\n');
    const result = await expired.load(option, signal);
    expect(ask.mock.lastCall?.[0].questions[0]?.verdict).toMatchObject({
      kind: 'needs_consent',
      reasons: ['age', 'url'],
      newTargets: ['https://example.org/guide'],
      diff: { kind: 'known', changed: 1, added: [0], removed: [0] },
    });
    expect(result.entries[0]?.status).toBe('skipped');
  });

  it('requires an independent approval for each included source and preserves the parent on refusal', async () => {
    const child = join(project, 'guide.md');
    writeFileSync(file, 'Release guidance.\n@include guide.md\n');
    const approveParent = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    await loader().load(instructionsOptionFor(CONFIG, {}, approveParent, SKILLS), signal);
    const skipChild = vi.fn<InstructionConsentDelegate>().mockResolvedValue('skip');
    writeFileSync(child, 'Check signed artifacts before publishing.\n');
    const held = await loader().load(instructionsOptionFor(CONFIG, {}, skipChild, SKILLS), signal);
    expect(approveParent.mock.calls[0]?.[0].questions.map(({ source }) => source.path)).toEqual([
      'AGENTS.md',
    ]);
    expect(
      skipChild.mock.calls[0]?.[0].questions.map(({ source }) => [
        source.path,
        source.includedFrom,
      ]),
    ).toEqual([['guide.md', 'AGENTS.md']]);
    expect(held.budget?.parts.map(({ text }) => text)).toEqual([
      'Release guidance.\n[relavium: include not loaded: not approved]\n',
    ]);
    const approveChild = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const reloaded = await loader().load(
      instructionsOptionFor(CONFIG, {}, approveChild, SKILLS),
      signal,
      true,
    );
    expect(reloaded.budget?.parts.map(({ source }) => source.path)).toEqual([
      'AGENTS.md',
      'guide.md',
    ]);
    const headless = instructionsOptionFor(CONFIG, {}, undefined, SKILLS);
    expect(
      (await loader().load(headless, signal)).budget?.parts.map(({ source }) => source.path),
    ).toEqual(['AGENTS.md', 'guide.md']);
    writeFileSync(child, 'Changed guidance requiring its own approval.\n');
    const changed = await loader().load(headless, signal);
    expect(changed.budget?.parts).toHaveLength(1);
    expect(changed.budget?.parts[0]?.text).toContain('include not loaded: not approved');
  });

  it('presents a new parent and child together and saves their distinct checked hashes', async () => {
    writeFileSync(file, 'Start with the guide.\n@include guide.md\n');
    writeFileSync(join(project, 'guide.md'), 'Review the prepared sign-off.\n');
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    await loader().load(instructionsOptionFor(CONFIG, {}, ask, SKILLS), signal);
    expect(ask).toHaveBeenCalledOnce();
    expect(
      ask.mock.calls[0]?.[0].questions.map(({ source }) => [source.path, source.includedFrom]),
    ).toEqual([
      ['AGENTS.md', undefined],
      ['guide.md', 'AGENTS.md'],
    ]);
    expect(
      (
        await loader().load(instructionsOptionFor(CONFIG, {}, undefined, SKILLS), signal)
      ).budget?.parts.map(({ source }) => source.path),
    ).toEqual(['AGENTS.md', 'guide.md']);
  });

  it('leaves fenced examples literal, reports cycles and withholds rejected targets even with the trust flag', async () => {
    writeFileSync(
      file,
      'Release notes.\n```text\n@include example.txt\n```\n@include guide.md\n@include ../private.txt\n@include .env.txt\n',
    );
    writeFileSync(join(project, 'guide.md'), 'General checklist.\n@include AGENTS.md\n');
    writeFileSync(join(project, '.env.txt'), 'PRIVATE-SENTINEL');
    writeFileSync(join(home, 'private.txt'), 'OUTSIDE-SENTINEL');
    const snapshot = await loader().load(
      instructionsOptionFor(CONFIG, { trustInstructions: true }, undefined, SKILLS),
      signal,
    );
    const parts = snapshot.budget?.parts ?? [];
    expect(parts.map(({ source }) => source.path)).toEqual(['AGENTS.md', 'guide.md']);
    expect(parts[0]?.text).toContain('```text\n@include example.txt\n```');
    expect(parts[0]?.text.match(/outside the project/g)).toHaveLength(2);
    expect(parts[1]?.text).toContain('include not loaded: cycle or duplicate');
    expect(parts.map(({ text }) => text).join('')).not.toMatch(/SENTINEL/u);
    expect(existsSync(state)).toBe(false);
  });

  it('does no work for an explicit skip and leaves a headless or trust-flag run read-only', async () => {
    writeFileSync(file, 'Read the development guide.\n');
    const off = await loader().load(
      instructionsOptionFor(CONFIG, { noInstructions: true }, undefined),
      signal,
    );
    expect(off).toMatchObject({ off: 'by_choice', root: undefined, entries: [] });
    const headless = await loader().load(instructionsOptionFor(CONFIG, {}, undefined), signal);
    expect(headless.entries).toMatchObject([{ status: 'skipped', reason: 'not_approved' }]);
    const trust = await loader().load(
      instructionsOptionFor(CONFIG, { trustInstructions: true }, undefined),
      signal,
    );
    expect(trust.entries).toMatchObject([
      { status: 'loaded', verdict: { kind: 'trusted_by_flag' } },
    ]);
    expect(measureInstructions(trust, new Set())).toMatchObject({
      sources: 1,
      consent: 'trust_flag',
    });
    expect(existsSync(state)).toBe(false);
    expect(() =>
      instructionsOptionFor(CONFIG, { trustInstructions: true, noInstructions: true }, undefined),
    ).toThrow(/cannot be used together/);
  });

  it('reports an interactive global source without implying ledger approval', async () => {
    mkdirSync(state, { mode: 0o700 });
    writeFileSync(join(state, 'AGENTS.md'), 'Use the local build guide.\n', { mode: 0o600 });
    const confirm = vi.fn<InstructionConsentDelegate>().mockResolvedValue('skip');
    const snapshot = await loader().load(instructionsOptionFor(CONFIG, {}, confirm), signal);
    expect(confirm).not.toHaveBeenCalled();
    expect(measureInstructions(snapshot, new Set())).toMatchObject({
      sources: 1,
      skipped: 0,
      consent: 'none',
    });
  });

  it('single-flights an unanswered card and persists only the snapshot the card received', async () => {
    const original = 'Read the development guide.\n';
    const edited = 'Read the build documentation.\n';
    writeFileSync(file, original);
    const held = loader();
    const requested = deferred<InstructionConsentRequest>();
    const choice = deferred<'approve' | 'skip'>();
    const ask = vi.fn<InstructionConsentDelegate>((request) => {
      requested.resolve(request);
      return choice.promise;
    });
    const option = instructionsOptionFor(CONFIG, {}, ask);
    const first = held.load(option, signal);
    expect(held.load(option, signal)).toBe(first);
    const report = await requested.promise;
    expect(report.questions[0]?.source.model.text).toBe(original);
    expect(held.current()).toBeUndefined();
    writeFileSync(file, edited);
    choice.resolve('approve');
    const accepted = await first;
    expect(ask).toHaveBeenCalledTimes(1);
    expect(accepted.budget?.parts[0]?.text).toBe(original);
    const snapshotHash = report.questions[0]?.source.sha256;
    expect(readFileSync(join(state, 'instruction-baselines-v1', snapshotHash ?? ''), 'utf8')).toBe(
      original,
    );

    const headless = instructionsOptionFor(CONFIG, {}, undefined);
    expect((await loader().load(headless, signal)).entries).toMatchObject([
      { reason: 'not_approved' },
    ]);
    writeFileSync(file, original);
    expect((await loader().load(headless, signal)).entries).toMatchObject([
      { status: 'loaded', verdict: { kind: 'approved' } },
    ]);
  });

  it('remembers a declined version for the process and clears that choice on an explicit reload', async () => {
    writeFileSync(file, 'Read the test guide.\n');
    const ask = vi.fn<InstructionConsentDelegate>(() => Promise.resolve('skip'));
    const option = instructionsOptionFor(CONFIG, {}, ask);
    const first = loader();
    expect((await first.load(option, signal)).entries).toMatchObject([{ reason: 'by_choice' }]);
    const rebuilt = loader();
    expect((await rebuilt.load(option, signal)).entries).toMatchObject([{ reason: 'by_choice' }]);
    expect(ask).toHaveBeenCalledTimes(1);
    await rebuilt.load(option, signal, true);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(existsSync(state)).toBe(false);
  });

  it('keeps owned and already approved sources separate from the consent group', async () => {
    mkdirSync(state, { mode: 0o700 });
    writeFileSync(join(state, 'AGENTS.md'), 'Global advice.\n');
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const option = instructionsOptionFor(CONFIG, {}, ask);
    await loader().load(option, signal);
    expect(ask).not.toHaveBeenCalled();
    writeFileSync(file, 'Use this fixture.\n');
    await loader().load(option, signal);
    writeFileSync(join(project, 'AGENTS.local.md'), 'More guidance.\n');
    ask.mockResolvedValue('skip');
    const snapshot = await loader().load(option, signal);
    const request = ask.mock.lastCall?.[0];
    expect(request?.available).toEqual({ owned: 1, approved: 1, autoAccepted: 0 });
    expect(request?.questions.map((q) => q.source.path)).toEqual(['AGENTS.local.md']);
    expect(snapshot.entries.filter((entry) => entry.status === 'loaded')).toHaveLength(2);
  });

  it.each(['AGENTS.md', 'guide.md'])(
    'keeps auto-accepted edits to %s distinct from exact approvals',
    async (changed) => {
      const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
      const option = instructionsOptionFor(CONFIG, {}, ask, SKILLS);
      const child = changed === 'guide.md';
      writeFileSync(file, child ? 'Read the guide.\n@include guide.md\n' : 'Read the guide.\n');
      writeFileSync(join(project, 'guide.md'), 'General advice.\n');
      await loader().load(option, signal);
      writeFileSync(join(project, changed), child ? 'Team advice.\n' : 'See the guide.\n');
      writeFileSync(join(project, 'AGENTS.local.md'), 'More guidance.\n');
      ask.mockResolvedValue('skip');
      const result = await loader().load(option, signal);
      expect(result.entries.find((entry) => entry.source.path === changed)).toMatchObject({
        status: 'loaded',
        verdict: { kind: 'auto_accepted' },
      });
      const request = ask.mock.lastCall?.[0];
      expect(request?.questions.map((q) => q.source.path)).toEqual(['AGENTS.local.md']);
      expect(request?.available).toEqual({ owned: 0, approved: child ? 1 : 0, autoAccepted: 1 });
    },
  );

  it('removes a withdrawn project file immediately and still loads a withdrawn global file interactively', async () => {
    const global = join(state, 'AGENTS.md');
    writeFileSync(file, 'Read the test guide.\n');
    mkdirSync(state, { mode: 0o700 });
    writeFileSync(global, 'Keep responses short.\n');
    const ask: InstructionConsentDelegate = () => Promise.resolve('approve');
    const option = instructionsOptionFor(CONFIG, {}, ask);
    const held = loader();
    const initial = await held.load(option, signal);
    const projectEntry = initial.entries.find((entry) => entry.source.layer === 'project');
    const globalEntry = initial.entries.find((entry) => entry.source.layer === 'global');
    if (projectEntry?.status !== 'loaded' || globalEntry?.status !== 'loaded')
      throw new Error('Missing instructions');
    expect(await held.approveCurrent(globalEntry.source, option, ask, signal)).toBe('saved');
    const headless = instructionsOptionFor(CONFIG, {}, undefined);
    expect((await loader().load(headless, signal)).budget?.parts).toHaveLength(2);
    expect(held.withdraw(projectEntry.source, option)).toBe(true);
    expect(held.withdraw(globalEntry.source, option)).toBe(true);
    expect(held.current()?.budget?.parts.map(({ source }) => source.layer)).toEqual(['global']);
    expect((await loader().load(headless, signal)).budget?.parts).toHaveLength(0);
  });

  it('only an explicit reload revisits a skipped include of the global instructions', async () => {
    mkdirSync(state, { mode: 0o700 });
    writeFileSync(join(state, 'AGENTS.md'), 'Review releases.\n@include ../global-steps.md\n');
    writeFileSync(join(home, 'global-steps.md'), 'Read the build log.\n');
    const ask = vi
      .fn<InstructionConsentDelegate>()
      .mockResolvedValueOnce('skip')
      .mockResolvedValue('approve');
    const option = instructionsOptionFor(CONFIG, {}, ask, SKILLS);
    const before = await loader().load(option, signal);
    expect(before.budget?.parts).toHaveLength(1);
    const reopened = loader();
    expect((await reopened.load(option, signal)).budget?.parts).toHaveLength(1);
    expect(ask).toHaveBeenCalledTimes(1);
    const retried = await reopened.load(option, signal, true);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(retried.budget?.parts).toHaveLength(2);
  });

  it('withdraws a separately approved global include from an otherwise loaded global file', async () => {
    mkdirSync(state, { mode: 0o700 });
    writeFileSync(
      join(state, 'AGENTS.md'),
      'Use the release checklist.\n@include ../shared-guide.md\n',
    );
    writeFileSync(join(home, 'shared-guide.md'), 'Verify the expected release files.\n');
    const option = instructionsOptionFor(CONFIG, {}, () => Promise.resolve('approve'), SKILLS);
    const held = loader();
    const initial = await held.load(option, signal);
    const child = initial.entries.find(
      ({ source }) => source.kind === 'source' && source.includedFrom !== undefined,
    );
    expect(initial.budget?.parts).toHaveLength(2);
    if (child?.status !== 'loaded') throw new Error('Missing admitted include');
    expect(held.withdraw(child.source, option)).toBe(true);
    expect(held.current()?.budget?.parts.map(({ source }) => source.path)).toEqual([
      initial.budget?.parts[0]?.source.path,
    ]);
    expect(held.current()?.budget?.parts[0]?.text).toContain('include not loaded: not approved');
    expect(held.current()?.entries).toContainEqual({
      status: 'skipped',
      source: child.source,
      reason: 'revoked',
    });
  });

  it('honors a skipped reconfirmation when expanding an otherwise approved skill', async () => {
    const folder = join(project, '.agents', 'skills', 'release');
    const body = 'Use the planned checklist.\n@include guide.md\n';
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'SKILL.md'),
      '---\nname: release\ndescription: Check the release.\n---\n' + body,
    );
    writeFileSync(join(folder, 'guide.md'), 'Read the shared checklist.\n');
    const config = { ...CONFIG, reconfirmDays: 1 };
    const first = loader();
    await first.load(
      instructionsOptionFor(config, {}, () => Promise.resolve('approve'), SKILLS),
      signal,
    );
    const ask = vi
      .fn<InstructionConsentDelegate>()
      .mockResolvedValueOnce('skip')
      .mockResolvedValueOnce('approve');
    const option = instructionsOptionFor(config, {}, ask, SKILLS);
    const held = new InstructionLoader(project, home, () => getNow() + 2 * 86_400_000);
    const initial = await held.load(option, signal);
    if (initial.root === undefined) throw new Error('Missing project root');
    const entry = scanSkills(initial.root, home).skills.find(({ status }) => status === 'checked');
    if (entry?.status !== 'checked') throw new Error('Missing checked skill');
    expect(await held.approveSkillSource(entry.path, option, ask, signal)).toBe('saved');
    expect(
      ask.mock.calls.map(([request]) => request.questions.map(({ source }) => source.path)),
    ).toEqual([
      ['.agents/skills/release/SKILL.md', '.agents/skills/release/guide.md'],
      ['.agents/skills/release/SKILL.md'],
    ]);
    const expanded = held.projectActiveIncludes(
      entry.source,
      body,
      option,
      settledSkill(entry, true),
    );
    expect(expanded?.children).toEqual([]);
    expect(expanded?.model.text).toContain('[relavium: include not loaded: not approved]');
  });

  it('rebuilds an always-on rule and its own include branch after manual approval', async () => {
    const dir = join(project, '.relavium', 'rules');
    const rule = join(dir, 'release.md');
    const path = '.relavium/rules/release.md';
    mkdirSync(dir, { recursive: true });
    writeFileSync(rule, 'Start with the guide.\n@include ../../guide.md\n');
    writeFileSync(join(project, 'guide.md'), 'Review the prepared sign-off.\n');
    const ask = vi.fn<InstructionConsentDelegate>().mockResolvedValue('approve');
    const option = instructionsOptionFor(CONFIG, {}, () => Promise.resolve('skip'), SKILLS);
    const held = loader();
    await held.load(option, signal);
    await held.load(instructionsOptionFor(CONFIG, {}, ask, SKILLS), signal, true);
    const accepted = held.current()?.entries.find(({ source }) => source.path === path);
    if (accepted?.status !== 'loaded') throw new Error('Missing active rule');
    expect(held.withdraw(accepted.source, option)).toBe(true);
    writeFileSync(rule, 'Use the standard sign-off.\n');
    expect(await held.approveSkillSource(path, option, ask, signal)).toBe('saved');
    expect(held.current()?.budget?.parts.map(({ source, text }) => [source.path, text])).toEqual([
      [path, 'Use the standard sign-off.\n'],
    ]);
    expect(held.current()?.discoveredIncludes).toEqual([]);
  });

  it('withdraws every context occurrence of a grant shared by a direct source and an include', async () => {
    const dir = join(project, '.relavium', 'rules');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'release.md'), 'Start with the guide.\n@include ../../guide.md\n');
    writeFileSync(join(project, 'guide.md'), 'Review the prepared sign-off.\n');
    const config = { ...CONFIG, extraFiles: ['guide.md'] };
    const option = instructionsOptionFor(config, {}, () => Promise.resolve('approve'), SKILLS);
    const held = loader();
    const snapshot = await held.load(option, signal);
    const guide = snapshot.entries.filter(({ source }) => source.path === 'guide.md');
    expect(new Set(guide.map(({ source }) => source.layer)).size).toBe(2);
    const source = guide.find(
      (entry) => entry.source.kind === 'source' && entry.source.includedFrom === undefined,
    )?.source;
    if (source?.kind !== 'source') throw new Error('Missing direct source');
    expect(held.withdraw(source, option)).toBe(true);
    expect(held.current()?.budget?.parts.map(({ source: item }) => item.path)).toEqual([
      '.relavium/rules/release.md',
    ]);
    expect(held.current()?.budget?.parts[0]?.text).toContain('include not loaded: not approved');
  });

  it('marks a rules-only provider region private even without a skill catalog', async () => {
    const dir = join(project, '.relavium', 'rules');
    mkdirSync(dir, { recursive: true });
    const guidance = 'Include the expected sign-off fields.';
    writeFileSync(join(dir, 'release.md'), guidance);
    const snapshot = await loader().load(
      instructionsOptionFor(CONFIG, { trustInstructions: true }, undefined, SKILLS),
      signal,
    );
    const context = createChatRequestContext(project, getNow, home, 'UTC');
    context.fitInstructions(snapshot.budget, 32_000, snapshot.root);
    const captured = context.source({ operation: 'turn', turnPolicy: undefined });
    expect(captured.privateContext).toBe(true);
    expect(captured.skillCatalog).toBeUndefined();
    expect(captured.sections.map(unwrapUntrusted).join('')).toContain(guidance);
  });

  it.skipIf(process.platform === 'win32')(
    'protects the canonical target of a checked skill manifest',
    async () => {
      const folder = join(project, '.agents', 'skills', 'release');
      const target = join(project, 'release-guidance.md');
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        target,
        '---\nname: release\ndescription: Check the release.\n---\nUse the checklist.\n',
      );
      symlinkSync(target, join(folder, 'SKILL.md'));
      const held = loader();
      const snapshot = await held.load(
        instructionsOptionFor(CONFIG, { trustInstructions: true }, undefined, SKILLS),
        signal,
      );
      expect(snapshot.skills?.skills).toMatchObject([{ name: 'release', status: 'available' }]);
      expect(snapshot.paths).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ absolutePath: join(folder, 'SKILL.md'), realPath: target }),
        ]),
      );
      const floor = createInstructionWriteFloor({
        cwd: project,
        home,
        extras: [],
        discovery: () => held.current(),
      });
      expect(
        floor.namesWrite(
          {
            toolId: 'write_file',
            action: 'fs_write',
            preview: { path: 'release-guidance.md' },
          },
          undefined,
          signal,
        ),
      ).toBe(true);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'keeps a checked included target under the write approval floor even when the user skips it',
    async () => {
      const target = join(project, 'release-guidance.md');
      writeFileSync(file, 'Use the guidance.\n@include guide.md\n');
      writeFileSync(target, 'Check the published examples.\n');
      symlinkSync(target, join(project, 'guide.md'));
      const held = loader();
      await held.load(
        instructionsOptionFor(CONFIG, {}, () => Promise.resolve('skip'), SKILLS),
        signal,
      );
      const floor = createInstructionWriteFloor({
        cwd: project,
        home,
        extras: [],
        discovery: () => held.writeFloorDiscovery(),
      });
      expect(
        floor.namesWrite(
          {
            toolId: 'write_file',
            action: 'fs_write',
            preview: { path: 'release-guidance.md' },
          },
          undefined,
          signal,
        ),
      ).toBe(true);
    },
  );

  it('keeps the active instructions while a staged model replacement is built and stops', async () => {
    const held = 'Use the held fixture notes.\n';
    writeFileSync(file, held);
    const context = createChatRequestContext(project, getNow, home);
    const defaults = {
      cwd: project,
      home,
      now: getNow,
      onFault: () => {
        throw new Error('Fixture context fault');
      },
    };
    const active = createInstructionSession({
      ...defaults,
      context,
      signal,
      option: instructionsOptionFor(CONFIG, { trustInstructions: true }, undefined),
    });
    expect(await active.ready()).toBe(true);
    const read = (from: typeof context) =>
      from.source({ operation: 'idle', turnPolicy: undefined }).sections.map(unwrapUntrusted);
    const before = read(context);
    expect(before.join('\n')).toContain(held);
    writeFileSync(file, 'Newer text available on disk.\n');

    const failed = new AbortController();
    const staged = context.fork();
    const off = createInstructionSession({
      ...defaults,
      context: staged,
      retainedContext: context,
      signal: failed.signal,
      option: instructionsOptionFor(CONFIG, { noInstructions: true }, undefined),
    });
    expect(await off.ready()).toBe(true);
    failed.abort();
    expect(read(staged).join('\n')).not.toContain(held);
    expect(read(context)).toEqual(before);
    expect(active.facts().instructions.sources).toBe(1);

    const replacement = context.fork();
    const reseated = createInstructionSession({
      ...defaults,
      context: replacement,
      retainedContext: context,
      signal,
      option: instructionsOptionFor(CONFIG, { trustInstructions: true }, undefined),
    });
    expect(await reseated.ready()).toBe(true);
    expect(read(replacement)).toEqual(before);
    expect(reseated.claimNotices()).toEqual([]);
    reseated.bindWindow(680);
    expect(reseated.claimNotices()).toContainEqual({ kind: 'cut', paths: ['AGENTS.md'] });
    expect(reseated.claimNotices()).toEqual([]);
    expect(read(context)).toEqual(before);
  });
});

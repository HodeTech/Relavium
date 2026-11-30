import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { unwrapUntrusted } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInstructionSession } from '../chat/instruction-session.js';
import { createChatRequestContext } from '../chat/request-context-port.js';
import { resolveConfig } from '../config/resolve.js';
import { deferred } from '../popups/models.test-support.js';
import {
  InstructionLoader,
  measureInstructions,
  type InstructionConsentDelegate,
  type InstructionConsentRequest,
} from './loader.js';
import { instructionsOptionFor } from './options.js';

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

  it('requires an independent approval for each included source and preserves the parent on refusal', async () => {
    const child = join(project, 'guide.md');
    writeFileSync(file, 'Release guidance.\n@include guide.md\n');
    writeFileSync(child, 'Check signed artifacts before publishing.\n');
    const approveParent = vi
      .fn<InstructionConsentDelegate>()
      .mockResolvedValueOnce('approve')
      .mockResolvedValueOnce('skip');
    const held = await loader().load(
      instructionsOptionFor(CONFIG, {}, approveParent, SKILLS),
      signal,
    );
    expect(
      approveParent.mock.calls.map(([request]) =>
        request.questions.map(({ source }) => [source.path, source.includedFrom]),
      ),
    ).toEqual([[['AGENTS.md', undefined]], [['guide.md', 'AGENTS.md']]]);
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

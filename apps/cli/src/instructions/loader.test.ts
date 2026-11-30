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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
});

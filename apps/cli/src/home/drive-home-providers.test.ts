import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { createClient, createProviderStore, runMigrations } from '@relavium/db';
import { openSessionStore } from '../history/session-open.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliError } from '../process/cli-error.js';
import { KNOWN_PROVIDERS } from '../engine/providers.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import type { CliIo } from '../process/io.js';
import type { RootAppProps } from '../render/tui/home-app.js';
import { OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { driveHome, type HomeDeps } from './drive-home.js';
import { openModelsPopup, settleModelsForm } from './models-popup.test-support.js';
import {
  acknowledgePopupFrames,
  choose as choosePopup,
  chooseCatalogProvider,
  closeDone,
  pasteKey,
  POPUP_ANSWER_WAIT_MS,
  sleep,
  STEP_WAIT_MS,
} from './provider-popup.test-support.js';
import { currentStep, visibleRows } from '../popups/popup-reducer.js';

vi.mock('../engine/providers.js', async (original) => {
  const actual = await original<typeof import('../engine/providers.js')>();
  return {
    ...actual,
    createProviderResolver: (...args: Parameters<typeof actual.createProviderResolver>) => {
      const resolver = actual.createProviderResolver(...args);
      return {
        ...resolver,
        resolveProvider: (id: Parameters<typeof resolver.keyFor>[0]) => {
          const adapter = resolver.resolveProvider(id);
          return adapter === undefined
            ? undefined
            : {
                ...adapter,
                listModels: () => Promise.resolve([]),
                generate: () => Promise.reject(new Error('Offline validation fixture')),
              };
        },
      };
    },
  };
});

const key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};
type PromptUi = NonNullable<RootAppProps['nativePrompt']>;
/**
 * The Home's setup is the `/providers` POPUP (MVP-11 unit 6): its consent opens on `Not now` and `Use it` is GUARDED (an `Enter` on it counts
 * after the lockout that runs from the select's opening), an answer waits out the popup's opening settle, and a setup that wrote ends in a Done
 * step that is closed. `choose` (the support's) highlights a row with the popup's arrows, which stop at the ends, and presses `Enter` once.
 */
const choose = (ui: PromptUi, value: string): Promise<void> => choosePopup(ui, value);
/** Even with an environment source present, Home first offers an offline sample.
 * The provider's source review or key field follows an explicit choice. */
async function chooseFirstProvider(p: RootAppProps): Promise<void> {
  const ui = p.nativePrompt;
  if (!ui) throw new Error('Native setup missing');
  await vi.waitFor(
    () => expect(ui.getSnapshot().message).toBe('Try a workflow or connect a provider'),
    { timeout: STEP_WAIT_MS },
  );
  const first = ui.getSnapshot();
  expect(first.popup?.origin).toBe('first-run');
  expect(first.options[first.selected]).toMatchObject({
    value: ':sample',
    label: 'Try a sample workflow',
    hint: 'No account or key needed',
  });
  await choose(ui, 'openai');
}

/** Esc on the nested source review or key field returns to the same provider row. */
async function backToProviderList(ui: PromptUi): Promise<void> {
  ui.input('', { ...key, escape: true });
  await vi.waitFor(
    () => expect(ui.getSnapshot().message).toBe('Try a workflow or connect a provider'),
    { timeout: STEP_WAIT_MS },
  );
  const list = ui.getSnapshot();
  expect(list.options[list.selected]?.value).toBe('openai');
  expect(list.options.some((option) => option.value === ':sample')).toBe(true);
}

/**
 * `Esc` on the first step of the automatic first run skips it. On this hand-made config the skip is NOT remembered (a skip never rewrites a
 * config that exists, C-F3): the popup closes and the config is byte for byte as it was. Returns the config as the skip left it.
 */
async function skipFirstRun(ui: PromptUi, path: string): Promise<string> {
  const before = readFileSync(path, 'utf8');
  // Wait for the visible setup skip lock to lift after leaving a nested field.
  await vi.waitFor(() => expect(ui.lock.read()).toBe(false), { timeout: STEP_WAIT_MS });
  ui.input('', { ...key, escape: true, eventType: 'press' });
  await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(false), { timeout: STEP_WAIT_MS });
  const text = readFileSync(path, 'utf8');
  expect(text).toBe(before);
  return text;
}
/** Past a chord card's lockout, which runs from the moment the card appeared (`createChordCardGuard`), and its dwell. */
const OPENING_LOCKOUT_WAIT_MS = 2_300;
const baseline = '# retained until actual publication\n[preferences]\ntheme = "dark"\n';
const paths: string[] = [];
afterEach(() => {
  for (const path of paths.splice(0)) rmSync(path, { recursive: true, force: true });
});

function setup(
  holdNotice = false,
  custom = false,
  projectModel?: string,
  manualKeys = false,
  config: 'hand-made' | 'none' = 'hand-made',
) {
  const cwd = mkdtempSync(join(tmpdir(), 'relavium-home-provider-'));
  paths.push(cwd);
  const path = join(cwd, 'global.toml');
  if (config === 'hand-made') writeFileSync(path, baseline);
  if (projectModel !== undefined) {
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(
      join(cwd, '.relavium', 'project.toml'),
      `[chat]\ndefault_model = "${projectModel}"\n`,
    );
  }
  // Signed catalog approval reopens history.db to verify the same registry.
  const homeDir = mkdtempSync(join(tmpdir(), 'relavium-operator-'));
  paths.push(homeDir);
  const db = openSessionStore(homeDir);
  if (custom)
    createProviderStore(db.db, { uuid: () => 'custom-id', now: () => 1 }).upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://custom.example/private/path?x=secret',
      kind: 'openai-compatible',
    });
  const fixture = invocationFixture();
  const input = new OwnedTtyInput(),
    output = new OwnedTtyOutput(),
    stderr = new OwnedTtyOutput();
  const outputs: string[] = [];
  const env: Record<string, string | undefined> = { OPENAI_API_KEY: 'synthetic-env-secret-7139' };
  const io: CliIo = {
    nativeStdin: input,
    nativeStdout: output,
    nativeStderr: stderr,
    stdin: Readable.from([]),
    stdinIsTty: true,
    stdoutIsTty: true,
    env,
    writeOut: (text) => outputs.push(text),
    writeErr: (text) => outputs.push(text),
    writeOutAcknowledged: async () => {},
    writeErrAcknowledged: async () => {},
  };
  let props: RootAppProps | undefined;
  const built: Array<{ model: string | undefined; provider: string | undefined }> = [];
  let rendererExit: () => void = () => {};
  const exited = new Promise<void>((resolve) => {
    rendererExit = resolve;
  });
  const close = vi.fn(db.close);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let notices = 0;
  const frames: string[] = [];
  const storedKeys = new Map<string, string>();
  const deps: HomeDeps = {
    invocation: fixture.invocation,
    io,
    buildSession: (options) => {
      built.push({ model: options.chat.defaultModel, provider: options.chat.defaultProvider });
      return Promise.reject(new CliError('invalid_invocation', 'synthetic build stop'));
    },
    global: { cwd, configPath: path, json: false, color: false, verbosity: 'normal' },
    keychain: {
      claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
      get: (account) => storedKeys.get(account) ?? null,
      set: (account, value) => {
        if (!manualKeys) throw new Error('unexpected key write');
        storedKeys.set(account, value);
      },
      delete: (account) => storedKeys.delete(account),
    },
    homeDir,
    openSessionStore: (_home, captureClose) => {
      captureClose?.(close);
      return { ...db, close };
    },
    render: (captured) => {
      props = captured;
      // No Home root is mounted here, so nothing binds the popup host's gate as RootApp does (the `/models` popup opens on it).
      captured.popups?.bindOpenGate(() => undefined);
      const ui = captured.nativePrompt;
      ui?.bindVisibility((expected) => ui.getSnapshot() === expected);
      // The renderer's acknowledgement of each popup frame, which the popup's opening guard waits for.
      if (ui !== undefined) acknowledgePopupFrames(ui);
      captured.nativePrompt?.subscribe(() =>
        frames.push(JSON.stringify(captured.nativePrompt?.getSnapshot())),
      );
      return {
        unmount: () => {
          captured.nativePrompt?.bindVisibility(undefined);
          rendererExit();
        },
        waitUntilExit: () => exited,
        waitUntilRenderFlush: async () => {},
      };
    },
    getSize: () => ({ cols: 80, rows: 24 }),
    subscribeResize: () => () => {},
    subscribeSignals: () => () => {},
    subscribeProcessExit: () => () => {},
    jobControlLifecycle: {
      supported: false,
      onSuspend: () => () => {},
      onContinue: () => () => {},
      suspendSelf: () => {},
    },
    writeControl: () => {},
    exit: () => {},
  };
  const running = driveHome(deps);
  const ready = async (): Promise<RootAppProps> => {
    await vi.waitFor(() => expect(props).toBeDefined(), { timeout: STEP_WAIT_MS });
    if (!props) throw new Error('missing Home mount');
    return props;
  };
  const announce = (p: RootAppProps): void =>
    p.onRendererReady?.(async (publish) => {
      await publish?.();
      notices++;
      if (holdNotice && notices === 1) await held;
    });
  const end = async (p: RootAppProps): Promise<void> => {
    // Failed builds give the draft back. Remove it before the empty Home exit.
    for (let n = p.controller.getSnapshot().input.text.length; n > 0; n--)
      p.controller.handleKey('', { backspace: true });
    expect(p.controller.getSnapshot().input.text).toBe('');
    p.controller.handleKey('c', { ctrl: true });
    p.controller.handleKey('c', { ctrl: true }); // two presses leave: the first arms (ADR-0115 §1)
    await running;
    expect(close).toHaveBeenCalledOnce();
  };
  return {
    path,
    running,
    ready,
    announce,
    release,
    end,
    frames,
    outputs,
    built,
    env,
    get notices() {
      return notices;
    },
  };
}

describe('driveHome native provider setup', () => {
  it(
    'reviews Home init instructions before writing and keeps provider setup and chat state intact',
    { timeout: 30_000 },
    async () => {
      const operator = mkdtempSync(join(tmpdir(), 'relavium-init-operator-'));
      paths.push(operator);
      vi.stubEnv('HOME', operator);
      vi.stubEnv('USERPROFILE', operator);
      const f = setup();
      const p = await f.ready();
      const ui = p.nativePrompt;
      if (!ui) throw new Error('Native prompt missing');
      try {
        f.announce(p);
        await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(true), {
          timeout: STEP_WAIT_MS,
        });
        const skipped = await skipFirstRun(ui, f.path);
        for (const character of '/init') p.controller.handleKey(character, {});
        p.controller.handleKey('', { return: true });
        await vi.waitFor(
          () => expect(ui.getSnapshot().message).toContain('Create these project directories'),
          { timeout: STEP_WAIT_MS },
        );
        const marker = join(dirname(f.path), '.relavium');
        expect(existsSync(marker)).toBe(false);
        // The confirmation is a `Ctrl+Y` chord (ADR-0148 §3), answered after the lockout that runs from the moment the card appeared.
        expect(ui.getSnapshot().kind).toBe('chord');
        await new Promise<void>((resolve) => {
          setTimeout(resolve, OPENING_LOCKOUT_WAIT_MS);
        });
        ui.input('y', { ...key, ctrl: true });
        const instructions = join(dirname(f.path), 'AGENTS.md');
        await vi.waitFor(
          () => expect(ui.getSnapshot().message).toContain('AGENTS.md preview 1 of 2'),
          { timeout: STEP_WAIT_MS },
        );
        expect(existsSync(instructions)).toBe(false);
        await choose(ui, 'next');
        await vi.waitFor(() => expect(ui.getSnapshot().kind).toBe('chord'), {
          timeout: STEP_WAIT_MS,
        });
        expect(existsSync(instructions)).toBe(false);
        await new Promise<void>((resolve) => {
          setTimeout(resolve, OPENING_LOCKOUT_WAIT_MS);
        });
        ui.input('y', { ...key, ctrl: true });
        // A flow that wrote ends in its Done step, closed by `Esc`; nothing goes to the Home notice.
        await vi.waitFor(() => expect(ui.getSnapshot().final).toBe('ok'), {
          timeout: STEP_WAIT_MS,
        });
        await closeDone(ui, 'esc');
        await vi.waitFor(() => expect(p.controller.getSnapshot().nativeActionBusy).toBe(false), {
          timeout: STEP_WAIT_MS,
        });
        expect(readdirSync(marker).sort()).toEqual(['agents', 'workflows']);
        expect(readFileSync(instructions, 'utf8')).toContain('Guidance for AI agents');
        expect(readFileSync(f.path, 'utf8'), '/init writes no operator config').toBe(skipped);
        expect(p.controller.getSnapshot().notice).toBeUndefined();
        expect(f.built).toEqual([]);
      } finally {
        ui.input('', { ...key, escape: true });
        try {
          await f.end(p);
        } finally {
          vi.unstubAllEnvs();
        }
      }
    },
  );

  it('keeps the keyless Home model remedy inside the reachable provider screen', async () => {
    const f = setup();
    const p = await f.ready();
    const ui = p.nativePrompt;
    if (!ui) throw new Error('Native setup missing');
    try {
      f.announce(p);
      // A detected source must not bypass the sample or authorize anything on the way back.
      await choose(ui, ':sample');
      await vi.waitFor(() => expect(ui.getSnapshot().kind).toBe('chord'), {
        timeout: STEP_WAIT_MS,
      });
      expect(ui.getSnapshot().message).toBe('Run sample workflow?');
      expect(ui.getSnapshot().details.join(' ')).toContain('who (text) = Ada');
      ui.input('', { ...key, escape: true });
      await chooseFirstProvider(p);
      expect(readFileSync(f.path, 'utf8')).toBe(baseline);
      expect(p.controller.getSnapshot().keyless).toBe(true);
      expect(f.built).toEqual([]);
      await choose(ui, 'defer');
      await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(false), {
        timeout: STEP_WAIT_MS,
      });
      const popups = await openModelsPopup(p);
      const content = popups.getSnapshot().frame?.steps[0]?.content;
      if (content?.kind !== 'list') throw new Error('Missing model picker');
      expect(content.heading?.text).toContain('0 models');
      expect(content.lead).toContain('/providers on the Home');
      expect(content.lead).not.toContain('provider set-key');
    } finally {
      p.popups?.input('', { escape: true });
      ui.input('', { ...key, escape: true });
      p.controller.handleKey('', { escape: true });
      p.controller.handleKey('', { escape: true });
      await f.end(p);
    }
  });

  it.each([
    {
      route: 'picker',
      description: 'replaces an invocation-only model after a later successful picker save',
    },
    {
      route: 'setup',
      description: 'replaces an invocation-only model after a later successful setup save',
    },
    {
      route: 'authoring',
      description: 'preserves the invocation-only model in both authoring templates',
    },
  ] as const)('$route · $description', async ({ route }) => {
    const f = setup(false, false, undefined, true);
    const p = await f.ready();
    const ui = p.nativePrompt;
    if (!ui) throw new Error('Native setup missing');
    try {
      const original = f.path + '.original';
      writeFileSync(original, baseline);
      rmSync(f.path);
      symlinkSync(original, f.path);
      f.announce(p);
      await chooseFirstProvider(p);
      const labelOf = async (value: string): Promise<string | undefined> => {
        await vi.waitFor(
          () =>
            expect(ui.getSnapshot().options.some((option) => option.value === value)).toBe(true),
          { timeout: STEP_WAIT_MS },
        );
        return ui.getSnapshot().options.find((option) => option.value === value)?.label;
      };
      await choose(ui, 'use');
      // Two recovery cards in a row, each saying what it uses (round 2, B6): the source's variable, then the model. Without `Retry saving`
      // the source's is the first row a held `Enter` would answer, so it is guarded too (MVP-11 unit 6).
      expect(await labelOf('once')).toBe('Use OPENAI_API_KEY for this invocation only');
      expect(ui.getSnapshot().options.find((option) => option.value === 'once')?.guarded).toBe(
        true,
      );
      await choose(ui, 'once'); // separate source authority
      expect(await labelOf('once')).toBe(
        `Use ${KNOWN_PROVIDERS.openai.starterModel} for this invocation only`,
      );
      await choose(ui, 'once'); // separate invocation model
      // The popup's Done step says what was allowed and that the consent was not saved.
      await vi.waitFor(() => expect(ui.getSnapshot().final).toBe('ok'), {
        timeout: STEP_WAIT_MS,
      });
      expect(ui.getSnapshot().details).toContain(
        'Allowed for this invocation only; the consent was not saved.',
      );
      await closeDone(ui);
      await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(false), {
        timeout: STEP_WAIT_MS,
      });
      rmSync(f.path);
      writeFileSync(f.path, baseline); // operator repairs the target before the next save
      await vi.waitFor(() => expect(p.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: STEP_WAIT_MS,
      });
      if (route === 'authoring') {
        // Both authoring starters must use the current invocation override, even
        // when the persisted route now names a different model.
        const starter = KNOWN_PROVIDERS.openai.starterModel;
        const persisted = 'fixture-other-route';
        writeFileSync(
          f.path,
          `${baseline}default_model = "${persisted}"\ndefault_provider = "openai"\n`,
        );
        for (const template of ['model-starter', 'agent-starter']) {
          await vi.waitFor(() => expect(p.controller.getSnapshot().nativeActionBusy).toBe(false), {
            timeout: STEP_WAIT_MS,
          });
          p.controller.handlePaste('/create');
          p.controller.handleKey('', { return: true });
          await choose(ui, template);
          // Closing the first review keeps its draft. Starting a different
          // template now requires an explicit replacement choice.
          if (template === 'agent-starter') await choose(ui, 'replace');
          await choose(ui, 'details');
          const shown: string[] = [];
          for (let page = 0; page < 12; page++) {
            await vi.waitFor(
              () => expect(ui.getSnapshot().message).toContain('Destination and models'),
              {
                timeout: STEP_WAIT_MS,
              },
            );
            const snapshot = ui.getSnapshot();
            shown.push(...snapshot.details);
            if (!snapshot.options.some((option) => option.value === 'next')) break;
            await choose(ui, 'next');
          }
          expect(shown.join(' ')).toContain(starter);
          expect(shown.join(' ')).not.toContain(persisted);
          await choose(ui, 'review');
          await choose(ui, 'close');
          await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(false), {
            timeout: STEP_WAIT_MS,
          });
        }
        return;
      }
      let chosen: string;
      if (route === 'picker') {
        // The `/models` popup on the bare Home: another keyed OpenAI model, its form's `Enter` sets the default of new chats.
        const popups = await openModelsPopup(p, { tryMs: 2_000 });
        const listed = popups.getSnapshot().frame?.steps[0]?.content;
        if (listed?.kind !== 'list') throw new Error('the /models popup listed nothing');
        const row = listed.rows.find(
          (candidate) =>
            candidate.enabled !== false &&
            candidate.section !== true &&
            (candidate.detail ?? '').includes('OpenAI') &&
            candidate.label !== KNOWN_PROVIDERS.openai.starterModel,
        );
        if (!row) throw new Error('No alternate keyed model');
        chosen = row.label;
        for (const char of chosen) popups.input(char, {});
        const frame = popups.getSnapshot().frame;
        if (!frame) throw new Error('the popup closed');
        const { state } = currentStep(frame);
        const index = visibleRows(state).findIndex((candidate) => candidate.id === row.id);
        if (index < 0) throw new Error('Selected model not visible');
        for (let press = 0; press < Math.abs(state.selected - index); press += 1)
          popups.input('', state.selected < index ? { downArrow: true } : { upArrow: true });
        expect(popups.getSnapshot().frame?.steps[0]?.selected).toBe(index);
        popups.input('', { return: true });
        await settleModelsForm(popups); // the form is a frame of its own, with its own settle
        popups.input('', { return: true });
        expect(popups.getSnapshot().open).toBe(false);
        // The file can be visible before Home finishes re-reading the effective
        // preference and releases the input gate. A save with unconfirmed
        // directory sync has a different notification without the model name.
        await vi.waitFor(
          () => {
            expect(readFileSync(f.path, 'utf8')).toContain(chosen);
            expect(p.controller.getSnapshot().submitBusy).toBe(false);
          },
          { timeout: STEP_WAIT_MS },
        );
      } else {
        // The old source is gone: this is a new first-usable-source setup,
        // rather than key maintenance that must preserve the current model.
        delete f.env['OPENAI_API_KEY'];
        for (const char of '/providers') p.controller.handleKey(char, {});
        p.controller.handleKey('', { return: true });
        await chooseCatalogProvider(ui, 'anthropic');
        await pasteKey(ui, 'second-synthetic-provider-key');
        await closeDone(ui);
        await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(false), {
          timeout: STEP_WAIT_MS,
        });
        chosen = KNOWN_PROVIDERS.anthropic.starterModel;
      }
      expect(readFileSync(f.path, 'utf8')).toContain(chosen);
      // The popup opens on the default in force now: the model just saved.
      await vi.waitFor(() => expect(p.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: STEP_WAIT_MS,
      });
      const reopened = await openModelsPopup(p, { tryMs: 2_000 });
      const frame = reopened.getSnapshot().frame;
      if (!frame) throw new Error('the /models popup did not open');
      const { state } = currentStep(frame);
      expect(visibleRows(state)[state.selected]?.label).toBe(chosen);
      reopened.input('', { escape: true });
      expect(reopened.getSnapshot().open).toBe(false);
      for (const char of 'next chat') p.controller.handleKey(char, {});
      p.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(f.built).toHaveLength(1), { timeout: STEP_WAIT_MS });
      expect(f.built[0]?.model).toBe(chosen);
      await vi.waitFor(
        () => {
          const home = p.controller.getSnapshot();
          expect(home.mode).toBe('home');
          expect(home.submitBusy).toBe(false);
        },
        { timeout: STEP_WAIT_MS },
      );
    } finally {
      // A single Escape can leave a filtered list or a nested form open.
      // Release both input owners before sending the Home shutdown keys.
      p.popups?.closeAll('interrupt');
      if (ui.getSnapshot().active) ui.input('c', { ...key, ctrl: true });
      await vi.waitFor(() => expect(p.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: STEP_WAIT_MS,
      });
      p.controller.handleKey('', { escape: true });
      p.controller.handleKey('', { escape: true });
      await f.end(p);
    }
  });

  it('waits for mounted renderer and paints rewrite notice before granting a standard source and starter default', async () => {
    const f = setup(true);
    const p = await f.ready();
    expect(p.nativePrompt?.getSnapshot().active).toBe(false);
    expect(p.controller.getSnapshot().keyless).toBe(true);
    f.announce(p);
    await chooseFirstProvider(p);
    await vi.waitFor(
      () => expect(p.nativePrompt?.getSnapshot().message).toContain('OPENAI_API_KEY'),
      { timeout: STEP_WAIT_MS },
    );
    if (p.nativePrompt === undefined) throw new Error('Native prompt missing');
    await choose(p.nativePrompt, 'use');
    await vi.waitFor(() => expect(f.notices).toBe(1), { timeout: STEP_WAIT_MS });
    expect(p.nativePrompt.getSnapshot().note).toContain('rewrites the global config');
    expect(readFileSync(f.path, 'utf8')).toBe(baseline);
    f.release();
    await closeDone(p.nativePrompt);
    await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().active).toBe(false), {
      timeout: STEP_WAIT_MS,
    });
    const text = readFileSync(f.path, 'utf8');
    expect(text).toContain('OPENAI_API_KEY');
    expect(text).toContain(KNOWN_PROVIDERS.openai.starterModel);
    expect(p.controller.getSnapshot().keyless).toBe(false);
    expect(
      [...f.frames, ...f.outputs, JSON.stringify(p.controller.getSnapshot())].join(' '),
    ).not.toContain('7139');
    await f.end(p);
  }, 60_000);
  it.each([undefined, 'gpt-4o'] as const)(
    'reloads the persisted starter with project precedence (project %s)',
    async (project) => {
      const f = setup(false, false, project);
      const p = await f.ready();
      f.announce(p);
      await chooseFirstProvider(p);
      await vi.waitFor(
        () => expect(p.nativePrompt?.getSnapshot().message).toContain('OPENAI_API_KEY'),
        { timeout: STEP_WAIT_MS },
      );
      if (p.nativePrompt === undefined) throw new Error('Native prompt missing');
      await choose(p.nativePrompt, 'use');
      await closeDone(p.nativePrompt);
      await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().active).toBe(false), {
        timeout: STEP_WAIT_MS,
      });
      p.controller.handleKey('h', {});
      p.controller.handleKey('i', {});
      p.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(f.built).toHaveLength(1), { timeout: STEP_WAIT_MS });
      expect(f.built[0]?.model).toBe(project ?? KNOWN_PROVIDERS.openai.starterModel);
      await vi.waitFor(() => expect(p.controller.getSnapshot().mode).toBe('home'), {
        timeout: STEP_WAIT_MS,
      });
      await f.end(p);
    },
    15_000,
  );
  it.each(['not-now', 'cancel'] as const)(
    '%s never grants or persists standard consent',
    async (action) => {
      const f = setup();
      const p = await f.ready();
      f.announce(p);
      await chooseFirstProvider(p);
      await vi.waitFor(
        () => expect(p.nativePrompt?.getSnapshot().message).toContain('OPENAI_API_KEY'),
        { timeout: STEP_WAIT_MS },
      );
      const ui = p.nativePrompt;
      if (ui === undefined) throw new Error('Native prompt missing');
      if (action === 'not-now') {
        // The card opens on Not now, so the bare Enter IS the answer (and is the one an Enter already on its way would give).
        const open = ui.getSnapshot();
        expect(open.options[open.selected]?.value).toBe('defer');
        await sleep(POPUP_ANSWER_WAIT_MS);
        ui.input('\r', { ...key, return: true });
        await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(false), {
          timeout: STEP_WAIT_MS,
        });
        expect(readFileSync(f.path, 'utf8'), '`Not now` is no remembered skip').toBe(baseline);
      } else {
        await backToProviderList(ui);
        const skipped = await skipFirstRun(ui, f.path);
        expect(skipped).not.toContain('OPENAI_API_KEY');
      }
      expect(p.controller.getSnapshot().keyless).toBe(true);
      await f.end(p);
    },
  );
  it('refuses a standard key for a custom endpoint and shows the actual safe destination', async () => {
    const f = setup(false, true);
    const p = await f.ready();
    f.announce(p);
    await chooseFirstProvider(p);
    await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().kind).toBe('password'), {
      timeout: STEP_WAIT_MS,
    });
    expect(p.nativePrompt?.getSnapshot().note).toContain('https://custom.example');
    expect(p.nativePrompt?.getSnapshot().note).not.toContain('/private/path');
    expect(p.nativePrompt?.getSnapshot().note).not.toContain('secret');
    if (p.nativePrompt === undefined) throw new Error('Native prompt missing');
    await backToProviderList(p.nativePrompt);
    const skipped = await skipFirstRun(p.nativePrompt, f.path);
    expect(skipped).not.toContain('OPENAI_API_KEY');
    expect(p.controller.getSnapshot().keyless).toBe(true);
    await f.end(p);
  });
  it('W7 item 5: with no config, the starter default the Home writes after a granted consent paints no rewrite notice (the setup created the file a moment before)', async () => {
    const f = setup(false, false, undefined, false, 'none');
    const p = await f.ready();
    f.announce(p);
    await chooseFirstProvider(p);
    await vi.waitFor(
      () => expect(p.nativePrompt?.getSnapshot().message).toContain('OPENAI_API_KEY'),
      { timeout: STEP_WAIT_MS },
    );
    if (p.nativePrompt === undefined) throw new Error('Native prompt missing');
    await choose(p.nativePrompt, 'use');
    await closeDone(p.nativePrompt);
    await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().active).toBe(false), {
      timeout: STEP_WAIT_MS,
    });
    const text = readFileSync(f.path, 'utf8');
    expect(text).toContain('OPENAI_API_KEY');
    expect(text).toContain(KNOWN_PROVIDERS.openai.starterModel);
    expect(f.frames.join(' ')).not.toContain('rewrites the global config');
    await f.end(p);
  }, 60_000);
  it('cancellation during the painted notice prevents late publication', async () => {
    const f = setup(true);
    const p = await f.ready();
    f.announce(p);
    await chooseFirstProvider(p);
    await vi.waitFor(
      () => expect(p.nativePrompt?.getSnapshot().message).toContain('OPENAI_API_KEY'),
      { timeout: STEP_WAIT_MS },
    );
    if (p.nativePrompt === undefined) throw new Error('Native prompt missing');
    await choose(p.nativePrompt, 'use');
    await vi.waitFor(() => expect(f.notices).toBe(1), { timeout: STEP_WAIT_MS });
    p.nativePrompt.input('\x1b', { ...key, escape: true });
    f.release();
    await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().active).toBe(false), {
      timeout: STEP_WAIT_MS,
    });
    expect(readFileSync(f.path, 'utf8')).toBe(baseline);
    expect(p.controller.getSnapshot().keyless).toBe(true);
    await f.end(p);
  }, 60_000);
});

it('retains the committed key fact when cancellation occurs inside keychain publication', async () => {
  const { runNativeSetup } = await import('../onboarding/wizard.js');
  const { createNativePromptChannel } = await import('../render/tui/native-prompt-channel.js');
  const { createProviderStore } = await import('@relavium/db');
  const db = createClient(':memory:');
  runMigrations(db.db);
  const channel = createNativePromptChannel();
  const signal = channel.flow.begin();
  const stored: string[] = [];
  const io: CliIo = {
    stdin: Readable.from([]),
    stdinIsTty: true,
    stdoutIsTty: true,
    env: {},
    writeOut: () => {},
    writeErr: () => {},
    writeOutAcknowledged: async () => {},
    writeErrAcknowledged: async () => {},
  };
  try {
    const running = runNativeSetup(
      {
        initialProvider: 'openai',
        io,
        store: createProviderStore(db.db, { uuid: () => 'id', now: () => 1 }),
        keychain: {
          claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
          get: () => null,
          set: (_account, value) => {
            stored.push(value);
            channel.flow.cancel();
          },
          delete: () => false,
        },
        resolver: { resolveProvider: () => undefined, keyFor: () => '' },
        validate: () => Promise.resolve({ ok: true, reason: 'ok', detail: 'ok' }),
        writeDefaultModel: () => {
          throw new Error('must not run');
        },
      },
      {
        flow: channel.flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
        endpointContext: () => 'official',
      },
    );
    channel.ui.paste('credential-7139');
    channel.ui.input('\r', { ...key, return: true });
    await running;
    expect(stored).toEqual(['credential-7139']);
    // The first key write leaves a durable pending intent, even when the UI closes during publication.
    expect(
      db.sqlite.prepare('SELECT name,native_binding_pending FROM llm_providers').all(),
    ).toEqual([{ name: 'openai', native_binding_pending: 1 }]);
    expect(channel.ui.getSnapshot().note).toContain('stored');
    expect(channel.ui.getSnapshot().note).not.toContain('7139');
    await channel.flow.end();
  } finally {
    db.sqlite.close();
  }
});

it('retains the saved default fact when cancellation follows publication', async () => {
  const { runNativeSetup } = await import('../onboarding/wizard.js');
  const { createNativePromptChannel } = await import('../render/tui/native-prompt-channel.js');
  const { createProviderStore } = await import('@relavium/db');
  const db = createClient(':memory:');
  runMigrations(db.db);
  const channel = createNativePromptChannel();
  const signal = channel.flow.begin();
  const io: CliIo = {
    stdin: Readable.from([]),
    stdinIsTty: true,
    stdoutIsTty: true,
    env: {},
    writeOut: () => {},
    writeErr: () => {},
    writeOutAcknowledged: async () => {},
    writeErrAcknowledged: async () => {},
  };
  try {
    const running = runNativeSetup(
      {
        initialProvider: 'openai',
        io,
        store: createProviderStore(db.db, { uuid: () => 'id', now: () => 1 }),
        keychain: {
          claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
          get: () => null,
          set: () => {},
          delete: () => false,
        },
        resolver: { resolveProvider: () => undefined, keyFor: () => '' },
        validate: () => Promise.resolve({ ok: true, reason: 'ok', detail: 'ok' }),
        writeDefaultModel: () => {
          channel.flow.cancel();
          return { kind: 'saved', durability: 'confirmed' };
        },
      },
      {
        flow: channel.flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
        endpointContext: () => 'official',
      },
    );
    channel.ui.paste('credential-7139');
    channel.ui.input('\r', { ...key, return: true });
    await running;
    expect(channel.ui.getSnapshot().note).toContain('Your default model is');
    expect(channel.ui.getSnapshot().note).not.toContain('7139');
    await channel.flow.end();
  } finally {
    db.sqlite.close();
  }
});

it('does not swallow an unrelated storage failure merely because cancellation also arrived', async () => {
  const { runNativeSetup } = await import('../onboarding/wizard.js');
  const { createNativePromptChannel } = await import('../render/tui/native-prompt-channel.js');
  const { createProviderStore } = await import('@relavium/db');
  const db = createClient(':memory:');
  runMigrations(db.db);
  const channel = createNativePromptChannel();
  const signal = channel.flow.begin();
  const io: CliIo = {
    stdin: Readable.from([]),
    stdinIsTty: true,
    stdoutIsTty: true,
    env: {},
    writeOut: () => {},
    writeErr: () => {},
    writeOutAcknowledged: async () => {},
    writeErrAcknowledged: async () => {},
  };
  try {
    const running = runNativeSetup(
      {
        initialProvider: 'openai',
        io,
        store: createProviderStore(db.db, { uuid: () => 'id', now: () => 1 }),
        keychain: {
          claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
          get: () => null,
          set: () => {
            channel.flow.cancel();
            throw new Error('credential-7139');
          },
          delete: () => false,
        },
        resolver: { resolveProvider: () => undefined, keyFor: () => '' },
        validate: () => Promise.resolve({ ok: true, reason: 'ok', detail: 'ok' }),
        writeDefaultModel: () => undefined,
      },
      {
        flow: channel.flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
        endpointContext: () => 'official',
      },
    );
    channel.ui.paste('credential-7139');
    channel.ui.input('\r', { ...key, return: true });
    await expect(running).rejects.toThrow('Provider setup failed.');
    expect(JSON.stringify(channel.ui.getSnapshot())).not.toContain('7139');
    await channel.flow.end();
  } finally {
    db.sqlite.close();
  }
});

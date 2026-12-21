import { describe, expect, it, vi } from 'vitest';
import { NodeSetupError } from '../engine/tool-host/confinement/node-local.js';
import type {
  NodeChoice,
  NodeDownload,
  NodeScan,
  NodeSetup,
} from '../engine/tool-host/confinement/node-setup.js';
import type {
  ConfinementAvailability,
  ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { popupBody } from './frame-model.js';
import { popupGeometry } from './geometry.js';
import { openNodeSetup } from './node-setup-session.js';
import { currentStep, type PopupKey } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';

const version = '22.23.1';
const project = '/Users/demo/Projects/Atlas';
const local: NodeChoice = {
  source: 'nvm',
  version,
  path: '/Users/demo/.nvm/versions/node/v22.23.1/bin/node',
  current: false,
  privateCopy: false,
};
const offer: NodeDownload = {
  version,
  architecture: 'arm64',
  bytes: 28001234,
  diskBytes: 160000000,
  url: 'https://nodejs.org/dist/v22.23.1/node-v22.23.1-darwin-arm64.tar.gz',
  path: '/Users/demo/Library/Application Support/Relavium/Test Runtimes/22.23.1/node',
};
const copy: NodeChoice = { ...local, path: offer.path, privateCopy: true, source: 'Private copy' };
const ready: ConfinementState = {
  kind: 'active',
  mechanism: 'seatbelt',
  version: '15',
  currentProject: true,
  currentProjectNodeMajors: ['22'],
};
const found: NodeScan = {
  choices: [local],
  versions: [version],
  project,
  current: 'Relavium’s Node',
  granted: true,
  issue: { kind: 'signature' },
  incomplete: false,
};
const none: NodeScan = { ...found, choices: [], download: offer };
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function rig(
  initial: NodeScan,
  options: {
    readonly origin?: 'chat' | 'home';
    readonly placement?: 'overlay' | 'replace';
    readonly save?: NodeSetup['save'];
    readonly acquire?: NodeSetup['acquire'];
    readonly scan?: NodeSetup['scan'];
    readonly refresh?: NonNullable<ConfinementAvailability['refresh']>;
    readonly granted?: boolean;
  } = {},
) {
  const { origin = 'home', placement = 'overlay' } = options;
  const test = settingsRig(placement);
  const parent = test.host.openForUser({
    id: 'origin',
    title: 'Settings',
    origin,
    steps: [{ name: 'Settings', content: { kind: 'report', lines: ['Settings'] } }],
  });
  if (!parent.opened) throw new Error('Missing parent');
  const scan = vi.fn<NodeSetup['scan']>(options.scan ?? (() => Promise.resolve(initial)));
  const acquire = vi.fn<NodeSetup['acquire']>(options.acquire ?? (() => Promise.resolve(copy)));
  let runtime = initial.choices.find((choice) => choice.current)?.path;
  const save = vi.fn<NodeSetup['save']>(
    options.save ??
      ((choice) => {
        runtime = choice.path;
        return Promise.resolve(choice.current ? 'unchanged' : 'saved');
      }),
  );
  const check = vi.fn<NodeSetup['check']>(() => Promise.resolve(local));
  const complete = vi.fn<NodeSetup['complete']>(() => Promise.resolve(local.path));
  const remove = vi.fn<NodeSetup['remove']>(() => Promise.resolve());
  const refresh = vi.fn<NonNullable<ConfinementAvailability['refresh']>>(
    options.refresh ?? (() => Promise.resolve(ready)),
  );
  const onReturn = vi.fn();
  openNodeSetup({
    parent: parent.context,
    origin,
    owner: undefined,
    onReturn,
    confinement: {
      detect: () => Promise.resolve(ready),
      peek: () => ready,
      refresh,
      nodeSetup: {
        profile: () => ({ home: '/Users/demo', versions: [version] }),
        check: () => Promise.resolve({ kind: 'verified', version }),
      },
      currentProject: {
        root: project,
        requiresConfinement: () => false,
        resolveRuntime: (path) => path,
        enterUnconfined: (run) => run(),
        save: () => Promise.resolve(),
        status: () => ({
          kind: options.granted === false ? 'off' : 'granted',
          identity: 'fixture',
          ...(runtime ? { runtime } : {}),
        }),
      },
    },
    setup: { scan, acquire, save, check, complete, remove },
  });
  function step() {
    const current = test.host.getSnapshot().frame;
    if (!current) throw new Error('No popup');
    return currentStep(current);
  }
  function text() {
    const { content } = step().state;
    if (content.kind === 'report') return content.lines.join(' ');
    if (content.kind === 'list')
      return [content.heading?.text, content.lead, ...test.rows().all].join(' ');
    if (content.kind === 'loading') return content.what;
    throw new Error('Expected setup frame');
  }
  function key(event: PopupKey, input = '') {
    test.settle();
    test.press(input, event);
  }
  function arm() {
    key(ENTER);
    expect(step().state.chordArmed).toBe(true);
  }
  const answer = () => key({ ctrl: true }, 'y');
  return {
    ...test,
    step,
    key,
    text,
    arm,
    answer,
    acquire,
    save,
    check,
    complete,
    scan,
    onReturn,
    remove,
    refresh,
  };
}

describe('Node for confined tests', () => {
  it('shows the isolation remedy first and lets the user retry without leaving setup', async () => {
    const test = rig({
      ...found,
      choices: [],
      gitIssue: new NodeSetupError('git-missing').message,
      unavailable: 'No approved download is available.',
    });
    await tick();
    expect(test.text()).toContain('Git isolation');
    expect(test.text()).toContain('Install Git');
    expect(test.text()).not.toMatch(/doctor|No approved download|Review download/);
    test.scan.mockResolvedValueOnce(none);
    test.key(ENTER);
    await tick();
    expect(test.text()).toContain('Review download');
    expect(test.acquire).not.toHaveBeenCalled();
  });

  it.each(['home', 'chat'] as const)(
    'reviews a single local copy and reports the right scope at %s',
    async (origin) => {
      const test = rig(found, { origin, placement: origin === 'home' ? 'overlay' : 'replace' });
      expect(test.text()).toContain('Checking this Mac');
      expect(test.scan).not.toHaveBeenCalled();
      await tick();
      expect(test.step().spec.name).toBe('Review');
      const words = test.text();
      for (const fact of [
        local.path,
        project,
        'nvm',
        '22.23.1',
        'node --test --experimental-test-isolation=none',
        'share one process',
        'may stop',
        'shell and project access',
      ])
        expect(words).toContain(fact);
      expect(test.acquire).not.toHaveBeenCalled();
      test.answer();
      expect(test.save).not.toHaveBeenCalled();
      test.arm();
      expect(test.text()).toContain(project);
      test.key(ESC);
      expect(test.step().state.chordArmed).not.toBe(true);
      expect(test.text()).toContain('Tests share');
      test.arm();
      test.answer();
      await tick();
      expect(test.save).toHaveBeenCalledExactlyOnceWith(local, expect.any(AbortSignal));
      expect(test.refresh).toHaveBeenCalledTimes(1);
      expect(test.text()).toContain('Saved');
      expect(test.text()).toContain(origin === 'home' ? 'in new chats' : 'in this chat');
      test.key(ENTER);
      expect(test.step().spec.name).toBe('Settings');
      expect(test.onReturn).toHaveBeenCalledTimes(1);
    },
  );

  it('disarms on repeat, paste, resize or timeout and requires a new review', async () => {
    const test = rig(found);
    await tick();
    test.arm();
    test.key({ ctrl: true, eventType: 'repeat' }, 'y');
    expect(test.text()).toContain('Tests share');
    test.arm();
    test.host.paste('y');
    expect(test.text()).toContain('Tests share');
    test.arm();
    test.host.resized(81, 24);
    expect(test.text()).toContain('Tests share');
    test.arm();
    test.settle();
    test.clock.advance(11000);
    expect(test.text()).toContain('Tests share');
    test.answer();
    expect(test.save).not.toHaveBeenCalled();
    test.key(ESC);
    expect(test.step().spec.name).toBe('Choose');
    test.key(ESC);
    expect(test.onReturn).toHaveBeenCalledOnce();
  });

  it('holds long escaped paths until every page has been drawn', async () => {
    const test = rig({ ...found, project: '/Users/a/[Ctrl+Y]/' + 'deep/'.repeat(130) + 'last' });
    test.host.bindPageRows(() => 8);
    await tick();
    expect(test.text()).toContain('last');
    expect(test.text()).not.toContain('[Ctrl+Y]');
    test.key(ENTER);
    expect(test.step().state.chordArmed).not.toBe(true);
    test.answer();
    expect(test.save).not.toHaveBeenCalled();
    for (let page = 0; page < 8; page += 1) test.key({ pageDown: true });
    test.arm();
    test.host.sheetArrived();
    expect(test.host.getSnapshot().open).toBe(false);
    expect(test.onReturn).not.toHaveBeenCalled();
    expect(test.save).not.toHaveBeenCalled();
  });

  it('does not accept a clipped or unseen confirmation and closes it below the terminal floor', async () => {
    const test = rig(found);
    await tick();
    test.arm();
    test.press('y', { ctrl: true });
    expect(test.text()).toContain('Tests share');
    test.arm();
    test.settle();
    test.host.bindPageRows(() => 2);
    test.settle();
    test.answer();
    expect(test.save).not.toHaveBeenCalled();
    test.host.bindPageRows(() => 17);
    test.arm();
    test.host.resized(79, 23);
    expect(test.host.getSnapshot().open).toBe(false);
    expect(test.onReturn).not.toHaveBeenCalled();
    expect(test.save).not.toHaveBeenCalled();
  });

  it('limits the chooser to source names and names the skipped local check', async () => {
    const test = rig({
      ...none,
      current: '/Users/private/' + 'long/'.repeat(80) + 'node',
      currentSource: 'Project selection',
      incomplete: true,
      incompleteSource: 'nvm',
    });
    await tick();
    expect(test.text()).toContain('Project selection');
    expect(test.text()).toContain('Check incomplete · nvm');
    expect(test.text()).not.toContain('/Users/private/');
    expect(test.rows().highlighted).toBe('retry');
  });

  it('shows a specific reason and fits the first local or offline action at the floor', async () => {
    const test = rig(none);
    await tick();
    expect(test.text()).toContain('No verified copy found in the locations checked.');
    expect(test.text()).toContain('official Node.js signature check');
    for (const placement of ['overlay', 'replace'] as const) {
      const geometry = popupGeometry({
        columns: 80,
        rows: 24,
        kind: 'standard',
        placement,
        rail: true,
        otherRows: 8,
      });
      if (!geometry.fits) throw new Error('Does not fit');
      const { state } = test.step();
      const body = popupBody(state.content, state, geometry);
      expect(body.lines.map((line) => line.text).join(' ')).toContain('Review download');
      expect(body.lines.length).toBeLessThanOrEqual(geometry.bodyRows);
    }
    test.key(DOWN);
    test.key(ENTER);
    test.settle();
    test.host.paste('/Users/demo/\nnode');
    expect(test.step().state.filter).toBe('');
    test.host.paste('/Users/demo/');
    test.key(ENTER);
    await tick();
    expect(test.step().state.filter).toBe(local.path);
    expect(test.check).not.toHaveBeenCalled();
    test.key(ENTER);
    await tick();
    expect(test.check).toHaveBeenCalledWith(local.path, expect.any(AbortSignal));
    expect(test.text()).toContain(local.path);
    expect(test.acquire).not.toHaveBeenCalled();
    expect(test.save).not.toHaveBeenCalled();
  });

  it.each([{ incomplete: true }, { issue: { kind: 'unknown' } }] as const)(
    'keeps retry first and never promotes acquisition after %o',
    async (partial) => {
      const test = rig({ ...none, ...partial });
      await tick();
      expect(test.rows().highlighted).toBe('retry');
      expect(test.text()).not.toContain('Review download');
      test.key(ENTER);
      await tick();
      expect(test.scan).toHaveBeenCalledTimes(2);
      expect(test.acquire).not.toHaveBeenCalled();
    },
  );

  it('distinguishes the observed version, local paths and Node 24 command', async () => {
    const other = { ...local, version: '24.0.1', path: '/usr/local/bin/node', source: 'Local' };
    const test = rig({
      ...found,
      choices: [local, other],
      issue: { kind: 'version', version: '22.0.0' },
    });
    await tick();
    expect(test.text()).toContain('22.0.0');
    expect(test.text()).toContain('22.23.1');
    test.key(DOWN);
    test.key(ENTER);
    expect(test.text()).toContain(other.path);
    expect(test.text()).toContain('node --test --test-isolation=none');
    test.key(ESC);
    expect(test.rows().highlighted).toBe('choice-1');
  });

  it('allows Escape while rechecking the current choice and ignores a late success', async () => {
    let finish: (() => void) | undefined;
    const test = rig(
      { ...found, choices: [{ ...local, current: true }] },
      {
        save: () =>
          new Promise((resolve) => {
            finish = () => resolve('unchanged');
          }),
      },
    );
    await tick();
    test.key(ENTER);
    await tick();
    expect(test.text()).toContain('Checking readiness');
    test.key(ESC);
    finish?.();
    await tick();
    expect(test.step().spec.name).toBe('Choose');
    expect(test.refresh).not.toHaveBeenCalled();
  });
  it('shows the installed and allowed versions after an incompatible manual choice', async () => {
    const test = rig(none);
    await tick();
    test.key(DOWN);
    test.key(ENTER);
    test.settle();
    test.check.mockRejectedValueOnce(new NodeSetupError('version', '24.1.0'));
    test.host.paste(local.path);
    test.key(ENTER);
    await tick();
    expect(test.text()).toContain('24.1.0');
    expect(test.text()).toContain(version);
  });
  it('finishes checking a published download without reporting cancellation or changing the project', async () => {
    let release: (() => void) | undefined;
    const test = rig(none, {
      acquire: async (_offer, _signal, _progress, installed) => {
        installed?.();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return copy;
      },
    });
    await tick();
    test.key(ENTER);
    test.arm();
    test.answer();
    await tick();
    test.key(ESC);
    expect(test.text()).toContain('Checking the saved copy');
    release?.();
    await tick();
    expect(test.text()).toContain('Downloaded');
    expect(test.step().spec.name).toBe('Review');
    expect(test.save).not.toHaveBeenCalled();
  });

  it('checks an unchanged choice without opening a save confirmation', async () => {
    const test = rig({ ...found, choices: [{ ...local, current: true }] });
    await tick();
    expect(test.text()).toContain('Current Node verified');
    test.key(ENTER);
    await tick();
    expect(test.text()).toContain('Unchanged');
    expect(test.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ['arm64', 'Apple silicon (arm64)'],
    ['x64', 'Intel (x64)'],
  ])('explains the selected %s package before connecting', async (architecture, label) => {
    const download = { ...offer, architecture, url: offer.url.replace('arm64', architecture) };
    const test = rig({ ...none, download });
    await tick();
    test.key(ENTER);
    expect(test.text()).toContain(label);
    expect(test.text().replace(/ /gu, '')).toContain(download.url);
    expect(test.acquire).not.toHaveBeenCalled();
  });

  it('requires independent download, project and removal decisions', async () => {
    const test = rig(none);
    await tick();
    test.key(ENTER);
    expect(test.text().replace(/ /gu, '')).toContain(offer.url);
    for (const fact of [
      'your IP address',
      '28,001,234 bytes',
      '160,000,000 bytes',
      'Application Support/Relavium/Test Runtimes/',
      'skip project setup',
    ])
      expect(test.text()).toContain(fact);
    test.answer();
    expect(test.acquire).not.toHaveBeenCalled();
    test.arm();
    expect(test.text()).toContain('nodejs.org');
    expect(test.text()).toContain('28,001,234 bytes');
    test.answer();
    await tick();
    expect(test.acquire).toHaveBeenCalledOnce();
    expect(test.text()).toContain('Downloaded · No project change');
    test.answer();
    expect(test.save).not.toHaveBeenCalled();
    test.key(ESC);
    expect(test.text()).not.toContain('Review download');
    expect(test.text()).toContain('Remove downloaded copy');
    test.key({ end: true });
    test.key({ upArrow: true });
    test.key(ENTER);
    expect(test.text()).toContain('any project');
    test.arm();
    test.answer();
    await tick();
    expect(test.remove).toHaveBeenCalledExactlyOnceWith(copy, expect.any(AbortSignal));
    expect(test.text()).toContain('Downloaded copy removed');
    expect(test.save).not.toHaveBeenCalled();
  });

  it('keeps a completed directory editable after typing and backspace', async () => {
    const test = rig(none);
    await tick();
    test.key(DOWN);
    test.key(ENTER);
    test.settle();
    test.complete.mockResolvedValue('~/.nvm/');
    test.host.paste('~/.nv');
    test.key(ENTER);
    await tick();
    test.key({}, 'v');
    expect(test.step().state.filter).toBe('~/.nvm/v');
    test.key({ backspace: true });
    expect(test.step().state.filter).toBe('~/.nvm/');
  });

  it('awaits cancellation and reports uncertain cleanup before any new search', async () => {
    let reject: ((reason: unknown) => void) | undefined;
    const test = rig(none, {
      acquire: () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    });
    await tick();
    test.key(ENTER);
    test.arm();
    test.answer();
    await tick();
    test.key(ESC);
    expect(test.text()).toContain('Stopping download');
    reject?.(new NodeSetupError('cleanup'));
    await tick();
    expect(test.text()).toContain('confirm cleanup');
    expect(test.scan).toHaveBeenCalledOnce();
    expect(test.text()).not.toContain('Review download');
  });

  it('stops a pending transfer on Back and ignores its late progress and result', async () => {
    let release: (() => void) | undefined;
    const test = rig(none, {
      acquire: async (_offer, signal, progress) => {
        progress('Received 200 bytes');
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        expect(signal.aborted).toBe(true);
        progress('Stale response');
        return copy;
      },
    });
    await tick();
    test.key(ENTER);
    test.arm();
    test.answer();
    await tick();
    expect(test.text()).toContain('Received 200 bytes');
    test.key(ESC);
    release?.();
    await tick();
    expect(test.step().spec.name).toBe('Choose');
    expect(test.text()).not.toContain('Stale response');
    expect(test.acquire).toHaveBeenCalledOnce();
    expect(test.save).not.toHaveBeenCalled();
  });

  it('requires fresh disclosure after a failed transfer without retrying automatically', async () => {
    const test = rig(none, {
      acquire: () => Promise.reject(new NodeSetupError('network')),
    });
    await tick();
    test.key(ENTER);
    test.arm();
    test.answer();
    await tick();
    await tick();
    expect(test.text()).toContain('Couldn’t download Node');
    test.answer();
    expect(test.acquire).toHaveBeenCalledOnce();
    test.key(ENTER);
    expect(test.text()).toContain('your IP address');
    expect(test.step().state.chordArmed).not.toBe(true);
    expect(test.save).not.toHaveBeenCalled();
  });

  it('reports a stale selection as not saved and never reuses the confirmation', async () => {
    const test = rig(found, { save: () => Promise.reject(new NodeSetupError('stale')) });
    await tick();
    test.arm();
    test.answer();
    await tick();
    expect(test.text()).toContain('Not saved.');
    expect(test.text()).toContain('project or Node changed');
    test.answer();
    test.key(ESC);
    expect(test.save).toHaveBeenCalledOnce();
    expect(test.onReturn).toHaveBeenCalledOnce();
  });

  it('never labels an unchecked, ungranted, stale or disabled project ready', async () => {
    const cases: readonly [Parameters<typeof rig>[1], string][] = [
      [
        {
          refresh: () => Promise.reject(new Error('raw host details')),
        },
        'Saved · Node',
      ],
      [{ granted: false }, 'Review Current project confinement'],
      [{ save: () => Promise.resolve('uncertain') }, 'Couldn’t confirm'],
      [{ save: () => Promise.resolve('saved') }, 'Project choice changed'],
      [
        {
          origin: 'chat',
          refresh: () => Promise.resolve({ kind: 'unavailable', reason: 'node-test-opt-in' }),
        },
        'start a new chat',
      ],
    ];
    for (const [options, expected] of cases) {
      const test = rig(found, options);
      await tick();
      test.arm();
      test.answer();
      await tick();
      expect(test.text()).toContain(expected);
      expect(test.text()).not.toContain('Ready for');
      expect(test.text()).not.toContain('raw host details');
      test.key(ESC);
    }
  });

  it('cancels discovery when closed and never lands a late result on its parent', async () => {
    let release: (() => void) | undefined;
    const test = rig(found, {
      scan: async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return found;
      },
    });
    await tick();
    test.key(ESC);
    expect(test.scan.mock.calls[0]?.[0].aborted).toBe(true);
    release?.();
    await tick();
    expect(test.step().spec.name).toBe('Settings');
    expect(test.onReturn).toHaveBeenCalledOnce();
  });
});

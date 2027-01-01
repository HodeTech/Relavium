/** Exercise only the locally produced, inventory-checked CLI package.
 * Use a fork with a fresh native home before importing the installed code. */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { procedureDraft, suppliedExamples, reviewProcedure } from '@relavium/authoring';
import { expect, it, vi } from 'vitest';
import { installed, installedAuthoring } from '../chat/installed-driver.test-support.js';
import { createAuthoringPort } from './flow.js';
import { withoutSubstitute } from './portable-procedure.test-support.js';
import { procedureOperator } from './procedure-operator.test-support.js';

const id = 'three-pairs';
const reopen = 'Review a workflow with saved examples';

function project(root: string, name: string) {
  const home = join(root, name);
  mkdirSync(home, { mode: 0o700 });
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  if (realpathSync(homedir()) !== home) throw Error('Cannot isolate the installed home');
  const cwd = join(home, 'project');
  const directory = join(cwd, '.relavium', 'workflows');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const workflow = join(directory, id + '.relavium.yaml');
  const examples = join(directory, id + '.relavium.cases.json');
  return { home, cwd, directory, workflow, examples };
}

async function review(
  location: ReturnType<typeof project>,
  entry: Awaited<ReturnType<typeof installedAuthoring>>,
  origin: 'home' | 'chat',
  exercise: (operator: ReturnType<typeof procedureOperator>) => Promise<void>,
  hooks: Pick<import('./draft.js').DraftHostOptions, 'canSave' | 'onInterruptedSave'> = {},
) {
  const operator = procedureOperator(id);
  const launch = vi.fn(),
    generate = vi.fn();
  const port = createAuthoringPort(
    {
      cwd: location.cwd,
      home: location.home,
      readOperator: () => ({ preferences: { workflow_examples: true, workflow_rehearsal: true } }),
      ...hooks,
      launch,
      generate,
    },
    operator.channel.flow,
  );
  const done = entry(port, origin, false, 'procedure');
  try {
    await exercise(operator);
    await expect(done).resolves.toEqual({ kind: 'closed' });
    expect(launch).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  } finally {
    operator.channel.flow.cancel();
    await done;
  }
}

it.skipIf(!installed)(
  'rehearses saved examples through the installed authoring owner',
  async () => {
    if (!installed || !isMainThread) throw Error('Use the verified package in a fork');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-saved-cases-')));
    try {
      const original = project(root, 'original');
      const entry = await installedAuthoring(installed);
      await review(original, entry, 'home', async ({ start, confirm, choose, wait }) => {
        await start('Compare three pairs of supplied counts');
        await confirm('Review saving workflow', true);
        await wait('select');
        expect(existsSync(original.workflow)).toBe(true);
        await confirm('Review saving examples', false);
        await wait('select');
        expect(existsSync(original.examples)).toBe(false);
        await confirm('Review saving examples', true);
        await choose('Close review');
      });
      const source = readFileSync(original.workflow, 'utf8');
      const cases = readFileSync(original.examples, 'utf8');
      expect(cases).toBe(suppliedExamples('compare', id));
      expect(source).toBe(procedureDraft(cases, id));
      const partial = project(root, 'interrupted');
      const notices: string[] = [];
      let interrupt: (() => void) | undefined;
      await review(
        partial,
        entry,
        'chat',
        async ({ start, confirm, choose, wait, read, channel, press, ctrl }) => {
          await start('Compare three pairs of supplied counts');
          await confirm('Review saving workflow', true);
          await choose('Review saving examples');
          await read();
          await wait('chord');
          expect(readFileSync(partial.workflow, 'utf8')).toBe(source);
          // Cancel at the host write check inside publication, after approval.
          interrupt = () => channel.flow.cancel();
          press(ctrl, 'y');
        },
        {
          canSave: () => {
            interrupt?.();
            return true;
          },
          onInterruptedSave: (message) => {
            notices.push(message);
          },
        },
      );
      expect(notices).toEqual(['Workflow already saved. Check the examples file before retrying.']);
      expect(readFileSync(partial.workflow, 'utf8')).toBe(source);
      expect(readdirSync(partial.directory)).toEqual([id + '.relavium.yaml']);
      const copy = project(root, 'clean');
      copyFileSync(original.workflow, copy.workflow);
      copyFileSync(original.examples, copy.examples);
      await review(
        copy,
        entry,
        'chat',
        async ({ start, choose, read, wait, press, ctrl, confirm }) => {
          await start(reopen);
          expect((await wait('select')).details.join(' ')).toContain('14 examples, untested');
          await choose('Rehearse one example');
          await choose('baseline');
          await read();
          await wait('chord');
          press(ctrl, 'y');
          await choose('Back');
          expect((await wait('select')).details.join(' ')).toContain('13 untested, incomplete');
          await confirm('Rehearse all examples', true);
          expect((await wait('select')).details.join(' ')).toContain(
            'Full rehearsal passed, 14 examples',
          );
          await choose('Back');
          await choose('Close review');
        },
      );
      expect(new Set(readdirSync(copy.directory))).toEqual(
        new Set([id + '.relavium.cases.json', id + '.relavium.yaml']),
      );
      expect(readFileSync(copy.workflow, 'utf8')).toBe(source);
      expect(readFileSync(copy.examples, 'utf8')).toBe(cases);
      await review(copy, entry, 'chat', async ({ start, choose, wait, press, enter }) => {
        await start(reopen);
        writeFileSync(copy.examples, cases.replace('"independent":true', '"independent":false'));
        expect(readFileSync(copy.examples, 'utf8')).not.toBe(cases);
        await choose('Rehearse all examples');
        expect((await wait('select')).message).toContain('historical');
        press(enter);
      });
      const { definition } = reviewProcedure(source, cases);
      const missing = withoutSubstitute(definition);
      for (const [name, workflow, examples] of [
        ['merge', source.replace('merge_strategy: concat', 'merge_strategy: first'), cases],
        ['substitute', missing, cases],
        ['expectation', source, cases.replace('"expected":[0,1,0]', '"expected":[0,0,0]')],
      ] as const) {
        const invalid = project(root, name);
        expect([workflow, examples]).not.toEqual([source, cases]);
        writeFileSync(invalid.workflow, workflow, { mode: 0o600 });
        writeFileSync(invalid.examples, examples, { mode: 0o600 });
        await review(invalid, entry, 'home', async ({ choose, submitName, wait, press, enter }) => {
          await choose(reopen);
          await submitName(id);
          const failure = await wait('select');
          expect(failure.message).toContain('Cannot review this workflow with its examples');
          const actions = {
            merge: 'ordered join',
            substitute: 'local checks',
            expectation: 'expected outcomes',
          };
          expect(failure.details.join(' ')).toContain(actions[name]);
          press(enter);
        });
      }
      expect(readFileSync(original.workflow, 'utf8')).toBe(source);
      expect(readFileSync(original.examples, 'utf8')).toBe(cases);
    } finally {
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20000,
);

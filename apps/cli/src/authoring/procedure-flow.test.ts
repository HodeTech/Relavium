import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { reopenPortableComparison } from './portable-procedure.test-support.js';
import { parseReportLine } from '../popups/report-port.js';
import { reportRig } from '../popups/report.test-support.js';
import { ReleaseHost } from '../chat/release-host.js';
import { rig as releaseRig, cleanups, trialInventory } from '../chat/release-run.test-support.js';
import { repeatQuestions } from './repeat-question.js';
import { readFileSync, mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { procedureOperator } from './procedure-operator.test-support.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { suppliedExamples, procedureDraft } from '@relavium/authoring';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { authoringChoices, createAuthoringPort, runAuthoringFlow } from './flow.js';
import { loadChatConfig } from '../config/load.js';
import { makeStarterDraft } from './draft.js';
import { publishProcedureFile } from './procedure-flow.js';
import { openProcedure } from './procedure-store.js';
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relavium-procedure-ui-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
it.each(['home', 'chat'] as const)(
  'uses deliberate keyboard choices for rehearsal and independent writes from %s',
  async (origin) => {
    const parentRequests: import('@relavium/llm').LlmRequest[] = [];
    const parent = scriptedResolver([textTurn('PRIVATE_ROOT_NOTES')], 'anthropic', (request) =>
      parentRequests.push(request),
    );
    const live =
      origin === 'chat'
        ? await releaseRig(1, false, undefined, false, undefined, parent)
        : undefined;
    const release = live ? new ReleaseHost(live.context, () => live.input) : undefined;
    if (release && live) {
      cleanups.push(() => release.close());
      writeFileSync(join(live.context.host.cwd, 'AGENTS.md'), 'PRIVATE_WORKSPACE_INSTRUCTION');
      writeFileSync(join(live.context.host.cwd, 'unshared.json'), 'PRIVATE_EXCLUDED_SOURCE');
      await live.root.session.sendMessage('PRIVATE_ROOT_MESSAGE');
      expect(parentRequests).toHaveLength(1);
      expect(JSON.stringify(parentRequests[0])).toContain('PRIVATE_ROOT_MESSAGE');
      expect(JSON.stringify(parentRequests[0])).not.toMatch(/PRIVATE_EXCLUDED|PRIVATE_WORKSPACE/u);
      const offer = release.review();
      if (!offer) throw Error('Missing release review');
      const group = release.confirm(offer);
      if (!group) throw Error('Missing foreground review');
      expect(repeatQuestions(release, undefined)).toEqual([]);
      await group.done;
      trialInventory(1, false).live(group.inspect(), live.receipts);
      expect(live.requests).toHaveLength(20);
      const expected = Array.from({ length: 10 }, (_, i) =>
        JSON.stringify({
          role: i === 0 ? 'source' : i === 9 ? 'recheck' : 'comparison',
          paths: Array.from(
            { length: 5 },
            (_, j) => 's0-c' + (i === 9 ? 1 : i) + '-m' + j + '.json',
          ),
        }),
      );
      const actual: string[] = [];
      for (const request of live.requests) {
        expect(JSON.stringify(request)).not.toMatch(/PRIVATE_|unshared\.json|AGENTS\.md/u);
        const user = request.messages.filter((message) => message.role === 'user');
        expect(user).toHaveLength(1);
        const text = user[0]?.content[0];
        if (text?.type !== 'text') throw Error('Expected an assignment');
        expect(user[0]?.content).toHaveLength(1);
        actual.push(text.text);
        expect(request.tools?.map((tool) => tool.name)).toEqual(['read_file']);
        const members = new Set(JSON.stringify(request).match(/s0-c[0-8]-m[0-4]/gu));
        expect(members.size).toBe(5);
        expect(new Set([...members].map((member) => member.split('-m')[0])).size).toBe(1);
      }
      expect(actual.toSorted()).toEqual([...expected, ...expected].toSorted());
    }
    const cwd = live?.context.host.cwd ?? join(root, 'project'),
      home = join(root, 'home');
    if (!live) mkdirSync(cwd);
    mkdirSync(home);
    mkdirSync(join(home, '.relavium'));
    writeFileSync(
      join(home, '.relavium', 'config.toml'),
      '[preferences]\nworkflow_examples=true\nworkflow_rehearsal=true\nworkflow_comparison=true\n',
      { mode: 0o600 },
    );
    const readOperator = vi.fn(() => loadChatConfig({ cwd, home }).globalConfig);
    const options = {
      cwd,
      home,
      readOperator,
      repeatQuestions: () => repeatQuestions(release, undefined),
      onSaved: vi.fn(),
      launch: vi.fn(),
    };
    const id = 'try-checks';
    const { channel, press, wait, choose, read, start, confirm, submitName, ctrl, enter } =
      procedureOperator(id);
    const port = createAuthoringPort(options, channel.flow);
    const draft = makeStarterDraft(options);
    port.setCurrent(draft);
    const file = join(cwd, '.relavium', 'workflows', id + '.relavium.yaml');
    const cases = join(cwd, '.relavium', 'workflows', id + '.relavium.cases.json');
    const run = () => runAuthoringFlow(port, origin, false, 'procedure');
    let operation: Promise<unknown> | undefined;
    const failure = vi.fn();
    try {
      if (origin === 'chat') {
        const popup = reportRig();
        const line = parseReportLine('/create');
        if (!line) throw Error('Missing create entry');
        popup.open(
          {
            create: port,
            workOwner: {
              enter: <T>(work: () => Promise<T>) => {
                const pending = work();
                operation = pending;
                return pending;
              },
              failure,
            },
          },
          line,
        );
        const list = popup.content();
        if (list.kind !== 'list') throw Error('Missing create choices');
        const position = list.rows.findIndex(
          (row) => row.label === 'Review and rehearse a workflow',
        );
        expect(position).toBeGreaterThanOrEqual(0);
        for (let index = 0; index <= position; index++) {
          popup.show();
          popup.clock.advance(2500);
          popup.press('', index === position ? { return: true } : { downArrow: true });
        }
        expect(operation).toBeDefined();
      } else {
        operation = runAuthoringFlow(port, origin);
        await choose('Review and rehearse a workflow');
      }
      await wait('select');
      expect(readOperator).toHaveBeenCalledTimes(1);
      const config = join(home, '.relavium', 'config.toml');
      writeFileSync(config, '[preferences]\nworkflow_examples=false\n');
      await start(
        origin === 'chat'
          ? 'Narrow the completed release review'
          : 'Compare three pairs of supplied counts',
      );
      expect(readOperator).toHaveBeenCalledTimes(1);
      writeFileSync(
        config,
        '[preferences]\nworkflow_examples=true\nworkflow_rehearsal=true\nworkflow_comparison=true\n',
      );
      await choose('Inspect effective graph');
      const graph: string[] = [];
      for (let page = 0; page < 40; page++) {
        const card = await wait('select');
        graph.push(...card.details);
        if (!card.options.some((option) => option.label === 'Next page')) break;
        await choose('Next page');
      }
      const rendered = graph.join('\n').replace(/\n\+ /gu, '');
      expect(rendered).toContain(
        'Join after all branches, concat, al to ar to bl to br to cl to cr',
      );
      expect(rendered).toMatch(
        /, check, transform\nL\d+ Wait for combine\nL\d+ Read outputs combine/u,
      );
      expect(rendered).toContain('offline plan');
      expect(rendered).toContain('11 steps');
      expect(rendered).toContain('No model requests in this graph.');
      for (const input of ['al', 'ar', 'bl', 'br', 'cl', 'cr'])
        expect(rendered).toContain(input + ', number, missing');
      await choose('Back');
      await confirm('Rehearse all examples', false);
      expect((await wait('select')).details.join(' ')).toContain('untested');
      await confirm('Rehearse all examples', true);
      expect((await wait('select')).details.join(' ')).toContain('Full rehearsal passed');
      await choose('Back');
      await choose('Compare two examples');
      await choose('baseline');
      await choose('change-al');
      const changed = (await wait('select')).details.join(' ');
      expect(changed).toContain('3 of 3 verified');
      // The input, split, one producer, join, check and final answer.
      expect(changed).toContain('Review 6 of 11 steps.');
      await choose('Back');
      await choose('Compare two examples');
      await choose('baseline');
      await choose('omit-cl');
      expect((await wait('select')).details.join(' ')).toContain(
        'Not comparable. Review all 11 steps.',
      );
      await choose('Back');
      expect(existsSync(file)).toBe(false);
      await confirm('Review saving workflow', true);
      await wait('select');
      expect(existsSync(file)).toBe(true);
      await confirm('Review saving examples', false);
      expect(existsSync(cases)).toBe(false);
      await confirm('Review saving examples', true);
      await wait('select');
      expect(openProcedure(options, id, true).cases).toBeDefined();
      const publicExamples = suppliedExamples('compare', id);
      expect(readFileSync(file, 'utf8')).toBe(procedureDraft(publicExamples, id));
      expect(readFileSync(cases, 'utf8')).toBe(publicExamples);
      if (live) {
        expect(live.requests).toHaveLength(20);
        expect(release?.current?.inspect().complete).toBe(true);
      }
      await choose('Close review');
      await operation;
      expect(failure).not.toHaveBeenCalled();
      const fresh = () => authoringChoices(port).map((item) => item.label);
      const visibleOptions = async () => (await wait('select')).options.map((item) => item.label);
      for (const rehearsal of [true, false]) {
        writeFileSync(
          config,
          '[preferences]\nworkflow_examples=true\nworkflow_comparison=false\nworkflow_rehearsal=' +
            String(rehearsal) +
            '\n',
        );
        const opening = run();
        try {
          expect(await visibleOptions()).not.toContain('Compare two finished project runs');
          await start('Review a workflow with saved examples');
          const actions = await visibleOptions();
          expect(actions).toContain('Inspect synthetic examples');
          if (rehearsal) {
            await confirm('Rehearse all examples', true);
            await choose('Back');
            const result = await visibleOptions();
            expect(result).toContain('Inspect results');
            expect(result).not.toContain('Compare two examples');
            expect(result).not.toContain('Compare another saved workflow');
          } else {
            expect(actions).not.toContain('Rehearse one example');
            expect(actions).not.toContain('Rehearse all examples');
          }
          await choose('Close review');
        } finally {
          channel.flow.cancel();
          await opening;
        }
        expect(readFileSync(file, 'utf8')).toBe(procedureDraft(publicExamples, id));
        expect(readFileSync(cases, 'utf8')).toBe(publicExamples);
        expect(port.current()).toBe(draft);
      }
      expect(fresh()).toContain('Review a workflow');
      expect(fresh()).not.toContain('Review and rehearse a workflow');
      writeFileSync(config, '[preferences]\n');
      const off = authoringChoices(port).map((item) => item.value);
      expect(off).toContain('starter');
      for (const choice of ['procedure', 'review-differences', 'ci-diagnosis'])
        expect(off).not.toContain(choice);
      expect(port.current()).toBe(draft);
      writeFileSync(
        config,
        '[preferences]\nworkflow_examples=true\nworkflow_rehearsal=true\nworkflow_comparison=true\n',
      );
      await reopenPortableComparison(root, id, file, cases);
      const second = 'next-comparison';
      const companion = suppliedExamples('compare', second);
      writeFileSync(
        file.replace(id + '.relavium', second + '.relavium'),
        procedureDraft(companion, second),
      );
      writeFileSync(cases.replace(id + '.relavium', second + '.relavium'), companion);
      // Keep values, graph and membership fixed. Exercise both directions
      // across the two real keyboard journeys.
      const loosen = (text: string) => text.replace('"independent":true', '"independent":false');
      if (origin === 'home')
        writeFileSync(cases.replace(id + '.relavium', second + '.relavium'), loosen(companion));
      else writeFileSync(cases, loosen(suppliedExamples('compare', id)));
      const reopen = run();
      await start('Review a workflow with saved examples');
      expect((await wait('select')).details.join(' ')).toContain('untested');
      await confirm('Rehearse all examples', true);
      await choose('Back');
      await choose('Compare another saved workflow');
      await submitName(second);
      await read();
      await read();
      await wait('chord');
      press(ctrl, 'y');
      await choose('baseline');
      await choose('baseline');
      const comparison = (await wait('select')).details.join(' ');
      expect(comparison).toContain('Not comparable. Review 5 of 11 steps.');
      expect(comparison).toContain(second);
      expect(comparison).toContain(id);
      const pages: string[] = [];
      for (let i = 0; i < 120; i++) {
        const part = await wait('select');
        pages.push(...part.details);
        if (!part.options.some((o) => o.label === 'Next page')) break;
        await choose('Next page');
      }
      const report = pages.join('\n');
      expect(report).toContain('Not comparable.');
      expect(report).toContain('Same graph and inputs schema.');
      expect(report).toContain('Changed or unknown, objective');
      expect(report).not.toContain('U+');
      expect(report).toContain('a, unverifiable');
      expect(report).toContain('Changed or added outputs - none');
      expect(report).toContain('Review without an observed change');
      expect(report).toContain('The list never limits what a rehearsal runs.');
      const changes = report.split('Review these steps')[1]?.split('The list never')[0] ?? '';
      expect([...changes.matchAll(/^L\d+ (\w+), /gmu)].map((match) => match[1])).toEqual([
        'al',
        'ar',
        'combine',
        'check',
        'answer',
      ]);
      await choose('Back');
      writeFileSync(cases, 'changed');
      await choose('Rehearse all examples');
      const closed = await wait('select');
      expect(closed.message).toContain('historical');
      press(enter);
      await reopen;
      if (live && release) {
        for (const withdraw of [false, true]) {
          const pending = run();
          await choose('Narrow the completed release review');
          await wait('chord');
          if (withdraw) live.policy.enabled = false;
          press(ctrl, withdraw ? 'y' : 'n');
          if (withdraw) {
            const message = await wait('select');
            expect(message.message).toContain('no longer available');
            press(enter);
          }
          await pending;
          if (!withdraw) expect(release.current?.inspect().complete).toBe(true);
          expect(live.requests).toHaveLength(20);
        }
      }
      expect(parentRequests).toHaveLength(live ? 1 : 0);
      expect(options.onSaved).toHaveBeenCalledOnce();
      expect(options.launch).not.toHaveBeenCalled();
      expect(port.current()).toBe(draft);
    } finally {
      channel.flow.cancel();
      await operation;
    }
  },
  25000,
);
it.each(['workflow', 'examples'] as const)(
  'keeps the %s publication outcome after late cancellation',
  async (kind) => {
    for (const confirmed of [false, true]) {
      const channel = createNativePromptChannel({});
      const signal = channel.flow.begin();
      const onInterruptedSave = vi.fn<(message: string) => void>();
      const publish = vi.fn(async () => {
        await Promise.resolve();
        channel.flow.cancel();
        if (!confirmed) throw Error('private detail');
        return 'published';
      });
      const result = publishProcedureFile(
        { onInterruptedSave },
        channel.flow,
        signal,
        kind,
        publish,
      );
      if (confirmed) await expect(result).resolves.toBe('published');
      else await expect(result).rejects.toThrow('private detail');
      await channel.flow.end();
      expect(publish).toHaveBeenCalledOnce();
      expect(onInterruptedSave).toHaveBeenCalledOnce();
      const [message] = onInterruptedSave.mock.calls[0] ?? [];
      expect(message).toMatch(confirmed ? /saved/iu : /before retrying/iu);
      expect(message?.toLowerCase()).toContain(kind);
      expect(message).not.toContain('private detail');
    }
  },
);

it('explains invalid examples in review-only mode without echoing the file', async () => {
  const id = 'review-only';
  const cwd = join(root, 'project');
  const directory = join(cwd, '.relavium', 'workflows');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, id + '.relavium.yaml'),
    procedureDraft(suppliedExamples('compare', id), id),
  );
  writeFileSync(join(directory, id + '.relavium.cases.json'), 'PRIVATE_RECORD');
  const { channel, choose, submitName, wait, press, enter } = procedureOperator(id);
  const port = createAuthoringPort(
    {
      cwd,
      home: root,
      readOperator: () => ({ preferences: { workflow_examples: true, workflow_rehearsal: false } }),
    },
    channel.flow,
  );
  const task = runAuthoringFlow(port, 'home', false, 'procedure');
  try {
    await choose('Review a workflow with saved examples');
    await submitName(id);
    const failure = await wait('select');
    expect(failure.message).toContain('Cannot review this workflow with its examples');
    expect(failure.details.join(' ')).toContain('companion format');
    expect(JSON.stringify(failure)).not.toContain('PRIVATE_RECORD');
    press(enter);
    await expect(task).resolves.toEqual({ kind: 'closed' });
  } finally {
    channel.flow.cancel();
    await task;
  }
});

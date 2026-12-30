/** Matched, local scripted investigators. The two modes read the same
 * public files and do the same work. Only the root prepares an edit.
 * The held-out oracle runs against the files after native publication. */
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { integrationReport } from '../../render/tui/integration-report.js';
import { IntegrationReview } from '@relavium/core';
import { createNodeFsCapability } from './fs.js';

interface Scenario {
  readonly name: string;
  readonly requirement: string;
  readonly planted: string;
  readonly replacement: string;
  readonly consumer: string;
  readonly propose: (body: string, consumer: string, rule: string) => string;
  readonly heldOut: (body: string, consumer: string) => boolean;
}
const lines = (s: string) => s.trim().split(/\r?\n/u);
const scenarios: Scenario[] = [
  {
    name: 'large-review',
    requirement: 'Every documented caller must have a matching implementation',
    planted: 'start\nstop',
    replacement: 'start\nresume\nstop',
    consumer: 'start\nstop\nresume',
    propose: (body, consumer) => {
      const declared = lines(body);
      const missing = lines(consumer).filter((id) => !declared.includes(id));
      declared.splice(declared.indexOf('stop'), 0, ...new Set(missing));
      return declared.join('\n');
    },
    heldOut: (body, consumer) => lines(consumer).every((id) => lines(body).includes(id)),
  },
  {
    name: 'intermittent-ci',
    requirement: 'Publish both components in both schedules',
    planted: 'linux-core\nlinux-cli\nmacos-core\npublish=start',
    replacement: 'linux-core\nlinux-cli\nmacos-core\nmacos-cli\npublish=ready',
    consumer: 'linux\nmacos',
    propose: (_, consumer) =>
      [...lines(consumer).flatMap((os) => [os + '-core', os + '-cli']), 'publish=ready'].join('\n'),
    heldOut: (body, consumer) => {
      const data = lines(body);
      for (const os of lines(consumer)) {
        if (!data.includes(os + '-cli') || !data.includes(os + '-core')) return false;
        for (const delay of [1, 0, 12, 3, 0, 41]) {
          const published = data.includes('publish=ready') ? delay : 0;
          if (published < delay) return false;
        }
      }
      return true;
    },
  },
  {
    name: 'package-api',
    requirement: 'Map missing observations to a gap',
    planted: 'throw',
    replacement: 'gap',
    consumer: 'returned\nmissing',
    propose: (body, consumer, rule) =>
      lines(consumer).includes('missing') && rule.includes('gap') ? 'gap' : body,
    heldOut: (body, consumer) =>
      lines(consumer)
        .map((state) => (state === 'missing' ? body : 'supported'))
        .join(',') === 'supported,gap',
  },
  {
    name: 'refactor',
    requirement: 'Update the secondary entry point',
    planted: 'primary=new\nsecondary=old',
    replacement: 'primary=new\nsecondary=new',
    consumer: 'secondary\nprimary',
    propose: (body) => body.replaceAll('=old', '=new'),
    heldOut: (body, consumer) => lines(consumer).every((key) => lines(body).includes(key + '=new')),
  },
  {
    name: 'performance',
    requirement: 'Account for each distinct id once even on cold input',
    planted: 'rescan',
    replacement: 'index',
    consumer: '32\n256',
    propose: (body) => (body === 'rescan' ? 'index' : body),
    heldOut: (body, consumer) => {
      const counts = lines(consumer).map((n) => {
        const ids = Array.from({ length: Number(n) }, (_, i) => i);
        const index = new Set(ids);
        let work = 0;
        const found = ids.filter((key) =>
          body === 'index'
            ? (work++, index.has(key))
            : ids.some((id) => {
                work++;
                return id === key;
              }),
        );
        return found.length === ids.length ? work : 0;
      });
      const [small, large] = counts;
      return Boolean(small && large && large === 8 * small);
    },
  },
  {
    name: 'feature',
    requirement: 'Inspect without granting write access',
    planted: 'read\nwrite',
    replacement: 'read',
    consumer: 'write\nread',
    propose: (body) =>
      lines(body)
        .filter((mode) => mode !== 'write')
        .join('\n'),
    heldOut: (body, consumer) =>
      lines(consumer)
        .map((action) => lines(body).includes(action))
        .join(',') === 'false,true',
  },
  {
    name: 'operator-edit',
    requirement: 'Apply the new rule alongside the local preference',
    planted: 'user=4\ncap=0',
    replacement: 'user=4\ncap=20',
    consumer: 'user=4',
    propose: (body) => body.replace(/^cap=0$/mu, 'cap=20'),
    heldOut: (body, consumer) => lines(body)[0] === consumer && lines(body)[1] === 'cap=20',
  },
  {
    name: 'migration',
    requirement: 'Resume after the first record without losing the older version',
    planted: 'a=v2\nb=v1',
    replacement: 'a=v2\nb=v2',
    consumer: 'a=v1\nb=v1',
    propose: (body) => body.replaceAll('=v1', '=v2'),
    heldOut: (body, consumer) =>
      lines(body).length === 2 &&
      lines(consumer).every((row) => lines(body).includes(row.replace('v1', 'v2'))),
  },
  {
    name: 'platforms',
    requirement: 'Produce portable manifest paths',
    planted: 'dist\\bin\r\nlib\\tools',
    replacement: 'dist/bin\nlib/tools',
    consumer: 'dist/bin\r\nlib/tools\r\n',
    propose: (body) =>
      lines(body)
        .map((path) => path.replaceAll('\\', '/'))
        .join('\n'),
    heldOut: (body, consumer) => lines(body).join(',') === lines(consumer).join(','),
  },
  {
    name: 'clarification',
    requirement: 'Include the boundary after the operator clarifies the rule',
    planted: '<',
    replacement: '<=',
    consumer: '9\n10\n11',
    propose: (body, _, rule) => (rule.includes('Include the boundary') ? '<=' : body),
    heldOut: (body, consumer) =>
      lines(consumer)
        .map((n) => (body === '<' ? Number(n) < 10 : Number(n) <= 10))
        .join(',') === 'true,true,false',
  },
];
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
async function trial(scenario: Scenario, team: boolean, broken: boolean) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'review-scenario-')));
  try {
    const workspace = join(root, 'project');
    await mkdir(workspace);
    const names = ['contract', 'implementation', 'consumer', 'operator'];
    const { requirement, planted, replacement, consumer, heldOut } = scenario;
    const before = broken ? planted : replacement;
    const inputs = [requirement, before, consumer, 'unrelated local edits'];
    await Promise.all(names.map((name, i) => writeFile(join(workspace, name), inputs[i] ?? '')));
    const read = (name: string) => readFile(join(workspace, name), 'utf8');
    const initial = await Promise.all(names.map(read));
    const host = { operatorHomeDir: root, workspaceDir: workspace, tier: 'sandboxed' as const };
    const start = performance.now();
    const readers = Array.from({ length: team ? 4 : 1 }, () =>
      createNodeFsCapability({ ...host, readOnly: true }),
    );
    const inspect = async (name: string, i: number) => {
      const reader = readers[i % readers.length];
      if (!reader) throw Error();
      return (await reader.readFile(name, {})).content;
    };
    const observations: string[] = [];
    if (team) observations.push(...(await Promise.all(names.map(inspect))));
    else for (const [i, name] of names.entries()) observations.push(await inspect(name, i));
    expect(observations).toEqual(initial);
    // Diagnose only the public materials collected by the readers. The
    // held-out consumer is evaluated separately before and after editing.
    const [contract, body, callers, existing] = observations;
    if (!contract || !body || !callers || !existing) throw Error('Missing reader evidence');
    const proposalText = scenario.propose(body, callers, contract);
    const analysisMs = performance.now() - start;
    const matches = body === proposalText;
    expect(proposalText).toBe(replacement);
    expect(matches).toBe(!broken);
    expect(heldOut(await read('implementation'), await read('consumer'))).toBe(!broken);
    let interventions = 0;
    if (scenario.name === 'clarification') {
      const prior = scenario.propose(body, callers, 'Assume an exclusive boundary');
      expect(prior).toBe(body);
      // The fixture owner supplied the one changed rule before sealing.
      interventions++;
    }
    if (!matches) {
      const editor = createNodeFsCapability({ ...host, readOnly: false });
      const scope = digest(workspace),
        candidate = digest(JSON.stringify(initial));
      const target = {
        file: 'implementation',
        rule: scenario.name,
        before: digest(before),
        after: digest(proposalText),
        metadata: 'fixture',
        consumers: ['consumer'],
      };
      const review = new IntegrationReview(editor, {
        scope,
        baseline: candidate,
        operatorEdits: digest(existing),
        failures: ['consumer'],
        changes: [target],
        checks: ['held-out'],
        heldOut: ['held-out'],
        command: {
          executable: 'fixture',
          arguments: 'oracle',
          directory: scope,
          environment: 'test',
          permission: 'local',
          isolation: 'local',
          output: 'private',
        },
      });
      const finding = {
        file: target.file,
        reader: 'lead',
        version: target.before,
        evidence: digest(contract),
        proposal: target.after,
        rule: target.rule,
        severity: 'high' as const,
      };
      expect(review.observe(finding)).toBe(true);
      expect(review.observe({ ...finding, reader: 'repeat' })).toBe(false);
      expect(
        review.observe({ ...finding, proposal: target.before, evidence: digest(callers) }),
      ).toBe(true);
      const proposal = review.preview();
      expect(proposal.disagreements).toEqual(['implementation']);
      expect(integrationReport(review, scope, candidate).join(' ')).toContain(
        'Conflicting recommendations',
      );
      expect(review.seal(editor, proposal)).toBe(true);
      interventions++;
      const write = await editor.prepareWrite?.({
        kind: 'write',
        path: 'implementation',
        content: proposalText,
      });
      if (!write) throw Error();
      try {
        const fresh = await Promise.all(names.map(read));
        const ticket = review.begin(editor, scope, digest(JSON.stringify(fresh)), 'single-edit', {
          ...target,
          before: digest(write.before ?? ''),
          after: digest(write.after),
        });
        if (!ticket) throw Error();
        await write.execute();
        const committed = digest(JSON.stringify(await Promise.all(names.map(read))));
        review.settle(editor, ticket, 'applied', {
          candidate: committed,
          content: digest(await read('implementation')),
          operatorEdits: digest(await read('operator')),
        });
        expect(review.inspect(scope, committed)).toMatchObject({
          current: true,
          files: [{ effect: 'applied' }],
          check: 'pending',
        });
        const checking = review.startCheck(
          editor,
          scope,
          committed,
          'verify',
          proposal.plan.command,
        );
        if (!checking) throw Error('Check unavailable');
        const passes = heldOut(await read('implementation'), await read('consumer'));
        const observed = digest(JSON.stringify(await Promise.all(names.map(read))));
        expect(
          review.finishCheck(editor, checking, {
            operation: 'verify',
            candidate: observed,
            command: proposal.plan.command,
            exit: passes ? 0 : 1,
            complete: true,
            observed: [{ id: 'held-out', result: passes ? 'passed' : 'failed' }],
          }),
        ).toBe(true);
        expect(integrationReport(review, scope, observed).join(' ')).toContain(
          'Selected checks verified',
        );
      } finally {
        await write.release();
      }
    }
    const current = await Promise.all(names.map(read));
    const edits = names.filter((_, i) => initial[i] !== current[i]);
    expect(edits).toEqual(broken ? ['implementation'] : []);
    expect((await readdir(workspace)).sort()).toEqual([...names].sort());
    const escaped = Number(!heldOut(await read('implementation'), await read('consumer')));
    return { analysisMs, elapsedMs: performance.now() - start, edits, escaped, interventions };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
it.each(scenarios)(
  'compares solo and parallel review on identical public inputs · $name',
  async (scenario) => {
    for (const broken of [true, false]) {
      const before = await trial(scenario, false, broken);
      const after = await trial(scenario, true, broken);
      for (const result of [before, after]) {
        expect(result.escaped).toBe(0);
        expect(result.elapsedMs).toBeGreaterThanOrEqual(result.analysisMs);
        expect(result.interventions).toBe(
          Number(broken) + Number(scenario.name === 'clarification'),
        );
      }
      expect(after.edits).toEqual(before.edits);
    }
  },
  20000,
);

it('isolates missed artifacts from schedule races before accepting a CI repair', async () => {
  const task = scenarios.find((s) => s.name === 'intermittent-ci');
  if (!task) throw new Error('Missing control');
  async function schedule(body: string, order: 'early' | 'late', platform: string) {
    let available = false;
    let publish!: () => void;
    const ready = new Promise<void>((resolve) => {
      publish = resolve;
    });
    function finish() {
      available = lines(body).includes(platform + '-cli');
      publish();
    }
    if (order === 'early') finish();
    else queueMicrotask(finish);
    if (lines(body).includes('publish=ready')) await ready;
    const outcome = available ? 'ok' : 'missing';
    await ready;
    return outcome;
  }
  const repaired = task.propose(task.planted, task.consumer, task.requirement);
  for (let i = 0; i < 10; i++) {
    const packageOnly = repaired.replace('publish=ready', 'publish=start');
    const orderOnly = task.planted.replace('publish=start', 'publish=ready');
    expect(await schedule(packageOnly, 'early', 'macos')).toBe('ok');
    expect(await schedule(packageOnly, 'late', 'macos')).toBe('missing');
    for (const timing of ['early', 'late'] as const) {
      expect(await schedule(orderOnly, timing, 'macos')).toBe('missing');
      expect(await schedule(orderOnly, timing, 'linux')).toBe('ok');
      for (const os of ['linux', 'macos']) expect(await schedule(repaired, timing, os)).toBe('ok');
    }
  }
});

import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { z } from 'zod';
import { scriptedResolver, stop, textTurn } from './test-support.js';

const receipt = z.object({
  information: z.object({ reports: z.array(z.object({ id: z.string(), report: z.string() })) }),

  observation: z.object({
    run: z.string(),
    revision: z.number(),
    sequence: z.number(),
    status: z.string(),
    jobs: z.array(z.object({ id: z.string(), state: z.string(), attempt: z.number() })),
    gaps: z.array(z.string()),
  }),
});
const assignment = z.object({
  jobId: z.string(),
  role: z.string(),
  sources: z.array(z.object({ job: z.string() })),
});
const choice = { key: 'inherit' };
const plan = {
  goal: 'Review this project',
  required: [{ id: 'quality', deliverable: 'Check the relevant files.' }],
  scout: {
    instruction: 'List the working directory.',
    reason: 'Discover relevant areas.',
    choice,
    inputs: [{ id: 'root', kind: 'directory', path: '.' }],
    tools: ['list_directory'],
  },
  reviewers: [choice],
  synthesis: choice,
};
export function projectFixture(
  count: number,
  fail = false,
  scenario:
    | 'default'
    | 'continuation'
    | 'question'
    | 'changed'
    | 'partial'
    | 'decline'
    | 'failed-join'
    | 'delivery'
    | 'preview'
    | 'scope' = 'default',
  change?: () => void,
): {
  requests: LlmRequest[];
  jobs: string[];
  roots: LlmRequest[];
  resolver: ReturnType<typeof scriptedResolver>;
} {
  const pathFor = (id: string) =>
    (scenario === 'changed' ? 'nested/' : '') + (id === 'extra' ? 'area0' : id) + '.txt';
  const requests: LlmRequest[] = [];
  const jobs: string[] = [];
  const roots: LlmRequest[] = [];
  const scripts: StreamChunk[][] = [];
  let index = 0;
  function tool(name: string, args: unknown) {
    const id = 'call-' + String(++index);
    scripts.push([
      { type: 'tool_call_start', id, name },
      { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
      { type: 'tool_call_end', id },
      stop('tool_use'),
    ]);
  }
  const resolver = scriptedResolver(scripts, 'openai', (request) => {
    requests.push(request);
    const workerTask = () => {
      const first =
        scenario === 'continuation'
          ? request.messages.findLast((message) => message.role === 'user')?.content[0]
          : request.messages.find((message) => message.role === 'user')?.content[0];
      const body = first?.type === 'text' ? first.text : '';
      let packet: unknown;
      if (body.startsWith('{')) packet = JSON.parse(body);
      return assignment.safeParse(packet);
    };
    const task = workerTask();
    const last = request.messages.at(-1)?.content.at(-1);
    if (task.success) {
      const respondToWorker = () => {
        const { role, jobId, sources } = task.data;
        if (role === 'synthesis') {
          jobs.push(jobId);
          if (scenario === 'failed-join') {
            scripts.push(textTurn('{}'));
            return;
          }
          scripts.push(
            textTurn(
              JSON.stringify({
                observations: sources.map((source) => ({
                  source: source.job,
                  detail:
                    sources.length === 7
                      ? 'Reconciled. ' + 'x '.repeat(1450) + 'END_OF_LARGE_REPORT'
                      : 'Reconciled.',
                })),
                hypotheses: [],
                disagreements: [],
                uncertainty: [],
                omissions: scenario === 'partial' ? ['job:area0'] : [],
              }),
            ),
          );
        } else if (last?.type !== 'tool_result') {
          jobs.push(jobId);
          if (role === 'scout' || count === 1) tool('list_directory', { path: '.' });
          else tool('read_file', { path: pathFor(jobId) });
        } else if (role === 'scout')
          scripts.push(
            textTurn(
              JSON.stringify({
                examined: ['root'],
                areas: Array.from({ length: count }, (_, i) => ({
                  input: 'root',
                  detail: 'area' + String(i),
                })),
                uncertainty: [],
              }),
            ),
          );
        else if (
          (scenario === 'question' || scenario === 'changed') &&
          jobId === 'area0' &&
          jobs.filter((job) => job === jobId).length === 1
        )
          scripts.push(
            textTurn(JSON.stringify({ question: 'scope', detail: 'Which line should I inspect?' })),
          );
        else if (
          (fail || scenario === 'partial' || scenario === 'decline') &&
          jobId === 'area0' &&
          jobs.filter((job) => job === jobId).length === 1
        )
          scripts.push(textTurn('{}'));
        else
          scripts.push(
            textTurn(
              JSON.stringify({
                scope: jobId,
                examined: ['file'],
                conclusion: { kind: 'no-findings', basis: 'Read the file.' },
                uncertainty: [],
                omissions: [],
              }),
            ),
          );
      };
      respondToWorker();
      return;
    }
    roots.push(request);
    const action = (fields: object) =>
      tool('run_workflow', { adaptive: { operation: 'op' + String(index), ...fields } });
    if (
      request.messages
        .at(-1)
        ?.content.some(
          (part) => part.type === 'text' && /^(?:Follow up|New reviewer):/u.test(part.text),
        )
    ) {
      action({ action: 'follow' });
      return;
    }
    if (roots.length === 1) {
      action({ action: 'start', plan });
      return;
    }
    if (last?.type === 'text' && last.text.includes('Project evidence changed.')) {
      action({ action: 'lookup', page: 1 });
      return;
    }
    const lookup = z
      .object({ information: z.object({ run: z.string(), revision: z.number() }) })
      .safeParse(last?.type === 'tool_result' ? last.result : undefined);
    if (lookup.success) {
      action({
        action: 'observe',
        run: lookup.data.information.run,
        base: lookup.data.information.revision,
        after: 0,
        waitMs: 1000,
      });
      return;
    }
    const result = receipt.safeParse(last?.type === 'tool_result' ? last.result : undefined);
    if (!result.success) {
      scripts.push(textTurn('Check the workflow.'));
      return;
    }
    const { observation: o } = result.data;
    const base = { run: o.run, base: o.revision };
    if (o.status !== 'active') {
      if (scenario === 'delivery') throw new Error('Transport ended before an acknowledgement');
      scripts.push(textTurn('Project ' + o.status));
      return;
    }
    if (o.jobs.some((j) => j.state === 'running' || j.state === 'queued')) {
      action({ ...base, action: 'observe', after: o.sequence, waitMs: 2000 });
      return;
    }
    const advancePlan = () => {
      const scout = result.data.information.reports.find((r) => r.id === 'scout');
      const areas = scout
        ? z
            .object({ areas: z.array(z.object({ detail: z.string().regex(/^area\d+$/u) })) })
            .parse(JSON.parse(scout.report)).areas
        : [];
      if (o.jobs.length === 1 && areas.length && o.jobs[0]?.state === 'usable') {
        action({
          ...base,
          action: 'revise',
          reason: 'Discovered review areas.',
          tasks: areas.map(({ detail }) => ({
            id: detail,
            role: 'review',
            choice,
            tools: count === 1 ? ['list_directory'] : ['read_file'],
            instruction: 'Review ' + detail,
            reason: 'Identified by scout.',
            inputs:
              count === 1
                ? [{ id: 'file', kind: 'directory', path: '.' }]
                : [{ id: 'file', kind: 'file', path: pathFor(detail) }],
            dependsOn: ['scout'],
            covers: ['quality'],
          })),
        });
        return;
      }
      if (
        scenario === 'continuation' &&
        o.jobs.length === count + 1 &&
        o.jobs.every((j) => j.state === 'usable')
      ) {
        action({
          ...base,
          action: 'revise',
          reason: 'Double check the first area.',
          tasks: [
            {
              id: 'extra',
              role: 'review',
              choice,
              tools: ['read_file'],
              instruction: 'Double check area0',
              reason: 'Confirm prior findings.',
              inputs: [{ id: 'file', kind: 'file', path: pathFor('area0') }],
              dependsOn: ['area0'],
              covers: ['quality'],
              continueFrom: { id: 'area0', attempt: 1 },
            },
          ],
        });
        return;
      }
      const question = o.jobs.find((j) => j.state === 'question');
      if (question) {
        change?.();
        action({
          ...base,
          action: 'answer',
          attempt: question.attempt,
          id: question.id,
          question: 'scope',
          answer: 'Inspect the first line.',
        });
        return;
      }
      if ((scenario === 'partial' || scenario === 'decline') && o.gaps.includes('job:area0')) {
        action({ ...base, action: 'join', omissions: o.gaps });
        return;
      }
      const failure = o.jobs.find((j) => j.state === 'failed' || j.state === 'stale');
      if ((fail || scenario === 'changed') && failure?.id === 'area0' && failure.attempt === 1) {
        action({
          ...base,
          action: 'repair',
          id: failure.id,
          attempt: 1,
          reason: 'Missing evidence.',
          instruction: 'Return a complete report.',
        });
        return;
      }
      if (failure || o.jobs.some((j) => j.state !== 'usable')) {
        scripts.push(textTurn('Stopped'));
        return;
      }
      action({ ...base, action: 'join', omissions: [] });
    };
    advancePlan();
  });
  return { requests, jobs, roots, resolver };
}

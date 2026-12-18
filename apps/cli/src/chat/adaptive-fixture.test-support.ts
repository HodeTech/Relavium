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
): {
  requests: LlmRequest[];
  jobs: string[];
  roots: LlmRequest[];
  resolver: ReturnType<typeof scriptedResolver>;
} {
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
    const first = request.messages.find((message) => message.role === 'user')?.content[0];
    const body = first?.type === 'text' ? first.text : '';
    let packet: unknown;
    if (body.startsWith('{')) packet = JSON.parse(body);
    const task = assignment.safeParse(packet);
    const last = request.messages.at(-1)?.content.at(-1);
    if (task.success) {
      const { role, jobId, sources } = task.data;
      if (role === 'synthesis') {
        jobs.push(jobId);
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
              omissions: [],
            }),
          ),
        );
      } else if (last?.type !== 'tool_result') {
        jobs.push(jobId);
        if (role === 'scout' || count === 1) tool('list_directory', { path: '.' });
        else tool('read_file', { path: jobId + '.txt' });
      } else {
        if (role === 'scout')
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
        else if (fail && jobId === 'area0' && jobs.filter((job) => job === jobId).length === 1)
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
      }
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
    const result = receipt.safeParse(last?.type === 'tool_result' ? last.result : undefined);
    if (!result.success) {
      scripts.push(textTurn('Check the workflow.'));
      return;
    }
    const { observation: o } = result.data;
    const base = { run: o.run, base: o.revision };
    if (o.status !== 'active') {
      scripts.push(textTurn('Project ' + o.status));
      return;
    }
    if (o.jobs.some((j) => j.state === 'running' || j.state === 'queued')) {
      action({ ...base, action: 'observe', after: o.sequence, waitMs: 2000 });
      return;
    }
    const scout = result.data.information.reports.find((r) => r.id === 'scout');
    const areas = scout
      ? z
          .object({ areas: z.array(z.object({ detail: z.string().regex(/^area[0-9]+$/u) })) })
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
              : [{ id: 'file', kind: 'file', path: detail + '.txt' }],
          dependsOn: ['scout'],
          covers: ['quality'],
        })),
      });
      return;
    }
    const failure = o.jobs.find((j) => j.state === 'failed');
    if (fail && failure?.id === 'area0' && failure.attempt === 1) {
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
  });
  return { requests, jobs, roots, resolver };
}

import { parseWorkflow } from '@relavium/core';
import { admitSessionData } from '@relavium/shared';
import type { FramedChordFlow } from '../home/framed-flow.js';
import { formatUsdExact } from '../render/notation.js';
import { PRIVATE_WORKFLOW_SCOPE } from './private-delivery.js';
import { namesCredential } from '../render/output-masking.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { flowText } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { inspectPages } from './private-preview.js';
import type { ArtifactDraft } from './draft.js';
import type { PrivateWork, TemporaryReview } from './private-work.js';

type Pairs = [string, string][];
const short = (value: string) => clipLine(flowText(value), 44);

export function privateAmount(value: string): number | undefined {
  const parts = /^(0|[1-9][0-9]{0,7})(?:\.([0-9]{1,8}))?$/u.exec(value);
  if (!parts) return undefined;
  const amount = Number(parts[1] + (parts[2] ?? '').padEnd(8, '0'));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
}
export function checkPrivateText(value: string) {
  if (!value.trim()) return 'Enter text or go back.';
  if (value.length > 4096) return 'Use at most 4,096 characters.';
  return redactSourceExcerpt(value) === value
    ? undefined
    : 'Remove recognized credentials before continuing.';
}
async function extraInputs(flow: FramedChordFlow, signal: AbortSignal): Promise<Pairs | undefined> {
  const entries: Pairs = [];
  while (!signal.aborted) {
    const selection = await flow.at(2).select({
      message: 'Named inputs - ' + String(entries.length),
      escape: 'back',
      details: [
        'Optional plaintext data for this request only.',
        'Paste multiple lines in the value field.',
      ],
      options: [
        { value: 'done', label: 'Continue' },
        ...(entries.length < 64 ? [{ value: 'add', label: 'Add named input' }] : []),
        ...(entries.length ? [{ value: 'remove', label: 'Remove last input' }] : []),
      ],
    });
    if (selection === 'done') return entries;
    if (selection === 'remove') {
      entries.pop();
      continue;
    }
    if (selection !== 'add') return undefined;
    const key = await flow.at(2).text({
      message: 'Input name',
      escape: 'back',
      validate: (name) => {
        if (namesCredential(name)) return 'Choose a non-credential field.';
        const check = admitSessionData([...entries, [name, '']]);
        return check.ok ? undefined : check.reason;
      },
    });
    if (typeof key !== 'string') continue;
    const text = await flow.at(2).text({
      message: short('Text for ' + key),
      escape: 'back',
      multilinePaste: true,
      validate: (value) => {
        const check = admitSessionData([...entries, [key, value]]);
        return check.ok ? checkPrivateText(value) : check.reason;
      },
    });
    if (typeof text === 'string') entries.push([key, text]);
  }
  return undefined;
}

async function workflowValues(
  flow: FramedChordFlow,
  signal: AbortSignal,
  content: string,
): Promise<Pairs | undefined> {
  const entries: Pairs = [];
  const fields = parseWorkflow(content).workflow.inputs ?? [];
  for (const field of fields) {
    if (signal.aborted) return undefined;
    if (namesCredential(field.name) || field.type === 'secret') {
      await flow.fail(2, 'Review this field.', 'Private runs cannot request credentials.');
      return undefined;
    }
    const optional = field.default !== undefined || !field.required;
    flow.note(
      optional
        ? 'Leave empty to omit or use the reviewed default.'
        : 'Required - paste up to 4,096 characters.',
    );
    const text = await flow.at(2).text({
      message: short(field.name + ' - ' + field.type),
      multilinePaste: true,
      escape: 'back',
      validate: (value) => (optional && value === '' ? undefined : checkPrivateText(value)),
    });
    if (typeof text !== 'string') return undefined;
    if (!optional || text !== '') entries.push([field.name, text]);
  }
  return entries;
}

function routing(choice: TemporaryReview): string[] {
  if (choice.kind === 'agent') {
    const { recipient, effort, inputPerMtokMicrocents, outputPerMtokMicrocents, outputTokens } =
      choice.review;
    return [
      recipient.provider + ' / ' + recipient.model + ' - official',
      'Effort ' + effort + ' - output up to ' + String(outputTokens) + ' tokens',
      'Per million tokens - input ' +
        formatUsdExact(inputPerMtokMicrocents) +
        ' - output ' +
        formatUsdExact(outputPerMtokMicrocents),
      'Plain text inputs. Output is free text.',
      'Input and output schemas are not enforced.',
      'One request charged to this chat. No history sent.',
      'Answer stays here until close or explicit Keep.',
    ];
  }
  const { source, content, pauseForApproval } = choice.review;
  const { workflow } = parseWorkflow(content);
  return [
    ...source.routes.map((r) => r.provider + ' / ' + r.model + ' - official'),
    ...(workflow.agents ?? []).map((a) =>
      'id' in a
        ? a.id + ' - effort ' + (a.reasoning_effort ?? 'default')
        : 'External definition unavailable',
    ),
    pauseForApproval ? 'Budget excess pauses for approval.' : 'Budget excess stops the run.',
    'Workflow history keeps inputs, definition, output and charges.',
    'Temporary files remain until settlement and delivery.',
  ];
}

async function confirmLaunch(
  flow: FramedChordFlow,
  signal: AbortSignal,
  choice: TemporaryReview,
): Promise<boolean> {
  const amount = formatUsdExact(choice.review.ceilingMicrocents);
  const agent = choice.kind === 'agent';
  const workspace =
    choice.kind === 'agent' ? choice.review.workspace : choice.review.source.workspace;
  const routes = routing(choice);
  const inputs = JSON.stringify(
    {
      ...(choice.kind === 'agent' ? { task: choice.review.task } : {}),
      inputs: choice.review.inputs,
    },
    null,
    2,
  );
  const limits = [
    amount + ' - ' + (agent ? 'chat ledger' : 'workflow budget'),
    'No tools, project files or chat context.',
    agent
      ? 'Live answer. Keep separately before exit.'
      : 'History saves definition, inputs and output.',
  ];
  const recipients = choice.kind === 'agent' ? 1 : choice.review.source.routes.length;
  const headline =
    recipients === 1
      ? short(routes[0] ?? '')
      : String(recipients) + ' recipients - inspect every route';
  const scope = [
    'Temporary ' + choice.kind,
    ...limits,
    ...(agent ? [] : PRIVATE_WORKFLOW_SCOPE),
    'Workspace',
    workspace.path,
    ...routes,
  ].join('\n');
  const reviewed = new Set<string>();
  const sections = new Map([
    ['scope', ['Scope and charges', scope] as const],
    ['inputs', ['Task and inputs', inputs] as const],
    ['yaml', ['Untrusted definition', choice.review.content] as const],
  ]);
  while (!signal.aborted) {
    const next = [...sections.keys()].find((key) => !reviewed.has(key));
    const option = await flow.at(2).select({
      initialValue: next ?? 'confirm',
      message: 'Review temporary ' + choice.kind,
      details: [headline, ...limits],
      options: [
        ...[...sections].map(([value, [title]]) => ({
          value,
          label: title + (reviewed.has(value) ? ' - reviewed' : ''),
        })),
        ...(next === undefined ? [{ value: 'confirm', label: 'Continue to confirmation' }] : []),
        { value: 'cancel', label: 'Back to draft' },
      ],
      escape: 'back',
    });
    if (option === 'cancel' || typeof option !== 'string') return false;
    const section = sections.get(option);
    if (section && (await inspectPages(flow, signal, section[0], section[1], true)))
      reviewed.add(option);
    if (option === 'confirm' && next === undefined) {
      const answer = await flow.at(2).chord({
        message: 'Start this temporary ' + choice.kind + '?',
        details: [
          headline,
          amount + ' - no tools',
          agent ? 'One request - live answer only' : 'Workflow inputs and output stay in history.',
          'Only send data you intend to share.',
        ],
        allow: 'Start once',
        deny: 'Cancel',
        escape: 'back',
        signal,
      });
      if (answer === 'allow' && !signal.aborted) return true;
      if (answer === 'deny') return false;
    }
  }
  return false;
}

export async function startPrivateFlow(
  work: PrivateWork,
  flow: FramedChordFlow,
  signal: AbortSignal,
  draft: ArtifactDraft,
): Promise<boolean> {
  try {
    const agent = draft.kind === 'agent';
    let task = '';
    if (agent) {
      flow.note('Only this task and named data go to the agent.');
      const text = await flow.at(2).text({
        message: 'Task - paste up to 4,096 characters',
        escape: 'back',
        multilinePaste: true,
        validate: checkPrivateText,
      });
      if (typeof text !== 'string' || signal.aborted) return false;
      task = text;
    }
    const entries = agent
      ? await extraInputs(flow, signal)
      : await workflowValues(flow, signal, draft.content);
    if (!entries || signal.aborted) return false;
    const limit = work.maximum(draft);
    flow.note(
      limit === undefined
        ? 'Enter a spending limit, for example 0.25.'
        : 'Maximum ' + formatUsdExact(limit) + ' for this review.',
    );
    const raw = await flow.at(2).text({
      message: 'Spending limit in USD',
      escape: 'back',
      validate: (value) => {
        const amount = privateAmount(value);
        if (!amount) return 'Use a positive amount with up to 8 decimal places.';
        if (limit !== undefined && amount > limit)
          return 'Enter an amount up to ' + formatUsdExact(limit) + '.';
        return undefined;
      },
    });
    if (typeof raw !== 'string' || signal.aborted) return false;
    const ceiling = privateAmount(raw);
    if (!ceiling) return false;
    const choice = agent
      ? work.reviewAgent(task, entries, ceiling)
      : work.reviewWorkflow(entries, ceiling);
    if (!(await confirmLaunch(flow, signal, choice)) || signal.aborted) return false;
    work.launch(choice);
    await flow.done({
      message: 'Temporary ' + choice.kind + ' submitted.',
      lines: [
        ...(agent ? ['You can continue in chat.'] : PRIVATE_WORKFLOW_SCOPE),
        'Stop in /activity. Read results in /author.',
      ],
    });
    return true;
  } finally {
    work.clearReview();
  }
}

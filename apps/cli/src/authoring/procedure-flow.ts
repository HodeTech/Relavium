/** Procedure evidence lives in one foreground review. Reopening a file
 * carries neither results nor authority to run the examples. */
import {
  detectAndParse,
  procedureDraft,
  reviewProcedure,
  suppliedExamples,
} from '@relavium/authoring';
import { relative } from 'node:path';
import { assertAuthoredLaunchIdentity } from '../run-core/artifact-identity.js';
import type { FramedChordFlow } from '../home/framed-flow.js';
import { CliError, toUserFacing } from '../process/errors.js';
import { flowText } from '../render/tui/flow-text.js';
import { draftDestination, draftFromParsed, saveDraft, type DraftHostOptions } from './draft.js';
import { prepareProjectInit } from './project-init.js';
import type { ProcedureOptions } from './procedure-options.js';
import { compareRunFlow } from './run-comparison.js';
import { compareExamples } from './procedure-comparison.js';
import { inspectPages } from './private-preview.js';
import { authoredGraph, objectiveReport } from './procedure-preview.js';
import { rehearseProcedure } from './procedure-rehearsal.js';
import {
  checkProcedureCatalog,
  openProcedure,
  planCaseSave,
  validProcedureId,
} from './procedure-store.js';

type ExampleResult = Awaited<ReturnType<typeof rehearseProcedure>>;
type Selection = Awaited<ReturnType<typeof select>>;
type Procedure = NonNullable<Selection>;

async function select(
  options: DraftHostOptions,
  flow: FramedChordFlow,
  signal: AbortSignal,
  controls: ProcedureOptions,
) {
  if (!controls.examples) {
    if (controls.comparison) await compareRunFlow(options, flow, signal);
    return;
  }
  const invitations = options.repeatQuestions?.() ?? [];
  const choice = await flow.at(1).select({
    message: 'What should be repeatable?',
    details: [
      'No chat history or private work is imported.',
      'New examples use only synthetic public inputs.',
    ],
    options: [
      { value: 'compare', label: 'Compare three pairs of supplied counts' },
      { value: 'joint-approval', label: 'Require two independent approvals' },
      ...invitations.map((item) => ({
        value: 'repeat-' + item.source,
        label:
          item.source === 'release'
            ? 'Narrow the completed release review'
            : 'Narrow the completed comparison',
      })),
      { value: 'open', label: 'Inspect a project workflow' },
      { value: 'cases', label: 'Review a workflow with saved examples' },
      ...(controls.comparison
        ? [{ value: 'history', label: 'Compare two finished project runs' }]
        : []),
    ],
  });
  if (signal.aborted) return;
  const selected = invitations.find((item) => 'repeat-' + item.source === choice);
  if (selected) {
    if (!selected.current()) return staleReview(flow);
    const decision = await flow.at(1).chord({
      message: 'Keep only the comparison question?',
      details: [
        'A fixed workflow cannot repeat discovery, reader choices or independent review.',
        'It cannot use project instructions, live roles, peer decisions or a prior selection.',
        'Supply all six counts at launch. No optional context, tools or model recipients.',
        'Start with synthetic examples. The original review and its permissions stay separate.',
      ],
      allow: 'Use three new pairs',
      deny: 'Keep review only',
    });
    if (signal.aborted || decision !== 'allow') return;
    if (!selected.current()) return staleReview(flow);
  }
  const pick = selected ? 'compare' : choice;
  if (controls.comparison && !signal.aborted && pick === 'history') {
    await compareRunFlow(options, flow, signal);
    return;
  }
  if (
    signal.aborted ||
    (pick !== 'compare' && pick !== 'joint-approval' && pick !== 'open' && pick !== 'cases')
  )
    return;
  const id = await flow.at(1).text({
    message: pick === 'open' || pick === 'cases' ? 'Project workflow ID' : 'New workflow ID',
    validate: (name) =>
      validProcedureId(name)
        ? undefined
        : 'Start with a lowercase letter. Use up to 48 lowercase letters or digits separated by single hyphens.',
  });
  if (typeof id !== 'string' || !validProcedureId(id) || signal.aborted) return;
  if (pick === 'open' || pick === 'cases') {
    const file = openProcedure(options, id, pick === 'cases');
    if (!file.cases) {
      const report = authoredGraph(file.source, file.path, options.home);
      if (file.current()) await inspectPages(flow, signal, 'Effective graph', report);
      return;
    }
    return { id, source: file.source, cases: file.cases, file, savedExamples: true };
  }
  const cases = suppliedExamples(pick, id);
  return { id, source: procedureDraft(cases, id), cases, file: undefined, savedExamples: false };
}
async function staleReview(flow: FramedChordFlow) {
  await flow.done({
    message: 'Review no longer available.',
    tone: 'failed',
    lines: ['Check the current result in Activity. No draft was created.'],
  });
  return undefined;
}
function summary(result: ExampleResult | undefined, total: number) {
  if (!result) return total + ' examples, untested';
  const passed = result.results.filter((e) => e.state === 'passed').length;
  const failed = result.results.filter((e) => e.state === 'failed').length;
  return result.complete
    ? 'Full rehearsal passed, ' + passed + ' examples'
    : passed +
        ' passed, ' +
        failed +
        ' failed, ' +
        (total - passed - failed) +
        ' untested, incomplete';
}
function report(result: ExampleResult) {
  return [
    summary(result, result.results.length),
    'Synthetic only, no live approvals, model calls, tools or costs.',
    ...result.missing.map((m) => 'Missing, ' + m),
    ...result.results.map(
      (r) =>
        r.id +
        ', ' +
        (r.earlier ? 'earlier result, ' : '') +
        r.state +
        (r.issue ? ', ' + r.issue : ''),
    ),
  ].join('\n');
}

async function runCases(
  flow: FramedChordFlow,
  signal: AbortSignal,
  procedure: Procedure,
  single: boolean,
  earlier: ExampleResult | undefined,
) {
  const suite = reviewProcedure(procedure.source, procedure.cases).suite;
  const id = single
    ? await flow.at(2).select({
        message: 'Choose an example',
        options: suite.cases.map((e) => ({ value: e.id, label: e.id })),
        escape: 'back',
      })
    : undefined;
  if (single && typeof id !== 'string') return;
  const examples = suite.cases.filter((e) => !single || e.id === id);
  if (!examples.length || signal.aborted) return;
  const text = examples.map((e) => JSON.stringify(e)).join('\n');
  if (!(await inspectPages(flow, signal, 'Synthetic inputs and expected outcomes', text, true)))
    return;
  const allow = await flow.at(2).chord({
    message: 'Rehearse locally?',
    details: [
      examples.length + ' examples, up to one minute',
      'Isolated engine, simulated time and decisions',
      'No models, tools, project access or writes.',
    ],
    allow: 'Rehearse',
    deny: 'Back',
  });
  if (allow !== 'allow' || signal.aborted) return;
  if (procedure.file && !procedure.file.current()) return;
  flow.at(2).busy('Checking examples locally…');
  return rehearseProcedure(
    procedure.source,
    procedure.cases,
    signal,
    typeof id === 'string' ? new Set([id]) : undefined,
    earlier,
  );
}

/** A late cancel closes the popup, but cannot reverse publication. Report
 * the final disposition through its host after native cleanup settles. */
export async function publishProcedureFile<T>(
  options: Pick<DraftHostOptions, 'onInterruptedSave'>,
  flow: Pick<FramedChordFlow, 'note' | 'committedNote'>,
  signal: AbortSignal,
  kind: 'workflow' | 'examples',
  publish: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  let confirmed = false;
  try {
    const result = await publish();
    confirmed = true;
    return result;
  } finally {
    if (signal.aborted) {
      const saveMessage = () => {
        if (kind === 'workflow') {
          if (confirmed) return 'Workflow saved. Examples were not saved.';
          return 'Check the workflow destination before retrying.';
        }
        if (confirmed) return 'Workflow and examples saved.';
        return 'Workflow already saved. Check the examples file before retrying.';
      };
      const message = saveMessage();
      try {
        if (options.onInterruptedSave) options.onInterruptedSave(message);
        else if (flow.committedNote) flow.committedNote(message);
        else flow.note(message);
      } catch {
        // The original outcome survives a retired host.
      }
    }
  }
}

async function save(
  options: DraftHostOptions,
  flow: FramedChordFlow,
  signal: AbortSignal,
  procedure: Procedure,
  status: string,
) {
  const { source, cases, id, file } = procedure;
  const title = file ? 'examples' : 'workflow';
  if (options.canSave?.() === false) return;
  const review = reviewProcedure(source, cases);
  const details = [status, 'Synthetic checks only. Launch separately.'];
  if (!file) {
    const draft = draftFromParsed(
      detectAndParse(source, 'procedure', 'review.relavium.yaml'),
      false,
      options,
    );
    if (draft.content !== source || draft.slug !== id)
      throw new CliError('invalid_invocation', 'Review the changed definition again.');
    const target = draftDestination(draft, options);
    const catalogCurrent = checkProcedureCatalog(options, id, target.parentIdentity === undefined);
    const init =
      target.parentIdentity === undefined
        ? prepareProjectInit(options.cwd, options.home, { repairCatalogs: true })
        : undefined;
    const lines = [
      target.display,
      ...(init?.directories.map((d) => 'Create ' + relative(options.cwd, d)) ?? []),
      ...details,
      source,
    ];
    if (!(await inspectPages(flow, signal, 'New workflow', lines.join('\n'), true))) return;
    const answer = await flow.at(2).chord({
      message: 'Save this new workflow?',
      details: [...details, 'Examples remain separate. No overwrite.'],
      allow: 'Save workflow',
      deny: 'Back',
    });
    if (answer !== 'allow' || signal.aborted) return;
    if (!catalogCurrent()) return stale(flow);
    flow.at(2).busy('Saving workflow…');
    const published = await publishProcedureFile(options, flow, signal, 'workflow', async () => {
      const saved = await saveDraft(draft, target, options, signal, init);
      try {
        options.onSaved?.(saved);
      } catch {
        flow.note('Workflow saved. Refresh the project list.');
      }
      return saved.identity;
    });
    if (signal.aborted) return;
    try {
      const current = openProcedure(options, id, false);
      assertAuthoredLaunchIdentity(published, current.path, options.cwd);
      if (current.source === source && current.current()) return { ...procedure, file: current };
    } catch {
      // The workflow is already published. Never offer the same write again.
    }
    throw new CliError(
      'invalid_invocation',
      'Workflow saved. Reload failed. Check the project catalog before saving examples.',
    );
  }
  if (procedure.savedExamples || !file.current()) return;
  const plan = planCaseSave(options, id, source, cases);
  const lines = [
    plan.display,
    ...details,
    'Review all public synthetic values. The file stays until removed.',
    cases,
  ];
  if (!(await inspectPages(flow, signal, 'New ' + title, lines.join('\n'), true))) return;
  const answer = await flow.at(2).chord({
    message: 'Save a separate file of examples?',
    details: [
      review.suite.cases.length + ' examples, no test results saved',
      ...details,
      'No workflow changes or overwrites.',
    ],
    allow: 'Save examples',
    deny: 'Back',
  });
  if (answer !== 'allow' || signal.aborted || !file.current()) return;
  flow.at(2).busy('Saving examples…');
  return {
    ...procedure,
    file: await publishProcedureFile(options, flow, signal, 'examples', () => plan.publish(signal)),
    savedExamples: true,
  };
}

async function stale(flow: FramedChordFlow) {
  await flow.done({
    message: 'Files changed. Results are historical.',
    lines: ['Reopen the current workflow before continuing.'],
    tone: 'failed',
  });
}

async function compareSaved(
  options: DraftHostOptions,
  flow: FramedChordFlow,
  signal: AbortSignal,
  prior: Procedure,
  result: ExampleResult,
) {
  const id = await flow.at(2).text({
    message: 'Second project workflow ID with examples',
    validate: (name) =>
      validProcedureId(name) && name !== prior.id
        ? undefined
        : 'Choose a different saved comparison.',
  });
  if (signal.aborted || typeof id !== 'string' || !validProcedureId(id) || id === prior.id) return;
  let file: ReturnType<typeof openProcedure>;
  let review: ReturnType<typeof reviewProcedure>;
  try {
    file = openProcedure(options, id, true);
    if (!file.cases) return flow.note('Choose a workflow with saved examples.');
    review = reviewProcedure(file.source, file.cases);
  } catch {
    flow.note('Cannot read the second workflow and its examples. Check the ID and saved files.');
    return;
  }
  const { source, cases } = file;
  if (!cases) return;
  if (review.suite.objective !== 'compare') {
    flow.note('Choose a workflow that compares supplied counts.');
    return;
  }
  const current = () => (!prior.file || prior.file.current()) && file.current();
  if (
    !(await inspectPages(
      flow,
      signal,
      'Review second workflow',
      [id, objectiveReport(review), source].join('\n'),
      true,
    )) ||
    signal.aborted
  )
    return;
  if (!current()) return stale(flow);
  const next = await runCases(
    flow,
    signal,
    { file, source, cases, id, savedExamples: true },
    false,
    undefined,
  );
  if (signal.aborted) return;
  if (!current()) return stale(flow);
  if (next)
    await compareExamples(
      flow,
      signal,
      reviewProcedure(prior.source, prior.cases),
      result.results,
      current,
      { review, ...next },
    );
}

export async function procedureFlow(
  options: DraftHostOptions,
  flow: FramedChordFlow,
  signal: AbortSignal,
  controls: ProcedureOptions,
) {
  let procedure = await select(options, flow, signal, controls);
  if (!controls.examples) return;
  if (!procedure) return;
  let result: ExampleResult | undefined;
  const initial = reviewProcedure(procedure.source, procedure.cases);
  const objective = objectiveReport(initial);
  if (!(await inspectPages(flow, signal, 'Outcome and exclusions', objective, true))) return;
  while (!signal.aborted) {
    options.assertAdmitting?.();
    const { source, cases, id, file, savedExamples } = procedure;
    if (file && !file.current()) return stale(flow);
    const status = summary(result, initial.suite.cases.length);
    const saveOutcome = () => {
      if (file) {
        if (savedExamples) return 'Workflow and examples saved';
        return 'Workflow saved, examples in memory';
      }
      return 'Local draft, closing discards this review';
    };
    const choice = await flow.at(2).select({
      message: 'Review ' + id,
      details: [status, saveOutcome(), 'No live execution. No inherited approvals.'],
      escape: 'back',
      options: [
        { value: 'goal', label: 'Review inputs and decisions' },
        { value: 'graph', label: 'Inspect effective graph' },
        { value: 'source', label: 'Read workflow YAML' },
        { value: 'examples', label: 'Inspect synthetic examples' },
        ...(controls.rehearsal
          ? [
              { value: 'one', label: 'Rehearse one example' },
              { value: 'all', label: 'Rehearse all examples' },
            ]
          : []),
        ...(result ? [{ value: 'results', label: 'Inspect results' }] : []),
        ...(controls.comparison &&
        result &&
        result.results.length > 1 &&
        initial.suite.objective === 'compare'
          ? [{ value: 'compare', label: 'Compare two examples' }]
          : []),
        ...(controls.comparison && result?.complete && initial.suite.objective === 'compare'
          ? [{ value: 'revision', label: 'Compare another saved workflow' }]
          : []),
        ...(!savedExamples && options.canSave?.() !== false
          ? [{ value: 'save', label: file ? 'Review saving examples' : 'Review saving workflow' }]
          : []),
        { value: 'done', label: 'Close review' },
      ],
    });
    if (signal.aborted || typeof choice !== 'string' || choice === 'done') return;
    if (file && !file.current()) return stale(flow);
    if ((choice === 'revision' || choice === 'compare') && !controls.comparison) return;
    if (choice === 'one' || choice === 'all') {
      if (!controls.rehearsal) return;
      const next = await runCases(flow, signal, procedure, choice === 'one', result);
      if (signal.aborted) return;
      if (file && !file.current()) return stale(flow);
      if (next) {
        result = next;
        await inspectPages(flow, signal, 'Rehearsal results', report(next));
      }
    } else if (choice === 'save') {
      try {
        const next = await save(options, flow, signal, procedure, status);
        if (next) procedure = next;
      } catch (cause) {
        if (!signal.aborted)
          await flow.done({
            message: file
              ? 'Check the examples file. Workflow already saved.'
              : 'Check the workflow destination before retrying.',
            tone: 'failed',
            lines: [flowText(toUserFacing(cause).message)],
          });
        return;
      }
    } else if (choice === 'revision' && result?.complete && initial.suite.objective === 'compare') {
      await compareSaved(options, flow, signal, procedure, result);
    } else if (choice === 'compare' && result && initial.suite.objective === 'compare') {
      await compareExamples(flow, signal, initial, result.results, () => !file || file.current());
    } else if (choice === 'results' && result)
      await inspectPages(flow, signal, 'Rehearsal results', report(result));
    else if (choice === 'goal')
      await inspectPages(flow, signal, 'Outcome and exclusions', objective);
    else if (choice === 'graph')
      await inspectPages(
        flow,
        signal,
        'Effective graph',
        authoredGraph(source, file?.path ?? id, options.home),
      );
    else if (choice === 'source') await inspectPages(flow, signal, 'Workflow YAML', source);
    else if (choice === 'examples') await inspectPages(flow, signal, 'Synthetic examples', cases);
  }
}

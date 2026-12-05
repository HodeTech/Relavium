import { randomUUID } from 'node:crypto';
import {
  explicitProjectArtifact,
  explicitlyReplacesDraft,
  type DirectAuthoringRequest,
} from './direct-request.js';
import { framedFlow, type FramedChordFlow } from '../home/framed-flow.js';
import { displayWidth, wrapLogicalLine, wrapWords } from '../render/tui/viewport.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { flowLine, flowText } from '../render/tui/flow-text.js';
import type {
  NativeChordPort,
  NativePromptFlow,
  NativePopupDescriptor,
} from '../render/tui/native-prompt-channel.js';
import { createClackPrompter } from './create-prompter.js';
import {
  draftDestination,
  draftFromParsed,
  sameDraftDestination,
  renameDraft,
  makeAgentStarterDraft,
  MAX_AUTHORING_REQUEST_CHARS,
  draftNextAction,
  generateDraft,
  makeManualDraft,
  makeStarterDraft,
  makeModelStarterDraft,
  saveDraft,
  type ArtifactDraft,
  type DraftDestination,
  type DraftHostOptions,
  type SavedDraft,
} from './draft.js';
import { CliError, isCliError, toUserFacing } from '../process/errors.js';
import { resolveProjectConfigDir } from './authoring.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { ProjectInitError } from './project-init.js';
import {
  generatePrivateDraft,
  preparePrivateDraft,
  type PrivateDraftOptions,
} from './private-drafts.js';
import { detectAndParse, type AuthoredKind } from '@relavium/authoring';
import { PrivateDraftStore } from './private-drafts-store.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { nativeWriteFailureFacts } from '../engine/tool-host/fs-native-write.js';
import { canTestDraft, testDraftOnText } from './draft-sample.js';

export interface AuthoringPort {
  readonly options: DraftHostOptions;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly current: () => ArtifactDraft | undefined;
  readonly setCurrent: (draft: ArtifactDraft | undefined, keptId?: string) => void;
  readonly privateStore?: PrivateDraftStore;
  readonly currentReceipt: () => string | undefined;
  readonly currentIsKept: () => boolean;
  readonly markCurrentKept: (id: string) => void;
  readonly lastRequest: () => string | undefined;
  readonly rememberRequest: (request: string | undefined) => void;
}
export function createAuthoringPort(
  options: DraftHostOptions,
  flow: AuthoringPort['flow'],
): AuthoringPort {
  let current: ArtifactDraft | undefined;
  let request: string | undefined;
  let receipt: string | undefined;
  let kept = false;
  const owner = options.ownerSessionId;
  const privateStore =
    owner === undefined || owner.length === 0 || owner.length > 128
      ? undefined
      : new PrivateDraftStore({
          home: options.home,
          ownerSessionId: owner,
          assertAdmitting: () => options.assertAdmitting?.(),
          canKeep: () => options.canSave?.() !== false,
        });
  return {
    ...(privateStore === undefined ? {} : { privateStore }),
    currentReceipt: () => receipt,
    currentIsKept: () => kept,
    markCurrentKept: (id) => {
      if (receipt === id) kept = true;
    },
    options,
    flow,
    current: () => current,
    lastRequest: () => request,
    rememberRequest: (value) => {
      request = value;
    },
    setCurrent: (draft, keptId) => {
      if (current !== draft) {
        receipt = draft?.reviewOnly === true ? (keptId ?? randomUUID()) : undefined;
        kept = draft?.reviewOnly === true && keptId !== undefined;
      }
      current = draft;
    },
  };
}

export type AuthoringChoice =
  | 'wizard'
  | 'describe'
  | 'preview-workflow'
  | 'preview-agent'
  | 'validate-yaml'
  | 'reopen-private'
  | 'starter'
  | 'model-starter'
  | 'agent-starter'
  | 'retry-description'
  | 'resume';
export type AuthoringResult =
  | { readonly kind: 'closed' }
  | { readonly kind: 'open-author' }
  | { readonly kind: 'saved'; readonly draft: SavedDraft };

export function authoringChoices(
  port: AuthoringPort,
  authorOnly = false,
): readonly { value: AuthoringChoice; label: string; hint?: string }[] {
  return [
    ...(port.lastRequest() === undefined
      ? []
      : [
          {
            value: 'retry-description' as const,
            label: 'Retry previous description',
            hint: 'Generate again using the same description',
          },
        ]),
    ...(port.current() === undefined
      ? []
      : [
          {
            value: 'resume' as const,
            label: port.currentIsKept() ? 'Review current kept draft' : 'Resume unsaved draft',
          },
        ]),
    {
      value: 'describe',
      label: 'Create project workflow',
      hint:
        port.options.generate === undefined
          ? 'Open a chat with your configured model'
          : 'Generate, then separately review project save and launch',
    },
    ...(port.options.generate === undefined
      ? []
      : [
          {
            value: 'preview-workflow' as const,
            label: 'Prepare a private workflow',
            hint: 'Review and keep a draft; private execution is not available yet',
          },
          {
            value: 'preview-agent' as const,
            label: 'Prepare a private agent',
            hint: 'Review and keep a draft; private execution is not available yet',
          },
        ]),
    {
      value: 'validate-yaml',
      label: 'Validate YAML for review',
      hint: 'Offline; model routes require installed verified metadata',
    },
    ...(port.privateStore === undefined
      ? []
      : [{ value: 'reopen-private' as const, label: 'Manage privately kept drafts' }]),
    ...(authorOnly
      ? []
      : [
          {
            value: 'wizard' as const,
            label: 'Guided agent or workflow',
            hint: 'Choose fields yourself',
          },
          {
            value: 'starter' as const,
            label: 'First workflow',
            hint: 'Runs without a model or API key',
          },
          ...(port.options.route === undefined
            ? []
            : [
                {
                  value: 'model-starter' as const,
                  label: 'Text summary workflow',
                  hint: 'Uses your configured model',
                },
                {
                  value: 'agent-starter' as const,
                  label: 'Text reviewer agent',
                  hint: 'Uses your configured model',
                },
              ]),
        ]),
  ];
}
function accepted(value: string | symbol): value is AuthoringChoice {
  return (
    value === 'wizard' ||
    value === 'describe' ||
    value === 'preview-workflow' ||
    value === 'preview-agent' ||
    value === 'validate-yaml' ||
    value === 'reopen-private' ||
    value === 'starter' ||
    value === 'model-starter' ||
    value === 'agent-starter' ||
    value === 'retry-description' ||
    value === 'resume'
  );
}
const overview = (text: string, width = 50): string => clipLine(flowText(text), width);
const closed: AuthoringResult = { kind: 'closed' };

export function previewRows(content: string): string[] {
  return redactSourceExcerpt(content)
    .split('\n')
    .flatMap((line, index) => {
      // Preserve every distinction lost by the terminal safety projection. Escaped lines
      // show their precise Unicode code points, with explicit line and continuation markers.
      const safe = flowLine(line);
      const encoded = safe !== line;
      const shown = encoded
        ? Array.from(
            line,
            (char) => `U+${char.codePointAt(0)?.toString(16).toUpperCase() ?? '0'}`,
          ).join(' ')
        : line;
      const parts = encoded ? wrapWords(shown, 44) : wrapLogicalLine(shown, 44);
      const first = `L${index + 1}${encoded ? '~ ' : ' '}`;
      const continuation = encoded ? '+~ ' : '+ ';
      return parts.map((part, offset) => (offset === 0 ? first : continuation) + part);
    });
}

async function wizardDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
): Promise<ArtifactDraft | undefined> {
  const gather = createClackPrompter({
    select: (options) => flow.at(1).select(options),
    text: ({ message, validate }) =>
      flow.at(1).text({ message, ...(validate === undefined ? {} : { validate }) }),
    isCancel: (answer): answer is symbol => typeof answer === 'symbol',
  });
  const spec = await gather.gather();
  return spec === null || signal.aborted ? undefined : makeManualDraft(spec, port.options);
}

async function describeDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  retry: boolean,
): Promise<ArtifactDraft | undefined> {
  const request = retry
    ? port.lastRequest()
    : await flow.at(1).text({
        message:
          'Describe your workflow. Your words will be sent to the current model; no tools or chat history are sent.',
        validate: (text) =>
          text.trim().length === 0 || text.length > MAX_AUTHORING_REQUEST_CHARS
            ? 'Describe the workflow in 1–4,096 characters.'
            : undefined,
      });
  if (typeof request !== 'string' || signal.aborted) return undefined;
  port.rememberRequest(request);
  flow.at(1).busy('Drafting and validating YAML…');
  return generateDraft(request, port.options, signal);
}

function privateOptions(port: AuthoringPort): PrivateDraftOptions {
  return {
    ...port.options,
    // The legacy popup port does not prove the live parent grant; new drafts
    // are tool-free until that trusted host fact is wired.
    parentGrants: () => new Set<string>(),
    assertAdmitting: () => port.options.assertAdmitting?.(),
  };
}

async function previewPrivate(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  kind: AuthoredKind,
): Promise<ArtifactDraft | undefined> {
  const request = await flow.at(1).text({
    message: `Describe the ${kind}. Only this request is sent to the current model; no history or tools.`,
    validate: (value) =>
      value.trim().length === 0 || value.length > MAX_AUTHORING_REQUEST_CHARS
        ? 'Enter a description in 1–4,096 characters.'
        : undefined,
  });
  if (typeof request !== 'string' || signal.aborted) return undefined;
  flow.at(1).busy('Drafting and validating YAML…');
  return (await generatePrivateDraft(kind, request, privateOptions(port), signal)).draft;
}

async function validatePasted(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
): Promise<ArtifactDraft | undefined> {
  const kind = await flow.at(1).select({
    message: 'What kind of definition?',
    options: [
      { value: 'workflow', label: 'Workflow' },
      { value: 'agent', label: 'Agent' },
    ],
  });
  if ((kind !== 'workflow' && kind !== 'agent') || signal.aborted) return undefined;
  const content = await flow.at(1).text({
    message:
      'Single-line flow YAML or JSON (4,096 chars). No provider call; model routes require installed verified metadata.',
    validate: (value) =>
      value.trim().length === 0 || value.length > MAX_AUTHORING_REQUEST_CHARS
        ? 'Enter a definition in 1–4,096 characters.'
        : undefined,
  });
  if (typeof content !== 'string' || signal.aborted) return undefined;
  return preparePrivateDraft(kind, content, privateOptions(port)).draft;
}

async function confirmsReplacement(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
): Promise<boolean> {
  const current = port.current();
  if (current === undefined) return !signal.aborted;
  const replace = await flow.at(0).select({
    message: port.currentIsKept()
      ? 'A kept draft is open. Replace the current preview?'
      : 'An unsaved draft is open. Replace it?',
    options: [
      { value: 'keep', label: 'Keep existing draft' },
      { value: 'replace', label: 'Replace with new draft' },
    ],
    initialValue: 'keep',
  });
  return replace === 'replace' && !signal.aborted && port.current() === current;
}

type KeptDraft = ReturnType<PrivateDraftStore['list']>[number];
function keptDraftLabel(item: KeptDraft): string {
  try {
    const parsed = detectAndParse(
      item.content,
      'kept draft',
      item.kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
    );
    return `${item.kind} · ${overview(parsed.slug, 24)} · ${item.id.slice(0, 8)}`;
  } catch {
    // Obsolete definitions still need an identifiable discard action.
    return `${item.kind} · ${item.id.slice(0, 8)}`;
  }
}

async function discardKept(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  item: Pick<KeptDraft, 'id' | 'digest'>,
  stillCurrent?: () => boolean,
): Promise<boolean> {
  const store = port.privateStore;
  if (store === undefined || port.options.canSave?.() === false || signal.aborted) return false;
  const answer = await flow.at(2).chord({
    message: 'Discard this privately kept definition?',
    details: ['Only this kept definition is removed. No project files change.'],
    allow: 'Discard draft',
    deny: 'Keep draft',
  });
  if (
    answer !== 'allow' ||
    signal.aborted ||
    port.options.canSave?.() === false ||
    stillCurrent?.() === false
  )
    return false;
  store.discard(item.id, item.digest);
  const current = port.current();
  if (
    current !== undefined &&
    port.currentReceipt() === item.id &&
    workflowSourceDigest(current.content) === item.digest
  )
    port.setCurrent(undefined);
  await flow.done({ message: 'Private draft discarded.', lines: [] });
  return true;
}

async function prepareDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  choice: AuthoringChoice,
): Promise<ArtifactDraft | undefined> {
  switch (choice) {
    case 'resume':
      return port.current();
    case 'preview-workflow':
      return previewPrivate(port, flow, signal, 'workflow');
    case 'preview-agent':
      return previewPrivate(port, flow, signal, 'agent');
    case 'validate-yaml':
      return validatePasted(port, flow, signal);
    case 'reopen-private': {
      const drafts = port.privateStore?.list() ?? [];
      if (drafts.length === 0) {
        await flow.fail(1, 'No kept drafts.', 'This session has no privately kept definitions.');
        return undefined;
      }
      const selected = await flow.at(1).select({
        message: 'Choose a privately kept definition.',
        options: drafts.map((item) => ({ value: item.id, label: keptDraftLabel(item) })),
      });
      const draft = drafts.find((item) => item.id === selected);
      if (signal.aborted || draft === undefined) return undefined;
      const action = await flow.at(1).select({
        message: keptDraftLabel(draft),
        options: [
          { value: 'review', label: 'Revalidate and review' },
          ...(port.options.canSave?.() === false
            ? []
            : [{ value: 'discard', label: 'Discard kept draft' }]),
          { value: 'close', label: 'Close' },
        ],
      });
      if (signal.aborted) return undefined;
      if (action === 'discard') {
        await discardKept(port, flow, signal, draft);
        return undefined;
      }
      if (action !== 'review' || !(await confirmsReplacement(port, flow, signal))) return undefined;
      // A different process may have discarded the selection while the popup awaited an answer.
      const fresh = port.privateStore
        ?.list()
        .find((item) => item.id === draft.id && item.digest === draft.digest);
      if (signal.aborted) return undefined;
      if (fresh === undefined) {
        await flow.fail(1, 'Kept draft changed.', 'Reopen the list to see current definitions.');
        return undefined;
      }
      const reopened = preparePrivateDraft(fresh.kind, fresh.content, privateOptions(port));
      if (signal.aborted) return undefined;
      if (reopened.digest !== fresh.digest) {
        await flow.fail(
          1,
          'Kept definition needs a fresh review.',
          'Canonical bytes changed. Discard or validate a new definition explicitly.',
        );
        return undefined;
      }
      port.setCurrent(reopened.draft, fresh.id);
      return reopened.draft;
    }
    case 'wizard':
      return wizardDraft(port, flow, signal);
    case 'starter':
      return makeStarterDraft(port.options);
    case 'model-starter':
      return makeModelStarterDraft(port.options);
    case 'agent-starter':
      return makeAgentStarterDraft(port.options);
    case 'describe':
    case 'retry-description':
      return describeDraft(port, flow, signal, choice === 'retry-description');
  }
}

const REVIEW_PAGE_SIZE = 5;
type ReviewDestination =
  | { readonly ok: true; readonly value: DraftDestination }
  | { readonly ok: false; readonly reason: string };
interface ReviewState {
  draft: ArtifactDraft;
  rows: string[];
  pages: number;
  page: number;
  reviewedDestination: DraftDestination | undefined;
}
function reviewState(draft: ArtifactDraft): ReviewState {
  const rows = previewRows(draft.content);
  return { draft, rows, pages: pageCount(rows), page: 0, reviewedDestination: undefined };
}
function pageCount(rows: readonly string[]): number {
  return Math.max(1, Math.ceil(rows.length / REVIEW_PAGE_SIZE));
}
function reviewDestination(draft: ArtifactDraft, port: AuthoringPort): ReviewDestination {
  if (draft.reviewOnly === true)
    return {
      ok: false,
      reason: 'No project files — private draft.',
    };
  try {
    return { ok: true, value: draftDestination(draft, port.options) };
  } catch (cause) {
    return { ok: false, reason: toUserFacing(cause).message };
  }
}
function destinationNeedsDetails(destination: ReviewDestination): boolean {
  return (
    destination.ok &&
    (displayWidth(destination.value.display) > 50 ||
      flowText(destination.value.display) !== destination.value.display)
  );
}

function reviewDetails(
  state: ReviewState,
  destination: ReviewDestination,
  plan: boolean,
  needsReview: boolean,
): string[] {
  const { draft } = state;
  return [
    destination.ok ? overview(destination.value.display) : overview(destination.reason),
    draft.routes.length === 0
      ? 'No model required'
      : `Model routes: ${draft.routes.length} · tools: ${draft.tools.length}`,
    ...(draft.reviewOnly === true
      ? ['Review only: cannot publish or execute.']
      : draft.generated
        ? ['Model may receive project data; no commands or writes.']
        : []),
    ...(draft.notices.length === 0 ? [] : [`${draft.notices.length} advisories · review details`]),
    ...(plan ? ['Plan mode: draft and inspect only.'] : []),
    ...(needsReview && !plan ? ['Review the full destination before saving.'] : []),
  ];
}
async function reviewPrompt(port: AuthoringPort, flow: FramedChordFlow, state: ReviewState) {
  const destination = reviewDestination(state.draft, port);
  const requiresDetails = destinationNeedsDetails(destination);
  const needsReview =
    requiresDetails &&
    destination.ok &&
    (state.reviewedDestination === undefined ||
      !sameDraftDestination(destination.value, state.reviewedDestination));
  const plan = port.options.canSave?.() === false;
  const writable = destination.ok && !needsReview && !plan;
  const sampleTestAvailable = !plan && canTestDraft(state.draft, port.options);
  const selected = await flow.at(2).select({
    message: `${state.draft.kind} · ${overview(state.draft.slug, 23)} · validated YAML`,
    details: reviewDetails(state, destination, plan, needsReview),
    options: [
      {
        value: 'inspect',
        label: 'Inspect YAML',
        hint: `${state.pages} page${state.pages === 1 ? '' : 's'}`,
      },
      ...(sampleTestAvailable
        ? [{ value: 'test-sample', label: 'Test reviewed agent on text' }]
        : []),
      ...(writable ? [{ value: 'save', label: 'Save to project' }] : []),
      ...(state.draft.reviewOnly === true ? [] : [{ value: 'rename', label: 'Rename draft' }]),
      ...(state.draft.reviewOnly === true && port.privateStore !== undefined && !plan
        ? port.currentIsKept()
          ? [
              {
                value: 'discard-privately',
                label: 'Discard kept draft',
                hint: 'Remove this private definition',
              },
            ]
          : [
              {
                value: 'keep-privately',
                label: 'Keep privately',
                hint: 'Store reviewed definition outside project',
              },
            ]
        : []),
      {
        value: 'details',
        label: needsReview && !plan ? 'Review destination to save' : 'Inspect details',
      },
      {
        value: 'close',
        label: port.currentIsKept()
          ? 'Close'
          : state.draft.reviewOnly === true || plan
            ? 'Keep in memory and close'
            : 'Keep draft and close',
      },
    ],
  });
  return { selected, destination, requiresDetails, writable };
}

async function renameReview(
  port: AuthoringPort,
  flow: FramedChordFlow,
  state: ReviewState,
): Promise<void> {
  const name = await flow.at(2).text({
    message: 'New artifact name',
    validate: (value) => (value.trim() === '' ? 'Name is required.' : undefined),
  });
  if (typeof name !== 'string') return;
  try {
    const draft = renameDraft(state.draft, name, port.options);
    port.setCurrent(draft);
    Object.assign(state, reviewState(draft));
  } catch (cause) {
    flow.note(flowText(toUserFacing(cause).message));
  }
}
function detailRows(draft: ArtifactDraft, destination: ReviewDestination): string[] {
  return previewRows(
    [
      destination.ok ? `Destination: ${destination.value.display}` : destination.reason,
      ...(destination.ok ? [`Full path: ${destination.value.path}`] : []),
      ...draft.routes.map((route) => `Model: ${route}`),
      ...draft.tools.map((tool) => `Tool: ${tool}`),
      ...draft.notices.map((notice) => `Advisory: ${notice}`),
    ].join('\n'),
  );
}

function inspectPage(
  flow: FramedChordFlow,
  viewing: readonly string[],
  page: number,
  viewPages: number,
  details: boolean,
) {
  const rows = viewing.slice(page * REVIEW_PAGE_SIZE, (page + 1) * REVIEW_PAGE_SIZE);
  const encoded = rows.some((line) => /^(?:L\d+|\+)~ /u.test(line));
  return flow.at(2).select({
    message: `${details ? 'Destination and models' : 'YAML preview'} · ${page + 1}/${viewPages}${encoded ? ' · ~ = code points' : ''}`,
    details: rows,
    options: [
      ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
      ...(page + 1 < viewPages ? [{ value: 'next', label: 'Next page' }] : []),
      { value: 'review', label: 'Back to review' },
    ],
  });
}

async function inspectReview(
  flow: FramedChordFlow,
  signal: AbortSignal,
  state: ReviewState,
  destination: ReviewDestination,
  details: boolean,
): Promise<void> {
  const viewing = details ? detailRows(state.draft, destination) : state.rows;
  const viewPages = pageCount(viewing);
  if (details) state.page = 0;
  state.page = Math.min(state.page, viewPages - 1);
  for (;;) {
    const selected = await inspectPage(flow, viewing, state.page, viewPages, details);
    if (signal.aborted) return;
    if (details && destination.ok && state.page === viewPages - 1 && selected === 'review')
      state.reviewedDestination = destination.value;
    if (selected === 'next') state.page++;
    else if (selected === 'previous') state.page--;
    else return;
  }
}

async function reportSaveFailure(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  cause: unknown,
): Promise<boolean> {
  const facts = nativeWriteFailureFacts(cause);
  if (facts?.primary === 'cancelled' && facts.cleanup !== 'uncertain') return false;
  if (
    facts !== undefined ||
    (cause instanceof ProjectInitError && cause.reason === 'cleanup_incomplete')
  ) {
    port.setCurrent(undefined);
    // Do not offer an automatic retry after a publication fault with uncertain effects.
    await flow.done({
      message: 'Save did not complete cleanly.',
      tone: 'failed',
      lines: ['Check the destination before retrying.'],
    });
  } else if (!signal.aborted) {
    if (isCliError(cause) && cause.code === 'invalid_invocation') {
      flow.note(flowText(toUserFacing(cause).message));
      return true;
    }
    await flow.fail(2, 'Cannot save or prepare the draft.', flowText(toUserFacing(cause).message));
  }
  return false;
}
async function confirmSave(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  draft: ArtifactDraft,
  destination: DraftDestination,
  requiresDetails: boolean,
): Promise<SavedDraft | 'retry' | undefined> {
  const answer = await flow.at(2).chord({
    message: 'Save this exact reviewed YAML as a new project file?',
    details: [
      overview(destination.display),
      ...(requiresDetails ? ['Full destination reviewed in Details.'] : []),
      'No existing file will be replaced. Saving does not run the workflow.',
      ...(destination.parentIdentity === undefined
        ? ['Missing project catalog directories will be initialized.']
        : []),
    ],
    allow: 'Save draft',
    deny: 'Keep draft',
  });
  if (answer !== 'allow' || signal.aborted) return undefined;
  flow.at(2).busy('Saving reviewed YAML…');
  try {
    const saved = await saveDraft(draft, destination, port.options, signal);
    port.setCurrent(undefined);
    return saved;
  } catch (cause) {
    return (await reportSaveFailure(port, flow, signal, cause)) ? 'retry' : undefined;
  }
}

const SAMPLE_RESULT_ROWS = 300;

/** The surrounding legacy authoring flow displays general review faults.
 * A sample request owns accounted model work, whose unexpected failures
 * must instead reach its invocation owner even when a stop key races them. */
class SampleInfrastructureFailure extends Error {
  constructor(cause: unknown) {
    super('Sample evaluation infrastructure failed.', { cause });
  }
}

function sampleTextIssue(sample: string): string | undefined {
  if (sample.trim() === '' || sample.length > MAX_AUTHORING_REQUEST_CHARS)
    return 'Enter sample text in 1–4,096 characters.';
  if (redactSourceExcerpt(sample) !== sample)
    return 'Remove recognized credential values from the sample.';
  return undefined;
}

/** The sample is display-only. Its untrusted result can never provide popup
 * options, terminal commands, conversation context or a new draft. */
function sampleResultRows(text: string): readonly string[] {
  const rows: string[] = [];
  for (const line of redactSourceExcerpt(text).split(/\r?\n/u)) {
    for (const row of wrapLogicalLine(flowLine(line), 44)) {
      if (rows.length === SAMPLE_RESULT_ROWS) return [...rows, 'Additional sample output omitted.'];
      rows.push(row);
    }
  }
  return rows.length === 0 ? ['No text was returned.'] : rows;
}

async function confirmDraftSample(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  step: number,
  draft: ArtifactDraft,
  receipt: string,
  sample: string,
  resultStep = step,
): Promise<void> {
  const stillCurrent = (): boolean => port.current() === draft && port.currentReceipt() === receipt;
  const issue = sampleTextIssue(sample);
  if (signal.aborted) return;
  if (issue !== undefined) {
    await flow.fail(step, 'Sample text not accepted.', issue, { escape: 'back' });
    return;
  }
  if (!stillCurrent() || !canTestDraft(draft, port.options)) {
    await flow.fail(
      step,
      'Sample test unavailable.',
      'Review the current tool-free agent in a non-Plan mode.',
      { escape: 'back' },
    );
    return;
  }
  port.options.assertAdmitting?.();
  const route = draft.routes.join(', ');
  const parsed = detectAndParse(draft.content, 'current agent sample', '.agent.yaml');
  if (parsed.kind !== 'agent') throw new CliError('invalid_invocation', 'Review an agent draft.');
  const guidance = parsed.definition.system_prompt;
  const guidanceLine = `Instructions: ${guidance}`;
  const inputLine = `Sample: ${sample}`;
  const fullPreview =
    overview(draft.slug, 44) !== draft.slug ||
    overview(route, 44) !== route ||
    overview(guidanceLine, 44) !== guidanceLine ||
    flowLine(guidanceLine) !== guidanceLine ||
    overview(inputLine, 44) !== inputLine ||
    flowLine(inputLine) !== inputLine;
  if (fullPreview) {
    const rows = previewRows(
      `Agent: ${draft.slug}\nModel: ${route}\nInstructions:\n${guidance}\nSample:\n${sample}`,
    );
    const pages = pageCount(rows);
    let page = 0;
    while (!signal.aborted && stillCurrent()) {
      const answer = await flow.at(step).select({
        message: `Review exact guidance and sample · ${page + 1}/${pages}`,
        initialValue: page + 1 < pages ? 'next' : 'confirm',
        details: rows.slice(page * REVIEW_PAGE_SIZE, (page + 1) * REVIEW_PAGE_SIZE),
        options: [
          ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
          ...(page + 1 < pages
            ? [{ value: 'next', label: 'Next page' }]
            : [{ value: 'confirm', label: 'Continue to confirmation' }]),
          { value: 'close', label: 'Cancel sample test' },
        ],
      });
      if (answer === 'previous') page--;
      else if (answer === 'next') page++;
      else if (answer === 'confirm') break;
      else return;
    }
    if (signal.aborted || !stillCurrent() || !canTestDraft(draft, port.options)) return;
  }
  const answer = await flow.at(step).chord({
    message: 'Test this reviewed agent on the supplied sample once?',
    details: [
      overview(draft.slug, 44),
      overview(route, 44),
      fullPreview ? 'Full guidance, sample and model reviewed.' : overview(guidanceLine, 44),
      fullPreview ? `Sample: ${sample.length} characters` : overview(inputLine, 44),
      'One request · tools: none · chat budget',
      'No agent/workflow run or save.',
    ],
    allow: 'Test sample',
    deny: 'Cancel',
  });
  if (answer !== 'allow' || signal.aborted) return;
  if (!stillCurrent() || !canTestDraft(draft, port.options)) {
    await flow.fail(step, 'Sample test unavailable.', 'The reviewed draft or route changed.', {
      escape: 'back',
    });
    return;
  }
  port.options.assertAdmitting?.();
  flow.at(step).busy('Testing draft on text…');
  try {
    const result = await testDraftOnText(draft, sample, port.options, signal);
    if (signal.aborted || result.kind === 'cancelled' || !stillCurrent()) return;
    port.options.assertAdmitting?.();
    const rows = sampleResultRows(result.text);
    const pages = Math.max(1, Math.ceil(rows.length / (REVIEW_PAGE_SIZE - 1)));
    let page = 0;
    while (!signal.aborted && stillCurrent()) {
      const selected = await flow.at(resultStep).select({
        message: `Sample result · ${page + 1}/${pages}`,
        details: [
          ...rows.slice(page * (REVIEW_PAGE_SIZE - 1), (page + 1) * (REVIEW_PAGE_SIZE - 1)),
          `Tokens: ${result.usage.input} in · ${result.usage.output} out`,
        ],
        options: [
          ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
          ...(page + 1 < pages ? [{ value: 'next', label: 'Next page' }] : []),
          { value: 'close', label: 'Close sample result' },
        ],
      });
      if (selected === 'previous') page--;
      else if (selected === 'next') page++;
      else return;
    }
  } catch (cause) {
    if (signal.aborted && cause === signal.reason) return;
    if (signal.aborted || !isCliError(cause)) throw cause;
    await flow.fail(step, 'Sample test did not complete.', flowText(toUserFacing(cause).message), {
      escape: 'back',
    });
  }
}

/** Explicit literal composer action, bound to the current reviewed private
 * agent. Confirmation still belongs to the native user-owned chord. */
export async function runDraftSampleFlow(port: AuthoringPort, sample: string): Promise<void> {
  const flow = framedFlow(port.flow, {
    title: 'Test draft',
    origin: 'chat',
    stepNames: ['Confirm', 'Result'],
    progress: 'manual',
  });
  const signal = flow.begin();
  try {
    const draft = port.current();
    const receipt = port.currentReceipt();
    if (draft === undefined || receipt === undefined || !canTestDraft(draft, port.options)) {
      await flow.fail(
        0,
        'Sample test unavailable.',
        'Review a tool-free agent in a non-Plan mode.',
      );
      return;
    }
    await confirmDraftSample(port, flow, signal, 0, draft, receipt, sample, 1);
  } finally {
    await flow.end();
  }
}

async function reviewDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  draft: ArtifactDraft,
): Promise<SavedDraft | undefined> {
  const state = reviewState(draft);
  while (!signal.aborted) {
    const { selected, destination, requiresDetails, writable } = await reviewPrompt(
      port,
      flow,
      state,
    );
    if (typeof selected !== 'string' || selected === 'close' || signal.aborted) return undefined;
    switch (selected) {
      case 'test-sample': {
        const receipt = port.currentReceipt();
        if (receipt === undefined || !canTestDraft(state.draft, port.options)) break;
        const sample = await flow.at(2).text({
          message: 'Sample text (one line). For multiline text, use “test draft:” in chat.',
          validate: sampleTextIssue,
          escape: 'back',
        });
        if (typeof sample === 'string') {
          try {
            await confirmDraftSample(port, flow, signal, 2, state.draft, receipt, sample);
          } catch (cause) {
            throw new SampleInfrastructureFailure(cause);
          }
        }
        break;
      }
      case 'keep-privately': {
        const id = port.currentReceipt();
        if (
          id !== undefined &&
          state.draft.reviewOnly === true &&
          !port.currentIsKept() &&
          port.options.canSave?.() !== false &&
          port.privateStore !== undefined
        ) {
          const answer = await flow.at(2).chord({
            message: 'Keep this reviewed definition in private local storage?',
            details: ['No project files, provider requests or execution.'],
            allow: 'Keep privately',
            deny: 'Do not keep',
          });
          if (
            answer === 'allow' &&
            !signal.aborted &&
            port.current() === state.draft &&
            !port.currentIsKept() &&
            port.currentReceipt() === id
          ) {
            port.privateStore.keep({
              id,
              draft: state.draft,
              digest: workflowSourceDigest(state.draft.content),
            });
            port.markCurrentKept(id);
            flow.note('Definition kept privately.');
          }
        }
        break;
      }
      case 'discard-privately': {
        const id = port.currentReceipt();
        const store = port.privateStore;
        if (
          id === undefined ||
          store === undefined ||
          state.draft.reviewOnly !== true ||
          !port.currentIsKept() ||
          port.options.canSave?.() === false ||
          port.current() !== state.draft
        )
          break;
        const discarded = await discardKept(
          port,
          flow,
          signal,
          { id, digest: workflowSourceDigest(state.draft.content) },
          () =>
            port.current() === state.draft && port.currentReceipt() === id && port.currentIsKept(),
        );
        if (discarded) return undefined;
        break;
      }
      case 'rename':
        await renameReview(port, flow, state);
        break;
      case 'inspect':
      case 'details':
        await inspectReview(flow, signal, state, destination, selected === 'details');
        break;
      case 'save':
        if (destination.ok && writable) {
          const saved = await confirmSave(
            port,
            flow,
            signal,
            state.draft,
            destination.value,
            requiresDetails,
          );
          if (saved !== 'retry') return saved;
          state.reviewedDestination = undefined;
        }
        break;
    }
  }
  return undefined;
}
async function showSaved(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  saved: SavedDraft,
): Promise<boolean> {
  if (signal.aborted) return false;
  if (saved.kind === 'workflow' && port.options.launch !== undefined) {
    const action = await flow.at(3).select({
      message: 'Saved workflow',
      details: [overview(saved.display), 'Launching asks separately for inputs and confirmation.'],
      options: [
        { value: 'close', label: 'Close' },
        { value: 'run', label: 'Run workflow' },
      ],
      initialValue: 'close',
    });
    return action === 'run' && !signal.aborted;
  }
  await flow.done({
    message: `Saved ${saved.kind}`,
    target: overview(saved.display),
    lines: [draftNextAction(saved, port.options)],
  });
  return false;
}

export type ForegroundDraftResult =
  | { readonly kind: 'prepared'; readonly draft: ArtifactDraft }
  | { readonly kind: 'existing' }
  | { readonly kind: 'cancelled' };

/** ADR-0197: explicit literal user preparation, not a model tool or execution grant. */
export async function prepareForegroundDraft(
  port: AuthoringPort,
  request: DirectAuthoringRequest,
  signal: AbortSignal,
  onPreparing?: () => void,
): Promise<ForegroundDraftResult> {
  const prior = port.current();
  if (prior !== undefined && !explicitlyReplacesDraft(request.description))
    return { kind: 'existing' };
  if (signal.aborted) return { kind: 'cancelled' };
  const project = explicitProjectArtifact(request);
  if (project) {
    if (port.options.canSave?.() === false)
      throw new CliError('invalid_invocation', 'Plan mode can prepare private previews only.');
    // No directory is created by this check. A project request does not
    // silently switch to the private producer or vice versa.
    resolveProjectConfigDir(port.options.cwd, port.options.home);
  }
  port.options.assertAdmitting?.();
  onPreparing?.();
  const candidate = await generatePrivateDraft(
    request.kind,
    request.description,
    privateOptions(port),
    signal,
  );
  if (signal.aborted || port.current() !== prior) return { kind: 'cancelled' };
  port.options.assertAdmitting?.();
  if (project && port.options.canSave?.() === false)
    throw new CliError('invalid_invocation', 'Plan mode can prepare private previews only.');
  const draft = project
    ? draftFromParsed(
        detectAndParse(
          candidate.draft.content,
          'generated artifact',
          request.kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
        ),
        true,
        port.options,
      )
    : candidate.draft;
  if (signal.aborted || port.current() !== prior) return { kind: 'cancelled' };
  port.rememberRequest(undefined);
  port.setCurrent(draft);
  return { kind: 'prepared', draft };
}

export async function runAuthoringFlow(
  port: AuthoringPort,
  origin: NativePopupDescriptor['origin'],
  authorOnly = false,
  choice?: AuthoringChoice,
): Promise<AuthoringResult> {
  const flow = framedFlow(port.flow, {
    title: authorOnly ? '/author' : '/create',
    origin,
    stepNames: ['Choose', 'Draft', 'Review', 'Done'],
    progress: 'manual',
  });
  const signal = flow.begin();
  let saved: SavedDraft | undefined;
  let launch = false;
  try {
    const value =
      choice ??
      (await flow.at(0).select({
        message: 'Choose an authoring action',
        options: authoringChoices(port, authorOnly),
      }));
    if (!accepted(value)) return closed;
    if (value === 'describe' && port.options.generate === undefined) return { kind: 'open-author' };
    if (
      value !== 'resume' &&
      value !== 'reopen-private' &&
      !(await confirmsReplacement(port, flow, signal))
    )
      return closed;
    const draft = await prepareDraft(port, flow, signal, value);
    if (draft === undefined || signal.aborted) return closed;
    port.setCurrent(draft);
    saved = await reviewDraft(port, flow, signal, draft);
    if (saved !== undefined) launch = await showSaved(port, flow, signal, saved);
  } catch (cause) {
    if (cause instanceof SampleInfrastructureFailure) throw cause.cause;
    if (!signal.aborted)
      await flow.fail(
        2,
        'Cannot save or prepare the draft.',
        flowText(toUserFacing(cause).message),
      );
  } finally {
    await flow.end();
  }
  if (saved === undefined) return closed;
  if (launch && port.options.launch !== undefined) await port.options.launch(saved);
  return { kind: 'saved', draft: saved };
}

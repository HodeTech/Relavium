import {
  procedureOptions,
  noProcedures,
  unavailableProcedures,
  type ProcedureOptions,
} from './procedure-options.js';
import { makeDifferenceDraft } from './review-differences.js';
import { makeDiagnosisDraft } from './ci-diagnosis.js';
import { procedureFlow } from './procedure-flow.js';
import { privateActivity } from './private-activity.js';
import { startPrivateFlow } from './private-work-flow.js';
import { PrivateWork, type PrivateWorkOptions } from './private-work.js';
import { previewRows } from './private-preview.js';
export { previewRows } from './private-preview.js';
import { randomUUID } from 'node:crypto';
import {
  explicitProjectArtifact,
  explicitlyReplacesDraft,
  type DirectAuthoringRequest,
} from './direct-request.js';
import { framedFlow, type FramedChordFlow } from '../home/framed-flow.js';
import { displayWidth, wrapLogicalLine } from '../render/tui/viewport.js';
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
  type DraftRoute,
  type SavedDraft,
} from './draft.js';
import { CliError, isCliError, toUserFacing } from '../process/errors.js';
import { resolveProjectConfigDir, SlugClashError } from './authoring.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { ProjectInitError } from './project-init.js';
import {
  generatePrivateDraft,
  pastedDraftIssue,
  preparePrivateDraft,
  type PrivateDraftOptions,
} from './private-drafts.js';
import { AuthoringError, detectAndParse, type AuthoredKind } from '@relavium/authoring';
import { PrivateDraftStore } from './private-drafts-store.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { nativeWriteFailureFacts } from '../engine/tool-host/fs-native-write.js';
import { assertCatalogDraftBindings } from './catalog-draft-route.js';
import { canTestDraft, testDraftOnText } from './draft-sample.js';
import {
  bundledTemplates,
  type BundledTemplate,
  canPrepareBundledTemplate,
  canPreparePersonalAgentOnSelectedModel,
  prepareBundledTemplate,
  preparePersonalAgentOnSelectedModel,
} from './bundled-library.js';
import {
  PersonalDraftLibrary,
  PersonalTemplateChangedError,
  type PersonalLibraryRecord,
} from './personal-library-store.js';

export interface AuthoringPort {
  readonly options: DraftHostOptions;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly current: () => ArtifactDraft | undefined;
  readonly setCurrent: (draft: ArtifactDraft | undefined, keptId?: string) => void;
  readonly privateStore?: PrivateDraftStore;
  readonly work?: PrivateWork;
  readonly personalLibrary: PersonalDraftLibrary;
  readonly currentReceipt: () => string | undefined;
  readonly currentIsKept: () => boolean;
  readonly markCurrentKept: (id: string) => void;
  readonly lastRequest: () => string | undefined;
  readonly rememberRequest: (request: string | undefined) => void;
}
export function createAuthoringPort(
  options: DraftHostOptions,
  flow: AuthoringPort['flow'],
  attended?: Omit<PrivateWorkOptions, 'currentDraft' | 'kept'>,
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
    ...(attended && privateStore
      ? {
          work: new PrivateWork({
            ...attended,
            kept: privateStore,
            currentDraft: () => {
              if (!current || !receipt) return undefined;
              return { id: receipt, draft: current, digest: workflowSourceDigest(current.content) };
            },
          }),
        }
      : {}),
    personalLibrary: new PersonalDraftLibrary({
      home: options.home,
      assertAdmitting: () => options.assertAdmitting?.(),
      canKeep: () => options.canSave?.() !== false,
    }),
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
  | 'private-work'
  | 'procedure'
  | 'review-differences'
  | 'ci-diagnosis'
  | 'validate-yaml'
  | 'reopen-private'
  | 'browse-library'
  | 'browse-bundled-library'
  | 'browse-personal-library'
  | 'browse-project-library'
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
  controls = procedureOptions(port.options),
): readonly { value: AuthoringChoice; label: string; hint?: string }[] {
  return [
    ...(port.work
      ? [
          {
            value: 'private-work' as const,
            label: 'Private work',
            hint: port.work.active
              ? 'Running · status and stop'
              : port.work.result
                ? 'Read live agent answer'
                : 'Runs, decisions and answers',
          },
        ]
      : []),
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
            hint: port.work
              ? 'Review data and costs before a temporary run'
              : 'Review and keep a private draft',
          },
          {
            value: 'preview-agent' as const,
            label: 'Prepare a private agent',
            hint: port.work
              ? 'Review task and costs before a one-time run'
              : 'Review and keep a private draft',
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
    {
      value: 'browse-library',
      label: 'Browse library',
      hint: 'Bundled templates and personal copies',
    },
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
    ...(controls.examples || controls.comparison
      ? [
          {
            value: 'procedure' as const,
            label: controls.examples
              ? controls.rehearsal
                ? 'Review and rehearse a workflow'
                : 'Review a workflow'
              : 'Compare workflow history',
            hint: 'Local review · no model calls or live effects',
          },
        ]
      : []),
    ...(controls.examples
      ? [
          {
            value: 'review-differences' as const,
            label: 'Create a comparison with human review',
            hint: 'Three supplied pairs. Any difference pauses for one decision.',
          },
          {
            value: 'ci-diagnosis' as const,
            label: 'Create a read-only CI check',
            hint: 'Compare two public log codes without a model',
          },
        ]
      : []),
  ];
}
/** Source-qualified rows shared by the explicit library entry points. */
export function libraryChoices(port: AuthoringPort): readonly {
  value: AuthoringChoice;
  label: string;
  hint?: string;
}[] {
  return [
    { value: 'browse-bundled-library', label: 'Bundled', hint: 'Built-in templates' },
    {
      value: 'browse-personal-library',
      label: 'Personal',
      hint: 'Operator-owned definition copies',
    },
    {
      value: 'browse-project-library',
      label: 'Project',
      hint: 'Use /workflows or /agents',
    },
    ...(port.privateStore === undefined
      ? []
      : [
          {
            value: 'reopen-private' as const,
            label: 'Temporary',
            hint: 'Session-kept definitions, not runs',
          },
        ]),
  ];
}

function accepted(value: string | symbol): value is AuthoringChoice {
  return (
    value === 'wizard' ||
    value === 'describe' ||
    value === 'preview-workflow' ||
    value === 'preview-agent' ||
    value === 'private-work' ||
    value === 'procedure' ||
    value === 'review-differences' ||
    value === 'ci-diagnosis' ||
    value === 'validate-yaml' ||
    value === 'reopen-private' ||
    value === 'browse-library' ||
    value === 'browse-bundled-library' ||
    value === 'browse-personal-library' ||
    value === 'browse-project-library' ||
    value === 'starter' ||
    value === 'model-starter' ||
    value === 'agent-starter' ||
    value === 'retry-description' ||
    value === 'resume'
  );
}
function isLibraryChoice(value: AuthoringChoice | undefined): boolean {
  return (
    value === 'browse-library' ||
    value === 'browse-bundled-library' ||
    value === 'browse-personal-library' ||
    value === 'browse-project-library'
  );
}

function hasLiveDraftOwner(options: DraftHostOptions): boolean {
  const owner = options.ownerSessionId;
  return owner !== undefined && owner.length > 0 && owner.length <= 128;
}

const overview = (text: string, width = 50): string => clipLine(flowText(text), width);
const closed: AuthoringResult = { kind: 'closed' };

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
  let draft: ArtifactDraft | undefined;
  let failure: { cause: unknown } | undefined;
  const content = await flow.at(1).text({
    message:
      'Single-line flow YAML or JSON (4,096 chars). No provider call. Model routes require verified metadata.',
    validate: (value) => {
      if (value.trim().length === 0 || value.length > MAX_AUTHORING_REQUEST_CHARS)
        return 'Enter a definition in 1–4,096 characters.';
      try {
        draft = preparePrivateDraft(kind, value, {
          ...privateOptions(port),
          privateOrigin: 'pasted',
        }).draft;
      } catch (cause) {
        const issue = pastedDraftIssue(kind, cause);
        if (issue !== undefined) return issue;
        // The field catches validator exceptions. Hand unexpected faults to the flow instead.
        failure = { cause };
      }
      return undefined;
    },
  });
  if (typeof content !== 'string' || signal.aborted) return undefined;
  if (failure) throw failure.cause;
  return draft;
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
function keptDraftLabel(item: Pick<KeptDraft, 'id' | 'kind' | 'content'>): string {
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

function personalLabel(item: PersonalLibraryRecord): string {
  return `${item.kind} · ${overview(item.slug, 24)} · ${item.id.slice(0, 8)}`;
}

/** Parse only the selected definition to disclose the immutable stored route.
 * Listing uses the validated slug metadata, never a parse of every record. */
function personalModelDetails(item: PersonalLibraryRecord): string[] {
  try {
    const parsed = detectAndParse(
      item.content,
      'selected personal definition',
      item.kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
    );
    const agents =
      parsed.kind === 'agent'
        ? [parsed.definition]
        : (parsed.definition.workflow.agents ?? []).flatMap((agent) =>
            '$ref' in agent ? [] : [agent],
          );
    const routes = new Set(
      agents.flatMap((agent) => [
        `${agent.provider} / ${agent.model}`,
        ...(agent.fallback_chain ?? []).map((route) => `${route.provider} / ${route.model}`),
      ]),
    );
    if (parsed.kind === 'workflow')
      for (const node of parsed.definition.workflow.nodes) {
        if (node.type !== 'agent' || node.model === undefined) continue;
        const agent = agents.find((entry) => entry.id === node.agent_ref);
        if (agent !== undefined) routes.add(`${agent.provider} / ${node.model}`);
      }
    if (routes.size === 0) return ['Stored model: none.'];
    const rows = [...routes].flatMap((route) =>
      wrapLogicalLine(flowLine(`Stored model: ${route}`), 44),
    );
    return rows.length <= 3 ? rows : [...rows.slice(0, 2), 'More stored model details in review.'];
  } catch {
    return ['Stored model unavailable; revalidation required.'];
  }
}

/** Exact immutable selection identity, including provenance and display metadata. */
function samePersonalRecord(
  selected: PersonalLibraryRecord,
  fresh: PersonalLibraryRecord | undefined,
): fresh is PersonalLibraryRecord {
  return (
    fresh !== undefined &&
    fresh.id === selected.id &&
    fresh.kind === selected.kind &&
    fresh.slug === selected.slug &&
    fresh.digest === selected.digest &&
    fresh.content === selected.content &&
    fresh.origin.ownerSessionId === selected.origin.ownerSessionId &&
    fresh.origin.id === selected.origin.id &&
    fresh.origin.digest === selected.origin.digest &&
    fresh.ceiling === selected.ceiling
  );
}

const LIBRARY_PAGE_SIZE = 6;
type LibraryRow = { readonly id: string; readonly label: string; readonly searchText?: string };

function librarySearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-_\s]+/gu, ' ')
    .trim();
}
const MAX_LIBRARY_SEARCH_CHARS = 128;

function selectLibraryPage(
  flow: FramedChordFlow,
  source: 'Bundled' | 'Personal',
  matched: readonly LibraryRow[],
  filter: string,
  page: number,
  pages: number,
) {
  const matchLabel = matched.length === 1 ? 'match' : 'matches';
  const matchSummary = filter === '' ? '' : ` · ${matched.length} ${matchLabel}`;
  return flow.at(1).select({
    message: `${source} library · ${page + 1}/${pages}${matchSummary}`,
    ...(matched.length === 0 ? { details: ['No matching personal definitions.'] } : {}),
    options: [
      ...matched.slice(page * LIBRARY_PAGE_SIZE, (page + 1) * LIBRARY_PAGE_SIZE).map((row) => ({
        value: `item:${row.id}`,
        label: row.label,
      })),
      ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
      ...(page + 1 < pages ? [{ value: 'next', label: 'Next page' }] : []),
      ...(source === 'Personal' ? [{ value: 'search', label: 'Search personal definitions' }] : []),
      ...(filter === '' ? [] : [{ value: 'clear-filter', label: 'Clear search filter' }]),
      { value: 'close', label: 'Close library' },
    ],
  });
}

/** Fixed page size keeps each list answerable on a compact viewport. */
async function pickLibraryRow(
  flow: FramedChordFlow,
  signal: AbortSignal,
  source: 'Bundled' | 'Personal',
  rows: readonly LibraryRow[],
): Promise<string | undefined> {
  if (rows.length === 0) {
    await flow.fail(1, `No ${source.toLowerCase()} definitions.`, 'Choose another library source.');
    return undefined;
  }
  let filter = '';
  let page = 0;
  while (!signal.aborted) {
    // Search only the bounded inventory captured on entering this popup.
    // No store reads, model access or YAML parsing per filter/keystroke.
    const matched =
      filter === '' ? rows : rows.filter((row) => row.searchText?.includes(filter) === true);
    const pages = Math.max(1, Math.ceil(matched.length / LIBRARY_PAGE_SIZE));
    const answer = await selectLibraryPage(flow, source, matched, filter, page, pages);
    if (answer === 'previous') page--;
    else if (answer === 'next') page++;
    else if (answer === 'search') {
      const query = await flow.at(1).text({
        message: 'Search by definition name, kind or ID (128 characters).',
        validate: (value) =>
          value.length > MAX_LIBRARY_SEARCH_CHARS ? 'Use no more than 128 characters.' : undefined,
        escape: 'back',
      });
      if (typeof query === 'string') {
        filter = librarySearchText(query);
        page = 0;
      }
    } else if (answer === 'clear-filter') {
      filter = '';
      page = 0;
    } else if (typeof answer === 'string' && answer.startsWith('item:')) return answer.slice(5);
    else return undefined;
  }
  return undefined;
}

function personalCopyEligible(record: PersonalLibraryRecord, options: DraftHostOptions): boolean {
  try {
    return canPreparePersonalAgentOnSelectedModel(record, options);
  } catch (cause) {
    if (isCliError(cause)) return false;
    throw cause;
  }
}

function librarySelectedModel(options: DraftHostOptions): DraftRoute | undefined {
  let currentModel: ReturnType<NonNullable<DraftHostOptions['route']>> | undefined;
  try {
    currentModel = options.route?.();
  } catch (cause) {
    // An unavailable current route must not hide the stored personal copy
    // or its independently confirmed discard action.
    if (!isCliError(cause)) throw cause;
  }
  return currentModel === undefined ? undefined : { ...currentModel };
}

function librarySelectionDetails(
  selected: BundledTemplate | PersonalLibraryRecord,
  canLoadBundled: boolean,
  canCopyModel: boolean,
  selectedModelLabel: string,
): string[] {
  return 'description' in selected
    ? [
        ...wrapLogicalLine(flowLine(selected.description), 44).slice(0, 2),
        ...wrapLogicalLine(flowLine(selectedModelLabel), 44).slice(0, 3),
        ...(!canLoadBundled
          ? ['Cannot load on this route. Choose a compatible verified text model in /models.']
          : []),
      ]
    : [
        ...personalModelDetails(selected),
        'Exact stored copy; model is not changed.',
        ...(selected.kind === 'agent' && !canCopyModel
          ? ['Current-model copy unavailable for this definition.']
          : []),
      ];
}

async function reviewLibrarySelection(
  port: AuthoringPort,
  flow: FramedChordFlow,
  source: 'bundled' | 'personal',
  selected: BundledTemplate | PersonalLibraryRecord,
) {
  const personal = 'digest' in selected ? selected : undefined;
  const title = 'title' in selected ? overview(selected.title) : personalLabel(selected);
  const selectedModel = librarySelectedModel(port.options);
  const canLoadBundled =
    personal === undefined &&
    selectedModel !== undefined &&
    canPrepareBundledTemplate(selected.id, port.options);
  const canCopyModel =
    personal !== undefined &&
    selectedModel !== undefined &&
    personalCopyEligible(personal, port.options);
  const selectedModelLabel =
    selectedModel === undefined
      ? 'No selected model. Choose a verified route.'
      : `Selected model: ${selectedModel.provider} / ${selectedModel.model}`;
  const action = await flow.at(1).select({
    message: `${source === 'bundled' ? 'Bundled' : 'Personal'} · ${title}`,
    details: librarySelectionDetails(selected, canLoadBundled, canCopyModel, selectedModelLabel),
    options: [
      ...(personal !== undefined || canLoadBundled
        ? [
            {
              value: 'review',
              label:
                personal === undefined ? 'Load with selected model' : 'Review exact stored model',
            },
          ]
        : []),
      ...(canCopyModel ? [{ value: 'copy-model', label: 'Copy with current model' }] : []),
      ...(personal !== undefined && port.options.canSave?.() !== false
        ? [{ value: 'discard', label: 'Discard personal definition' }]
        : []),
      { value: 'close', label: 'Close' },
    ],
  });
  return { action, personal, selectedModel, canLoadBundled, canCopyModel, selectedModelLabel };
}

async function browseLibrary(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  source: 'bundled' | 'personal',
): Promise<ArtifactDraft | undefined> {
  const library = port.personalLibrary;
  const entries =
    source === 'bundled'
      ? bundledTemplates()
      : library.list().map((entry) => ({ ...entry, origin: { ...entry.origin } }));
  const id = await pickLibraryRow(
    flow,
    signal,
    source === 'bundled' ? 'Bundled' : 'Personal',
    entries.map((entry) => ({
      id: entry.id,
      label:
        'title' in entry ? `${entry.kind} · ${overview(entry.title, 34)}` : personalLabel(entry),
      ...('slug' in entry
        ? { searchText: librarySearchText(`${entry.slug} ${entry.kind} ${entry.id}`) }
        : {}),
    })),
  );
  const selected = entries.find((entry) => entry.id === id);
  if (signal.aborted || selected === undefined) return undefined;
  const { action, personal, selectedModel, canLoadBundled, canCopyModel, selectedModelLabel } =
    await reviewLibrarySelection(port, flow, source, selected);
  if (signal.aborted) return undefined;
  if (action === 'discard' && personal !== undefined) {
    await confirmPersonalDiscard(port, flow, signal, personal);
    return undefined;
  }
  const copyModel = action === 'copy-model';
  if ((action !== 'review' && !copyModel) || (personal === undefined && !canLoadBundled))
    return undefined;
  if (
    copyModel &&
    (!canCopyModel ||
      selectedModel === undefined ||
      !(await confirmPersonalModelCopy(flow, signal, selectedModelLabel)))
  )
    return undefined;
  return loadSelectedLibraryDraft(port, flow, signal, {
    id: selected.id,
    personal,
    selectedModel,
    copyModel,
  });
}

async function confirmPersonalDiscard(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  personal: PersonalLibraryRecord,
): Promise<void> {
  const answer = await flow.at(1).chord({
    message: 'Discard this exact personal library definition?',
    details: [
      personalLabel(personal),
      'Only the personal copy is removed.',
      'Current, temporary and project drafts stay unchanged.',
    ],
    allow: 'Discard personal',
    deny: 'Keep copy',
  });
  if (answer !== 'allow' || signal.aborted || port.options.canSave?.() === false) return;
  port.options.assertAdmitting?.();
  const library = port.personalLibrary;
  const fresh = library.list().find((entry) => entry.id === personal.id);
  if (!samePersonalRecord(personal, fresh)) {
    await flow.fail(1, 'Personal copy changed.', 'Reopen the library to review the current copy.');
    return;
  }
  try {
    library.discard(personal.id, personal.digest);
  } catch (cause) {
    if (!(cause instanceof PersonalTemplateChangedError)) throw cause;
    await flow.fail(1, 'Personal copy changed.', 'Reopen the library to review the current copy.');
    return;
  }
  await flow.done({ message: 'Personal library copy discarded.' });
}

async function confirmPersonalModelCopy(
  flow: FramedChordFlow,
  signal: AbortSignal,
  modelLabel: string,
): Promise<boolean> {
  const copy = await flow.at(1).select({
    message: 'Prepare a new copy with current model?',
    details: [
      ...wrapLogicalLine(flowLine(modelLabel), 44).slice(0, 3),
      'Original personal definition remains unchanged.',
      'The new variant is a review-only private draft.',
    ],
    options: [
      { value: 'cancel', label: 'Cancel' },
      { value: 'copy', label: 'Prepare private copy' },
    ],
    initialValue: 'cancel',
  });
  return copy === 'copy' && !signal.aborted;
}

type LibrarySelection = {
  readonly id: string;
  readonly personal: PersonalLibraryRecord | undefined;
  readonly selectedModel: DraftRoute | undefined;
  readonly copyModel: boolean;
};

function selectedLibraryRouteIsCurrent(
  port: AuthoringPort,
  selectedModel: DraftRoute | undefined,
): selectedModel is DraftRoute {
  const route = port.options.route?.();
  return (
    selectedModel !== undefined &&
    route?.provider === selectedModel.provider &&
    route.model === selectedModel.model
  );
}

async function prepareSelectedLibraryDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  selection: LibrarySelection,
): Promise<ArtifactDraft | undefined> {
  const { personal, selectedModel, copyModel } = selection;
  if (
    (personal === undefined || copyModel) &&
    !selectedLibraryRouteIsCurrent(port, selectedModel)
  ) {
    await flow.fail(
      1,
      'Selected model changed or unavailable.',
      'Open the selected-model copy again after selecting a verified model.',
    );
    return undefined;
  }
  if (personal === undefined) return prepareBundledTemplate(selection.id, port.options);
  const fresh = port.personalLibrary.list().find((entry) => entry.id === personal.id);
  if (!samePersonalRecord(personal, fresh)) {
    await flow.fail(1, 'Personal copy changed.', 'Reopen the library to review the current copy.');
    return undefined;
  }
  if (copyModel) return preparePersonalAgentOnSelectedModel(fresh, port.options);
  const validated = preparePrivateDraft(fresh.kind, fresh.content, privateOptions(port));
  if (validated.digest !== fresh.digest || validated.draft.slug !== fresh.slug) {
    await flow.fail(
      1,
      'Personal copy needs fresh validation.',
      'The canonical definition changed.',
    );
    return undefined;
  }
  return validated.draft;
}

async function loadSelectedLibraryDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  selection: LibrarySelection,
): Promise<ArtifactDraft | undefined> {
  const prior = port.current();
  const receipt = port.currentReceipt();
  const stillCurrent = (): boolean => port.current() === prior && port.currentReceipt() === receipt;
  if (signal.aborted || !stillCurrent()) return undefined;
  port.options.assertAdmitting?.();
  // Validate before asking to replace an existing preview. A failed preflight
  // cannot ask the person for a decision that would do nothing.
  const candidate = await prepareSelectedLibraryDraft(port, flow, selection);
  if (signal.aborted || !stillCurrent() || candidate?.reviewOnly !== true) return undefined;
  if (!(await confirmsReplacement(port, flow, signal))) return undefined;
  if (signal.aborted || !stillCurrent()) return undefined;
  port.options.assertAdmitting?.();
  // The confirmation is an await boundary; check live route and record again.
  const draft = await prepareSelectedLibraryDraft(port, flow, selection);
  if (signal.aborted || !stillCurrent() || draft?.reviewOnly !== true) return undefined;
  if (
    draft.content !== candidate.content ||
    draft.slug !== candidate.slug ||
    draft.kind !== candidate.kind
  ) {
    await flow.fail(
      1,
      'Library definition changed.',
      'Open the library again to review the current copy.',
    );
    return undefined;
  }
  const { personal, selectedModel, copyModel } = selection;
  if (
    (personal === undefined || copyModel) &&
    (selectedModel === undefined ||
      draft.routes.length !== 1 ||
      draft.routes[0] !== `${selectedModel.provider} / ${selectedModel.model}`)
  ) {
    await flow.fail(1, 'Selected model changed.', 'Open the selected-model copy again.');
    return undefined;
  }
  // A library source is copied to a new live receipt. It never adopts
  // the personal record ID or the originating session's kept receipt.
  const copy = Object.freeze({ ...draft, privateOrigin: 'library' as const });
  port.setCurrent(copy);
  return copy;
}

async function reopenKeptDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
): Promise<ArtifactDraft | undefined> {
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
    .find(
      (item) =>
        item.id === draft.id && item.digest === draft.digest && item.origin === draft.origin,
    );
  if (signal.aborted) return undefined;
  if (fresh === undefined) {
    await flow.fail(1, 'Kept draft changed.', 'Reopen the list to see current definitions.');
    return undefined;
  }
  const reopened = preparePrivateDraft(fresh.kind, fresh.content, {
    ...privateOptions(port),
    privateOrigin: fresh.origin,
  });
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

async function prepareDraft(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  choice: AuthoringChoice,
  controls: ProcedureOptions,
): Promise<ArtifactDraft | undefined> {
  switch (choice) {
    case 'review-differences':
      return controls.examples ? makeDifferenceDraft(port.options) : undefined;
    case 'ci-diagnosis':
      return controls.examples ? makeDiagnosisDraft(port.options) : undefined;
    case 'procedure':
      await procedureFlow(port.options, flow, signal, controls);
      return undefined;
    case 'private-work':
      if (port.work) await privateActivity(port.work, flow, signal);
      return undefined;
    case 'browse-library': {
      const selected = await flow.at(0).select({
        message: 'Choose a library source.',
        options: libraryChoices(port),
      });
      if (
        selected === 'browse-bundled-library' ||
        selected === 'browse-personal-library' ||
        selected === 'browse-project-library' ||
        selected === 'reopen-private'
      )
        return prepareDraft(port, flow, signal, selected, controls);
      return undefined;
    }
    case 'browse-bundled-library':
      return browseLibrary(port, flow, signal, 'bundled');
    case 'browse-personal-library':
      return browseLibrary(port, flow, signal, 'personal');
    case 'browse-project-library':
      await flow.fail(
        1,
        'Project catalog',
        'Open /workflows for project workflows or /agents from Home for project agents.',
        { tone: 'ok' },
      );
      return undefined;
    case 'resume':
      return port.current();
    case 'preview-workflow':
      return previewPrivate(port, flow, signal, 'workflow');
    case 'preview-agent':
      return previewPrivate(port, flow, signal, 'agent');
    case 'validate-yaml':
      return validatePasted(port, flow, signal);
    case 'reopen-private':
      return reopenKeptDraft(port, flow, signal);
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
function draftSaveAdvice(cause: unknown): string {
  return cause instanceof SlugClashError
    ? 'ID in use. Choose Rename draft or keep the draft.'
    : toUserFacing(cause).message;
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
    return { ok: false, reason: draftSaveAdvice(cause) };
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
  temporary: boolean,
): string[] {
  const { draft } = state;
  const disclosures: string[] = [];
  if (draft.reviewOnly === true)
    disclosures.push(
      temporary
        ? 'Temporary only · separate launch review.'
        : 'Review only: cannot publish or execute.',
    );
  else if (draft.generated)
    disclosures.push('Model may receive project data; no commands or writes.');
  return [
    destination.ok ? overview(destination.value.display) : overview(destination.reason),
    draft.routes.length === 0
      ? 'No model required'
      : `Model routes: ${draft.routes.length} · tools: ${draft.tools.length}`,
    ...disclosures,
    ...(draft.catalogBindings?.some(({ accountListing }) => accountListing === 'unchecked') === true
      ? ['Account list not checked. Provider access applies.']
      : []),
    ...(draft.reviewOnly === true && draft.catalogBindings !== undefined
      ? ['Preview only for this connection. Text test and durable Keep are unavailable.']
      : []),
    ...(draft.notices.length === 0 ? [] : [`${draft.notices.length} advisories · review details`]),
    ...(plan ? ['Plan mode: draft and inspect only.'] : []),
    ...(needsReview && !plan ? ['Review the full destination before saving.'] : []),
  ];
}
function privateKeepChoices(port: AuthoringPort, draft: ArtifactDraft, plan: boolean) {
  if (
    draft.reviewOnly !== true ||
    draft.catalogBindings !== undefined ||
    port.privateStore === undefined ||
    plan
  )
    return [];
  if (port.currentIsKept())
    return [
      {
        value: 'discard-privately',
        label: 'Discard kept draft',
        hint: 'Remove this private definition',
      },
    ];
  return [
    {
      value: 'keep-privately',
      label: 'Keep privately',
      hint: 'Store reviewed definition outside project',
    },
  ];
}
function reviewCloseLabel(port: AuthoringPort, draft: ArtifactDraft, plan: boolean): string {
  if (port.currentIsKept()) return 'Close';
  return draft.reviewOnly === true || plan ? 'Keep in memory and close' : 'Keep draft and close';
}
async function reviewPrompt(port: AuthoringPort, flow: FramedChordFlow, state: ReviewState) {
  assertCatalogDraftBindings(
    state.draft.catalogBindings,
    port.options,
    state.draft.reviewOnly !== true,
  );
  const destination = reviewDestination(state.draft, port);
  const requiresDetails = destinationNeedsDetails(destination);
  const needsReview =
    requiresDetails &&
    destination.ok &&
    (state.reviewedDestination === undefined ||
      !sameDraftDestination(destination.value, state.reviewedDestination));
  const plan = port.options.canSave?.() === false;
  const writable = destination.ok && !needsReview && !plan;
  const temporary =
    !!port.work &&
    (state.draft.privateOrigin === 'generated' || state.draft.privateOrigin === 'pasted') &&
    !plan &&
    state.draft.reviewOnly === true &&
    !state.draft.catalogBindings &&
    state.draft.tools.length === 0;
  const sampleTestAvailable = !plan && canTestDraft(state.draft, port.options);
  const selected = await flow.at(2).select({
    message: `${state.draft.kind} · ${overview(state.draft.slug, 23)} · validated YAML`,
    details: [
      ...reviewDetails(state, destination, plan, needsReview, temporary),
      ...(state.draft.reviewOnly === true && !hasLiveDraftOwner(port.options)
        ? ['For personal Keep or text tests, reselect in chat.']
        : []),
    ],
    options: [
      {
        value: 'inspect',
        label: 'Inspect YAML',
        hint: `${state.pages} page${state.pages === 1 ? '' : 's'}`,
      },
      ...(temporary
        ? !port.work?.canStart || (state.draft.kind === 'agent' && port.work?.result)
          ? [
              {
                value: 'private-work',
                label: 'Open private work',
                hint: 'Check active work and the connection',
              },
            ]
          : [
              {
                value: 'temporary',
                label: 'Run temporarily',
                hint: 'Review data, recipients and cost',
              },
            ]
        : []),
      ...(sampleTestAvailable
        ? [{ value: 'test-sample', label: 'Test reviewed agent on text' }]
        : []),
      ...(writable ? [{ value: 'save', label: 'Save to project' }] : []),
      ...(state.draft.reviewOnly === true ? [] : [{ value: 'rename', label: 'Rename draft' }]),
      ...privateKeepChoices(port, state.draft, plan),
      ...(canKeepLibraryDefinition(port, state.draft, port.currentReceipt())
        ? [{ value: 'keep-library', label: 'Keep a copy in library' }]
        : []),
      {
        value: 'details',
        label: needsReview && !plan ? 'Review destination to save' : 'Inspect details',
      },
      {
        value: 'close',
        label: reviewCloseLabel(port, state.draft, plan),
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
      // Review reads the destination again and shows the current recovery actions.
      flow.note(
        cause instanceof SlugClashError
          ? 'Draft kept. No file was written.'
          : flowText(toUserFacing(cause).message),
      );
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
  let saved: SavedDraft;
  try {
    saved = await saveDraft(draft, destination, port.options, signal);
  } catch (cause) {
    return (await reportSaveFailure(port, flow, signal, cause)) ? 'retry' : undefined;
  }
  port.setCurrent(undefined);
  try {
    port.options.onSaved?.(saved);
  } catch {
    flow.note('Draft saved. Reopen the library to refresh the list.');
  }
  return saved;
}

function canKeepLibraryDefinition(
  port: AuthoringPort,
  draft: ArtifactDraft,
  receipt: string | undefined,
): receipt is string {
  return (
    receipt !== undefined &&
    port.currentReceipt() === receipt &&
    port.current() === draft &&
    hasLiveDraftOwner(port.options) &&
    draft.reviewOnly === true &&
    draft.catalogBindings === undefined &&
    draft.generated &&
    draft.tools.length === 0 &&
    port.options.canSave?.() !== false
  );
}

async function confirmKeepLibraryCopy(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  step: number,
  draft: ArtifactDraft,
  receipt: string | undefined,
  fromSample = false,
): Promise<void> {
  const owner = port.options.ownerSessionId;
  if (owner === undefined || !canKeepLibraryDefinition(port, draft, receipt) || signal.aborted)
    return;
  const digest = workflowSourceDigest(draft.content);
  const answer = await flow.at(step).chord({
    message: 'Keep a personal copy of this exact reviewed definition?',
    details: [
      overview(draft.slug),
      'Stored in your personal library, outside the project.',
      ...(fromSample ? ['Only the definition; sample output is not stored.'] : []),
      'No project publication, provider request or execution.',
    ],
    allow: 'Keep copy',
    deny: 'Do not keep',
    escape: 'back',
  });
  if (
    answer !== 'allow' ||
    signal.aborted ||
    !canKeepLibraryDefinition(port, draft, receipt) ||
    port.options.ownerSessionId !== owner ||
    workflowSourceDigest(draft.content) !== digest
  )
    return;
  port.options.assertAdmitting?.();
  try {
    const validated = preparePrivateDraft(draft.kind, draft.content, privateOptions(port));
    if (validated.digest !== digest || validated.draft.slug !== draft.slug)
      throw new CliError('invalid_invocation', 'The reviewed definition changed.');
    if (signal.aborted || !canKeepLibraryDefinition(port, draft, receipt)) return;
    port.personalLibrary.keep(owner, { id: receipt, draft, digest });
    flow.note(
      fromSample
        ? 'Personal library copy kept. Sample output was not stored.'
        : 'Personal library copy kept.',
    );
  } catch (cause) {
    if (signal.aborted || (!isCliError(cause) && !(cause instanceof AuthoringError))) throw cause;
    await flow.fail(step, 'Cannot keep this definition.', flowText(toUserFacing(cause).message), {
      escape: 'back',
    });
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

interface DraftSampleSelection {
  readonly step: number;
  readonly draft: ArtifactDraft;
  readonly receipt: string;
  readonly sample: string;
  readonly resultStep?: number;
}

async function showFullDraftSample(
  flow: FramedChordFlow,
  signal: AbortSignal,
  selection: DraftSampleSelection,
  stillCurrent: () => boolean,
  route: string,
  guidance: string,
): Promise<boolean> {
  const { step, draft, sample } = selection;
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
    else if (answer === 'confirm') return true;
    else return false;
  }
  return false;
}

async function showDraftSampleResult(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  selection: DraftSampleSelection,
  stillCurrent: () => boolean,
  result: Extract<Awaited<ReturnType<typeof testDraftOnText>>, { kind: 'completed' }>,
): Promise<void> {
  const { step, draft, receipt, resultStep = step } = selection;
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
        ...(canKeepLibraryDefinition(port, draft, receipt)
          ? [{ value: 'keep-library', label: 'Keep agent definition in library' }]
          : []),
        { value: 'close', label: 'Close sample result' },
      ],
    });
    if (selected === 'previous') page--;
    else if (selected === 'next') page++;
    else if (selected === 'keep-library')
      await confirmKeepLibraryCopy(port, flow, signal, resultStep, draft, receipt, true);
    else return;
  }
}

async function runConfirmedDraftSample(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  selection: DraftSampleSelection,
  stillCurrent: () => boolean,
): Promise<void> {
  const { step, draft, sample } = selection;
  port.options.assertAdmitting?.();
  flow.at(step).busy('Testing draft on text…');
  try {
    const result = await testDraftOnText(draft, sample, port.options, signal);
    if (signal.aborted || result.kind === 'cancelled' || !stillCurrent()) return;
    port.options.assertAdmitting?.();
    await showDraftSampleResult(port, flow, signal, selection, stillCurrent, result);
  } catch (cause) {
    if (signal.aborted && cause === signal.reason) return;
    if (signal.aborted || !isCliError(cause)) throw cause;
    await flow.fail(step, 'Sample test did not complete.', flowText(toUserFacing(cause).message), {
      escape: 'back',
    });
  }
}

function needsFullSamplePreview(
  slug: string,
  route: string,
  guidanceLine: string,
  inputLine: string,
): boolean {
  return (
    overview(slug, 44) !== slug ||
    overview(route, 44) !== route ||
    overview(guidanceLine, 44) !== guidanceLine ||
    flowLine(guidanceLine) !== guidanceLine ||
    /[ \t]$/u.test(guidanceLine) ||
    /[ \t]$/u.test(inputLine) ||
    overview(inputLine, 44) !== inputLine ||
    flowLine(inputLine) !== inputLine
  );
}

async function confirmDraftSample(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  selection: DraftSampleSelection,
): Promise<void> {
  const { step, draft, receipt, sample } = selection;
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
  const fullPreview = needsFullSamplePreview(draft.slug, route, guidanceLine, inputLine);
  if (fullPreview) {
    if (!(await showFullDraftSample(flow, signal, selection, stillCurrent, route, guidance)))
      return;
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
  await runConfirmedDraftSample(port, flow, signal, selection, stillCurrent);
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
    await confirmDraftSample(port, flow, signal, {
      step: 0,
      draft,
      receipt,
      sample,
      resultStep: 1,
    });
  } finally {
    await flow.end();
  }
}

async function promptReviewSample(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  draft: ArtifactDraft,
): Promise<void> {
  const receipt = port.currentReceipt();
  if (receipt === undefined || !canTestDraft(draft, port.options)) return;
  const sample = await flow.at(2).text({
    message: 'Sample text (one line). For multiline text, use “test draft:” in chat.',
    validate: sampleTextIssue,
    escape: 'back',
  });
  if (typeof sample === 'string') {
    try {
      await confirmDraftSample(port, flow, signal, { step: 2, draft, receipt, sample });
    } catch (cause) {
      throw new SampleInfrastructureFailure(cause);
    }
  }
}

async function promptKeepReviewedPrivate(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  draft: ArtifactDraft,
): Promise<void> {
  const id = port.currentReceipt();
  if (
    id !== undefined &&
    draft.reviewOnly === true &&
    draft.catalogBindings === undefined &&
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
      port.current() === draft &&
      !port.currentIsKept() &&
      port.currentReceipt() === id
    ) {
      port.privateStore.keep({
        id,
        draft: draft,
        digest: workflowSourceDigest(draft.content),
      });
      port.markCurrentKept(id);
      flow.note('Definition kept privately.');
    }
  }
}

async function promptDiscardReviewedPrivate(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  draft: ArtifactDraft,
): Promise<boolean> {
  const id = port.currentReceipt();
  const store = port.privateStore;
  if (
    id === undefined ||
    store === undefined ||
    draft.reviewOnly !== true ||
    !port.currentIsKept() ||
    port.options.canSave?.() === false ||
    port.current() !== draft
  )
    return false;
  return discardKept(
    port,
    flow,
    signal,
    { id, digest: workflowSourceDigest(draft.content) },
    () => port.current() === draft && port.currentReceipt() === id && port.currentIsKept(),
  );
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
      case 'private-work':
        if (port.work) await privateActivity(port.work, flow, signal);
        return undefined;
      case 'temporary':
        if (
          port.work &&
          port.current() === state.draft &&
          state.draft.reviewOnly &&
          !state.draft.catalogBindings &&
          port.options.canSave?.() !== false &&
          (await startPrivateFlow(port.work, flow, signal, state.draft))
        )
          return undefined;
        break;
      case 'test-sample':
        await promptReviewSample(port, flow, signal, state.draft);
        break;
      case 'keep-library':
        await confirmKeepLibraryCopy(port, flow, signal, 2, state.draft, port.currentReceipt());
        break;
      case 'keep-privately':
        await promptKeepReviewedPrivate(port, flow, signal, state.draft);
        break;
      case 'discard-privately':
        if (await promptDiscardReviewedPrivate(port, flow, signal, state.draft)) return undefined;
        break;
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

function draftSuffix(kind: AuthoredKind): string {
  return kind === 'agent' ? '.agent.yaml' : '.relavium.yaml';
}

/** ADR-0197: explicit literal user preparation, not a model tool or execution grant. */
export async function prepareForegroundDraft(
  port: AuthoringPort,
  request: DirectAuthoringRequest,
  signal: AbortSignal,
  beforeRequest?: PrivateDraftOptions['beforeRequest'],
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
  const candidate = await generatePrivateDraft(
    request.kind,
    request.description,
    { ...privateOptions(port), ...(beforeRequest === undefined ? {} : { beforeRequest }) },
    signal,
    project && request.kind === 'workflow',
  );
  if (signal.aborted || port.current() !== prior) return { kind: 'cancelled' };
  port.options.assertAdmitting?.();
  if (project && port.options.canSave?.() === false)
    throw new CliError('invalid_invocation', 'Plan mode can prepare private previews only.');
  const draft = project
    ? draftFromParsed(
        detectAndParse(candidate.draft.content, 'generated artifact', draftSuffix(request.kind)),
        true,
        port.options,
        candidate.draft.catalogBindings,
      )
    : candidate.draft;
  if (signal.aborted || port.current() !== prior) return { kind: 'cancelled' };
  port.rememberRequest(undefined);
  port.setCurrent(draft);
  return { kind: 'prepared', draft };
}

async function selectAuthoringAction(
  port: AuthoringPort,
  flow: FramedChordFlow,
  signal: AbortSignal,
  authorOnly: boolean,
  choice: AuthoringChoice | undefined,
  controls: ProcedureOptions,
): Promise<AuthoringChoice | 'open-author' | undefined> {
  if (controls.unavailable && !choice) flow.note(unavailableProcedures);
  const value =
    choice ??
    (await flow.at(0).select({
      message: 'Choose an authoring action',
      options: authoringChoices(port, authorOnly, controls),
    }));
  if (!accepted(value)) return undefined;
  if (value === 'describe' && port.options.generate === undefined) return 'open-author';
  if (
    value !== 'resume' &&
    value !== 'private-work' &&
    value !== 'procedure' &&
    value !== 'reopen-private' &&
    !isLibraryChoice(value) &&
    !(await confirmsReplacement(port, flow, signal))
  )
    return undefined;
  return value;
}

function procedureAdvice(issue: AuthoringError['procedureIssue']) {
  switch (issue) {
    case 'join':
      return 'Use an ordered join that keeps every result. Check the branch order and merge strategy.';
    case 'external':
      return 'Use a separate workflow with only local checks. External context, agents and tools are unsupported.';
    case 'options':
      return 'Use a separate workflow based on the example template. Check for extra workflow or step settings.';
    case 'expectation':
      return 'Check expected outcomes against the supplied numbers or approval decisions.';
    case 'examples':
      return 'Check the companion format, workflow ID and example inputs.';
    case 'profile':
      return 'Check the workflow version, required inputs and steps against the example template.';
    default:
      return undefined;
  }
}

export async function runAuthoringFlow(
  port: AuthoringPort,
  origin: NativePopupDescriptor['origin'],
  authorOnly = false,
  choice?: AuthoringChoice,
  opening?: ProcedureOptions,
): Promise<AuthoringResult> {
  const title = authorOnly ? '/author' : '/create';
  const flow = framedFlow(port.flow, {
    title: isLibraryChoice(choice) ? '/library' : title,
    origin,
    stepNames: ['Choose', 'Draft', 'Review', 'Done'],
    progress: 'manual',
  });
  const signal = flow.begin();
  let saved: SavedDraft | undefined;
  let launch = false;
  try {
    const controls =
      opening ??
      (choice === undefined ||
      choice === 'procedure' ||
      choice === 'review-differences' ||
      choice === 'ci-diagnosis'
        ? procedureOptions(port.options)
        : noProcedures);
    if (
      controls.unavailable &&
      (choice === 'procedure' || choice === 'review-differences' || choice === 'ci-diagnosis')
    )
      throw new CliError('invalid_invocation', unavailableProcedures);
    const value = await selectAuthoringAction(port, flow, signal, authorOnly, choice, controls);
    if (value === undefined) return closed;
    if (value === 'open-author') return { kind: 'open-author' };
    const draft = await prepareDraft(port, flow, signal, value, controls);
    if (
      draft === undefined ||
      signal.aborted ||
      (isLibraryChoice(value) && port.current() !== draft)
    )
      return closed;
    port.setCurrent(draft);
    saved = await reviewDraft(port, flow, signal, draft);
    if (saved !== undefined) launch = await showSaved(port, flow, signal, saved);
  } catch (cause) {
    if (cause instanceof SampleInfrastructureFailure) throw cause.cause;
    if (!signal.aborted) {
      const advice =
        cause instanceof AuthoringError ? procedureAdvice(cause.procedureIssue) : undefined;
      if (advice) await flow.fail(2, 'Cannot review this workflow with its examples.', advice);
      else
        await flow.fail(
          2,
          'Cannot save or prepare the draft.',
          flowText(toUserFacing(cause).message),
        );
    }
  } finally {
    await flow.end();
  }
  if (saved === undefined) return closed;
  if (launch && port.options.launch !== undefined) await port.options.launch(saved);
  return { kind: 'saved', draft: saved };
}

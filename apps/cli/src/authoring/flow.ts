import { framedFlow } from '../home/framed-flow.js';
import { displayWidth, wrapLogicalLine, wrapWords } from '../render/tui/viewport.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { flowText } from '../render/tui/flow-text.js';
import type { NativeChordPort, NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import type { NativePopupDescriptor } from '../render/tui/native-prompt-channel.js';
import { createClackPrompter } from './create-prompter.js';
import {
  draftDestination,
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
  type DraftHostOptions,
  type SavedDraft,
} from './draft.js';
import { toUserFacing } from '../process/errors.js';
import { nativeWriteFailureFacts } from '../engine/tool-host/fs-native-write.js';

export interface AuthoringPort {
  readonly options: DraftHostOptions;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly current: () => ArtifactDraft | undefined;
  readonly setCurrent: (draft: ArtifactDraft | undefined) => void;
  readonly lastRequest: () => string | undefined;
  readonly rememberRequest: (request: string) => void;
}
export function createAuthoringPort(
  options: DraftHostOptions,
  flow: AuthoringPort['flow'],
): AuthoringPort {
  let current: ArtifactDraft | undefined;
  let request: string | undefined;
  return {
    options,
    flow,
    current: () => current,
    lastRequest: () => request,
    rememberRequest: (value) => {
      request = value;
    },
    setCurrent: (draft) => {
      current = draft;
    },
  };
}

export type AuthoringChoice =
  | 'wizard'
  | 'describe'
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
      : [{ value: 'resume' as const, label: 'Resume unsaved draft' }]),
    {
      value: 'describe',
      label: 'Describe a workflow',
      hint:
        port.options.generate === undefined
          ? 'Open a chat with your configured model'
          : 'Draft with the current model; no tools',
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
  ];
}
function accepted(value: string | symbol): value is AuthoringChoice {
  return (
    value === 'wizard' ||
    value === 'describe' ||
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
  return content.split('\n').flatMap((line, index) => {
    // Preserve every distinction lost by the terminal safety projection. Escaped lines
    // show their precise Unicode code points, with explicit line and continuation markers.
    const safe = flowText(line);
    const shown =
      safe === line
        ? line
        : 'escaped ' +
          Array.from(
            line,
            (char) => `U+${char.codePointAt(0)?.toString(16).toUpperCase() ?? '0'}`,
          ).join(' ');
    const parts = shown === line ? wrapLogicalLine(shown, 44) : wrapWords(shown, 44);
    return parts.map((part, offset) => `${offset === 0 ? `L${index + 1} ` : '+ '}${part}`);
  });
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
        message: 'How would you like to create?',
        options: authoringChoices(port, authorOnly),
      }));
    if (!accepted(value)) return closed;
    if (value === 'describe' && port.options.generate === undefined) return { kind: 'open-author' };
    let draft = value === 'resume' ? port.current() : undefined;
    if (value === 'wizard') {
      const gather = createClackPrompter({
        select: (options) => flow.at(1).select(options),
        text: ({ message, validate }) =>
          flow.at(1).text({ message, ...(validate === undefined ? {} : { validate }) }),
        isCancel: (answer): answer is symbol => typeof answer === 'symbol',
      });
      const spec = await gather.gather();
      if (spec === null || signal.aborted) return closed;
      draft = makeManualDraft(spec, port.options);
    } else if (value === 'starter') {
      draft = makeStarterDraft(port.options);
    } else if (value === 'model-starter') {
      draft = makeModelStarterDraft(port.options);
    } else if (value === 'agent-starter') {
      draft = makeAgentStarterDraft(port.options);
    } else if (value === 'describe' || value === 'retry-description') {
      const request =
        value === 'retry-description'
          ? port.lastRequest()
          : await flow.at(1).text({
              message:
                'Describe your workflow. Your words will be sent to the current model; no tools or chat history are sent.',
              validate: (text) =>
                text.trim().length === 0 || text.length > MAX_AUTHORING_REQUEST_CHARS
                  ? 'Describe the workflow in 1–4,096 characters.'
                  : undefined,
            });
      if (typeof request !== 'string' || signal.aborted) return closed;
      port.rememberRequest(request);
      flow.at(1).busy('Drafting and validating YAML…');
      draft = await generateDraft(request, port.options, signal);
    }
    if (draft === undefined || signal.aborted) return closed;
    port.setCurrent(draft);
    const pageSize = 5;
    let rows = previewRows(draft.content);
    let pages = Math.max(1, Math.ceil(rows.length / pageSize));
    let page = 0;
    let reviewedDestination: string | undefined;
    for (;;) {
      const destination = (() => {
        try {
          return { ok: true as const, value: draftDestination(draft, port.options) };
        } catch (cause) {
          return { ok: false as const, reason: toUserFacing(cause).message };
        }
      })();
      const requiresDetails =
        destination.ok &&
        (displayWidth(destination.value.display) > 50 ||
          flowText(destination.value.display) !== destination.value.display);
      const needsReview =
        requiresDetails && destination.ok && reviewedDestination !== destination.value.path;
      const writable = destination.ok && !needsReview && port.options.canSave?.() !== false;
      const selected = await flow.at(2).select({
        message: `${draft.kind} · ${overview(draft.slug, 23)} · validated YAML`,
        details: [
          destination.ok ? overview(destination.value.display) : overview(destination.reason),
          draft.routes.length === 0
            ? 'No model required'
            : `Model routes: ${draft.routes.length} · tools: ${draft.tools.length}`,
          ...(draft.generated ? ['Model may receive project data; no commands or writes.'] : []),
          ...(draft.notices.length === 0
            ? []
            : [`${draft.notices.length} advisories · Inspect details`]),
          ...(port.options.canSave?.() === false ? ['Plan mode: draft and inspect only.'] : []),
          ...(needsReview ? ['Review the full destination in Details before saving.'] : []),
        ],
        options: [
          {
            value: 'inspect',
            label: 'Inspect YAML',
            hint: `${pages} page${pages === 1 ? '' : 's'}`,
          },
          ...(writable ? [{ value: 'save', label: 'Save new file' }] : []),
          { value: 'rename', label: 'Rename draft' },
          { value: 'details', label: 'Inspect details' },
          { value: 'close', label: 'Keep draft and close' },
        ],
      });
      if (typeof selected !== 'string' || selected === 'close' || signal.aborted) return closed;
      if (selected === 'rename') {
        const name = await flow.at(2).text({
          message: 'New artifact name',
          validate: (value) => (value.trim() === '' ? 'Name is required.' : undefined),
        });
        if (typeof name === 'string') {
          try {
            draft = renameDraft(draft, name, port.options);
            port.setCurrent(draft);
            reviewedDestination = undefined;
            rows = previewRows(draft.content);
            pages = Math.max(1, Math.ceil(rows.length / pageSize));
            page = 0;
          } catch (cause) {
            flow.note(flowText(toUserFacing(cause).message));
          }
        }
        if (signal.aborted) return closed;
        continue;
      }
      if (selected === 'inspect' || selected === 'details') {
        const viewing =
          selected === 'inspect'
            ? rows
            : previewRows(
                [
                  destination.ok ? `Destination: ${destination.value.display}` : destination.reason,
                  ...(destination.ok ? [`Full path: ${destination.value.path}`] : []),
                  ...draft.routes.map((route) => `Model: ${route}`),
                  ...draft.tools.map((tool) => `Tool: ${tool}`),
                  ...draft.notices.map((notice) => `Advisory: ${notice}`),
                ].join('\n'),
              );
        const viewPages = Math.max(1, Math.ceil(viewing.length / pageSize));
        if (selected === 'details') page = 0;
        page = Math.min(page, viewPages - 1);
        for (;;) {
          const selectedPage = await flow.at(2).select({
            message: `${selected === 'inspect' ? 'YAML preview' : 'Destination, models and advisories'} · page ${page + 1}/${viewPages}`,
            details: viewing.slice(page * pageSize, (page + 1) * pageSize),
            options: [
              ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
              ...(page + 1 < viewPages ? [{ value: 'next', label: 'Next page' }] : []),
              { value: 'review', label: 'Back to review' },
            ],
          });
          if (signal.aborted) return closed;
          if (
            selected === 'details' &&
            destination.ok &&
            page === viewPages - 1 &&
            selectedPage === 'review'
          )
            reviewedDestination = destination.value.path;
          if (selectedPage === 'next') page++;
          else if (selectedPage === 'previous') page--;
          else break;
        }
        continue;
      }
      if (selected !== 'save' || !destination.ok || !writable) continue;
      const answer = await flow.at(2).chord({
        message: 'Save this exact reviewed YAML as a new project file?',
        details: [
          overview(destination.value.display),
          ...(requiresDetails ? ['Full destination reviewed in Details.'] : []),
          'No existing file will be replaced. Saving does not run the workflow.',
          ...(destination.value.parentIdentity === undefined
            ? ['Missing project catalog directories will be initialized.']
            : []),
        ],
        allow: 'Save draft',
        deny: 'Keep draft',
      });
      if (answer !== 'allow' || signal.aborted) return closed;
      flow.at(2).busy('Saving reviewed YAML…');
      try {
        saved = await saveDraft(draft, destination.value, port.options, signal);
        port.setCurrent(undefined);
      } catch (cause) {
        const facts = nativeWriteFailureFacts(cause);
        if (facts !== undefined && facts.primary === 'cancelled' && facts.cleanup !== 'uncertain')
          return closed;
        if (facts !== undefined) {
          port.setCurrent(undefined);
          // Do not offer an automatic retry after a publication fault with uncertain effects.
          await flow.done({
            message: 'Save did not complete cleanly.',
            tone: 'failed',
            lines: ['Check the destination before retrying.'],
          });
          return closed;
        }
        if (!signal.aborted)
          await flow.fail(
            2,
            'Cannot save or prepare the draft.',
            flowText(toUserFacing(cause).message),
          );
        return closed;
      }
      if (signal.aborted) return { kind: 'saved', draft: saved };
      if (saved.kind === 'workflow' && port.options.launch !== undefined) {
        const action = await flow.at(3).select({
          message: 'Saved workflow',
          details: [
            overview(saved.display),
            'Launching asks separately for inputs and confirmation.',
          ],
          options: [
            { value: 'close', label: 'Close' },
            { value: 'run', label: 'Run workflow' },
          ],
          initialValue: 'close',
        });
        launch = action === 'run' && !signal.aborted;
      } else {
        await flow.done({
          message: `Saved ${saved.kind}`,
          target: overview(saved.display),
          lines: [draftNextAction(saved, port.options)],
        });
      }
      break;
    }
  } catch (cause) {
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

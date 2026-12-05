import { framedFlow } from '../home/framed-flow.js';
import { wrapLogicalLine } from '../render/tui/viewport.js';
import { flowText } from '../render/tui/flow-text.js';
import type { NativeChordPort, NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import type { NativePopupDescriptor } from '../render/tui/native-prompt-channel.js';
import { createClackPrompter } from './create-prompter.js';
import {
  draftDestination,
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
}
export function createAuthoringPort(
  options: DraftHostOptions,
  flow: AuthoringPort['flow'],
): AuthoringPort {
  let current: ArtifactDraft | undefined;
  return {
    options,
    flow,
    current: () => current,
    setCurrent: (draft) => {
      current = draft;
    },
  };
}

export type AuthoringChoice = 'wizard' | 'describe' | 'starter' | 'model-starter' | 'resume';
export type AuthoringResult =
  | { readonly kind: 'closed' }
  | { readonly kind: 'open-author' }
  | { readonly kind: 'saved'; readonly draft: SavedDraft };

export function authoringChoices(
  port: AuthoringPort,
  authorOnly = false,
): readonly { value: AuthoringChoice; label: string; hint?: string }[] {
  return [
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
                  label: 'Text summary starter',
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
    value === 'resume'
  );
}
const closed: AuthoringResult = { kind: 'closed' };

function previewRows(content: string): string[] {
  return content.split('\n').flatMap((line) => {
    const safe = flowText(line);
    return safe === '' ? [' '] : wrapLogicalLine(safe, 50);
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
    } else if (value === 'describe') {
      const request = await flow.at(1).text({
        message:
          'Describe your workflow. Your words will be sent to the current model; no tools or chat history are sent.',
        validate: (text) =>
          text.trim().length === 0 || text.length > 8000
            ? 'Describe the workflow in 1–8,000 characters.'
            : undefined,
      });
      if (typeof request !== 'string' || signal.aborted) return closed;
      flow.at(1).busy('Drafting and validating YAML…');
      draft = await generateDraft(request, port.options, signal);
    }
    if (draft === undefined || signal.aborted) return closed;
    port.setCurrent(draft);
    const rows = previewRows(draft.content);
    const pageSize = 5;
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    let page = 0;
    for (;;) {
      const destination = (() => {
        try {
          return { ok: true as const, value: draftDestination(draft, port.options) };
        } catch (cause) {
          return { ok: false as const, reason: toUserFacing(cause).message };
        }
      })();
      const writable = destination.ok && port.options.canSave?.() !== false;
      const selected = await flow.at(2).select({
        message: `${draft.kind} · ${flowText(draft.slug)} · validated YAML`,
        details: [
          destination.ok ? flowText(destination.value.display) : flowText(destination.reason),
          draft.routes.length === 0
            ? 'No model required'
            : `Models: ${flowText(draft.routes.slice(0, 2).join(', '))}${draft.routes.length > 2 ? ` (+${draft.routes.length - 2} more)` : ''}`,
          draft.tools.length === 0 ? 'Tools: none' : `Tools: ${flowText(draft.tools.join(', '))}`,
          ...(draft.generated
            ? ['Permitted project data may be sent to the model. No command or file-write access.']
            : []),
          ...(draft.notices.length === 0 ? [] : [flowText(draft.notices[0] ?? '')]),
          ...(port.options.canSave?.() === false ? ['Plan mode: draft and inspect only.'] : []),
        ],
        options: [
          {
            value: 'inspect',
            label: 'Inspect YAML',
            hint: `${pages} page${pages === 1 ? '' : 's'}`,
          },
          ...(writable ? [{ value: 'save', label: 'Save new file' }] : []),
          { value: 'close', label: 'Keep draft and close' },
        ],
      });
      if (typeof selected !== 'string' || selected === 'close' || signal.aborted) return closed;
      if (selected === 'inspect') {
        for (;;) {
          const selectedPage = await flow.at(2).select({
            message: `YAML preview · page ${page + 1}/${pages} · safe display`,
            details: rows.slice(page * pageSize, (page + 1) * pageSize),
            options: [
              ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
              ...(page + 1 < pages ? [{ value: 'next', label: 'Next page' }] : []),
              { value: 'review', label: 'Back to review' },
            ],
          });
          if (signal.aborted) return closed;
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
          flowText(destination.value.display),
          'No existing file will be replaced. Saving does not run the workflow.',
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
            flowText(saved.display),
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
          target: flowText(saved.display),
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

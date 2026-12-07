import type { McpServerRegistration } from '@relavium/shared';

import type {
  McpRegistrationDraftRequest,
  McpRegistrationSelection,
} from '../mcp/registration-review.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import { scrubPopupText } from './popup-text.js';
import { startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const TRANSPORT = 0;
const NAME = 1;
const TARGET = 2;
const ARGS = 3;
const REVIEW = 4;
const transports = [
  { id: 'http', label: 'Streamable HTTP', detail: 'HTTPS server URL' },
  {
    id: 'stdio',
    label: 'Local program',
    detail: 'Start an executable after a separate consent review',
  },
  { id: 'sse', label: 'Legacy SSE', detail: 'HTTPS server URL' },
] as const;

type Existing = {
  readonly selection: McpRegistrationSelection;
  readonly transport: McpServerRegistration['transport'];
};
type Edit =
  | { readonly action: 'add' }
  | ({ readonly action: 'edit' | 'enable' | 'disable' | 'remove' } & Existing);

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

function readArgs(text: string): readonly string[] | undefined {
  if (text.length === 0) return [];
  try {
    const value: unknown = JSON.parse(text);
    if (
      Array.isArray(value) &&
      value.length <= 128 &&
      value.every((entry) => typeof entry === 'string')
    )
      return value;
  } catch {
    return undefined;
  }
  return undefined;
}

export function openMcpRegistrationEditor(
  parent: PopupContext,
  origin: PopupOrigin,
  edit: Edit,
  prepare: NonNullable<OperatorSettingsPort['mcpPrepare']>,
  owner: PopupWorkOwner | undefined,
  refresh: (namespace: string) => void,
): void {
  let transport = edit.action === 'add' ? undefined : edit.transport;
  let name: string | undefined;
  let target: string | undefined;
  let selected: Awaited<ReturnType<typeof prepare>> | undefined;
  const formattedTarget = () =>
    report([
      transport === 'stdio' ? 'Executable command' : 'Server URL',
      transport === 'stdio'
        ? 'Enter an executable path or name. Arguments are entered separately.'
        : 'Enter the exact server URL.',
    ]);
  const showReview = (context: PopupContext, request: McpRegistrationDraftRequest) => {
    selected = undefined;
    context.setContent(
      REVIEW,
      { kind: 'loading', what: 'Preparing registration change' },
      [],
      false,
    );
    context.goToStep(REVIEW);
    startPopupWork(
      owner,
      async () => {
        const prepared = await prepare(request, context.signal);
        if (context.signal.aborted || context.stepIndex() !== REVIEW) return;
        selected = prepared;
        context.setContent(REVIEW, report(prepared.lines), [], 'review');
      },
      () => {
        if (context.signal.aborted || context.stepIndex() !== REVIEW) return;
        context.setContent(
          REVIEW,
          report([
            'The registration could not be prepared.',
            'Go back and check the values or reload the registration.',
          ]),
          [],
          false,
        );
      },
    );
  };
  const opened = parent.openChild(
    {
      id: 'mcp-registration-edit',
      title: edit.action === 'add' ? 'Add MCP server' : 'MCP registration',
      origin,
      initialStep: edit.action === 'add' ? TRANSPORT : edit.action === 'edit' ? TARGET : REVIEW,
      steps: [
        { name: 'Transport', content: { kind: 'list', rows: transports }, enter: 'choose' },
        {
          name: 'Name',
          back: TRANSPORT,
          content: report(['Registration name']),
          textEntry: true,
          enter: 'continue',
          deliberateEnter: true,
        },
        {
          name: 'Connection',
          ...(edit.action === 'add' ? { back: NAME } : {}),
          content: formattedTarget(),
          textEntry: true,
          enter: 'continue',
          deliberateEnter: true,
        },
        {
          name: 'Arguments',
          back: TARGET,
          content: report([
            'Arguments',
            'Enter a JSON list such as ["serve", "--stdio"]. Leave empty to omit arguments.',
          ]),
          textEntry: true,
          deliberateEnter: true,
          enter: 'review',
        },
        {
          name: 'Review',
          ...(edit.action === 'add' || edit.action === 'edit' ? { back: TARGET } : {}),
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'save' },
          enter: 'review',
        },
      ],
    },
    {
      enter: (context, row, text) => {
        const step = context.stepIndex();
        if (step === REVIEW) {
          if (selected !== undefined && context.reportRead()) context.armReviewedChord();
          return;
        }
        if (step === TRANSPORT) {
          transport = transports.find(({ id }) => id === row?.id)?.id;
          if (transport !== undefined) context.goToStep(NAME);
          return;
        }
        if (step === NAME) {
          name = text?.trim();
          if (name === undefined || name.length === 0) {
            context.notify('Enter a registration name.');
            return;
          }
          context.setContent(TARGET, formattedTarget());
          context.goToStep(TARGET);
          return;
        }
        if (step === TARGET) {
          target = text?.trim();
          if (target === undefined || target.length === 0) {
            context.notify('Enter the connection destination.');
            return;
          }
          if (transport === 'stdio') {
            context.goToStep(ARGS);
            return;
          }
        }
        if (target === undefined || transport === undefined) return;
        const args =
          step === ARGS && (edit.action === 'add' || context.entryEdited())
            ? readArgs(text?.trim() ?? '')
            : undefined;
        if (step === ARGS && (text?.trim().length ?? 0) > 0 && args === undefined) {
          context.notify('Enter a JSON list of argument strings.');
          return;
        }
        if (edit.action === 'add' && name !== undefined)
          showReview(context, {
            action: 'add',
            name,
            transport,
            target,
            ...(args === undefined ? {} : { args }),
          });
        if (edit.action === 'edit')
          showReview(context, {
            action: 'edit',
            selection: edit.selection,
            target,
            ...(args === undefined ? {} : { args }),
          });
      },
      chord: (context) => {
        const change = selected;
        selected = undefined;
        if (change === undefined || context.stepIndex() !== REVIEW) return;
        try {
          const result = change.publish(() => context.signal.throwIfAborted());
          context.close(
            result.durability === 'confirmed'
              ? 'MCP registration saved.'
              : 'MCP registration saved. Filesystem durability could not be confirmed.',
          );
          refresh(change.namespace);
        } catch {
          context.notify(
            'The registration changed or could not be saved. Reload and review again.',
          );
        }
      },
      stepChanged: (_context, from) => {
        if (from === REVIEW) selected = undefined;
      },
    },
  );
  if (opened.opened && edit.action !== 'add' && edit.action !== 'edit')
    showReview(opened.context, { action: edit.action, selection: edit.selection });
}

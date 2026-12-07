import { z } from 'zod';
import { McpRegistrationRestrictedError } from '../config/write.js';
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
const CREDENTIAL = 4;
const CONNECTION_OPTIONS = 5;
const REVIEW = 6;
const transports = [
  { id: 'http', label: 'Streamable HTTP', detail: 'HTTPS server URL' },
  {
    id: 'stdio',
    label: 'Local program',
    detail: 'Start an executable after a separate consent review',
  },
  { id: 'sse', label: 'Legacy SSE', detail: 'HTTPS server URL' },
  { id: 'websocket', label: 'Local WebSocket', detail: 'Explicit loopback only' },
] as const;

const connectionOptions = z
  .object({
    allowLocalEndpoint: z.boolean().optional(),
    connectTimeoutMs: z.number().int().positive().nullable().optional(),
  })
  .strict();

type CredentialFields = Pick<
  Extract<McpRegistrationDraftRequest, { action: 'add' }>,
  'bearerSecret' | 'stdioEnvironment'
>;

function parseOptions(text: string) {
  try {
    return connectionOptions.safeParse(text.length === 0 ? {} : JSON.parse(text));
  } catch {
    return undefined;
  }
}

type Existing = {
  readonly selection: McpRegistrationSelection;
  readonly transport: McpServerRegistration['transport'];
};
type Edit =
  | { readonly action: 'add' }
  | ({ readonly action: 'edit' | 'enable' | 'disable' | 'remove' | 'copy' } & Existing);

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

function readEnvironmentReferences(text: string): Record<string, string> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const refs: [string, string][] = [];
    for (const [variable, name] of Object.entries(value)) {
      if (
        !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(variable) ||
        typeof name !== 'string' ||
        !/^[A-Za-z0-9._-]{1,64}$/u.test(name)
      )
        return undefined;
      refs.push([variable, `{{secrets.${name}}}`]);
    }
    return Object.fromEntries(refs);
  } catch {
    return undefined;
  }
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
  let args: readonly string[] | undefined;
  let credentials: CredentialFields = {};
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
      initialStep:
        edit.action === 'add'
          ? TRANSPORT
          : edit.action === 'edit'
            ? TARGET
            : edit.action === 'copy'
              ? NAME
              : REVIEW,
      steps: [
        { name: 'Transport', content: { kind: 'list', rows: transports }, enter: 'choose' },
        {
          name: 'Name',
          ...(edit.action === 'copy' ? {} : { back: TRANSPORT }),
          content: report([
            edit.action === 'copy' ? 'New operator registration name' : 'Registration name',
          ]),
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
          name: 'Credential reference',
          back: TARGET,
          content: report([]),
          textEntry: true,
          enter: 'review',
          deliberateEnter: true,
        },
        {
          name: 'Connection options',
          back: CREDENTIAL,
          content: report([
            'Optional JSON settings. Leave blank to keep current values.',
            ...(transport === 'stdio'
              ? []
              : ['Set "allowLocalEndpoint": true to opt into a literal loopback URL.']),
            'Set "connectTimeoutMs" to a deadline in milliseconds or null to clear it.',
          ]),
          textEntry: true,
          enter: 'review',
          deliberateEnter: true,
        },
        {
          name: 'Review',
          ...(edit.action === 'add' || edit.action === 'edit'
            ? { back: CONNECTION_OPTIONS }
            : edit.action === 'copy'
              ? { back: NAME }
              : {}),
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
          if (selected !== undefined && context.reportRead()) {
            context.setContent(REVIEW, report(['Save reviewed change?']), [], false);
            context.armReviewedChord();
          }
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
          if (edit.action === 'copy') {
            showReview(context, { action: 'copy', name, selection: edit.selection });
            return;
          }
          context.setContent(TARGET, formattedTarget());
          context.goToStep(TARGET);
          return;
        }
        const nextCredential = () => {
          context.setContent(
            CREDENTIAL,
            report(
              transport === 'stdio'
                ? [
                    'Optional stdio references, as a JSON object of environment variable names to secret names.',
                    'Use {} to clear references or leave blank to keep the current fields.',
                  ]
                : [
                    'Optional bearer credential name. Enter - to remove the reference or leave blank to keep the current fields.',
                  ],
            ),
          );
          context.goToStep(CREDENTIAL);
        };
        if (step === TARGET) {
          target = text?.trim();
          if (target === undefined || target.length === 0) {
            context.notify('Enter the connection destination.');
            return;
          }
          if (transport === 'stdio') context.goToStep(ARGS);
          else nextCredential();
          return;
        }
        if (step === ARGS) {
          const edited = text?.trim() ?? '';
          args = edit.action === 'add' || context.entryEdited() ? readArgs(edited) : undefined;
          if (edited.length > 0 && args === undefined) {
            context.notify('Enter a JSON list of argument strings.');
            return;
          }
          nextCredential();
          return;
        }
        if (target === undefined || transport === undefined) return;
        if (step === CONNECTION_OPTIONS) {
          const checked = parseOptions(text?.trim() ?? '');
          if (checked?.success !== true) {
            context.notify('Review the optional JSON connection settings.');
            return;
          }
          const { allowLocalEndpoint, connectTimeoutMs } = checked.data;
          const fields = {
            target,
            ...(args === undefined ? {} : { args }),
            ...credentials,
            ...(allowLocalEndpoint === undefined ? {} : { allowLocalEndpoint }),
            ...(connectTimeoutMs === undefined ? {} : { connectTimeoutMs }),
          };
          if (edit.action === 'add' && name !== undefined)
            showReview(context, { action: 'add', name, transport, ...fields });
          if (edit.action === 'edit')
            showReview(context, { action: 'edit', selection: edit.selection, ...fields });
          return;
        }
        if (step !== CREDENTIAL) return;
        const reference = text?.trim() ?? '';
        credentials = {};
        if (reference.length > 0) {
          if (transport === 'stdio') {
            const env = readEnvironmentReferences(reference);
            if (env === undefined) {
              context.notify('Enter a JSON object of environment variable names to secret names.');
              return;
            }
            credentials = { stdioEnvironment: env };
          } else {
            if (reference !== '-' && !/^[A-Za-z0-9._-]{1,64}$/u.test(reference)) {
              context.notify('Enter a referenced secret name.');
              return;
            }
            credentials = { bearerSecret: reference === '-' ? null : reference };
          }
        }
        context.goToStep(CONNECTION_OPTIONS);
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
        } catch (error) {
          if (error instanceof McpRegistrationRestrictedError) {
            context.close(
              `Registration save failed after MCP authority was ${error.attachmentDisposition}. Review current authority.`,
            );
            refresh(change.namespace);
            return;
          }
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
  if (opened.opened && edit.action !== 'add' && edit.action !== 'edit' && edit.action !== 'copy')
    showReview(opened.context, { action: edit.action, selection: edit.selection });
}

import { mcpReviewRefused } from './chord-refusal.js';
import { MCP_DEADLINES } from '@relavium/mcp';
import { McpAuthorityDatabaseError } from '@relavium/db';
import {
  MCP_CONNECT_TIMEOUT_CEILING_MS,
  McpBearerSecretNameSchema,
  McpConnectTimeoutSchema,
  type McpServerRegistration,
} from '@relavium/shared';

import { mcpRestrictionNotice } from './mcp-restriction.js';
import { ConfigError } from '../config/errors.js';
import {
  ConfigRevisionChangedError,
  McpRegistrationCredentialFieldsError,
  McpRegistrationRestrictedError,
} from '../config/write.js';
import {
  assertSafeNetworkEndpoint,
  McpBearerEndpointError,
  reviewableMcpBearerEndpoint,
} from '../mcp/endpoint.js';
import {
  hasMcpUrlCredentialFields,
  isMcpCredentialOption,
} from '../mcp/registration-field-safety.js';
import {
  validMcpRegistrationName,
  type McpRegistrationDraftRequest,
  type McpRegistrationSelection,
} from '../mcp/registration-review.js';
import { CliError } from '../process/cli-error.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { wrapRows, type PopupContent, type PopupListRow, type PopupOrigin } from './frame-model.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import type { PopupStep } from './popup-reducer.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

type Transport = McpServerRegistration['transport'];
const transports = [
  { id: 'http', label: 'HTTPS server', detail: 'Streamable HTTP · Sends requests to this address' },
  { id: 'stdio', label: 'Local program', detail: 'Run an executable with separate consent' },
  { id: 'sse', label: 'Legacy SSE', detail: 'For servers that require SSE' },
  { id: 'websocket', label: 'Local WebSocket', detail: 'Requires local endpoint approval' },
] as const;

type Existing = {
  readonly selection: McpRegistrationSelection;
  readonly transport: Transport;
  readonly connection: string;
  readonly localEndpoint: boolean;
  readonly bearerEndpointReviewable: boolean;
  readonly hasBearerReference: boolean;
  readonly connectTimeoutMs?: number | undefined;
};
type Edit =
  | { readonly action: 'add' }
  | ({ readonly action: 'edit' | 'enable' | 'disable' | 'remove' | 'copy' } & Existing);
type Fields = Omit<
  Extract<McpRegistrationDraftRequest, { action: 'edit' }>,
  'action' | 'selection'
>;
type StepAnswer = (context: PopupContext, row?: PopupListRow, text?: string) => void;

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

function connectionRefused(error: unknown): boolean {
  return (
    error instanceof CliError ||
    error instanceof ConfigError ||
    error instanceof McpAuthorityDatabaseError
  );
}

function readArgs(text: string): readonly string[] | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (
      Array.isArray(value) &&
      value.length <= 128 &&
      value.every((entry) => typeof entry === 'string') &&
      !containsCredentialText(value) &&
      !value.some(isMcpCredentialOption)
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
        !/^[A-Za-z0-9._-]{1,64}$/u.test(name) ||
        containsCredentialText([variable, name])
      )
        return undefined;
      refs.push([variable, '{{secrets.' + name + '}}']);
    }
    return Object.fromEntries(refs);
  } catch {
    return undefined;
  }
}

function credentialDraft(label: string, value: string): boolean {
  if (containsCredentialText(value)) return true;
  if (label === 'Server URL')
    return URL.canParse(value) && hasMcpUrlCredentialFields(new URL(value));
  if (label !== 'Arguments' && label !== 'Environment') return false;
  try {
    const valueFromJson: unknown = JSON.parse(value);
    if (label === 'Arguments' && Array.isArray(valueFromJson))
      return (
        containsCredentialText(valueFromJson) ||
        valueFromJson.some(
          (argument) => typeof argument === 'string' && isMcpCredentialOption(argument),
        )
      );
    if (valueFromJson !== null && typeof valueFromJson === 'object')
      return containsCredentialText(Object.entries(valueFromJson));
  } catch {
    // An incomplete edit can still contain a credential argument.
  }
  return (
    label === 'Arguments' &&
    [...value.matchAll(/(?:^|["\s])(--?[\w-]+)(?=[\s",=:]|$)/gu)].some((match) =>
      isMcpCredentialOption(match[1] ?? ''),
    )
  );
}

function textStep(label: string, lines: readonly string[], back: number | undefined): PopupStep {
  return {
    name: label,
    back,
    content: report(lines),
    filter: true,
    textEntry: true,
    entryLabel: label,
    entryDisplay: (value) => (credentialDraft(label, value) ? '[credential withheld]' : value),
    enter: 'continue',
  };
}

export function openMcpRegistrationEditor(
  parent: PopupContext,
  origin: PopupOrigin,
  edit: Edit,
  prepare: NonNullable<OperatorSettingsPort['mcpPrepare']>,
  owner: PopupWorkOwner | undefined,
  refresh: (namespace: string) => void,
  nameIssue?: (name: string) => string | undefined,
): void {
  const steps: PopupStep[] = [];
  const answers = new Map<number, StepAnswer>();
  const addStep = (step: PopupStep, answer: StepAnswer): number => {
    const index = steps.length;
    steps.push(step);
    answers.set(index, answer);
    return index;
  };
  let selected: Awaited<ReturnType<typeof prepare>> | undefined;
  let generation = 0;
  let reviewStep: number | undefined;
  let reviewRequest: McpRegistrationDraftRequest | undefined;

  const newReview = (back: number | undefined): number => {
    const step = addStep(
      {
        name: edit.action === 'add' ? '5 · Review and save' : 'Review',
        back,
        content: { kind: 'loading', what: 'Preparing registration review' },
        holds: 'chord',
        chordOnDemand: true,
        chord: { verb: edit.action === 'remove' ? 'remove' : 'save' },
        enter: 'review',
      },
      (context) => {
        if (selected === undefined) return;
        if (!context.reportRead()) {
          context.notify('Read the full registration review before confirming.');
          return;
        }
        context.setContent(
          step,
          report([
            edit.action === 'remove'
              ? 'Remove this operator registration?'
              : 'Save this reviewed change to your operator config?',
          ]),
          [],
          false,
        );
        context.armReviewedChord();
      },
    );
    return step;
  };

  const showReview = (
    context: PopupContext,
    step: number,
    request: McpRegistrationDraftRequest,
  ) => {
    selected = undefined;
    context.setContent(step, { kind: 'loading', what: 'Preparing registration review' }, [], false);
    context.goToStep(step);
    reviewStep = step;
    reviewRequest = request;
    const version = ++generation;
    const current = () =>
      !context.signal.aborted && context.stepIndex() === step && generation === version;
    const showRefusal = (error: unknown) => {
      if (current())
        context.setContent(
          step,
          report([
            ...(error instanceof McpBearerEndpointError ||
            error instanceof McpRegistrationCredentialFieldsError
              ? [error.message]
              : ['The registration could not be prepared.']),
            'Go back to check the fields or reload the registration.',
          ]),
          [],
          false,
        );
    };
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (!current()) return;
        try {
          const prepared = await prepare(request, context.signal);
          if (!current()) return;
          selected = prepared;
          context.setContent(step, report(prepared.lines), [], 'review');
        } catch (error) {
          if (context.signal.aborted) return;
          if (!connectionRefused(error)) throw error;
          showRefusal(error);
        }
      },
      showRefusal,
    );
  };

  let transport: Transport | undefined;
  let name: string | undefined;
  const destinations = new Map<Transport, number>();
  const prepareFields = (
    context: PopupContext,
    step: number,
    selectedTransport: Transport,
    fields: Fields,
  ) => {
    if (edit.action === 'add' && name !== undefined && fields.target !== undefined) {
      showReview(context, step, {
        action: 'add',
        name,
        transport: selectedTransport,
        ...fields,
        target: fields.target,
      });
    } else if (edit.action === 'edit') {
      showReview(context, step, { action: 'edit', selection: edit.selection, ...fields });
    }
  };

  const addTimeout = (back: number, selectedTransport: Transport, fields: () => Fields): number => {
    const lines = [
      'Default timeout · ' +
        (selectedTransport === 'stdio'
          ? MCP_DEADLINES.stdioConnectMs
          : MCP_DEADLINES.networkConnectMs) +
        ' ms',
      'Connection deadline in milliseconds. Use a whole number from 1 to ' +
        String(MCP_CONNECT_TIMEOUT_CEILING_MS) +
        '.',
      ...(edit.action === 'edit' && edit.connectTimeoutMs !== undefined
        ? [
            'Leave blank to keep ' + String(edit.connectTimeoutMs) + ' ms.',
            'Type default to use the transport default.',
          ]
        : ['Leave blank to use the transport default.']),
    ];
    const timeout = addStep(textStep('Timeout', lines, back), (context, _row, text) => {
      const value = text?.trim() ?? '';
      const parsed = /^[0-9]+$/u.test(value)
        ? McpConnectTimeoutSchema.safeParse(Number(value))
        : undefined;
      if (value !== '' && value !== 'default' && parsed?.success !== true) {
        context.notify('Enter a valid timeout in milliseconds or type default.');
        return;
      }
      prepareFields(context, review, selectedTransport, {
        ...fields(),
        ...(parsed?.success === true ? { connectTimeoutMs: parsed.data } : {}),
        ...(value === 'default' ? { connectTimeoutMs: null } : {}),
      });
    });
    const review = newReview(timeout);
    return timeout;
  };

  const addConnection = (selectedTransport: Transport, back: number | undefined): void => {
    const localProgram = selectedTransport === 'stdio';
    const websocket = selectedTransport === 'websocket';
    let target: string | undefined;
    let next: number;
    const showLocalAccess = (context: PopupContext, url: string, replacing: boolean) => {
      context.setContent(local, {
        kind: 'list',
        lead:
          replacing && edit.action === 'edit' && edit.hasBearerReference
            ? 'Switching to local access removes the Bearer reference. Its stored value is retained.'
            : 'Allow this local endpoint. Test the connection separately.',
        rows: [{ id: 'allow', label: 'Allow local endpoint', detail: scrubPopupText(url) }],
      });
      context.goToStep(local);
    };
    const keep =
      edit.action === 'edit'
        ? ['Current: ' + edit.connection, 'Leave blank to keep this destination.']
        : [];
    const destination = addStep(
      textStep(
        localProgram ? 'Executable' : 'Server URL',
        [
          localProgram
            ? 'Use an executable name or path. Arguments go on the next step.'
            : websocket
              ? 'Use a local ws:// or wss:// URL and its full path.'
              : (edit.action === 'add' ? '3 of 5 · ' : '') +
                'Use the full HTTPS server URL. A local HTTP endpoint needs approval.',
          ...keep,
        ],
        back,
      ),
      (context, _row, text) => {
        const value = text?.trim() ?? '';
        if (value === '' && edit.action !== 'edit') {
          context.notify(
            localProgram ? 'Enter an executable name or path.' : 'Enter a server URL.',
          );
          return;
        }
        if (containsCredentialText(value)) {
          context.notify('Keep credential values out of the registration.');
          return;
        }
        if (selectedTransport === 'stdio') {
          target = value || undefined;
          context.goToStep(next);
          return;
        }
        if (value === '') {
          target = undefined;
          if (edit.action === 'edit' && (edit.localEndpoint || websocket))
            showLocalAccess(context, edit.connection, false);
          else context.goToStep(next);
          return;
        }
        try {
          if (!(websocket ? /^wss?:\/\//iu : /^https?:\/\//iu).test(value))
            throw new CliError('invalid_invocation', 'Unsupported URL scheme.');
          if (URL.canParse(value) && hasMcpUrlCredentialFields(new URL(value))) {
            context.notify('Remove credential fields from the server URL.');
            return;
          }
          const endpoint = assertSafeNetworkEndpoint(
            'registration',
            value,
            selectedTransport,
            true,
          );
          target = value;
          if (endpoint === undefined) {
            context.goToStep(next);
          } else showLocalAccess(context, value, true);
        } catch (error) {
          if (!(error instanceof CliError)) throw error;
          context.notify(
            websocket
              ? 'Use a local WebSocket URL without embedded credentials.'
              : 'Use HTTPS, or an allowed local URL without embedded credentials.',
          );
        }
      },
    );
    const targetFields = (): Fields => (target === undefined ? {} : { target });
    destinations.set(selectedTransport, destination);
    if (localProgram) {
      let args: readonly string[] | undefined;
      let environment: Readonly<Record<string, string>> | undefined;
      next = addStep(
        textStep(
          'Arguments',
          [
            'Use a JSON list for arguments, such as ["serve", "--stdio"].',
            edit.action === 'edit'
              ? 'Leave blank to keep the current list, or use [] to clear it.'
              : 'Leave blank when the program takes no arguments.',
            'Do not enter credentials as arguments.',
          ],
          destination,
        ),
        (context, _row, text) => {
          const value = text?.trim() ?? '';
          args = value === '' ? undefined : readArgs(value);
          if (value !== '' && args === undefined) {
            context.notify('Use a JSON list of argument strings without credentials.');
            return;
          }
          context.goToStep(references);
        },
      );
      const references = addStep(
        textStep(
          'Environment',
          [
            'Map variable names to saved secret names, such as {"TOKEN":"my-reference"}.',
            edit.action === 'edit'
              ? 'Leave blank to keep references, or use {} to clear them.'
              : 'Leave blank if the program needs none. Store values separately.',
          ],
          next,
        ),
        (context, _row, text) => {
          const value = text?.trim() ?? '';
          environment = value === '' ? undefined : readEnvironmentReferences(value);
          if (value !== '' && environment === undefined) {
            context.notify('Use variable names and saved secret names in a JSON object.');
            return;
          }
          context.goToStep(timeout);
        },
      );
      const timeout = addTimeout(references, selectedTransport, () => ({
        ...targetFields(),
        ...(args === undefined ? {} : { args }),
        ...(environment === undefined ? {} : { stdioEnvironment: environment }),
      }));
      return;
    }
    const local = addStep(
      {
        name: 'Local access',
        back: destination,
        content: {
          kind: 'list',
          lead: 'Keep this registration’s local endpoint approval.',
          rows: [{ id: 'allow', label: 'Allow local endpoint' }],
        },
        enter: 'allow',
      },
      (context, row) => {
        if (row?.id === 'allow') context.goToStep(localTimeout);
      },
    );
    const localTimeout = addTimeout(local, selectedTransport, () => ({
      ...targetFields(),
      allowLocalEndpoint: true,
      ...(edit.action === 'edit' && target !== undefined ? { bearerSecret: null } : {}),
    }));
    let credential: string | null | undefined;
    const options =
      edit.action === 'add' && selectedTransport === 'http'
        ? addStep(
            {
              name: '4 · Options',
              back: destination,
              content: {
                kind: 'list',
                lead: 'Set a credential reference or change the connection timeout.',
                rows: [
                  {
                    id: 'default',
                    label: 'No credential',
                    detail: 'Default timeout · ' + MCP_DEADLINES.networkConnectMs + ' ms',
                  },
                  {
                    id: 'reference',
                    label: 'Named credential',
                    detail: 'Select a reference, then review the timeout',
                  },
                  { id: 'timeout', label: 'Change timeout', detail: 'No credential' },
                ],
              },
              enter: 'continue',
            },
            (context, row) => {
              credential = undefined;
              if (row?.id === 'default')
                prepareFields(context, quickReview, selectedTransport, targetFields());
              else if (row?.id === 'reference') context.goToStep(reference);
              else if (row?.id === 'timeout') context.goToStep(customTimeout);
            },
          )
        : undefined;
    const quickReview = options === undefined ? -1 : newReview(options);
    const customTimeout =
      options === undefined ? -1 : addTimeout(options, selectedTransport, targetFields);
    const reference = websocket
      ? local
      : addStep(
          textStep(
            'Credential reference',
            [
              'Use a saved Bearer credential name, such as team-mcp.',
              edit.action === 'edit'
                ? 'Leave blank to keep the reference, or use - to remove it.'
                : 'Leave blank for no authentication. Store credential values separately.',
            ],
            options ?? destination,
          ),
          (context, _row, text) => {
            const value = text?.trim() ?? '';
            const remove = edit.action === 'edit' && value === '-';
            const retain = value === '' && edit.action === 'edit' && edit.hasBearerReference;
            if (
              !remove &&
              value !== '' &&
              (!McpBearerSecretNameSchema.safeParse(value).success || containsCredentialText(value))
            ) {
              context.notify('Use lowercase letters, digits or hyphens.');
              return;
            }
            const endpointReviewable =
              target === undefined
                ? edit.action === 'edit' && edit.bearerEndpointReviewable
                : reviewableMcpBearerEndpoint(selectedTransport, target, undefined) !== undefined;
            if (!remove && (value !== '' || retain) && !endpointReviewable) {
              context.notify('Use HTTPS without ? or #, or remove the reference.');
              return;
            }
            credential = remove ? null : value === '' ? undefined : value;
            context.goToStep(timeout);
          },
        );
    next = options ?? reference;
    const timeout = websocket
      ? localTimeout
      : addTimeout(reference, selectedTransport, () => ({
          ...targetFields(),
          ...(target === undefined ? {} : { allowLocalEndpoint: false }),
          ...(credential === undefined ? {} : { bearerSecret: credential }),
        }));
  };

  let initial: { step: number; request: McpRegistrationDraftRequest } | undefined;
  if (edit.action === 'add') {
    addStep(
      {
        name: '1 · Type',
        content: { kind: 'list', lead: 'How does the MCP server connect?', rows: transports },
        enter: 'choose',
      },
      (context, row) => {
        transport = transports.find(({ id }) => id === row?.id)?.id;
        if (transport !== undefined) context.goToStep(nameStep);
      },
    );
    const nameStep = addStep(
      textStep(
        'Registration name',
        ['2 of 5 · Choose a distinct name. Saved in the operator config on this device.'],
        0,
      ),
      (context, _row, text) => {
        const value = text?.trim() ?? '';
        if (!validMcpRegistrationName(value)) {
          context.notify('Enter a visible registration name up to 128 characters.');
          return;
        }
        const issue = nameIssue?.(value);
        if (issue !== undefined) {
          context.notify(issue);
          return;
        }
        name = value;
        const next = transport === undefined ? undefined : destinations.get(transport);
        if (next !== undefined) context.goToStep(next);
      },
    );
    for (const { id } of transports) addConnection(id, nameStep);
  } else if (edit.action === 'edit') addConnection(edit.transport, undefined);
  else if (edit.action === 'copy') {
    const step = addStep(
      textStep('Registration name', ['Choose a new name for the operator copy.'], undefined),
      (context, _row, text) => {
        const value = text?.trim() ?? '';
        if (!validMcpRegistrationName(value)) {
          context.notify('Enter a visible registration name up to 128 characters.');
          return;
        }
        const issue = nameIssue?.(value);
        if (issue !== undefined) {
          context.notify(issue);
          return;
        }
        showReview(context, review, { action: 'copy', selection: edit.selection, name: value });
      },
    );
    const review = newReview(step);
  } else if (edit.action === 'remove') {
    const keep = addStep(
      {
        name: 'Remove registration',
        content: {
          kind: 'list',
          rows: [
            { id: 'keep', label: 'Keep server' },
            {
              id: 'remove',
              label: 'Review removal',
              effect:
                'Review affected access. Separate key withdrawal must happen first if needed.',
            },
          ],
        },
        enter: 'choose',
      },
      (context, row) => {
        if (row?.id === 'remove')
          showReview(context, review, { action: 'remove', selection: edit.selection });
        else context.close();
      },
    );
    const review = newReview(keep);
  } else
    initial = {
      step: newReview(undefined),
      request: { action: edit.action, selection: edit.selection },
    };

  const opened = parent.openChild(
    {
      id: 'mcp-registration-edit',
      title:
        edit.action === 'add'
          ? 'Add MCP server'
          : edit.action === 'edit'
            ? 'Edit MCP connection'
            : 'MCP registration',
      origin,
      rail: 'path',
      steps,
    },
    {
      enter: (context, row, text) => {
        const step = context.stepIndex();
        if (step !== undefined) answers.get(step)?.(context, row, text);
      },
      chordRefused: mcpReviewRefused,
      chord: (context) => {
        const change = selected;
        const step = reviewStep;
        selected = undefined;
        if (change === undefined || step === undefined || context.stepIndex() !== step) return;
        try {
          const result = change.publish(() => context.signal.throwIfAborted());
          const removed = edit.action === 'remove';
          const notice = removed ? 'MCP registration removed.' : 'MCP registration saved.';
          context.close(
            'cleanupPending' in result && result.cleanupPending
              ? (removed ? 'Removed.' : 'Saved.') + ' Local display cleanup unconfirmed.'
              : result.durability !== 'confirmed'
                ? notice + ' Disk sync unconfirmed.'
                : edit.action === 'add'
                  ? 'Saved · No tools checked yet.'
                  : notice,
          );
          refresh(change.namespace);
        } catch (error) {
          if (error instanceof McpRegistrationRestrictedError) {
            context.close(mcpRestrictionNotice(error));
            refresh(change.namespace);
            return;
          }
          if (error instanceof ConfigRevisionChangedError && reviewRequest !== undefined) {
            showReview(context, step, reviewRequest);
            context.notify('Config changed. Review the updated preview.');
            return;
          }
          if (!connectionRefused(error)) throw error;
          context.setContent(
            step,
            report([
              'Save could not finish. Go back to revise the registration or close and retry.',
            ]),
            [],
            false,
          );
        }
      },
      stepChanged: (_context, from) => {
        if (from !== reviewStep) return;
        generation += 1;
        selected = undefined;
        reviewRequest = undefined;
      },
    },
  );
  if (opened.opened && initial !== undefined)
    showReview(opened.context, initial.step, initial.request);
}

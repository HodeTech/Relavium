import { McpAuthorityDatabaseError } from '@relavium/db';

import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import { wrapRows, type PopupContent } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { openMcpAutoEditor } from './mcp-auto-editor.js';
import { openMcpAttachmentEditor } from './mcp-attachment-editor.js';
import { openMcpRegistrationEditor } from './mcp-registration-editor.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import type { SettingsOpenRequest } from './settings-port.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const REFRESH = 'refresh';
const OVERVIEW = 'overview';
const PREVIOUS_PAGE = 'previous-page';
const NEXT_PAGE = 'next-page';
const LIST = 0;
const ACTIONS = 1;
const DETAIL = 2;
const WITHDRAW = 3;
const TEST = 4;
const TEST_RESULT = 5;
const CREDENTIAL = 6;
const CREDENTIAL_PATH = 7;

function scopeLabel(scope: 'project' | 'operator') {
  return scope === 'project' ? 'this project' : 'all projects without a project decision';
}

function armReviewedAction(context: PopupContext, step: number, summary: string): boolean {
  if (!context.reportRead()) return false;
  context.setContent(step, report([summary]), [], false);
  return context.armReviewedChord();
}

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

function startMcpPopupWork(
  owner: PopupWorkOwner | undefined,
  signal: AbortSignal,
  operation: () => Promise<void>,
  failed: (error: unknown) => void,
): void {
  startPopupWork(
    owner,
    async () => {
      try {
        await operation();
      } catch (error) {
        // The invocation owner observes rejections before the popup's failure callback runs.
        if (signal.aborted && Object.is(error, signal.reason)) return;
        if (!(error instanceof McpAuthorityDatabaseError)) throw error;
        failed(error);
      }
    },
    failed,
  );
}

export function openMcpManagement(
  request: SettingsOpenRequest,
  parent?: PopupContext,
  reopenAt?: McpRegistrationSelection,
  restore?: (selection?: McpRegistrationSelection) => void,
  returnToSearch?: (parent: PopupContext) => void,
): PopupOpenResult {
  const { host, origin, port } = request;
  const read = port.operator?.mcp;
  const detach = port.operator?.mcpDetach;
  const stopAuto = port.operator?.mcpStopAuto;
  const auto = parent === undefined ? port.operator?.mcpAuto : undefined;
  const attach = parent === undefined ? port.operator?.mcpAttach : undefined;
  const prepareCredential = parent === undefined ? port.operator?.mcpCredential : undefined;
  const prepareTest = parent === undefined ? port.operator?.mcpTest : undefined;
  const prepare = parent === undefined ? port.operator?.mcpPrepare : undefined;
  if (read === undefined) return { opened: false, reason: 'closed' };
  type ManagementPage = Awaited<ReturnType<typeof read>>;
  let items: ManagementPage['registrations'] = [];
  let offset = 0;
  let previousOffset: number | undefined;
  let nextOffset: number | undefined;
  type Item = (typeof items)[number];
  let generation = 0;
  const currentFilter = () => host.getSnapshot().frame?.steps[LIST]?.filter;
  let retryTarget:
    | { selection: McpRegistrationSelection; revealFilter: string | undefined }
    | undefined;
  const idFor = (item: McpRegistrationSelection) => 'server/' + item.source + '/' + item.namespace;
  let selected = reopenAt === undefined ? undefined : idFor(reopenAt);
  let testSignal: AbortController | undefined;
  let credentialPath: { item: Item; name: string } | undefined;
  let credential: Awaited<ReturnType<NonNullable<typeof prepareCredential>>> | undefined;
  let preparedTest:
    | {
        selection: McpRegistrationSelection;
        test: Awaited<ReturnType<NonNullable<typeof prepareTest>>>;
      }
    | undefined;
  let savedTest: McpRegistrationSelection | undefined;
  let withdrawal:
    | { item: Item; attachment: Item['attachments'][number]; autoVersion?: string }
    | undefined;
  const toolAuto = (att: Item['attachments'][number], id: string) => {
    const { auto } = att;
    if (!auto) return 'needs review';
    if (auto.state === 'off' || (auto.ids.length > 0 && !auto.ids.includes(id))) return 'off';
    if (!att.activeToolIds?.includes(id) || auto.state === 'review_required') return 'needs review';
    if (auto.state === 'unverified') return 'check in built-in chat';
    return auto.state === 'paused' ? 'paused · Search inactive' : 'allowed';
  };
  const summary = (item: Item) => {
    if (item.state === 'disabled') return 'registration disabled';
    if (item.unattended === 'approved') return 'Auto allowed';
    if (item.unattended === 'paused') return 'Auto paused';
    if (item.unattended === 'none') return 'Auto off';
    if (item.unattended === 'unverified') return 'Check Auto in built-in chat';
    return 'Auto needs review';
  };
  const repairTag = (item: Item) =>
    item.registrationCollision === 'ambiguous'
      ? 'duplicate name'
      : item.needsCredentialRepair
        ? 'repair connection'
        : undefined;
  const showActions = (context: PopupContext, item: Item) => {
    if (item.registrationCollision !== undefined) {
      const canRestrict =
        prepare !== undefined &&
        item.source === 'operator' &&
        item.registrationCollision !== 'ambiguous';
      context.setContent(
        ACTIONS,
        {
          kind: 'list',
          lead: item.serverId + ' · ' + item.source,
          rows: [
            { id: OVERVIEW, label: 'Connection details' },
            ...(canRestrict && item.state !== 'disabled'
              ? [{ id: 'disable', label: 'Disable registration' }]
              : []),
            ...(canRestrict ? [{ id: 'remove', label: 'Remove registration' }] : []),
          ],
        },
        [],
        'open',
      );
      return;
    }
    context.setContent(
      ACTIONS,
      {
        kind: 'list',
        lead: item.serverId,
        rows: [
          {
            id: OVERVIEW,
            label: 'Connection and discovery details',
            detail:
              item.lastCheck === 'never'
                ? undefined
                : 'Discovery ' +
                  item.lastCheck +
                  (item.tools === undefined
                    ? ''
                    : ` · ${item.tools} ${item.tools === 1 ? 'tool' : 'tools'}`),
          },
          ...(parent && restore && port.operator?.mcpPrepare
            ? [{ id: 'manage', label: 'Manage in /mcp' }]
            : []),
          ...(prepareTest === undefined ||
          item.state === 'disabled' ||
          item.needsCredentialRepair ||
          item.namespace.startsWith('legacy/')
            ? []
            : [
                {
                  id: 'test',
                  label: 'Test connection',
                  effect: 'Discover tools without running them.',
                },
              ]),
          ...(prepareCredential === undefined
            ? []
            : item.credentialNames.flatMap((name) => [
                ...(item.state === 'disabled' || item.needsCredentialRepair
                  ? []
                  : [{ id: 'credential/store/' + name, label: 'Store or rotate ' + name }]),
                ...(item.state === 'disabled' ||
                item.needsCredentialRepair ||
                item.transport !== 'sse'
                  ? []
                  : [
                      {
                        id: 'credential/path/' + name,
                        label: 'Store with a separate SSE POST path',
                      },
                    ]),
                { id: 'credential/remove/' + name, label: 'Withdraw ' + name },
              ])),
          ...(attach === undefined ||
          item.state === 'disabled' ||
          item.needsCredentialRepair ||
          item.needsNamedEnvironment ||
          (item.transport !== 'stdio' && !item.networkAvailable) ||
          item.namespace.startsWith('legacy/')
            ? []
            : [{ id: 'attach', label: 'Attach tools to built-in chat' }]),
          ...(prepare !== undefined && (item.source === 'workspace' || item.source === 'project')
            ? [{ id: 'copy', label: 'Copy to operator registration' }]
            : []),
          ...(prepare === undefined || item.source !== 'operator'
            ? []
            : [
                { id: 'edit', label: 'Edit connection' },
                ...(item.state === 'disabled' &&
                (item.needsCredentialRepair ||
                  item.needsNamedEnvironment ||
                  item.namespace.startsWith('legacy/'))
                  ? []
                  : [
                      {
                        id: item.state === 'disabled' ? 'enable' : 'disable',
                        label:
                          item.state === 'disabled'
                            ? 'Enable registration'
                            : 'Disable registration',
                      },
                    ]),
                { id: 'remove', label: 'Remove registration' },
              ]),
          ...item.attachments.flatMap((att) => [
            ...(item.state !== 'disabled' &&
            att.auto &&
            auto &&
            item.networkAvailable &&
            att.activeToolIds?.length
              ? [
                  {
                    id: 'auto/' + att.scope,
                    label: 'Choose tools for Auto · ' + scopeLabel(att.scope),
                    detail: att.auto.state.replaceAll('_', ' '),
                  },
                ]
              : []),
            ...(att.auto && att.auto.state !== 'off' && stopAuto
              ? [
                  {
                    id: 'stop/' + att.scope,
                    label: 'Stop Auto use · ' + scopeLabel(att.scope),
                    detail: 'Keep the attachment for reviewed calls',
                  },
                ]
              : []),
          ]),
          ...(detach === undefined
            ? []
            : item.attachments.map(({ scope, tools }) => ({
                id: 'detach/' + scope,
                label: 'Detach tools · ' + scopeLabel(scope),
                detail: String(tools) + ' selected',
                effect: 'End this scoped attachment for new calls.',
              }))),
        ],
      },
      [],
      'open',
    );
  };
  const show = (
    context: PopupContext,
    selection: McpRegistrationSelection | undefined = items.find(
      (item) => idFor(item) === selected,
    ),
    options: { refreshActions?: boolean; revealSaved?: boolean } = {},
  ) => {
    const { refreshActions, revealSaved } = options;
    // A retry must read the page containing the same registration. Only an
    // explicit save can clear a filter that still hides that target.
    const target = selection && { namespace: selection.namespace, source: selection.source };
    const revealFilter = revealSaved ? currentFilter() : undefined;
    retryTarget = undefined;
    const version = ++generation;
    const loading = { kind: 'loading' as const, what: 'Reading local MCP registrations' };
    context.setContent(LIST, loading, [], false);
    if (refreshActions) context.setContent(ACTIONS, loading, [], false);
    startMcpPopupWork(
      port.workOwner,
      context.signal,
      async () => {
        await macrotask();
        if (context.signal.aborted || version !== generation) return;
        const result = await read(context.signal, {
          offset,
          ...(target === undefined ? {} : { selection: target }),
        });
        if (context.signal.aborted || version !== generation) return;
        items = result.registrations;
        offset = result.offset;
        previousOffset = result.previousOffset;
        nextOffset = result.nextOffset;
        context.setContent(
          LIST,
          {
            kind: 'list',
            lead: result.conflicted
              ? 'MCP registration collision. Select an operator row to review repair.'
              : items.length === 0
                ? 'No MCP servers registered.'
                : result.total === items.length
                  ? 'Filter by server, source or transport.'
                  : `${offset + 1}–${offset + items.length} of ${result.total}. Filter this page.`,
            initialRow: selected ?? (items[0] === undefined ? undefined : idFor(items[0])),
            ...(revealSaved ? { revealInitialRow: true } : {}),
            rows: [
              ...(previousOffset === undefined
                ? []
                : [{ id: PREVIOUS_PAGE, label: 'Previous page', pinned: true as const }]),
              ...(nextOffset === undefined
                ? []
                : [{ id: NEXT_PAGE, label: 'Next page', pinned: true as const }]),
              ...items.map((item) => ({
                id: idFor(item),
                label: item.serverId,
                detail: [
                  item.source,
                  item.transport,
                  item.state === 'disabled' && (item.transport === 'stdio' || repairTag(item))
                    ? 'disabled'
                    : undefined,
                  item.attachment === 'detached' ? undefined : item.attachment.replaceAll('_', ' '),
                  item.attachmentScope === 'operator'
                    ? 'operator default'
                    : item.attachmentScope && 'this project',
                  item.lastCheck === 'never' ? undefined : 'discovery ' + item.lastCheck,
                  item.credential === 'none' ? undefined : item.credential.replaceAll('_', ' '),
                  item.cleanupPending === true ? 'keychain cleanup pending' : undefined,
                ]
                  .filter((part) => part !== undefined)
                  .join(' · '),
                match: item.state === 'disabled' ? 'disabled' : undefined,
                tag: repairTag(item) ?? (item.transport === 'stdio' ? undefined : summary(item)),
              })),
              ...(parent && restore && port.operator?.mcpPrepare
                ? [{ id: 'manage', label: 'Manage in /mcp', pinned: true as const }]
                : []),
              ...(prepare === undefined || result.conflicted
                ? []
                : [{ id: 'add', label: 'Add MCP server', pinned: true as const }]),
              { id: REFRESH, label: 'Reload local records', pinned: true },
            ],
          },
          [],
          'open',
        );
        if (refreshActions && context.stepIndex() === ACTIONS) {
          const item = items.find((candidate) => idFor(candidate) === selected);
          if (item === undefined) {
            context.goToStep(LIST);
            context.notify('This MCP registration is no longer available.');
          } else showActions(context, item);
        }
      },
      () => {
        if (context.signal.aborted || version !== generation) return;
        if (target) retryTarget = { selection: target, revealFilter };
        context.setContent(
          LIST,
          {
            kind: 'list',
            lead: 'Local MCP records could not be read.',
            rows: [{ id: REFRESH, label: 'Retry', pinned: true }],
          },
          [],
          'open',
        );
        if (refreshActions && context.stepIndex() === ACTIONS) context.goToStep(LIST);
      },
    );
  };
  const showCredentialReview = (
    context: PopupContext,
    item: Item,
    name: string,
    remove: boolean,
    path?: string,
  ) => {
    if (prepareCredential === undefined) return;
    context.setContent(
      CREDENTIAL,
      { kind: 'loading', what: 'Preparing credential review' },
      [],
      false,
    );
    context.goToStep(CREDENTIAL);
    const version = ++generation;
    startMcpPopupWork(
      port.workOwner,
      context.signal,
      async () => {
        try {
          const prepared = await prepareCredential(
            { namespace: item.namespace, source: item.source },
            name,
            remove,
            origin,
            context.signal,
            path,
          );
          if (
            context.signal.aborted ||
            context.stepIndex() !== CREDENTIAL ||
            version !== generation
          )
            return;
          credential = prepared;
          context.setContent(CREDENTIAL, report(prepared.lines), [], 'review');
        } catch {
          if (
            !context.signal.aborted &&
            context.stepIndex() === CREDENTIAL &&
            version === generation
          )
            context.setContent(
              CREDENTIAL,
              report(['Review the registration and exact credential destination.']),
              [],
              false,
            );
        }
      },
      () => undefined,
    );
  };
  const title = parent === undefined ? 'MCP servers' : 'MCP permissions';
  const open = parent === undefined ? host.openForUser.bind(host) : parent.openChild.bind(parent);
  const opened = open(
    {
      id: 'mcp-management',
      title,
      origin,
      steps: [
        {
          name: title,
          content: { kind: 'loading', what: 'Reading local MCP registrations' },
          filter: true,
          enter: 'open',
        },
        { name: 'Registration', back: LIST, content: { kind: 'list', rows: [] }, enter: 'open' },
        { name: 'Details', back: ACTIONS, content: report([]) },
        {
          name: 'Withdraw',
          back: ACTIONS,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'confirm' },
          enter: 'review',
        },
        {
          name: 'Connection test',
          back: ACTIONS,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'test' },
          enter: 'review',
        },
        { name: 'Test result', back: ACTIONS, content: report([]) },
        {
          name: 'Credential review',
          back: ACTIONS,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'confirm' },
          enter: 'review',
        },
        {
          name: 'Legacy SSE POST path',
          back: ACTIONS,
          content: report([
            'Enter the exact same-origin path for POST requests. Start with a slash and omit the host.',
          ]),
          filter: true,
          textEntry: true,
          entryLabel: 'POST path',
          deliberateEnter: true,
          enter: 'review',
        },
      ],
    },
    {
      enter: (context, row, entry) => {
        if (context.stepIndex() === CREDENTIAL_PATH && credentialPath !== undefined) {
          const path = entry?.trim();
          if (path?.startsWith('/') !== true) {
            context.notify('Enter the exact same-origin SSE POST path.');
            return;
          }
          const { item, name } = credentialPath;
          showCredentialReview(context, item, name, false, path);
          return;
        }
        if (context.stepIndex() === CREDENTIAL && credential !== undefined) {
          armReviewedAction(context, CREDENTIAL, 'Apply credential change?');
          return;
        }
        if (context.stepIndex() === TEST && preparedTest !== undefined) {
          if (!armReviewedAction(context, TEST, 'Test reviewed connection?'))
            context.notify('Read the full connection review before testing.');
          return;
        }
        if (context.stepIndex() === WITHDRAW && withdrawal !== undefined) {
          if (
            !armReviewedAction(
              context,
              WITHDRAW,
              withdrawal.autoVersion ? 'Stop Auto for these tools?' : 'Detach reviewed tools?',
            )
          )
            context.notify('Read the full withdrawal before confirming.');
          return;
        }
        if (context.stepIndex() === ACTIONS) {
          const item = items.find((candidate) => idFor(candidate) === selected);
          if (item === undefined) return;
          const mutation = row?.id;
          if (prepareCredential !== undefined && mutation?.startsWith('credential/') === true) {
            const [, action, name] = mutation.split('/');
            if (name === undefined) return;
            if (action === 'path') {
              credentialPath = { item, name };
              context.goToStep(CREDENTIAL_PATH);
            } else showCredentialReview(context, item, name, action === 'remove');
            return;
          }
          if (mutation === 'manage' && parent && restore) {
            parent.close();
            openMcpManagement(request, undefined, item, () => restore(item));
            return;
          }
          const forAuto = item.attachments.find((att) => mutation === 'auto/' + att.scope);
          if (forAuto && auto) {
            openMcpAutoEditor(
              context,
              origin,
              {
                namespace: item.namespace,
                source: item.source,
                scope: forAuto.scope,
                revision: forAuto.revision,
              },
              auto,
              port.workOwner,
              () => show(context, item, { refreshActions: true }),
            );
            return;
          }
          if (mutation === 'attach' && attach !== undefined) {
            openMcpAttachmentEditor(
              context,
              origin,
              { namespace: item.namespace, source: item.source },
              attach,
              port.workOwner,
              () => {
                if (item.transport === 'stdio') context.goToStep(LIST);
                show(context, item, { refreshActions: item.transport !== 'stdio' });
              },
            );
            return;
          }
          if (mutation === 'test' && prepareTest !== undefined) {
            const selection = { namespace: item.namespace, source: item.source };
            const version = ++generation;
            context.setContent(
              TEST,
              { kind: 'loading', what: 'Preparing connection review' },
              [],
              false,
            );
            context.goToStep(TEST);
            const controller = new AbortController();
            testSignal = controller;
            const signal = AbortSignal.any([context.signal, controller.signal]);
            startMcpPopupWork(
              port.workOwner,
              signal,
              async () => {
                const test = await prepareTest(selection, signal);
                if (signal.aborted || context.stepIndex() !== TEST || version !== generation)
                  return;
                preparedTest = { selection, test };
                context.setContent(TEST, report(test.lines), [], 'review');
              },
              () => {
                if (signal.aborted || context.stepIndex() !== TEST || version !== generation)
                  return;
                context.setContent(
                  TEST,
                  report([
                    'This connection is not ready to test.',
                    'Review the server details and credential status.',
                  ]),
                  [],
                  false,
                );
              },
            );
            return;
          }
          if (
            prepare !== undefined &&
            (mutation === 'copy' ||
              mutation === 'edit' ||
              mutation === 'enable' ||
              mutation === 'disable' ||
              mutation === 'remove')
          ) {
            openMcpRegistrationEditor(
              context,
              origin,
              {
                action: mutation,
                selection: { namespace: item.namespace, source: item.source },
                transport: item.transport,
                connection: item.connection,
                localEndpoint: item.localEndpoint,
                bearerEndpointReviewable: item.bearerEndpointReviewable,
                hasBearerReference: item.transport !== 'stdio' && item.credential !== 'none',
                connectTimeoutMs: item.connectTimeoutMs,
              },
              prepare,
              port.workOwner,
              (namespace) => {
                context.goToStep(LIST);
                if (mutation === 'copy') {
                  const selection = { namespace, source: 'operator' };
                  selected = idFor(selection);
                  show(context, selection, { revealSaved: true });
                } else show(context);
              },
            );
            return;
          }
          if (row?.id === OVERVIEW) {
            if (item.registrationCollision !== undefined) {
              context.setContent(
                DETAIL,
                report([
                  item.serverId + ' · ' + item.source + ' · ' + item.transport,
                  item.connection,
                  item.registrationCollision === 'ambiguous'
                    ? 'This file repeats the same name. Edit that file to choose which declaration to keep.'
                    : item.source === 'operator'
                      ? 'Disable this operator registration to restrict it. Remove or rename a conflicting registration to restore execution.'
                      : 'Rename or remove the conflicting declaration in its source file.',
                ]),
              );
              context.goToStep(DETAIL);
              return;
            }
            context.setContent(
              DETAIL,
              report([
                item.serverId + ' · ' + item.source + ' · ' + item.transport,
                item.connection,
                'State: ' + item.state,
                'Discovery: ' + (item.lastCheck === 'never' ? 'no complete check' : item.lastCheck),
                ...(item.tools === undefined ? [] : ['Discovered tools: ' + item.tools]),
                'Credential: ' + item.credential.replaceAll('_', ' '),
                ...(item.cleanupPending === true ? ['Keychain cleanup is pending.'] : []),
                'Chat attachment: ' + item.attachment.replaceAll('_', ' '),
                ...(item.transport === 'stdio'
                  ? item.attachmentScope
                    ? ['Effective scope · ' + scopeLabel(item.attachmentScope)]
                    : []
                  : [
                      'Effective · ' +
                        (item.attachmentScope ? scopeLabel(item.attachmentScope) : 'this project') +
                        ' · ' +
                        summary(item),
                    ]),
                ...(item.namespace.startsWith('legacy/')
                  ? ['Review the saved registration name before testing or attaching.']
                  : []),
                ...(item.needsNamedEnvironment
                  ? ['Use named environment references before enabling or attaching this server.']
                  : []),
                ...item.attachments.flatMap(({ scope, retiredToolIds }) =>
                  retiredToolIds.map((id) => `Tool needs review in ${scopeLabel(scope)} · ${id}`),
                ),
                ...item.attachments.flatMap((att) =>
                  att.networkPurpose
                    ? [
                        scopeLabel(att.scope) +
                          ' · ' +
                          (att.networkPurpose === 'guided-search'
                            ? 'Project Search only'
                            : 'Network tools') +
                          ' · ' +
                          att.state.replaceAll('_', ' '),
                        ...att.toolIds.map(
                          (id) =>
                            id +
                            ' · Auto ' +
                            (item.state === 'disabled' ? 'inactive' : toolAuto(att, id)),
                        ),
                        'Attachment alone does not establish readiness in this chat.',
                      ]
                    : [
                        'Saved local tools · ' +
                          scopeLabel(att.scope) +
                          ' · ' +
                          att.state.replaceAll('_', ' '),
                        ...att.toolIds,
                      ],
                ),
                ...(item.transport === 'stdio' || item.networkAvailable
                  ? []
                  : [
                      item.state === 'disabled'
                        ? 'Enable this registration to review its tools.'
                        : item.credential !== 'none' && item.credential !== 'provisioned'
                          ? 'Review the server credential before attaching tools.'
                          : 'Use built-in chat with the default config. Public HTTPS supports HTTP or SSE. WebSocket requires an approved local endpoint.',
                    ]),
              ]),
            );
            context.goToStep(DETAIL);
            return;
          }
          const stop = item.attachments.find((att) => mutation === 'stop/' + att.scope);
          if (stop?.auto && stopAuto) {
            withdrawal = { item, attachment: stop, autoVersion: stop.auto.version };
            context.setContent(
              WITHDRAW,
              report([
                'Stop Auto use · ' +
                  item.serverId +
                  ' · ' +
                  item.source +
                  ' · ' +
                  scopeLabel(stop.scope),
                ...stop.auto.ids,
                'End unattended use for new calls. Keep the attachment for Ask and Accept Edits. Calls already sent may complete.',
              ]),
              [],
              'review',
            );
            context.goToStep(WITHDRAW);
            return;
          }
          const attachment = item.attachments.find(({ scope }) => row?.id === 'detach/' + scope);
          if (detach === undefined || attachment === undefined) return;
          withdrawal = { item, attachment };
          context.setContent(
            WITHDRAW,
            report([
              'Detach tools from ' + item.serverId,
              'Applies to ' + scopeLabel(attachment.scope),
              'Selected tools: ' + attachment.tools,
              ...attachment.toolIds,
              ...(attachment.networkPurpose ? ['Dependent Auto access ends too.'] : []),
              'The current grant ends for new calls. Any call already dispatched keeps its outcome.',
            ]),
            [],
            'review',
          );
          context.goToStep(WITHDRAW);
          return;
        }
        if (row?.id === 'manage' && parent && restore) {
          const selection = items.find((item) => idFor(item) === selected);
          parent.close();
          openMcpManagement(request, undefined, selection, () => restore(selection));
          return;
        }
        if (row?.id === REFRESH)
          return retryTarget
            ? show(context, retryTarget.selection, {
                revealSaved:
                  retryTarget.revealFilter !== undefined &&
                  retryTarget.revealFilter === currentFilter(),
              })
            : show(context);
        const page =
          row?.id === PREVIOUS_PAGE
            ? previousOffset
            : row?.id === NEXT_PAGE
              ? nextOffset
              : undefined;
        if (page !== undefined) {
          selected = undefined;
          offset = page;
          show(context);
          return;
        }
        if (row?.id === 'add' && prepare !== undefined) {
          openMcpRegistrationEditor(
            context,
            origin,
            { action: 'add' },
            prepare,
            port.workOwner,
            (namespace) => {
              const selection = { source: 'operator', namespace };
              selected = idFor(selection);
              show(context, selection, { revealSaved: true });
            },
          );
          return;
        }
        const item = items.find((candidate) => idFor(candidate) === row?.id);
        if (item === undefined) return;
        selected = idFor(item);
        showActions(context, item);
        context.goToStep(ACTIONS);
      },
      chord: (context) => {
        if (context.stepIndex() === CREDENTIAL && credential !== undefined) {
          const prepared = credential;
          credential = undefined;
          if (prepared.maskedInput) {
            const reopen = (message: string) => {
              const selection = items.find((item) => idFor(item) === selected);
              const opened = openMcpManagement(request, undefined, selection, restore);
              if (opened.opened) opened.context.notify(message);
              else port.announce(message);
            };
            // The native masked input takes keyboard and cancellation ownership from this popup.
            context.close();
            startPopupWork(
              port.workOwner,
              async () => {
                try {
                  const result = await prepared.publish();
                  reopen(
                    result === 'cancelled'
                      ? 'MCP credential change cancelled.'
                      : result === 'cleanup_pending'
                        ? 'MCP credential stored. Keychain cleanup is pending.'
                        : 'MCP credential stored.',
                  );
                } catch {
                  reopen('Credential custody changed or could not be updated. Review it again.');
                }
              },
              () => port.announce('MCP masked input could not open.'),
            );
            return;
          }
          context.setContent(
            CREDENTIAL,
            { kind: 'loading', what: 'Updating MCP credential' },
            [],
            false,
          );
          startMcpPopupWork(
            port.workOwner,
            context.signal,
            async () => {
              const result = await prepared.publish(context.signal);
              const message =
                result === 'disarmed'
                  ? 'Managed MCP access disabled. Unlock the keychain and retry withdrawal to finish cleanup.'
                  : result === 'unconfirmed'
                    ? 'Withdrawal could not be confirmed. Check the keychain and review this registration.'
                    : result === 'cancelled'
                      ? 'MCP credential change cancelled.'
                      : result === 'cleanup_pending'
                        ? 'MCP credential withdrawn. Keychain cleanup is pending.'
                        : 'MCP credential updated.';
              if (context.signal.aborted) {
                port.announce(message);
                return;
              }
              context.goToStep(LIST);
              show(context);
              context.notify(message);
            },
            () => {
              if (!context.signal.aborted && context.stepIndex() === CREDENTIAL)
                context.setContent(
                  CREDENTIAL,
                  report(['Credential custody changed or could not be updated. Review it again.']),
                  [],
                  false,
                );
            },
          );
          return;
        }
        if (context.stepIndex() === TEST && preparedTest !== undefined) {
          const { selection, test } = preparedTest;
          // Retirement is independent of cache publication, including on
          // cancellation or an error after a completed listing.
          savedTest = selection;
          preparedTest = undefined;
          context.setContent(
            TEST_RESULT,
            { kind: 'loading', what: 'Testing MCP connection' },
            [],
            false,
          );
          context.goToStep(TEST_RESULT);
          const controller = new AbortController();
          testSignal = controller;
          const signal = AbortSignal.any([context.signal, controller.signal]);
          startMcpPopupWork(
            port.workOwner,
            signal,
            async () => {
              const outcome = await test.run(signal);
              if (signal.aborted || context.stepIndex() !== TEST_RESULT) return;

              context.setContent(
                TEST_RESULT,
                report([
                  'Discovery: ' + outcome.discovery.replaceAll('_', ' '),
                  'Authentication: ' + (outcome.authentication === 'none' ? 'none' : 'Bearer sent'),
                  'Tools available: ' + outcome.tools,
                  'Tools skipped: ' + outcome.skipped,
                  ...(outcome.cached ? ['Complete discovery saved locally.'] : []),
                ]),
                [],
                false,
              );
            },
            () => {
              if (!signal.aborted && context.stepIndex() === TEST_RESULT)
                context.setContent(
                  TEST_RESULT,
                  report([
                    'The connection test could not complete.',
                    'Review the server and try again.',
                  ]),
                  [],
                  false,
                );
            },
          );
          return;
        }
        const picked = withdrawal;
        withdrawal = undefined;
        if (picked === undefined || context.stepIndex() !== WITHDRAW) return;
        const { item, attachment, autoVersion } = picked;
        const action =
          autoVersion && stopAuto
            ? (selected: Parameters<typeof stopAuto>[0], signal: AbortSignal) =>
                stopAuto(selected, autoVersion, signal)
            : autoVersion
              ? undefined
              : detach;
        if (!action) return;
        const message = autoVersion ? 'MCP Auto use stopped.' : 'MCP tools detached.';
        context.setContent(
          ACTIONS,
          { kind: 'loading', what: 'Refreshing available actions' },
          [],
          false,
        );
        context.goToStep(LIST);
        context.setContent(
          LIST,
          {
            kind: 'loading',
            what: autoVersion ? 'Stopping Auto use' : 'Withdrawing MCP attachment',
          },
          [],
          false,
        );
        startMcpPopupWork(
          port.workOwner,
          context.signal,
          async () => {
            await action(
              {
                namespace: item.namespace,
                source: item.source,
                scope: attachment.scope,
                revision: attachment.revision,
              },
              context.signal,
            );
            if (context.signal.aborted) {
              port.announce(message);
              return;
            }
            show(context);
            context.notify(message);
          },
          () => {
            if (context.signal.aborted) return;
            show(context);
            context.notify(
              autoVersion
                ? 'Reload the Auto decision and try again.'
                : 'The MCP attachment changed or could not be withdrawn.',
            );
          },
        );
      },
      closed(reason) {
        if (reason !== 'escape') return;
        if (parent) returnToSearch?.(parent);
        else restore?.(items.find((item) => idFor(item) === selected) ?? reopenAt);
      },
      stepChanged: (context, from, to) => {
        if (from === CREDENTIAL_PATH) credentialPath = undefined;
        if (from === CREDENTIAL) credential = undefined;
        if (from === WITHDRAW) withdrawal = undefined;
        if (from === TEST) preparedTest = undefined;
        if (from === TEST || from === TEST_RESULT) {
          testSignal?.abort();
          testSignal = undefined;
        }
        if (from === TEST_RESULT) {
          const selection = savedTest;
          savedTest = undefined;
          if (selection !== undefined && to === ACTIONS)
            show(context, selection, { refreshActions: true });
        }
      },
    },
  );
  if (opened.opened) show(opened.context, reopenAt);
  return opened;
}

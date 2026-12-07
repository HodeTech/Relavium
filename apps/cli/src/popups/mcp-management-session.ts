import { wrapRows, type PopupContent } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { openMcpAttachmentEditor } from './mcp-attachment-editor.js';
import { openMcpRegistrationEditor } from './mcp-registration-editor.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import type { SettingsOpenRequest } from './settings-port.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const REFRESH = 'refresh';
const OVERVIEW = 'overview';
const LIST = 0;
const ACTIONS = 1;
const DETAIL = 2;
const WITHDRAW = 3;
const TEST = 4;
const TEST_RESULT = 5;
const CREDENTIAL = 6;
const CREDENTIAL_PATH = 7;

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

export function openMcpManagement(
  request: SettingsOpenRequest,
  parent?: PopupContext,
  reopenAt?: string,
): PopupOpenResult {
  const { host, origin, port } = request;
  const read = port.operator?.mcp;
  const detach = port.operator?.mcpDetach;
  const attach = parent === undefined ? port.operator?.mcpAttach : undefined;
  const prepareCredential = parent === undefined ? port.operator?.mcpCredential : undefined;
  const prepareTest = parent === undefined ? port.operator?.mcpTest : undefined;
  const prepare = parent === undefined ? port.operator?.mcpPrepare : undefined;
  if (read === undefined) return { opened: false, reason: 'closed' };
  let items: Awaited<ReturnType<typeof read>> = [];
  type Item = (typeof items)[number];
  let generation = 0;
  let selected = reopenAt;
  let testSignal: AbortController | undefined;
  let credentialPath: { item: Item; name: string } | undefined;
  let credential: Awaited<ReturnType<NonNullable<typeof prepareCredential>>> | undefined;
  let preparedTest: Awaited<ReturnType<NonNullable<typeof prepareTest>>> | undefined;
  let withdrawal: { item: Item; attachment: Item['attachments'][number] } | undefined;
  const idFor = (item: Item) => 'server/' + item.source + '/' + item.namespace;
  const show = (context: PopupContext) => {
    const version = ++generation;
    context.setContent(
      LIST,
      { kind: 'loading', what: 'Reading local MCP registrations' },
      [],
      false,
    );
    startPopupWork(
      port.workOwner,
      async () => {
        await macrotask();
        const result = await read(context.signal);
        if (context.signal.aborted || version !== generation) return;
        items = result;
        context.setContent(
          LIST,
          {
            kind: 'list',
            lead:
              items.length === 0
                ? 'No MCP servers registered.'
                : 'Filter by server, source or transport.',
            initialRow: selected,
            rows: [
              ...items.map((item) => ({
                id: idFor(item),
                label: item.serverId,
                detail: item.source + ' · ' + item.transport,
                tag:
                  item.state === 'disabled'
                    ? 'disabled'
                    : item.attachment === 'approved'
                      ? 'attached'
                      : item.lastCheck === 'complete'
                        ? 'checked'
                        : undefined,
              })),
              ...(prepare === undefined
                ? []
                : [{ id: 'add', label: 'Add MCP server', pinned: true as const }]),
              { id: REFRESH, label: 'Reload local records', pinned: true },
            ],
          },
          [],
          'open',
        );
      },
      () => {
        if (!context.signal.aborted && version === generation)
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
    startPopupWork(
      port.workOwner,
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
          chord: { verb: 'detach' },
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
          if (!armReviewedAction(context, WITHDRAW, 'Detach reviewed tools?'))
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
          if (mutation === 'attach' && attach !== undefined) {
            openMcpAttachmentEditor(
              context,
              origin,
              { namespace: item.namespace, source: item.source },
              attach,
              port.workOwner,
              () => {
                context.goToStep(LIST);
                show(context);
              },
            );
            return;
          }
          if (mutation === 'test' && prepareTest !== undefined) {
            const version = ++generation;
            context.setContent(
              TEST,
              { kind: 'loading', what: 'Preparing connection review' },
              [],
              false,
            );
            context.goToStep(TEST);
            startPopupWork(
              port.workOwner,
              async () => {
                const test = await prepareTest(
                  { namespace: item.namespace, source: item.source },
                  context.signal,
                );
                if (
                  context.signal.aborted ||
                  context.stepIndex() !== TEST ||
                  version !== generation
                )
                  return;
                preparedTest = test;
                context.setContent(TEST, report(test.lines), [], 'review');
              },
              () => {
                if (
                  context.signal.aborted ||
                  context.stepIndex() !== TEST ||
                  version !== generation
                )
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
              () => {
                context.goToStep(LIST);
                show(context);
              },
            );
            return;
          }
          if (row?.id === OVERVIEW) {
            context.setContent(
              DETAIL,
              report([
                item.serverId + ' · ' + item.source + ' · ' + item.transport,
                item.connection,
                'State: ' + item.state,
                'Discovery: ' + (item.lastCheck === 'never' ? 'no complete check' : item.lastCheck),
                ...(item.tools === undefined ? [] : ['Discovered tools: ' + item.tools]),
                'Credential: ' + item.credential.replaceAll('_', ' '),
                'Chat attachment: ' + item.attachment.replaceAll('_', ' '),
                ...item.attachments.flatMap(({ scope, retiredToolIds }) =>
                  retiredToolIds.map((id) => `${scope} tool needs review: ${id}`),
                ),
                ...(item.transport === 'stdio'
                  ? []
                  : ['Network attachment is awaiting the MCP policy review.']),
              ]),
            );
            context.goToStep(DETAIL);
            return;
          }
          const attachment = item.attachments.find(({ scope }) => row?.id === 'detach/' + scope);
          if (detach === undefined || attachment === undefined) return;
          withdrawal = { item, attachment };
          context.setContent(
            WITHDRAW,
            report([
              'Detach tools from ' + item.serverId,
              'Scope: ' + attachment.scope,
              'Selected tools: ' + attachment.tools,
              ...attachment.toolIds,
              'The current grant ends for new calls. Any call already dispatched keeps its outcome.',
            ]),
          );
          context.goToStep(WITHDRAW);
          return;
        }
        if (row?.id === REFRESH) return show(context);
        if (row?.id === 'add' && prepare !== undefined) {
          openMcpRegistrationEditor(
            context,
            origin,
            { action: 'add' },
            prepare,
            port.workOwner,
            (namespace) => {
              selected = 'server/operator/' + namespace;
              show(context);
            },
          );
          return;
        }
        const item = items.find((candidate) => idFor(candidate) === row?.id);
        if (item === undefined) return;
        selected = idFor(item);
        context.setContent(ACTIONS, {
          kind: 'list',
          lead: item.serverId,
          rows: [
            { id: OVERVIEW, label: 'Connection and discovery details' },
            ...(prepareTest === undefined ||
            item.state === 'disabled' ||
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
                  ...(item.state === 'disabled'
                    ? []
                    : [{ id: 'credential/store/' + name, label: 'Store or rotate ' + name }]),
                  ...(item.state === 'disabled' || item.transport !== 'sse'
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
            item.transport !== 'stdio' ||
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
                  {
                    id: item.state === 'disabled' ? 'enable' : 'disable',
                    label:
                      item.state === 'disabled' ? 'Enable registration' : 'Disable registration',
                  },
                  { id: 'remove', label: 'Remove registration' },
                ]),
            ...(detach === undefined
              ? []
              : item.attachments.map(({ scope, tools }) => ({
                  id: 'detach/' + scope,
                  label: 'Detach ' + scope + ' tools',
                  detail: String(tools) + ' selected',
                  effect: 'End this scoped attachment for new calls.',
                }))),
          ],
        });
        context.goToStep(ACTIONS);
      },
      chord: (context) => {
        if (context.stepIndex() === CREDENTIAL && credential !== undefined) {
          const prepared = credential;
          credential = undefined;
          if (prepared.maskedInput) {
            const reopen = (message: string) => {
              const opened = openMcpManagement(request, undefined, selected);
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
          startPopupWork(
            port.workOwner,
            async () => {
              const result = await prepared.publish(context.signal);
              if (context.signal.aborted) return;
              context.goToStep(LIST);
              show(context);
              context.notify(
                result === 'cancelled'
                  ? 'MCP credential change cancelled.'
                  : result === 'cleanup_pending'
                    ? 'MCP credential withdrawn. Keychain cleanup is pending.'
                    : 'MCP credential updated.',
              );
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
          const test = preparedTest;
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
          startPopupWork(
            port.workOwner,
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
        if (picked === undefined || detach === undefined || context.stepIndex() !== WITHDRAW)
          return;
        const { item, attachment } = picked;
        context.goToStep(LIST);
        context.setContent(
          LIST,
          { kind: 'loading', what: 'Withdrawing MCP attachment' },
          [],
          false,
        );
        startPopupWork(
          port.workOwner,
          async () => {
            await detach(
              {
                namespace: item.namespace,
                source: item.source,
                scope: attachment.scope,
                revision: attachment.revision,
              },
              context.signal,
            );
            if (context.signal.aborted) return;
            show(context);
            context.notify('MCP tools detached.');
          },
          () => {
            if (context.signal.aborted) return;
            show(context);
            context.notify('The MCP attachment changed or could not be withdrawn.');
          },
        );
      },
      stepChanged: (_context, from) => {
        if (from === CREDENTIAL_PATH) credentialPath = undefined;
        if (from === CREDENTIAL) credential = undefined;
        if (from === WITHDRAW) withdrawal = undefined;
        if (from === TEST) preparedTest = undefined;
        if (from === TEST_RESULT) {
          testSignal?.abort();
          testSignal = undefined;
        }
      },
    },
  );
  if (opened.opened) show(opened.context);
  return opened;
}

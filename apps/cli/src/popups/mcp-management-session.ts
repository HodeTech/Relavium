import { wrapRows, type PopupContent } from './frame-model.js';
import type { PopupOpenResult } from './popup-host.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import type { SettingsOpenRequest } from './settings-port.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const REFRESH = 'refresh';
const title = 'MCP servers';

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

export function openMcpManagement(request: SettingsOpenRequest): PopupOpenResult {
  const { host, origin, port } = request;
  const read = port.operator?.mcp;
  if (read === undefined) return { opened: false, reason: 'closed' };
  let items: Awaited<ReturnType<typeof read>> = [];
  let generation = 0;
  let selected: string | undefined;
  const idFor = (item: (typeof items)[number]) => 'server/' + item.source + '/' + item.namespace;
  const show = (context: import('./popup-host.js').PopupContext) => {
    const version = ++generation;
    context.setContent(0, { kind: 'loading', what: 'Reading local MCP registrations' }, [], false);
    startPopupWork(
      port.workOwner,
      async () => {
        await macrotask();
        const result = await read(context.signal);
        if (context.signal.aborted || version !== generation) return;
        items = result;
        context.setContent(0, {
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
                  : item.lastCheck === 'complete'
                    ? 'checked'
                    : undefined,
            })),
            { id: REFRESH, label: 'Reload local records', pinned: true },
          ],
        });
      },
      () => {
        if (!context.signal.aborted && version === generation)
          context.setContent(0, {
            kind: 'list',
            lead: 'Local MCP records could not be read.',
            rows: [{ id: REFRESH, label: 'Retry', pinned: true }],
          });
      },
    );
  };
  const opened = host.openForUser(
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
        { name: 'Registration', back: 0, content: report([]) },
      ],
    },
    {
      enter: (context, row) => {
        if (row?.id === REFRESH) return show(context);
        const item = items.find((candidate) => idFor(candidate) === row?.id);
        if (item === undefined) return;
        selected = idFor(item);
        context.setContent(
          1,
          report([
            item.serverId + ' · ' + item.source + ' · ' + item.transport,
            item.connection,
            'State: ' + item.state,
            'Discovery: ' + (item.lastCheck === 'never' ? 'no complete check' : item.lastCheck),
            ...(item.tools === undefined ? [] : ['Discovered tools: ' + item.tools]),
            'Credential: ' + item.credential.replaceAll('_', ' '),
            'Chat attachment: ' + item.attachment,
            ...(item.transport === 'stdio'
              ? []
              : ['Network attachment is awaiting the MCP policy review.']),
          ]),
        );
        context.goToStep(1);
      },
    },
  );
  if (opened.opened) show(opened.context);
  return opened;
}

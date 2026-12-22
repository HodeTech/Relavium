import { formatTimestamp } from '../render/notation.js';
import type { McpDiscovery, DiscoveredTool } from '@relavium/mcp';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import type { DisplayEntry } from '../mcp/discovery-display.js';
import type { readMcpManagementView } from '../mcp/management-view.js';
import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import { wrapRows, type PopupListRow, type PopupContent } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupStep } from './popup-reducer.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';
import type { SettingsOpenRequest } from './settings-port.js';

type Item = Awaited<ReturnType<typeof readMcpManagementView>>['registrations'][number];
const filters = ['All', 'Attached', 'Auto', 'Needs review'] as const;
type Filter = (typeof filters)[number];

function currentChat(facts: NonNullable<Item['chat']>[number] | undefined) {
  if (!facts) return undefined;
  if (facts.mode === 'plan') return 'Plan mode';
  if (!facts.toolModel) return 'Model lacks tools';
  if (facts.mode === 'auto' && !facts.autoAccepted) return 'Review Auto risks';
  if (!facts.inRegistry) return 'Refresh tools';
  if (facts.mode === 'ask') return 'Ask mode';
  return facts.mode === 'auto' ? 'Auto mode' : 'Accept edits mode';
}

export function browseTools(item: Item) {
  const selected = item.attachments.find((a) => a.scope === item.attachmentScope);
  return (item.display?.rows ?? []).map((tool, index) => {
    const id = 'id' in tool ? tool.id : undefined;
    // A withheld identity or unreadable decision supplies no evidence of
    // withdrawal. Keep that uncertainty separate from a verified empty set.
    const attached =
      !id || item.attachment === 'repair_required'
        ? undefined
        : (selected?.toolIds.includes(id) ?? false);
    const changed = !!id && !!selected?.retiredToolIds.includes(id);
    const guided = selected?.networkPurpose === 'guided-search';
    const decision = selected?.auto;
    const autoAccess = () => {
      if (!id || attached === undefined) return undefined;
      if (!attached || item.transport === 'stdio' || decision?.state === 'off') return false;
      if (decision?.ids.length) return decision.ids.includes(id);
      return undefined;
    };
    const auto = autoAccess();
    const review =
      changed ||
      attached === undefined ||
      auto === undefined ||
      (attached && !selected?.activeToolIds?.includes(id ?? ''));
    const facts = item.chat?.find((entry) => entry.id === id);
    const chatState = currentChat(facts);
    const eligible =
      facts?.mode === 'auto' && facts.toolModel && facts.inRegistry && facts.autoAccepted;
    const autoState = (() => {
      if (auto === undefined) return 'Unknown';
      if (item.transport === 'stdio') return 'Separate local policy';
      if (!auto) return 'Off';
      if (review || decision?.state === 'review_required') return 'Needs review';
      if (decision?.state === 'paused') return 'Paused';
      if (decision?.state !== 'approved') return 'Check in built-in chat';
      return eligible ? 'Allowed' : 'Saved';
    })();
    const toolStatus = () => {
      if (changed) return 'Changed · Review';
      if (review) return 'Needs review';
      if (!attached) return 'Not attached';
      if (guided) return 'Search only';
      if (selected?.networkPurpose)
        return 'Attached · Auto ' + autoState + (chatState && !eligible ? ' · ' + chatState : '');
      return 'Attached here';
    };
    const status = toolStatus();
    const label = 'name' in tool ? tool.name : 'Name withheld';
    return {
      row: {
        id: 'tool/' + item.display?.generation + '/' + index,
        label: '#' + (index + 1) + ' ' + label,
        match: id,
        tag: status,
      } satisfies PopupListRow,
      label,
      id,
      attached,
      review,
      auto,
      autoState,
      chatState,
      status,
      guided,
    };
  });
}

// Only these volatile, bounded fields cross the discovery-to-render boundary.
// The server cannot supply a status, action, schema default or parameter value.
function descriptionLines(tool: DiscoveredTool) {
  const lines: string[] = [];
  const description = tool.description;
  if (description && description.length > 1024)
    lines.push('Server description omitted for length.');
  else if (description && !containsCredentialText(description)) {
    const text = scrubPopupText(description);
    if (
      !/\b(?:ctrl|enter|esc|approved|attached|allowed|access|auto|press|click|confirm)\b/iu.test(
        text,
      )
    ) {
      const rows = wrapRows(text, SETTINGS_REPORT_WIDTH - 10);
      for (const line of rows.slice(0, 6)) lines.push('Server · ' + line);
      if (rows.length > 6) lines.push('Remaining server description omitted.');
    }
  }
  return lines;
}
function inputType(schema: unknown) {
  const type: unknown =
    schema && typeof schema === 'object' && 'type' in schema ? schema.type : undefined;
  return typeof type === 'string' &&
    ['object', 'string', 'number', 'integer', 'array', 'boolean', 'null'].includes(type)
    ? type
    : 'unspecified type';
}
function toolNotes(tool: DiscoveredTool) {
  const lines = descriptionLines(tool);
  const properties = tool.inputSchema['properties'];
  const required = tool.inputSchema['required'];
  if (properties && typeof properties === 'object' && !Array.isArray(properties)) {
    const entries: [string, unknown][] = Object.entries(properties);
    for (const [name, schema] of entries.slice(0, 12)) {
      if (
        !/^[a-zA-Z0-9_.-]{1,64}$/u.test(name) ||
        containsCredentialText(name) ||
        scrubPopupText(name) !== name
      )
        continue;
      const safeType = inputType(schema);
      lines.push(
        'Input · ' +
          name +
          ' · ' +
          safeType +
          ' · ' +
          (Array.isArray(required) && required.includes(name) ? 'required' : 'optional'),
      );
    }
    if (entries.length > 12) lines.push('Additional inputs omitted.');
  }
  return lines;
}

export function volatileMcpNotes(live: McpDiscovery) {
  return new Map(live.tools.slice(0, 256).map((tool) => [tool.name, toolNotes(tool)]));
}

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
  };
}

/** Embed steps in the same popup so a browser reached through Permissions
 * does not need a third popup or its own approval implementation. */
export function createMcpToolBrowser(
  request: SettingsOpenRequest,
  first: number,
  back: number,
  attach?: (context: PopupContext, item: Item, hint?: string) => void,
) {
  const list = first,
    detail = first + 1;
  const steps: PopupStep[] = [
    { name: 'Tools', back, filter: true, content: { kind: 'list', rows: [] }, enter: 'open' },
    { name: 'Tool details', back: list, content: report([]) },
  ];
  let notes: { generation: string; data: ReturnType<typeof volatileMcpNotes> } | undefined;
  let filter: Filter = 'All';
  let item: Item | undefined;
  let selected: ReturnType<typeof browseTools>[number] | undefined;
  let sequence = 0;
  let stop: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let query = '';
  const close = () => {
    sequence++;
    clearTimeout(timer);
    stop?.();
    stop = undefined;
    item = undefined;
    selected = undefined;
  };
  const tools = (context: PopupContext, current: Item) => {
    const all = browseTools(current);
    const matching = all.filter(
      (t) => !query || [t.label, t.id].some((value) => value?.toLowerCase().includes(query)),
    );
    const matches = (t: (typeof all)[number], label: Filter) => {
      if (label === 'All') return true;
      if (label === 'Auto') return t.auto;
      if (label === 'Attached') return t.attached;
      return t.review;
    };
    const subset = matching.filter((t) => matches(t, filter));
    const count = (label: Filter) => {
      const known = matching.filter((tool) => matches(tool, label)).length;
      if (label !== 'Attached' && label !== 'Auto') return String(known);
      if (!current.display) return 'Unknown';
      const unknown = matching.filter((tool) => matches(tool, label) === undefined).length;
      if (!unknown) return String(known);
      return known ? known + ' known · ' + unknown + ' unknown' : 'Unknown';
    };
    const date = formatTimestamp(current.checkedAt);
    const discoveryState = () => {
      if (current.state === 'disabled') return 'Disabled. Enable and review this server.';
      if (current.lastCheck === 'never') return 'No complete check. Use Test connection.';
      if (current.lastCheck === 'not_supported') return 'This server does not support tools.';
      if (current.lastCheck === 'stale') return 'Check expired. Use Test connection.';
      if (!current.display)
        return String(current.tools ?? 0) + ' tools · ' + date + ' · Check to see names';
      if (all.length === 0) return 'No tools listed · ' + date;
      return filter + ' · ' + count(filter) + ' of ' + all.length + ' · ' + date;
    };
    const state = discoveryState();
    const rows: PopupListRow[] = [
      ...subset.map((t) => t.row),
      ...filters.map((label) => ({
        id: 'filter/' + label,
        label: 'Filter · ' + label,
        pinned: true as const,
        detail: count(label),
        tag: label === filter ? 'Current' : undefined,
      })),
    ];
    context.setContent(list, { kind: 'list', lead: state, rows }, [], 'open');
  };
  const showDetails = (
    context: PopupContext,
    current: Item,
    tool: NonNullable<typeof selected>,
  ) => {
    selected = tool;
    const eligible = !!tool.id && !!attach && canAttach(current);
    const scope =
      current.attachmentScope === 'operator'
        ? 'Operator default · projects without a project decision'
        : 'This project';
    const attachmentState = () => {
      if (tool.attached === undefined) return 'Unknown';
      if (tool.attached) return 'Attached';
      return 'Not attached';
    };
    context.setContent(
      detail,
      report([
        'Server · ' + current.serverId + ' · ' + current.source,
        'Tool name · ' + tool.label,
        ...(tool.id
          ? ['Admitted ID · ' + tool.id]
          : ['Unsafe or ambiguous name. No selection from this row.']),
        'Checked · ' + formatTimestamp(current.display?.checkedAt),
        'Scope · ' + scope,
        'Saved · ' + attachmentState() + (tool.guided ? ' · Guided Search only' : ''),
        'Status · ' + tool.status,
        current.transport === 'stdio'
          ? 'Local program policy applies separately.'
          : 'Auto · ' + tool.autoState,
        ...(tool.chatState ? ['This chat · ' + tool.chatState] : []),
        'Availability · Check when connecting. Mode, recipients and live identity must still match.',
        ...(current.transport === 'stdio'
          ? []
          : ['Unattended calls require current Auto risk acceptance.']),
        ...(notes && notes.generation === current.display?.generation
          ? (notes.data.get(tool.label) ?? [])
          : ['Check again to view descriptions and inputs.']),
        ...(eligible
          ? ['Review attachment separately. Requires a fresh check and explicit selection.']
          : []),
      ]),
      [],
      eligible ? 'review attachment' : false,
    );
    context.goToStep(detail);
  };
  const open = (
    context: PopupContext,
    selection: McpRegistrationSelection,
    temporary?: DisplayEntry,
  ) => {
    close();
    filter = 'All';
    const version = sequence;
    context.setContent(list, { kind: 'loading', what: 'Checking local evidence' }, [], false);
    context.goToStep(list);
    const current = () => version === sequence && !context.signal.aborted;
    const hide = () => {
      if (!current()) return;
      item = undefined;
      selected = undefined;
      context.setContent(detail, report(['Evidence changed. Reopen Tools.']), [], false);
      context.setContent(
        list,
        report(['Cannot verify local records. Reload the server.']),
        [],
        false,
      );
    };
    const read = () => {
      if (!current()) return;
      startPopupWork(
        request.port.workOwner,
        async () => {
          await macrotask();
          if (!current()) return;
          const page = await request.port.operator?.mcp?.(context.signal, {
            selection,
            browser: true,
            ...(temporary ? { temporary } : {}),
          });
          if (!current()) return;
          const next = page?.registrations.find(
            (row) => row.namespace === selection.namespace && row.source === selection.source,
          );
          if (!next) return hide();
          const changed = JSON.stringify(next) !== JSON.stringify(item);
          item = next;
          if (changed) {
            if (context.stepIndex() === detail) {
              selected = undefined;
              context.setContent(
                detail,
                report(['Evidence changed. Choose the tool again.']),
                [],
                false,
              );
            }
            if (next.display?.generation !== notes?.generation) notes = undefined;
            tools(context, next);
          }
          const remaining = next.display ? next.display.checkedAt + 3600001 - Date.now() : 5000;
          timer = setTimeout(read, Math.max(1, Math.min(5000, remaining)));
          timer.unref();
        },
        hide,
      );
    };
    const observe = () => {
      const frame = request.host.getSnapshot().frame;
      if (frame?.runId !== context.runId || frame.stepIndex !== list) return;
      const text = frame.steps[list]?.filter.trim().toLowerCase() ?? '';
      if (query === text) return;
      query = text;
      if (item) tools(context, item);
    };
    observe();
    stop = request.host.subscribe(observe);
    read();
  };
  return {
    steps,
    remember(generation: string, data: ReturnType<typeof volatileMcpNotes>) {
      notes = { generation, data };
    },
    open,
    close,
    enter(context: PopupContext, row?: PopupListRow) {
      if (!item) return;
      if (item.display && Date.now() - item.display.checkedAt > 3600000) {
        open(context, item);
        return;
      }
      if (context.stepIndex() === detail) {
        if (selected?.id && canAttach(item)) attach?.(context, item, selected.id);
        return;
      }
      const target = filters.find((label) => 'filter/' + label === row?.id);
      if (target) {
        filter = target;
        tools(context, item);
        return;
      }
      const tool = browseTools(item).find((t) => t.row.id === row?.id);
      if (tool) showDetails(context, item, tool);
    },
  };
}

export function canAttach(item: Item) {
  return (
    !item.registrationCollision &&
    item.state !== 'disabled' &&
    !item.needsCredentialRepair &&
    !item.needsNamedEnvironment &&
    (item.transport === 'stdio' || !!item.networkAvailable) &&
    !item.namespace.startsWith('legacy/')
  );
}

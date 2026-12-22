import { ISOLATION_LABEL } from '../engine/tool-host/confinement/isolation.js';
import { permissionsCommand } from './permissions-command.js';
import { readPermissions, type PermissionsSnapshot } from '../permissions/chat-permissions.js';
import { openAccess, toolRefresh } from './access-navigation.js';
import { inspectAccess, type AccessFacts } from './access-summary.js';
import { openMcpManagement } from './mcp-management-session.js';
import { openMcpProgramApprovals } from './mcp-program-approvals.js';
import { homePermissionsContent, recentDecisionsContent } from './permissions-popup.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import type { PopupListRow } from './frame-model.js';
import { openSettings, type SettingsOpenRequest } from './settings-port.js';
import { startPopupWork } from './popup-work.js';

type Category =
  | 'commands'
  | 'decisions'
  | 'web'
  | 'mcp'
  | 'repository'
  | 'auto'
  | 'programs'
  | 'refresh'
  | 'reload'
  | 'context';
type OverviewResult =
  | Extract<PopupOpenResult, { opened: false }>
  | (Extract<PopupOpenResult, { opened: true }> & { readonly reload: () => void });
const unreadable = 'Cannot verify';
function read<T>(fn: () => T) {
  try {
    return fn();
  } catch {
    return undefined;
  }
}
const heading = (label: string): PopupListRow => ({
  id: label,
  label,
  section: true,
  enabled: false,
  sectionStyle: 'divider' as const,
});

/** An offline directory of the actual editors. Failures belong to their
 * own row, even when a later withdrawal changes the authorization state. */
export function openAccessOverview(
  initial: SettingsOpenRequest,
  commands: (parent: PopupContext, back: () => void) => void,
  initialRow?: Category,
): OverviewResult {
  const request = permissionsCommand(initial);
  const { host, port, origin } = request;
  const { operator, permissions } = port;
  if (!permissions || !operator) return { opened: false, reason: 'closed' };
  const { web } = operator;
  const refresh = toolRefresh(request);
  const home = permissions.port.surface === 'project';
  let local: PermissionsSnapshot | undefined;
  let webFacts: AccessFacts | undefined;
  let epoch = 0;
  let isolation = 'Unverified';
  const overview = (context: PopupContext) => {
    const grants = local?.session;
    const decisions = local?.decisions;
    const grantCounts = () => {
      if (grants)
        return (
          grants.length +
          ' exact · ' +
          (local?.kindGrant ? 1 : 0) +
          ' kind · ' +
          (local?.toolGrants?.length ?? 0) +
          ' tools'
        );
      return unreadable;
    };
    const counts = grantCounts();
    const decisionWarning = () => {
      if (!decisions || decisions.unavailable) return 'Recent decisions could not be read.';
      if (decisions.dropped) return 'Some decisions could not be recorded.';
      return 'History only. Review current approvals separately.';
    };
    const rows: PopupListRow[] = [
      ...(!home
        ? [
            heading('This chat'),
            {
              id: 'commands',
              label: 'Commands and tools',
              tag: counts,
              effect: 'Review active approvals, paused kinds and isolation.',
            },
            {
              id: 'decisions',
              label: 'Recent decisions',
              tag: decisions && !decisions.unavailable ? decisions.total + ' recorded' : unreadable,
              effect: decisionWarning(),
            },
          ]
        : []),
      heading('This project'),
      {
        id: 'web',
        label: 'Web access',
        tag: web ? 'Search · ' + (webFacts?.search ?? 'Checking') : 'Unavailable',
        effect: web
          ? 'Pages · ' +
            (webFacts?.pages ?? 'Checking') +
            ' · ' +
            (webFacts?.service ?? 'Review access')
          : 'Project access is unavailable here.',
      },
      {
        id: 'mcp',
        label: 'MCP servers',
        tag: operator.mcp ? 'Inspect tools' : 'Unavailable',
        effect: 'Review attachments, connections and separate Auto access.',
      },
      {
        id: 'repository',
        label: 'Repository commands',
        tag: !local || local.allowlist?.ok === false ? unreadable : 'View only',
        effect: 'Repository entries cannot authorize execution.',
      },
      ...(refresh
        ? [
            {
              id: 'refresh',
              label: 'Refresh tools',
              effect: 'Reconnect approved servers. Session approvals can end.',
            },
          ]
        : []),
      heading('This device'),
      {
        id: 'auto',
        label: 'Auto and command isolation',
        tag: isolation,
        effect: 'Review Auto safeguards, isolation and reviewer settings.',
      },
      {
        id: 'programs',
        label: 'Local program approvals',
        effect: 'Review remembered MCP starts on this device.',
      },
      {
        id: 'context',
        label: 'Instructions and skills',
        effect: 'Review local context settings and their limits.',
      },
      {
        id: 'reload',
        label: 'Reload local status',
        effect: 'Recheck local settings without connecting.',
      },
    ];
    const mode = read(() => permissions.mode?.());
    context.setContent(
      0,
      {
        kind: 'list',
        lead: home
          ? 'Home · Project and device settings'
          : 'This chat · ' + (mode ?? 'Mode unknown'),
        initialRow,
        rows,
      },
      [
        ...(web ? [{ key: 'w', verb: 'Web' }] : []),
        ...(operator.mcp ? [{ key: 'm', verb: 'MCP' }] : []),
        ...(!home ? [{ key: 'r', verb: 'decisions' }] : []),
        ...(refresh ? [{ key: 't', verb: 'refresh tools' }] : []),
      ],
      'inspect',
    );
  };
  const reload = (context: PopupContext) => {
    const readAt = ++epoch;
    local = read(permissions.port.load);
    webFacts = undefined;
    const { confinement } = permissions;
    isolation = confinement ? 'Checking' : 'Unverified';
    overview(context);
    const active = () =>
      !context.signal.aborted &&
      epoch === readAt &&
      context.stepIndex() === 0 &&
      host.getSnapshot().frame?.runId === context.runId;
    if (confinement) {
      const showIsolation = (tag: string) => {
        if (!active()) return;
        isolation = tag;
        overview(context);
      };
      startPopupWork(
        port.workOwner,
        async () => {
          const state = await confinement.detect(context.signal).catch(() => undefined);
          showIsolation(
            state?.commandIsolation
              ? ISOLATION_LABEL[state.commandIsolation]
              : (state?.kind ?? 'Unverified'),
          );
        },
        () => showIsolation('Unverified'),
      );
    }
    if (!web) return;
    const fail = () => {
      if (active()) {
        webFacts = { search: unreadable, pages: unreadable, domains: unreadable };
        overview(context);
      }
    };
    startPopupWork(
      port.workOwner,
      async () => {
        try {
          await web.ready();
          if (!active()) return;
          const facts = await inspectAccess(web, context.signal);
          if (active()) {
            webFacts = facts;
            overview(context);
          }
        } catch {
          fail();
        }
      },
      fail,
    );
  };
  const showDecisions = (context: PopupContext) => {
    const decisions = local?.decisions;
    if (!decisions || decisions.unavailable)
      context.setContent(1, {
        kind: 'report',
        lines: ['Cannot read recent decisions. Reload local status.'],
      });
    else if (decisions.rows.length) context.setContent(1, recentDecisionsContent(decisions));
    else
      context.setContent(1, {
        kind: 'report',
        lines: [
          decisions.dropped
            ? 'Some approval decisions could not be recorded.'
            : 'No decisions recorded.',
        ],
      });
    context.goToStep(1);
  };
  const select = (context: PopupContext, id?: string) => {
    // A masked field or full manager replaces the root. Its returning child
    // must refresh the new overview, including its own read generation.
    let resume = () => reload(context);
    const back = () => resume();
    const restore = (category: Category) => {
      const result = openAccessOverview(request, commands, category);
      if (!result.opened) return undefined;
      resume = result.reload;
      return result.context;
    };
    switch (id) {
      case 'commands':
        return commands(context, back);
      case 'decisions':
        return showDecisions(context);
      case 'repository': {
        const snapshot = home
          ? local
          : read(() =>
              readPermissions({
                session: undefined,
                allowlist: () => {
                  const { chat } = operator.load().config;
                  return { commands: chat.allowedCommands, globs: chat.allowedCommandGlobs };
                },
              }),
            );
        context.setContent(
          2,
          snapshot?.allowlist
            ? homePermissionsContent(snapshot)
            : { kind: 'report', lines: ['Repository commands unavailable.'] },
        );
        context.goToStep(2);
        return;
      }
      case 'web':
        openAccess(request, context, () => restore('web'), back);
        return;
      case 'mcp': {
        if (!operator.mcp) return context.notify('MCP unavailable here.');
        const launch = (
          parent: PopupContext,
          selection?: import('../mcp/registration-review.js').McpRegistrationSelection,
        ) => {
          openMcpManagement(
            request,
            parent,
            selection,
            (current) => {
              const restored = restore('mcp');
              if (restored) launch(restored, current);
            },
            back,
          );
        };
        launch(context);
        return;
      }
      case 'auto':
      case 'context':
        context.close();
        void openSettings({
          ...request,
          command: 'operator',
          section: id === 'auto' ? 'safeguards' : 'context',
          returnToSettings: () => {
            restore(id);
          },
        }).catch(() => port.announce('Settings unavailable.'));
        return;
      case 'programs':
        openMcpProgramApprovals(request, context, back);
        return;
      case 'refresh':
        if (refresh) context.goToStep(3);
        return;
      case 'reload':
        back();
        return;
    }
  };
  const result = host.openForUser(
    {
      id: 'permissions',
      title: '/permissions',
      origin,
      rail: 'path',
      steps: [
        { name: 'Permissions', content: { kind: 'loading', what: 'Reading permissions' } },
        { name: 'Recent decisions', back: 0, content: { kind: 'report', lines: [] } },
        { name: 'Repository commands', back: 0, content: { kind: 'report', lines: [] } },
        {
          name: 'Refresh tools',
          back: 0,
          enter: 'refresh',
          deliberateEnter: true,
          content: {
            kind: 'report',
            lines: [
              'Reconnect approved tools in this chat.',
              'Keep the provider, model, effort and mode.',
              'Session approvals can end. Saved permissions remain.',
              'New device domains still require a restart.',
            ],
          },
        },
      ],
    },
    {
      enter(context, row) {
        if (context.stepIndex() === 0) select(context, row?.id);
        else if (context.stepIndex() === 3 && refresh) {
          context.close();
          refresh();
        }
      },
      control(context, key) {
        const shortcut = () => {
          if (key === 'w') return 'web';
          if (key === 'm') return 'mcp';
          if (key === 'r') return 'decisions';
          if (key === 't') return 'refresh';
          return undefined;
        };
        if (context.stepIndex() === 0) select(context, shortcut());
      },
      stepChanged(context, _from, to) {
        if (to === 0) reload(context);
      },
      closed(reason) {
        if (reason === 'escape') request.returnToSettings?.();
      },
    },
  );
  if (!result.opened) return result;
  const resume = () => {
    if (!result.context.signal.aborted && host.getSnapshot().frame?.runId === result.runId)
      reload(result.context);
  };
  resume();
  return { ...result, reload: resume };
}

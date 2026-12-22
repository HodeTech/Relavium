import { searchState } from './access-summary.js';
import type { AccessParent } from './access-navigation.js';
import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import { McpListingUnavailable } from '../mcp/attachment-authority.js';
import { McpRegistrationRestrictedError } from '../config/write.js';
import { mcpRestrictionNotice } from './mcp-restriction.js';
import { keyHint } from '../render/tui/legend.js';
import { accountFailure, searchAccountTerms } from '../web/keyed-setup.js';
import type { GuidedSetup, UseSearchReview } from '../web/guided-setup.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { WebPermissionsPort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import type { PopupStep } from './popup-reducer.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const ROUTES = 0,
  INFO = 1,
  SAVE = 2,
  CHECK = 3,
  TOOL = 4,
  USE = 5,
  AUTO = 6,
  ALLOW = 7,
  STOP = 8,
  OFF = 9,
  WORK = 10,
  RETRY = 11,
  ACCOUNT = 12,
  KEY_INFO = 13,
  KEY_EDIT = 14,
  KEY_TEST = 15,
  KEY_USE = 16,
  PUBLIC = 17,
  REFRESH = 18;
const choose = { key: ' ', verb: 'select', firstPressOnly: true } as const;

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
  };
}

function confirm(name: string, verb: string, back = ROUTES): PopupStep {
  return {
    name,
    back,
    content: report([]),
    holds: 'chord',
    chordOnDemand: true,
    chord: { verb, deny: 'cancel' },
    enter: 'review',
  };
}

export interface SearchChatActions {
  readonly holdCommand?: () => () => void;
  readonly mode?: () => string | undefined;
  readonly refresh?: () => void;
  readonly ask?: () => boolean;
}
const modelHint = 'Check /models · Review model and tool support';
function activeStatus(state: GuidedSetup) {
  switch (state.readiness) {
    case 'plan':
      return 'Plan · Switch to Ask to search';
    case 'model':
      return modelHint;
    case 'ready':
      return state.activeMode === 'auto'
        ? 'Ready in Auto · Exa · No account'
        : 'Search ready · Exa · No account';
    case 'auto-blocked':
      return state.allowed ? 'Auto needs risk acceptance · Open /mode' : 'Attached · Off in Auto';
    case 'review':
      return 'Search needs review';
    default:
      return undefined;
  }
}

function routes(
  state: GuidedSetup,
  origin: PopupOrigin,
  manage: boolean,
  actions?: SearchChatActions,
): PopupContent {
  const guided = state.publicSearch
    ? state.publicSearch.active
      ? state.readiness
        ? 'Enabled · inactive'
        : 'On demand'
      : 'Use here'
    : state.readiness === 'model'
      ? state.route === 'exa-mcp'
        ? 'Saved · inactive'
        : 'Unavailable'
      : state.selected
        ? 'Selected'
        : state.route === 'exa-mcp'
          ? 'Needs review'
          : state.reason
            ? 'Unavailable'
            : state.reuse
              ? 'Saved · inactive'
              : state.saved
                ? 'Finish setup'
                : 'Limited free access';
  const readiness = state.route === 'exa-api' ? state.keyed?.readiness : state.readiness;
  const publicSearchStatus = () => {
    if (state.readiness === 'model') return modelHint;
    if (state.readiness === 'refresh') return 'Enabled · Refresh tools or start a new chat';
    if (state.readiness === 'auto-blocked') return 'Auto needs risk acceptance · Open /mode';
    return 'Exa MCP · No account · Connects when you search';
  };
  const searchStatus = () => {
    if (state.recovery && !state.route && state.offReview && state.publicSearch?.enable)
      return 'Permission store changed · Review Search for this project';
    if (state.publicSearch?.active) return publicSearchStatus();
    if (state.route === 'exa-api') return state.keyed?.status ?? 'Saved · Keyed search unavailable';
    if (state.readiness === 'model') return modelHint;
    if (state.selected) {
      if (origin === 'home') return 'Selected for this project · Check at chat start';
      return (
        activeStatus(state) ??
        (actions?.refresh
          ? 'Selected · Refresh tools to reconnect'
          : 'Selected · Check tools in a new chat')
      );
    }
    return 'Project Search · ' + (state.route === 'exa-mcp' ? 'Needs review' : state.previous);
  };
  const status = searchStatus();
  return {
    kind: 'list',
    lead: state.unavailable ? 'Unavailable · Check eligible services and model support' : status,
    initialRow:
      state.route === 'exa-api'
        ? 'key'
        : state.publicSearch && state.route === 'exa-mcp'
          ? 'saved-guide'
          : 'guide',
    rows: [
      {
        id: 'guide',
        label: 'Without an account',
        detail: 'Exa MCP',
        tag: state.publicSearch?.active && !state.readiness ? searchState(state) : guided,
      },
      ...(state.publicSearch && (state.saved || state.route === 'exa-mcp')
        ? [
            {
              id: 'saved-guide',
              label: 'Saved Exa MCP connection',
              tag: state.selected ? 'Selected' : state.reuse ? 'Saved · inactive' : 'Needs review',
            },
          ]
        : []),
      {
        id: 'key',
        label: 'With my search key',
        detail: state.keyed?.tag === 'Uses credits' ? 'Exa API' : 'Exa API · Uses credits',
        tag: state.keyed?.tag ?? (state.route === 'exa-api' ? 'Saved · inactive' : 'Unavailable'),
      },
      { id: 'link', label: 'Read a known URL', detail: 'Page access' },
      { id: 'details', label: 'Limits and data use', detail: 'Public text only' },
      ...(state.selected && !state.allowed
        ? [
            {
              id: 'auto',
              label: 'Use in Auto',
              detail: state.reviewVersion ? 'Needs review' : 'Off in Auto',
            },
          ]
        : []),
      ...(state.stops?.map(({ id, label, version, needsReview }, i) => ({
        id,
        label:
          (state.route === 'exa-api' || state.publicSearch?.active
            ? 'Stop MCP Search in Auto'
            : 'Stop Search in Auto') + (state.stops && state.stops.length > 1 ? ' ' + (i + 1) : ''),
        detail: state.stops && state.stops.length > 1 ? label : undefined,
        tag:
          needsReview || state.version === undefined || state.reviewVersion === version
            ? 'Needs review'
            : version === state.allowedVersion
              ? 'Approved'
              : 'Saved · inactive',
      })) ?? []),
      ...(state.autoUnknown
        ? [
            {
              id: 'check-auto',
              label: state.recovery
                ? 'Cannot read MCP Auto permissions'
                : 'Cannot read Auto permissions',
              detail: 'Check access',
            },
          ]
        : []),
      ...(state.offReview ? [{ id: 'off', label: 'Turn off search', detail: 'This project' }] : []),
      ...(readiness === 'plan' && actions?.ask
        ? [{ id: 'ask', label: 'Switch to Ask', detail: 'This chat · Review each call' }]
        : []),
      ...(actions?.refresh && readiness !== 'plan' && readiness !== 'model'
        ? [
            {
              id: 'refresh-tools',
              label: 'Refresh tools',
              detail:
                state.readiness === 'auto-blocked'
                  ? 'Other approved servers'
                  : 'Reconnect approved servers',
            },
          ]
        : []),
      ...(manage && state.manage
        ? [{ id: 'manage', label: 'Manage connection', detail: 'Saved · Exa MCP' }]
        : []),
    ],
  };
}

/** One child slot under Permissions. No connection starts until the check
 * review is acknowledged. Each async action owns exactly one abort signal. */
export function openSearchSession(
  parent: AccessParent,
  origin: PopupOrigin,
  read: NonNullable<WebPermissionsPort['search']>,
  owner: PopupWorkOwner | undefined,
  back: (focus: string) => void,
  manage?: (selection: McpRegistrationSelection) => void,
  initialRow?: string,
  refreshTools?: SearchChatActions,
  restore?: (message: string) => void,
) {
  let focus = initialRow;
  let sourceRow: string | undefined;
  let state: GuidedSetup | undefined;
  let use: UseSearchReview | undefined;
  let checked = false;
  // An edit and the following refresh are independent observations. Remember
  // each committed boundary even if the next local read cannot complete.
  let committed: string | undefined;
  let stillSaved: (() => boolean) | undefined;
  let work: AbortController | undefined;
  let pending:
    | {
        step: number;
        question: string;
        masked?: boolean;
        run: (signal: AbortSignal) => Promise<void>;
      }
    | undefined;

  const reload = async (signal: AbortSignal) => {
    try {
      return await read(signal, opened.opened ? opened.context.notifyHost : undefined);
    } catch (error) {
      if (!signal.aborted && committed) committed += ' Refresh failed.';
      throw error;
    }
  };
  const run = (
    ctx: PopupContext,
    what: string,
    operation: (signal: AbortSignal) => Promise<void>,
    failure: string,
    step = WORK,
    recheck = false,
  ) => {
    work?.abort();
    const active = new AbortController();
    work = active;
    const { signal } = active;
    pending = undefined;
    committed = undefined;
    ctx.discardNotices();
    ctx.setContent(step, { kind: 'loading', what }, [], false);
    ctx.goToStep(step);
    const failed = (cause: unknown) => {
      if (signal.aborted) return;
      const retryCheck = recheck && stillSaved?.() === true;
      const incompatible =
        cause instanceof McpListingUnavailable && cause.reason === 'no_eligible_tools';
      ctx.setContent(
        RETRY,
        {
          kind: 'list',
          lead:
            cause instanceof McpRegistrationRestrictedError
              ? mcpRestrictionNotice(cause)
              : incompatible && (!recheck || retryCheck)
                ? 'No compatible search tool found. Check /mcp.'
                : (committed ??
                  (recheck && !retryCheck
                    ? 'Connection or access changed. Reload settings.'
                    : failure)),
          rows: [
            retryCheck
              ? { id: 'recheck', label: 'Check again', detail: 'Review before connecting' }
              : { id: 'retry', label: 'Reload Search settings' },
            { id: 'leave', label: 'Close' },
          ],
        },
        [],
        'choose',
      );
      ctx.goToStep(RETRY);
    };
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (signal.aborted) return;
        try {
          await operation(signal);
        } catch (cause) {
          failed(cause);
        }
      },
      failed,
    );
  };
  const account = (ctx: PopupContext, next: GuidedSetup) => {
    const key = next.keyed;
    if (!key) return;
    state = next;
    ctx.setContent(
      ACCOUNT,
      {
        kind: 'list',
        lead: key.status,
        rows: [
          ...key.actions
            .filter((action) => action.id !== 'save' || restore)
            .map((action) => ({ id: action.id, label: action.label, enterVerb: 'review' })),
          { id: 'key-info', label: 'Account and test status', detail: 'Limits and data use' },
        ],
      },
      [],
      'open',
    );
    ctx.goToStep(ACCOUNT);
  };
  const show = (ctx: PopupContext, next: GuidedSetup) => {
    state = next;
    use = undefined;
    checked = false;
    const list = routes(next, origin, !!manage, refreshTools);
    const restore = focus;
    focus = undefined;
    if (restore)
      ctx.setContent(ROUTES, { kind: 'loading', what: 'Reading project Search' }, [], false);
    ctx.setContent(
      ROUTES,
      list.kind === 'list' && restore && list.rows.some((row) => row.id === restore)
        ? { ...list, initialRow: restore }
        : list,
      [],
      'open',
    );
    ctx.goToStep(ROUTES);
    if (restore === 'key-account') account(ctx, next);
  };
  const load = (ctx: PopupContext) =>
    run(
      ctx,
      'Reading project Search',
      async (signal) => {
        const next = await reload(signal);
        if (!signal.aborted) show(ctx, next);
      },
      'Cannot read Search. Check project permissions.',
      ROUTES,
    );
  const info = (ctx: PopupContext, ...lines: string[]) => {
    ctx.setContent(INFO, report(lines));
    ctx.goToStep(INFO);
  };
  const review = (
    ctx: PopupContext,
    step: number,
    lines: readonly string[],
    question: string,
    action: (signal: AbortSignal) => Promise<void>,
  ) => {
    pending = { step, question, run: action };
    ctx.discardNotices();
    ctx.setContent(step, report(lines), [], 'confirm');
    ctx.goToStep(step);
  };
  const tool = (ctx: PopupContext, step: number) => {
    if (ctx.stepIndex() !== step) ctx.setContent(step, { kind: 'loading', what: 'Choosing tool' });
    const auto = step === AUTO;
    const listing = auto ? undefined : use?.listing;
    const rows = [
      {
        id: 'tool',
        label:
          (checked ? '[x] ' : '[ ] ') +
          (auto ? 'Use in Auto' : listing ? 'Search' : 'Search the web'),
        detail: listing?.summary ?? 'web_search_exa',
        controls: [choose],
        enterVerb: 'select',
      },
      {
        id: 'review',
        label: auto ? 'Review Auto access' : 'Use in this project',
        enterVerb: 'review',
      },
      ...(auto ? [{ id: 'skip', label: 'Skip', detail: 'Keep interactive search' }] : []),
    ];
    ctx.setContent(
      step,
      {
        kind: 'list',
        lead: auto
          ? 'Selected · Auto can run on queued turns'
          : 'Exa MCP · No account · ' + (listing?.omitted ?? 'Other tools stay off'),
        rows,
      },
      [],
      'choose',
    );
    ctx.goToStep(step);
  };
  const check = async (ctx: PopupContext, next: GuidedSetup, signal: AbortSignal) => {
    const discovery = await next.checkTools?.();
    signal.throwIfAborted();
    if (!discovery) {
      show(ctx, next);
      return;
    }
    stillSaved = discovery.current;
    review(ctx, CHECK, discovery.lines, 'Connect to Exa and check tools now?', async (signal) => {
      const result = await discovery.discover(signal);
      signal.throwIfAborted();
      use = result;
      checked = false;
      tool(ctx, TOOL);
    });
  };
  const open = async (ctx: PopupContext, id: string, current: GuidedSetup, signal: AbortSignal) => {
    if (id === 'key' && current.keyed) return account(ctx, current);
    if (id === 'key')
      return info(
        ctx,
        'Keyed Search needs an interactive terminal with the default config. Check local permissions and OS keychain access.',
        'Exa API uses account credits. No key is read here.',
      );
    if (id === 'guide' && current.publicSearch) {
      const enable = current.publicSearch.enable;
      const mode = refreshTools?.mode?.();
      const lines = [
        'Project · ' + current.project,
        ...(current.recovery
          ? [
              'The identity of the local permission store changed.',
              'Previous permissions stay blocked. This choice uses no account.',
              'Keys from the original store, page reads and attached MCP tools remain unavailable.',
            ]
          : []),
        'Exa MCP · No account. The service receives your phrase as query and objective for five results.',
        'Auto can search without asking. Other modes show a card for each request.',
        current.publicSearch.models?.length
          ? 'Results go to ' + current.publicSearch.models.join(', ') + '.'
          : 'Review model recipients in /models.',
        ...(mode ? ['This chat · ' + mode] : []),
        'Use public text only. No fallback to your personal API key.',
        'Ask, Plan and Accept Edits review every request. Auto needs version 6 acceptance.',
        'Limits can vary. Chat history and terminal scrollback can retain links and facts.',
      ];
      if (!enable) return info(ctx, ...lines);
      return review(
        ctx,
        PUBLIC,
        [
          ...lines,
          'Replaces · ' + current.previous,
          ...(current.route === 'exa-mcp'
            ? [
                'The saved MCP connection stays inactive for Search.',
                ...(current.publicSearch.previousAuto && current.publicSearch.previousAuto !== 'off'
                  ? [
                      current.publicSearch.previousAuto === 'approved'
                        ? 'Its separate Auto decision stays saved and inactive.'
                        : 'Auto needs review. Any saved permission stays inactive for Search.',
                      current.stops?.length
                        ? 'Use Stop MCP Search in Auto to withdraw it.'
                        : 'Check saved MCP permissions separately.',
                    ]
                  : []),
              ]
            : []),
        ],
        'Use account-free Search for this project?',
        async (signal) => {
          enable();
          committed = 'Account-free Search enabled for this project.';
          ctx.notifyHost(committed);
          const next = await reload(signal);
          if (!signal.aborted) show(ctx, next);
        },
      );
    }
    if (id === 'details' && current.route === 'exa-api')
      return info(
        ctx,
        'This project · ' + current.project,
        ...searchAccountTerms,
        'Up to 600 characters and 75 words. Five results by default, ten at most.',
        'Auto can spend credits on queued turns. No automatic fallback.',
        'Results go to approved models. Model processing may cost money. Chat history and terminal scrollback can retain facts and links.',
      );
    if (id === 'details')
      return info(
        ctx,
        'This project · ' + current.project,
        'Use public text only. Exa receives the phrase twice via MCP, as query and objective.',
        'Limited free access. No automatic switch to paid search.',
        'Up to 600 characters and 75 words. Five results requested per MCP search. No per-turn search cap by default. See /settings limits.',
        'Model providers may charge for processing results. Chat history and terminal scrollback can retain facts and links.',
        'A connection check sends no search. Independent MCP tools keep their own permissions.',
      );
    if (id === 'check-auto')
      return info(
        ctx,
        'Check the local permission store and reopen Search.',
        'Turn off Search to block new project searches.',
      );
    const stop = current.stops?.find((entry) => entry.id === id);
    if (stop || id === 'off') {
      const edit = stop ?? current.offReview;
      if (!edit) return;
      review(
        ctx,
        stop ? STOP : OFF,
        edit.lines,
        stop ? 'Stop Search in Auto for this connection?' : 'Turn off Search for this project?',
        async (signal) => {
          edit.publish();
          committed = stop
            ? 'Search Auto stopped for this connection.'
            : 'Search turned off for this project.';
          ctx.notifyHost(committed);
          const next = await reload(signal);
          if (!signal.aborted) show(ctx, next);
        },
      );
      return;
    }
    if (current.reason)
      return info(
        ctx,
        current.reason,
        'No connection made.',
        'You can still manage exact domains in Web access.',
      );
    if (current.save) {
      const edit = current.save();
      review(ctx, SAVE, edit.lines, 'Save connection without contacting Exa?', async (signal) => {
        const result = edit.publish();
        committed =
          result === 'unconfirmed'
            ? 'Connection written. Disk sync unconfirmed.'
            : 'Connection saved.';
        if (result === 'unconfirmed') ctx.notifyHost(committed);
        const next = await reload(signal);
        signal.throwIfAborted();
        if (result === 'unconfirmed' || next.version !== current.version) return show(ctx, next);
        state = next;
        await check(ctx, next, signal);
      });
    } else if (current.checkTools) await check(ctx, current, signal);
    else if (current.reuse) {
      use = current.reuse();
      checked = false;
      tool(ctx, TOOL);
    } else if (current.auto) {
      checked = false;
      tool(ctx, AUTO);
    } else
      info(
        ctx,
        'Selected · Exa MCP · No account',
        'Project · ' + current.project,
        'Auto approval saved. Auto also requires global risk acceptance.',
        'Eligible chats check tools at startup. Ask and Accept Edits review each call.',
      );
  };
  const opened = parent.openChild(
    {
      id: 'search-setup',
      title: 'Search the web',
      origin,
      rail: 'path',
      steps: [
        { name: 'Project', content: { kind: 'loading', what: 'Reading Search' }, exitVerb: 'back' },
        { name: 'Details', back: ROUTES, content: report([]) },
        confirm('Save connection', 'save'),
        confirm('Check available tools', 'check'),
        { name: 'Use in this project', back: ROUTES, closeGivesWay: true, content: report([]) },
        confirm('Review Search', 'use', TOOL),
        { name: 'Use in Auto', back: ROUTES, closeGivesWay: true, content: report([]) },
        confirm('Allow in Auto', 'allow', AUTO),
        confirm('Stop Auto', 'stop'),
        confirm('Turn off search', 'turn off'),
        { name: 'Working', back: ROUTES, content: { kind: 'loading', what: 'Preparing' } },
        { name: 'Needs review', back: ROUTES, content: report([]) },
        { name: 'With my search key', back: ROUTES, content: report([]) },
        { name: 'Account and test status', back: ACCOUNT, content: report([]) },
        confirm('Review key change', 'confirm', ACCOUNT),
        confirm('Review test', 'test', ACCOUNT),
        confirm('Use in this project', 'use', ACCOUNT),
        confirm('Use account-free Search', 'use'),
        {
          name: 'Refresh tools',
          back: ROUTES,
          enter: 'refresh',
          deliberateEnter: true,
          content: report([
            'Reconnect approved tools. Keep your provider, model, effort and mode.',
            'Session approvals can end. A saved choice alone does not make a tool available.',
            'New device domains still require a restart.',
          ]),
        },
      ],
    },
    {
      control(ctx, key, row) {
        const step = ctx.stepIndex();
        if (key === ' ' && (step === TOOL || step === AUTO) && row?.id === 'tool') {
          checked = !checked;
          tool(ctx, step);
        }
      },
      enter(ctx, row) {
        const step = ctx.stepIndex();
        if (step === REFRESH && refreshTools?.refresh) {
          if (!ctx.reportRead()) return ctx.notify('Read the refresh effects first.');
          parent.close();
          refreshTools.refresh();
          return;
        }
        if (step === RETRY) {
          if (row?.id === 'leave') parent.close();
          else if (row?.id === 'recheck')
            run(
              ctx,
              'Reading saved connection',
              async (signal) => {
                const next = await reload(signal);
                signal.throwIfAborted();
                state = next;
                await check(ctx, next, signal);
              },
              'Reload Search settings before trying again.',
            );
          else load(ctx);
          return;
        }
        const current = state;
        if (!current) return;
        if (step === ACCOUNT && row && current.keyed) {
          if (row.id === 'key-info') {
            ctx.setContent(KEY_INFO, report(current.keyed.lines));
            ctx.goToStep(KEY_INFO);
            return;
          }
          const action = current.keyed.actions.find((action) => action.id === row.id);
          if (!action) return;
          const target = action.id === 'test' ? KEY_TEST : action.id === 'use' ? KEY_USE : KEY_EDIT;
          review(ctx, target, action.lines, action.label + '?', async (signal) => {
            let message: string | undefined;
            try {
              message = await action.run(origin, signal);
            } catch (error) {
              message =
                action.id === 'test'
                  ? 'Test unconfirmed. Check account status before retrying.'
                  : accountFailure(error, action.id);
            }
            signal.throwIfAborted();
            if (action.id === 'save' && message === undefined) return;
            committed = message ?? 'Test changed. Check account status.';
            if (action.id === 'save') {
              restore?.(committed);
              return;
            }
            ctx.notifyHost(committed);
            const next = await reload(signal);
            signal.throwIfAborted();
            if (action.id === 'use') focus = 'key';
            else focus = 'key-account';
            show(ctx, next);
          });
          if (action.id === 'save' && pending) pending.masked = true;
          return;
        }
        if (step === ROUTES && row) {
          sourceRow = row.id;
          if (row.id === 'link') {
            ctx.close();
            back('link');
            return;
          }
          if (row.id === 'refresh-tools' && refreshTools?.refresh) {
            ctx.goToStep(REFRESH);
            return;
          }
          if (row.id === 'ask' && refreshTools?.ask) {
            if (refreshTools.ask()) load(ctx);
            else ctx.notify('Mode unchanged. Try /mode when idle.');
            return;
          }
          if (row.id === 'manage' && current.manage && manage) {
            ctx.close();
            manage(current.manage);
            return;
          }
          run(
            ctx,
            'Preparing review',
            (signal) => open(ctx, row.id, current, signal),
            'Check Search settings and try again.',
          );
          return;
        }
        if (step === TOOL || step === AUTO) {
          if (row?.id === 'tool') {
            checked = !checked;
            tool(ctx, step);
            return;
          }
          if (row?.id === 'skip') {
            load(ctx);
            return;
          }
          if (!checked) {
            ctx.notify('Select the tool first.');
            return;
          }
          if (row?.id !== 'review') return;
          const proposal = use;
          if (step === TOOL && proposal) {
            review(
              ctx,
              USE,
              proposal.lines,
              'Use Exa MCP for Search in this project?',
              async (signal) => {
                const version = await proposal.publish(signal, () => {
                  if (signal.aborted) return;
                  committed = 'Attachment saved · Reload to check Search selection.';
                  ctx.notifyHost('Attachment saved. Check Search selection.');
                });
                signal.throwIfAborted();
                committed = 'Search selection saved.';
                const next = await reload(signal);
                signal.throwIfAborted();
                show(ctx, next);
                if (next.version === version && next.selected && next.auto) tool(ctx, AUTO);
              },
            );
          } else if (step === AUTO && current.auto) {
            try {
              const edit = current.auto();
              review(ctx, ALLOW, edit.lines, 'Allow project Search in Auto?', async (signal) => {
                edit.publish();
                committed =
                  'Auto saved. Use Refresh tools in open chats. Auto needs current risk acceptance.';
                ctx.notifyHost(committed);
                const next = await reload(signal);
                if (!signal.aborted) show(ctx, next);
              });
            } catch {
              load(ctx);
              ctx.notify('Check the selection and review again.');
            }
          }
          return;
        }
        if (!pending || pending.step !== step) return;
        if (!ctx.reportRead()) {
          ctx.notify('Read the entire review first.');
          return;
        }
        ctx.discardNotices();
        ctx.setContent(step, report([pending.question]), [], false);
        if (!ctx.armReviewedChord()) load(ctx);
      },
      chord(ctx) {
        const edit = pending;
        if (!edit || edit.step !== ctx.stepIndex()) return;
        if (edit.masked && restore) {
          pending = undefined;
          const release = refreshTools?.holdCommand?.();
          parent.close();
          startPopupWork(
            owner,
            async () => {
              // The native prompt deliberately replaces both popup levels.
              // Only the work owner's lifetime spans that handoff.
              const signal = owner?.signal ?? new AbortController().signal;
              try {
                if (!signal.aborted) await edit.run(signal);
              } catch (cause) {
                if (!signal.aborted) throw cause;
              }
              release?.();
            },
            () => {
              try {
                if (!owner?.signal?.aborted)
                  restore('Could not open masked input. Check account status.');
              } finally {
                release?.();
              }
            },
          );
          return;
        }
        const network =
          edit.step === KEY_TEST ||
          edit.step === CHECK ||
          (edit.step === USE && !!state?.checkTools);
        run(
          ctx,
          network
            ? keyHint([
                {
                  text: edit.step === KEY_TEST ? 'Testing key · May use credits' : 'Checking tools',
                },
                { keys: 'Esc', verb: 'stop' },
              ])
            : 'Applying change',
          edit.run,
          network
            ? edit.step === KEY_TEST
              ? 'Test unconfirmed. Check account status.'
              : edit.step === CHECK
                ? 'Connection saved · Check failed'
                : 'Selection unconfirmed. Check saved access.'
            : 'Change unconfirmed. Reload Search settings.',
          WORK,
          edit.step === CHECK,
        );
      },
      chordRefused(ctx) {
        ctx.notify('Not confirmed. Review and try again.');
      },
      stepChanged(ctx, from, to) {
        if (from === INFO && to === ROUTES) focus = sourceRow;
        if (from === ACCOUNT && to === ROUTES) focus = 'key';
        pending = undefined;
        work?.abort();
        if (to === ROUTES) load(ctx);
      },
      closed(reason) {
        work?.abort();
        if (reason === 'escape') back('search');
      },
    },
  );
  if (opened.opened) load(opened.context);
}

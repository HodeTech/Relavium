import { accessContent, inspectAccess } from './access-summary.js';
import type { AccessParent } from './access-navigation.js';
import { extractChatHttpAuthority, normalizeChatHttpDomain } from '@relavium/shared';

import { IGNORED_DOMAINS } from '../chat/chat-http.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  ConfigWriteSizeError,
  RepositoryConfigTargetError,
} from '../config/write.js';
import { ConfigError } from '../config/errors.js';
import { CliError } from '../process/cli-error.js';
import { keyHint } from '../render/tui/legend.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import { PagesRetiredError, type WebPermissionsPort } from './operator-settings-port.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { pageSteps, pageControls } from './page-session.js';
import { openSearchSession } from './search-session.js';
import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import type { SettingsSurface } from './settings-port.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const olderVersion =
  'Before downgrading, back up config and remove unsupported [chat_http] and Web limit settings.';
const LIST = 1;
const DOMAIN = 2;
const LINK = 3;
const REVIEW = 4;
const TASKS = 0;
const HELP = 10;
const refresh = { key: 'r', verb: 'refresh' };
const refreshHint = keyHint([{ keys: refresh.key, verb: refresh.verb }]);
const controls = [{ key: 'a', verb: 'add' }, { key: 'l', verb: 'from link' }, refresh];

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

function linkDomain(value: string) {
  if (/[\s\p{C}\\]/u.test(value) || /%(?![0-9a-f]{2})/iu.test(value)) return null;
  const authority = extractChatHttpAuthority(value);
  if (!authority) return null;
  try {
    const parsed = new URL(value);
    return normalizeChatHttpDomain(parsed.hostname) === authority.host ? authority : null;
  } catch {
    return null;
  }
}

function repair(error: unknown): string {
  if (error instanceof ConfigRevisionChangedError) return 'Settings changed. Review again.';
  if (error instanceof ConfigWriteRefusedError)
    return 'Edit the link target manually or use a regular file.';
  if (error instanceof ConfigWriteSizeError)
    return 'Config would exceed 256 KiB. Shorten it first.';
  if (error instanceof RepositoryConfigTargetError)
    return 'Use a global file outside project settings.';
  if (error instanceof CliError && error.code === 'invalid_invocation') {
    // Do not forward arbitrary config errors into terminal notices.
    switch (error.message) {
      case 'Choose between 1 and 128 domains.':
      case 'Choose distinct exact DNS names.':
      case 'Already allowed. Review the saved domains.':
        return error.message;
      case 'The global limit is 128 domains. Remove one before adding another.':
        return '128 domains saved. Remove one before adding more.';
      default:
        return 'Check the global domain list and retry.';
    }
  }
  return 'Check global settings and refresh before retrying.';
}

/** One child of /permissions. Only the canonical host survives input.
 * The operator ceiling is independent of any project selection. */
export function openWebAccess(
  parent: AccessParent,
  origin: PopupOrigin,
  port: WebPermissionsPort,
  surface: SettingsSurface,
  owner?: PopupWorkOwner,
  manage?: (
    permissions: AccessParent,
    selection: McpRegistrationSelection,
    back: (parent: AccessParent) => void,
  ) => void,
  initialRow?: string,
  refreshTools?: import('./search-session.js').SearchChatActions,
  restore?: (message: string) => AccessParent | undefined,
  onBack?: () => void,
  entry: 'permissions' | 'settings' | 'manage' = 'settings',
): PopupOpenResult {
  const listHint = port.search
    ? keyHint([
        { keys: 'r', verb: 'refresh' },
        { keys: 's', verb: 'search' },
      ])
    : refreshHint;
  const searchAction = port.search ? [{ key: 's', verb: 'search' }] : [];
  let cancelEntry: ((ctx: PopupContext) => void) | undefined;
  const restart = () => {
    if (surface === 'home')
      return [
        'After relaunch, use /resume to reopen a saved chat.',
        'Live page text is not restored. Make a fresh request.',
      ];
    const saved = port.chatSave?.();
    return [
      saved === 'saved'
        ? 'Completed chat turns saved.'
        : saved === 'empty'
          ? 'No saved turns in this chat.'
          : saved === 'failed'
            ? 'Saving failed. Copy anything you need.'
            : 'Chat save status unknown. Copy anything you need.',
      surface === 'home-chat'
        ? 'After relaunch, open /resume in Home.'
        : 'Restart without arguments in this folder. In Home, use /resume.',
      'Send the request again. Page text is not restored.',
    ];
  };
  const pages = port.pages
    ? pageControls(port, repair, olderVersion, restart, (context, kind, back) => {
        cancelEntry = back;
        context.goToStep(kind === 'domain' ? DOMAIN : LINK);
      })
    : undefined;
  let showPages = false;
  const search = (context: PopupContext) => {
    const read = port.search;
    if (!read) return;
    context.close();
    // The full MCP editor replaces Permissions. Use its restored parent on
    // return and rebuild Search from fresh local state in the same child slot.
    const showSearch = (permissions: AccessParent, initial?: string) => {
      openSearchSession(
        permissions,
        origin,
        read,
        owner,
        (focus) =>
          openWebAccess(
            permissions,
            origin,
            port,
            surface,
            owner,
            manage,
            focus,
            refreshTools,
            restore,
            onBack,
            entry,
          ),
        manage
          ? (selection) =>
              manage(permissions, selection, (restored) => showSearch(restored, 'manage'))
          : undefined,
        initial,
        refreshTools,
        restore
          ? (message) => {
              const reopened = restore(message);
              if (reopened) showSearch(reopened, 'key-account');
            }
          : undefined,
      );
    };
    showSearch(parent);
  };
  let pending:
    | { action: 'add' | 'remove'; domain: string; edit: ReturnType<WebPermissionsPort['prepare']> }
    | undefined;
  let domains: readonly string[] = [];
  let effective: readonly string[] = [];
  const source = port.explicit ? 'Selected global file (--config)' : 'Global config';
  const list = (context: PopupContext, focus?: string): boolean => {
    context.discardNotices();
    pending = undefined;
    domains = [];
    effective = [];
    cancelEntry = undefined;
    let restart = false;
    try {
      const current = port.refresh(() => {
        restart = true;
      });
      showPages = !!pages && (port.pagesVisible?.() ?? true);
      const actions = [
        ...controls,
        ...searchAction,
        ...(showPages ? [{ key: 'p', verb: 'pages' }] : []),
      ];
      const { saved } = current;
      effective = current.effective;
      domains = saved;
      const active = new Set(effective);
      if (focus !== undefined)
        context.setContent(LIST, { kind: 'loading', what: 'Refreshing domains' });
      context.setContent(
        LIST,
        {
          kind: 'list',
          lead:
            source +
            ' · Authored HTTP domains · ' +
            listHint +
            (restart ? ' · ' + IGNORED_DOMAINS : ''),
          initialRow: focus ?? saved[0],
          rows: [
            ...saved.map((domain) => ({
              id: domain,
              label: domain,
              tag: active.has(domain) ? 'in scope' : 'next launch',
              ...(domain.length > 41 ? { effect: domain } : {}),
            })),
            {
              id: 'add',
              label: port.publicWeb ? 'Add authored HTTP domain' : 'Add an exact domain',
              controls: actions,
              enterVerb: 'open',
            },
            {
              id: 'link',
              label: 'Use host from HTTPS link',
              detail: 'local only',
              controls: actions,
              enterVerb: 'open',
            },
          ],
        },
        saved.length ? [...actions, { key: 'd', verb: 'remove' }] : actions,
        'review',
      );
    } catch (error) {
      const suspended = port.suspended();
      showPages = !!(
        port.publicWeb &&
        pages &&
        error instanceof ConfigError &&
        error.filePath === ''
      );
      const detail =
        error instanceof ConfigError && error.filePath === ''
          ? error.message
          : suspended
            ? 'Check the selected global config and its links.'
            : 'Check project and workspace settings.';
      context.setContent(
        LIST,
        report([
          suspended ? 'Web access suspended.' : 'Could not refresh Web access.',
          detail,
          ...(showPages ? [keyHint([{ keys: 'p', verb: 'page controls' }])] : []),
          ...(!suspended && restart ? [IGNORED_DOMAINS] : []),
          listHint,
        ]),
        [refresh, ...searchAction, ...(showPages ? [{ key: 'p', verb: 'pages' }] : [])],
        false,
      );
      context.goToStep(LIST);
      return false;
    }
    context.goToStep(LIST);
    return true;
  };
  const fail = (context: PopupContext, error: unknown): void => {
    if (error instanceof PagesRetiredError) {
      list(context);
      context.notifyHost(error.message);
      return;
    }
    // The failed read already names the layer to repair.
    if (list(context)) context.notify(repair(error));
  };
  const allowanceEffect = (action: 'add' | 'remove') => {
    if (action === 'add')
      return [
        'Starts next launch. Copy unsent drafts before restart.',
        ...restart(),
        'Per-call review covers paths, queries, headers and bodies.',
        'Authored HTTP is off in Auto. Page access stays separate.',
        olderVersion,
      ];
    return [
      'Blocks new authored HTTP requests here now. Other sessions must refresh. Already sent requests may finish.',
      (port.standardFile ?? !port.explicit)
        ? 'Retires page selections in restricted lists across projects. Public reads stay separate. Turn them off under Read pages.'
        : 'Only this file changes. Standard project page selections stay in place.',
      'Manual edits take effect on observation. Removal and restoration between reads cannot be detected.',
      'Adding it again requires a new launch.',
    ];
  };
  const review = (
    context: PopupContext,
    action: 'add' | 'remove',
    domain: string,
    linkPort?: number,
  ): void => {
    context.discardNotices();
    try {
      const current = port.refresh();
      if (action === 'add' && current.saved.includes(domain)) {
        list(context, domain);
        if (domains.includes(domain)) context.notify('This domain is already saved.');
        return;
      }
      effective = current.effective;
      const edit = port.prepare(action, [domain]);
      pending = { action, domain, edit };
      context.setContent(
        REVIEW,
        report([
          action === 'add'
            ? 'Add to the global HTTP allowance'
            : 'Remove from the global HTTP allowance',
          linkPort
            ? domain + ' · Drops port ' + String(linkPort) + ', path, query and fragment.'
            : domain,
          'Exact name on all HTTPS ports. Subdomains excluded.',
          source + ' · across projects',
          ...(edit.ignoredAddition ? [IGNORED_DOMAINS] : []),
          ...(action === 'remove'
            ? [effective.includes(domain) ? 'In scope this launch.' : 'Saved for next launch only.']
            : []),
          ...(port.explicit ? ['To keep file formatting, edit --config manually.'] : []),
          ...allowanceEffect(action),
          ...(showPages ? ['Built-in page access uses separate project settings.'] : []),
          'A domain alone cannot grant an authored HTTP tool.',
          ...(edit.rewrite ? ['Saving removes TOML comments and ordering.'] : []),
        ]),
        [],
        'confirm',
      );
      context.goToStep(REVIEW);
    } catch (error) {
      fail(context, error);
    }
  };
  const taskControls = [refresh, ...searchAction, ...(pages ? [{ key: 'p', verb: 'pages' }] : [])];
  let generation = 0;
  const tasks = (context: PopupContext, focus?: string) => {
    const read = ++generation;
    const current = () => !context.signal.aborted && read === generation;
    context.goToStep(TASKS);
    context.setContent(TASKS, { kind: 'loading', what: 'Checking local access' }, [], false);
    const failed = () => {
      if (current())
        context.setContent(
          TASKS,
          accessContent(
            { search: 'Cannot verify', pages: 'Cannot verify', domains: 'Cannot verify' },
            entry === 'permissions',
            focus,
          ),
          taskControls,
          'inspect',
        );
    };
    startPopupWork(
      owner,
      async () => {
        try {
          await port.ready();
        } catch {
          failed();
          return;
        }
        if (!current()) return;
        const facts = await inspectAccess(port, context.signal);
        if (!current()) return;
        context.setContent(
          TASKS,
          accessContent(facts, entry === 'permissions', focus === 'link' ? 'pages' : focus),
          taskControls,
          'inspect',
        );
        if (focus === 'link') {
          if (pages && port.pagesVisible?.() !== false) pages.pages(context);
          else context.notify('Unavailable. Use the default configuration.');
        }
      },
      failed,
    );
  };
  const task = (context: PopupContext, id?: string) => {
    if (id === 'domain' || id === 'domains') list(context);
    if (id === 'pages') {
      if (pages) pages.pages(context);
      else context.notify('Unavailable. Use the default configuration.');
    }
    if (id === 'search') {
      if (port.search) search(context);
      else context.notify('Unavailable. Use the default configuration.');
    }
    if (id === 'manage' && entry === 'permissions') {
      context.close();
      openWebAccess(
        parent,
        origin,
        port,
        surface,
        owner,
        manage,
        'search',
        refreshTools,
        restore,
        onBack,
        'manage',
      );
      return;
    }
    if (id === 'help') {
      const mode = refreshTools?.mode?.();
      const surfaceSummary = () => {
        if (mode) return 'This chat · ' + mode;
        if (surface === 'home') return 'Home · Check the mode at chat start.';
        return 'This chat · Mode unknown.';
      };
      context.setContent(
        HELP,
        report([
          surfaceSummary(),
          'This project · Search sends a phrase to one selected service. A result does not authorize a page read or other MCP tools.',
          'Read pages sends a URL. Plan can review host-owned reads, including a paid API search. Independent servers stay off in Plan.',
          'Auto needs version 6 acceptance. Saved connections also need separate unattended permission.',
          'This device · Allowed domains cover authored HTTP across projects. A domain does not select a page.',
          'Inspect Search or Read pages to set up or stop access. Requests already sent can finish.',
        ]),
      );
      context.goToStep(HELP);
    }
  };
  const opened = parent.openChild(
    {
      id: 'web-access',
      title: entry === 'manage' ? 'Manage Web' : 'Web access',
      origin,
      rail: 'path',
      initialStep: TASKS,
      steps: [
        { name: 'Tasks', content: { kind: 'loading', what: 'Checking local access' } },
        {
          name: 'Domains',
          back: TASKS,
          content: { kind: 'loading', what: 'Reading permissions' },
          controls,
          enter: 'review',
          legendKeep: ['Enter', 'a', 'l', 'd', 'r'],
        },
        {
          name: 'Add domain',
          back: LIST,
          content: report([
            'Enter one exact DNS name, such as docs.example.',
            'No URL, wildcard or port. Input stays hidden until review.',
          ]),
          filter: true,
          textEntry: true,
          holds: 'secret',
          entryLabel: 'Domain',
          deliberateEnter: true,
          enter: 'review',
        },
        {
          name: 'From link',
          back: LIST,
          content: report([
            'Paste one HTTPS link without credentials.',
            'Only the exact host is kept. This contacts no site.',
          ]),
          filter: true,
          textEntry: true,
          holds: 'secret',
          entryLabel: 'Hidden link',
          deliberateEnter: true,
          enter: 'review',
        },
        {
          name: 'Review',
          back: LIST,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'save', deny: 'cancel' },
          enter: 'confirm',
        },
        ...pageSteps,

        { name: 'How permissions work', content: report([]), back: TASKS },
      ],
    },
    {
      control(context, key, row) {
        if (context.stepIndex() === TASKS) {
          switch (key) {
            case 'r':
              return tasks(context, row?.id);
            case 's':
              return task(context, 'search');
            case 'p':
              return task(context, 'pages');
            default:
              return;
          }
        }
        if (context.stepIndex() !== LIST) return pages?.control(context, key, row);
        if (key === 'p' && showPages) pages?.pages(context);
        if (key === 's') search(context);
        if (key === 'r') list(context);
        if (key === 'a') context.goToStep(DOMAIN);
        if (key === 'l') context.goToStep(LINK);
        if (key === 'd' && row && domains.includes(row.id)) review(context, 'remove', row.id);
      },
      enter(context, row, entry) {
        const step = context.stepIndex();
        if (step === TASKS) return task(context, row?.id);
        if (step === LIST) {
          if (row?.id === 'pages') pages?.pages(context);
          else if (row?.id === 'search') search(context);
          else if (row?.id === 'add') context.goToStep(DOMAIN);
          else if (row?.id === 'link') context.goToStep(LINK);
          else if (row && domains.includes(row.id)) review(context, 'remove', row.id);
          return;
        }
        if (step !== undefined && step > REVIEW) return pages?.enter(context, row, entry);
        if (step === REVIEW && pending) {
          if (!context.reportRead()) {
            context.notify('Read the entire review before confirming.');
            return;
          }
          context.discardNotices();
          context.setContent(
            REVIEW,
            report([
              pending.action === 'remove'
                ? 'Remove this global allowance?'
                : 'Save this global allowance?',
            ]),
            [],
            false,
          );
          if (!context.armReviewedChord()) list(context);
          return;
        }
        if (step !== DOMAIN && step !== LINK) return;
        const link = step === LINK ? linkDomain(entry ?? '') : undefined;
        const domain = step === LINK ? link?.host : normalizeChatHttpDomain(entry ?? '');
        if (!domain) {
          context.setContent(
            step,
            report([
              step === LINK
                ? 'Use one valid HTTPS link without credentials.'
                : 'Use a DNS name without a port, URL or wildcard.',
              keyHint([{ text: 'Entry cleared. Try again' }, { keys: 'Esc', verb: 'back' }]),
            ]),
          );
          return;
        }
        review(context, 'add', domain, link?.port);
      },
      chord(context) {
        if ((context.stepIndex() ?? 0) > REVIEW) return pages?.chord(context);
        if (context.stepIndex() !== REVIEW || pending === undefined) return;
        const { action, domain, edit } = pending;
        pending = undefined;
        try {
          const outcome = edit.publish();
          const returnToPages = cancelEntry;
          if (list(context, action === 'add' ? domain : undefined) && showPages)
            returnToPages?.(context);
          if (outcome === 'unconfirmed') {
            // Another list read cannot confirm durability. This warning must
            // outlive both the edited row and the popup that published it.
            context.notifyHost('Prior Web edit written. Disk sync unconfirmed.');
          } else {
            context.notify(
              action === 'add'
                ? 'Saved. Copy any unsent draft before restarting.'
                : 'Global allowance removed.',
            );
          }
        } catch (error) {
          fail(context, error);
        }
      },
      stepChanged(context, from, to) {
        if (to === TASKS) return tasks(context, context.selectedRow?.()?.id);
        pages?.changed(context, from, to);
        if (to === LIST && from !== LIST) {
          const back = cancelEntry;
          if (list(context) && showPages) back?.(context);
        }
      },
      chordRefused(context) {
        // Disarming has already restored and refreshed the previous step.
        context.notify('Nothing saved. Start the review again.');
      },
      closed(reason) {
        pending = undefined;
        if (reason !== 'escape') return;
        if (entry === 'manage') {
          openWebAccess(
            parent,
            origin,
            port,
            surface,
            owner,
            manage,
            'manage',
            refreshTools,
            restore,
            onBack,
            'permissions',
          );
          return;
        }
        onBack?.();
      },
    },
  );
  if (opened.opened) tasks(opened.context, initialRow);
  return opened;
}

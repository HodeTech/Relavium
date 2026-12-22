import type { PageSettings } from '../web/page-permissions.js';
import { exactMcpReviewValue } from '../mcp/registration-review.js';
import type { WebPermissionsPort } from './operator-settings-port.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupStep } from './popup-reducer.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';
import { scrubPopupText } from './popup-text.js';

const PAGES = 5,
  PORT = 6,
  CONFIRM = 7,
  RECENT = 8,
  BATCH = 9;
class ExpiredResults extends Error {}
const refresh = { key: 'r', verb: 'refresh' };
const select = { key: ' ', verb: 'select', firstPressOnly: true };
const report = (lines: readonly string[]): PopupContent => ({
  kind: 'report',
  page: true,
  lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
});
function confirm(name: string, back: number): PopupStep {
  return {
    name,
    back,
    content: report([]),
    holds: 'chord',
    chordOnDemand: true,
    chord: { verb: 'confirm', deny: 'cancel' },
    enter: 'review',
  };
}
export const pageSteps: readonly PopupStep[] = [
  { name: 'Read pages', back: 0, content: report([]), enter: 'review' },
  {
    name: 'HTTPS port',
    back: PAGES,
    content: report([]),
    filter: true,
    textEntry: true,
    entryLabel: 'Port',
    deliberateEnter: true,
    enter: 'review',
  },
  confirm('Review page access', PAGES),
  { name: 'Recent results', back: PAGES, content: report([]), enter: 'review' },
  confirm('Review domains', RECENT),
];

type Site = PageSettings['destinations'][number];
const origin = (site: Site) => site.name + ':' + String(site.port);
const tag = (site: Site) => (site.selected ? 'Review access' : 'Use here');

/** Shares the Domains child. Neither opening nor selecting a row grants access. */
export function pageControls(
  port: WebPermissionsPort,
  repair: (error: unknown) => string,
  olderVersion: string,
  restart: () => string[],
  manual: (
    context: PopupContext,
    kind: 'domain' | 'link',
    back: (ctx: PopupContext) => void,
  ) => void,
) {
  let state: PageSettings | undefined;
  let site: Site | undefined;
  let pending: (() => string) | undefined;
  const selected = new Set<string>();
  const stopOnEnter = (item: Site) => item.approved || (item.selected && !state?.canSelect);
  const stale = 'Access changed. Refresh and review again.';
  const pages = (ctx: PopupContext, focus?: string) => {
    pending = undefined;
    state = undefined;
    selected.clear();
    try {
      state = port.pages?.();
      if (!state) throw new Error('Unavailable');
      // A broken or expired live list cannot hide existing project grants.
      let hasResults = false;
      try {
        hasResults = !!port.recent?.().length;
      } catch {
        hasResults = false;
      }
      const mode = state.publicPages?.mode;
      const toggle: PopupListRow = {
        id: 'public-pages',
        label: mode === 'public' ? 'Turn off page reads' : 'Enable public pages',
        tag:
          mode === 'public'
            ? (state.publicPages?.status ?? 'On demand')
            : mode === 'restricted'
              ? 'Restricted'
              : 'Off',
        enterVerb: 'review',
        controls: [refresh],
      };
      if (mode === 'review') {
        ctx.setContent(
          PAGES,
          {
            kind: 'list',
            lead: 'Page access needs review. Stop reads before enabling again.',
            rows: [{ ...toggle, label: 'Stop page reads', tag: 'Needs review' }],
          },
          [refresh],
          'review',
        );
        ctx.goToStep(PAGES);
        return;
      }
      const siteAction = (item: Site) => {
        if (stopOnEnter(item)) return 'Stop using here';
        if (state?.canSelect) return tag(item);
        return state?.profileAvailable ? 'Check /models' : 'Unavailable';
      };
      const siteVerb = (item: Site) => {
        if (stopOnEnter(item)) return 'stop';
        if (!state?.canSelect) return 'check';
        return item.selected ? 'review' : 'use here';
      };
      const rows: PopupListRow[] = state.destinations.map((item) => ({
        id: origin(item),
        label: origin(item),
        tag: mode === 'public' ? 'Restrict to site' : item.status,
        effect: origin(item) + ' · ' + siteAction(item),
        controls: [
          refresh,
          ...(item.port === 443 && state?.canSelect ? [{ key: 'p', verb: 'other port' }] : []),
          ...(item.selected ? [{ key: 'd', verb: 'stop here' }] : []),
        ],
        enterVerb: siteVerb(item),
      }));
      if (focus) ctx.setContent(PAGES, { kind: 'loading', what: 'Reading permissions' });
      const pageAccessLead = (current: PageSettings) => {
        if (mode === 'public')
          return current.publicPages?.status ?? 'Available on request · Paste an HTTPS URL in chat';
        if (mode === 'disabled')
          return 'Off for this project · Choose a site or enable public reads';
        if (!current.profileAvailable)
          return 'Page reads unavailable. You can still stop saved choices.';
        if (!current.canSelect) return 'Select a supported model in /models to enable reads.';
        if (rows.length) return 'Project · HTTPS GET only · Select each origin separately';
        return 'No domains yet · Save a domain first, then select it here.';
      };
      ctx.setContent(
        PAGES,
        {
          kind: 'list',
          lead: pageAccessLead(state),
          initialRow:
            focus &&
            (rows.some((row) => row.id === focus) || ['domain', 'link', 'recent'].includes(focus))
              ? focus
              : rows[0]?.id,
          rows: [
            ...rows,
            ...(mode !== undefined ? [toggle] : []),
            ...(hasResults
              ? [{ id: 'recent', label: 'Add from recent results', enterVerb: 'open' }]
              : []),
            { id: 'domain', label: 'Enter a hostname', enterVerb: 'add' },
            { id: 'link', label: 'Paste an HTTPS link', enterVerb: 'add' },
          ],
        },
        [refresh],
        'review',
      );
    } catch {
      ctx.setContent(
        PAGES,
        report(['Cannot verify page access. Check the project and global settings.']),
        [refresh],
        false,
      );
    }
    ctx.goToStep(PAGES);
  };
  const recent = (ctx: PopupContext, focus?: string) => {
    pending = undefined;
    try {
      const { saved, effective } = port.refresh();
      const names = port.recent?.() ?? [];
      let expired = 0;
      let alreadySaved = 0;
      for (const name of selected) {
        if (saved.includes(name)) alreadySaved++;
        else if (!names.includes(name)) expired++;
        else continue;
        selected.delete(name);
      }
      const removed = [
        ...(expired ? [expired + ' expired'] : []),
        ...(alreadySaved ? [alreadySaved + ' already saved'] : []),
      ].join(' · ');
      const rows = names.map((name) => ({
        id: name,
        label: name,
        tag: effective.includes(name)
          ? 'Allowed now'
          : saved.includes(name)
            ? 'Next launch'
            : selected.has(name)
              ? 'Selected'
              : 'Not selected',
        effect: name,
        controls: saved.includes(name) ? [refresh] : [select, refresh],
      }));
      if (ctx.stepIndex() !== RECENT)
        ctx.setContent(RECENT, { kind: 'loading', what: 'Reading live results' });
      const selectionLead = () => {
        if (names.length)
          return (
            String(selected.size) +
            ' selected · ' +
            (removed ? removed + ' · ' : '') +
            'Global allowance only'
          );
        if (removed) return removed + '. Nothing added.';
        return 'No structured links · Type a hostname or paste a link';
      };
      ctx.setContent(
        RECENT,
        {
          kind: 'list',
          lead: selectionLead(),
          initialRow: focus ?? rows[0]?.id,
          rows: [
            ...rows,
            ...(rows.length
              ? [{ id: 'review', label: 'Review ' + String(selected.size) + ' selected' }]
              : []),
            { id: 'domain', label: 'Enter a hostname', enterVerb: 'add' },
            { id: 'link', label: 'Paste an HTTPS link', enterVerb: 'add' },
          ],
        },
        [refresh],
        'review',
      );
      ctx.goToStep(RECENT);
    } catch {
      ctx.notify(stale);
    }
  };
  const review = (ctx: PopupContext, target: Site, remove: boolean) => {
    const view = state;
    if (!view || (!remove && !view.profileAvailable))
      return ctx.notify('Page reads unavailable. Refresh to check again.');
    if (!remove && !view.canSelect) return ctx.notify('Check access and /models first.');
    if (!remove && !target.selected && view.atLimit)
      return ctx.notify('128 origins selected. Stop one before adding more.');
    try {
      site = target;
      const update = view.prepare(target.name, target.port, remove);
      pending = () => {
        update();
        return !remove && !target.active
          ? 'Selected for next launch. Copy unsent drafts.'
          : 'Project page access updated.';
      };
      ctx.setContent(
        CONFIRM,
        report([
          remove ? 'Stop using here' : 'Use in this project',
          'HTTPS GET · ' + origin(target) + ' · Exact host and port only',
          'Project · ' + exactMcpReviewValue(view.project),
          ...(remove
            ? [
                'Stops future page requests here across chats. Already sent requests can finish. Global HTTP access stays unchanged.',
              ]
            : [
                ...(view.publicPages
                  ? [
                      ...(view.publicPages.mode === 'public'
                        ? ['Replaces public access with this one exact origin.']
                        : []),
                      'Built-in agent only. Ask, Plan and Accept Edits ask for each read.',
                      'Auto can send paths without asking, even on queued turns. Links with query values ask first. No default page cap. See /settings limits.',
                    ]
                  : [
                      'Built-in agent only. Ask and Accept Edits ask for each read.',
                      'Auto can send paths and query values to this site without asking, including on queued turns. No default page cap. See /settings limits.',
                    ]),
                'Page text goes to ' +
                  view.labels.map(exactMcpReviewValue).join(', ') +
                  '. Model use can cost money.',
                'Chat history and terminal scrollback can retain facts and links.',
                'No credentials, redirects or subresources. Removing the global domain retires this selection.',
                target.active
                  ? view.refreshTools
                    ? 'Refresh tools before the next eligible turn.'
                    : 'Available from the next eligible turn.'
                  : 'Available next launch. Copy unsent drafts before restarting.',
                ...(!target.active ? restart() : []),
              ]),
        ]),
        [],
        'confirm',
      );
      ctx.goToStep(CONFIRM);
    } catch {
      ctx.notify(stale);
    }
  };
  const batch = (ctx: PopupContext) => {
    const names = [...selected];
    if (!names.length) return ctx.notify('Select at least one new domain.');
    try {
      const edit = port.prepare('add', names);
      pending = () => {
        const available = port.recent?.() ?? [];
        if (!names.every((name) => available.includes(name))) throw new ExpiredResults();
        const result = edit.publish();
        selected.clear();
        return result === 'unconfirmed'
          ? 'Global domains written. Disk sync unconfirmed.'
          : 'New sites saved. Select them here for next launch.';
      };
      ctx.setContent(
        BATCH,
        report([
          'Global allowance · ' + String(names.length) + ' exact domains across projects',
          ...names,
          'All HTTPS ports, no subdomains. Authored HTTP asks each time and stays off in Auto.',
          'Starts next launch. Project page access stays separate. Copy unsent drafts before restarting.',
          ...restart(),
          olderVersion,
          ...(edit.rewrite ? ['Saving removes TOML comments and ordering.'] : []),
        ]),
        [],
        'confirm',
      );
      ctx.goToStep(BATCH);
    } catch (error) {
      ctx.notify(repair(error));
    }
  };
  const current = (row?: PopupListRow) =>
    state?.destinations.find((item) => origin(item) === row?.id);
  return {
    pages,
    control(ctx: PopupContext, key: string, row?: PopupListRow) {
      if (ctx.stepIndex() === PAGES) {
        const target = current(row);
        if (key === 'r') pages(ctx, row?.id);
        else if (target && key === 'd' && target.selected) review(ctx, target, true);
        else if (target && key === 'p' && target.port === 443) {
          site = target;
          ctx.setContent(
            PORT,
            report([target.name, 'Enter an HTTPS port from 1 to 65535.']),
            undefined,
            undefined,
            { value: '' },
          );
          ctx.goToStep(PORT);
        }
      } else if (ctx.stepIndex() === RECENT) {
        if (key === ' ' && row && port.recent?.().includes(row.id)) {
          if (selected.has(row.id)) selected.delete(row.id);
          else selected.add(row.id);
        }
        recent(ctx, row?.id);
      }
    },
    enter(ctx: PopupContext, row?: PopupListRow, entry?: string) {
      const step = ctx.stepIndex();
      if (step === PAGES && row?.id === 'public-pages' && state?.publicPages) {
        const enable =
          state.publicPages.mode === 'disabled' || state.publicPages.mode === 'restricted';
        try {
          pending = state.publicPages.change(enable);
          site = undefined;
          ctx.setContent(
            CONFIRM,
            report([
              'Project · ' + exactMcpReviewValue(state.project),
              ...(enable
                ? [
                    'Allow public HTTPS GET from new sites, replacing any project list. Sites see each requested path and query.',
                    'Auto can read ordinary pages without asking. Other modes ask each time.',
                    'Results go to your chat models · ' + state.labels.join(', '),
                  ]
                : [
                    'Stop built-in page reads in every mode for this project.',
                    'Already sent requests can finish.',
                  ]),
              'Authored HTTP domains stay unchanged.',
            ]),
            [],
            'confirm',
          );
          ctx.goToStep(CONFIRM);
        } catch {
          pages(ctx);
          ctx.notify(enable && !state?.canSelect ? 'Check model support in /models.' : stale);
        }
        return;
      }
      if ((step === PAGES || step === RECENT) && (row?.id === 'domain' || row?.id === 'link')) {
        const focus = row.id;
        manual(ctx, focus, (context) =>
          step === RECENT ? recent(context, focus) : pages(context, focus),
        );
        return;
      }
      if (step === PAGES) {
        if (row?.id === 'recent') return recent(ctx);
        const target = current(row);
        if (target) review(ctx, target, stopOnEnter(target));
      } else if (step === PORT && site) {
        if (!entry || !/^[1-9][0-9]{0,4}$/u.test(entry) || Number(entry) > 65535)
          return ctx.notify('Enter a port between 1 and 65535.');
        const target = state?.destinations.find(
          (item) => item.name === site?.name && item.port === Number(entry),
        );
        if (target) return review(ctx, target, stopOnEnter(target));
        review(ctx, { ...site, port: Number(entry), approved: false, selected: false }, false);
      } else if (step === RECENT) {
        if (row?.id === 'review' || (row && selected.has(row.id))) batch(ctx);
        else ctx.notify('Select new domains with Space, then review the selection.');
      } else if ((step === CONFIRM || step === BATCH) && pending) {
        if (!ctx.reportRead()) return ctx.notify('Read the entire review before confirming.');
        ctx.setContent(
          step,
          report([step === BATCH ? 'Add these global domains?' : 'Apply this project change?']),
          [],
          false,
        );
        if (!ctx.armReviewedChord()) pages(ctx);
      }
    },
    chord(ctx: PopupContext) {
      const apply = pending;
      pending = undefined;
      if (!apply) return;
      const adding = ctx.stepIndex() === BATCH;
      try {
        const notice = apply();
        pages(ctx, adding || !site ? undefined : origin(site));
        ctx.notifyHost(notice);
      } catch (error) {
        if (adding) recent(ctx);
        else pages(ctx);
        ctx.notify(
          error instanceof ExpiredResults
            ? 'Recent results expired. Select current sites and review again.'
            : adding
              ? repair(error)
              : stale,
        );
      }
    },
    changed(ctx: PopupContext, from: number, to: number) {
      if (to === PAGES && from > PAGES) pages(ctx, site ? origin(site) : undefined);
      if (to === RECENT && from === BATCH) recent(ctx);
    },
  };
}

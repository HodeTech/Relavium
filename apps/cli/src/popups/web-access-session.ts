import { extractChatHttpAuthority, normalizeChatHttpDomain } from '@relavium/shared';

import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  ConfigWriteSizeError,
  RepositoryConfigTargetError,
} from '../config/write.js';
import { CliError } from '../process/cli-error.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { WebPermissionsPort } from './operator-settings-port.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const LIST = 0;
const DOMAIN = 1;
const LINK = 2;
const REVIEW = 3;
const controls = [
  { key: 'a', verb: 'add' },
  { key: 'l', verb: 'from link' },
  { key: 'r', verb: 'refresh' },
];

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

function linkDomain(value: string): string | null {
  if (/[\s\p{C}\\]/u.test(value) || /%(?![0-9a-f]{2})/iu.test(value)) return null;
  const authority = extractChatHttpAuthority(value);
  if (!authority) return null;
  try {
    const parsed = new URL(value);
    return normalizeChatHttpDomain(parsed.hostname) === authority.host ? authority.host : null;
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
  if (error instanceof CliError && error.code === 'invalid_invocation')
    return 'Already allowed or at the 128-domain limit. Check the list.';
  return 'Check global settings and refresh before retrying.';
}

/** One child of /permissions. Only the canonical host survives input.
 * The operator ceiling is independent of any project selection. */
export function openWebAccess(
  parent: PopupContext,
  origin: PopupOrigin,
  port: WebPermissionsPort,
  owner?: PopupWorkOwner,
): PopupOpenResult {
  let pending:
    | { action: 'add' | 'remove'; domain: string; edit: ReturnType<WebPermissionsPort['prepare']> }
    | undefined;
  let domains: readonly string[] = [];
  const source = port.explicit ? 'Selected global file (--config)' : 'Global config';
  const list = (context: PopupContext, focus?: string): void => {
    pending = undefined;
    domains = [];
    try {
      const { saved, effective } = port.refresh();
      domains = saved;
      if (focus !== undefined)
        context.setContent(LIST, { kind: 'loading', what: 'Refreshing domains' });
      context.setContent(
        LIST,
        {
          kind: 'list',
          lead: source + ' · Chat HTTP disabled here',
          initialRow: focus,
          rows: [
            ...saved.map((domain) => ({
              id: domain,
              label: domain,
              detail: effective.includes(domain) ? 'in scope' : 'next launch',
            })),
            { id: 'add', label: 'Add an exact domain' },
            { id: 'link', label: 'Use host from HTTPS link', detail: 'local only' },
          ],
        },
        saved.length ? [...controls, { key: 'd', verb: 'remove' }] : controls,
        'review',
      );
    } catch {
      context.setContent(
        LIST,
        {
          kind: 'error',
          what: 'Web access suspended. Check global settings.',
          next: 'Check the selected global config and its links, then refresh.',
        },
        [{ key: 'r', verb: 'refresh' }],
        false,
      );
    }
    context.goToStep(LIST);
  };
  const fail = (context: PopupContext, error: unknown): void => {
    list(context);
    context.notify(repair(error));
  };
  const review = (context: PopupContext, action: 'add' | 'remove', domain: string): void => {
    try {
      const edit = port.prepare(action, [domain]);
      pending = { action, domain, edit };
      context.setContent(
        REVIEW,
        report([
          action === 'add'
            ? 'Add to the global HTTP allowance'
            : 'Remove from the global HTTP allowance',
          domain,
          'Exact name on all HTTPS ports. Subdomains excluded.',
          source + ' · across projects',
          ...(port.explicit ? ['To keep file formatting, edit --config manually.'] : []),
          ...(action === 'add'
            ? [
                'Starts next launch. Copy unsent drafts before restart.',
                'Per-call review covers paths, queries, headers and bodies.',
                'Authored HTTP is off in Auto. Page access stays separate.',
                'For older versions, remove the [chat_http] table first.',
              ]
            : [
                'Blocks new requests here now. Other sessions must refresh. Already sent requests may finish.',
                'Adding it again requires a new launch.',
              ]),
          'Chat HTTP is disabled in this build.',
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
  const opened = parent.openChild(
    {
      id: 'web-access',
      title: 'Web access',
      origin,
      steps: [
        {
          name: 'Domains',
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
      ],
    },
    {
      control(context, key, row) {
        if (context.stepIndex() !== LIST) return;
        if (key === 'r') list(context);
        if (key === 'a') context.goToStep(DOMAIN);
        if (key === 'l') context.goToStep(LINK);
        if (key === 'd' && row && domains.includes(row.id)) review(context, 'remove', row.id);
      },
      enter(context, row, entry) {
        const step = context.stepIndex();
        if (step === LIST) {
          if (row?.id === 'add') context.goToStep(DOMAIN);
          else if (row?.id === 'link') context.goToStep(LINK);
          else if (row && domains.includes(row.id)) review(context, 'remove', row.id);
          return;
        }
        if (step === REVIEW && pending) {
          if (!context.reportRead()) {
            context.notify('Read the entire review before confirming.');
            return;
          }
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
        const domain =
          step === LINK ? linkDomain(entry ?? '') : normalizeChatHttpDomain(entry ?? '');
        if (!domain) {
          context.notify(
            step === LINK
              ? 'Use one valid HTTPS link without credentials.'
              : 'Use a DNS name without a port, URL or wildcard.',
          );
          return;
        }
        if (domains.includes(domain)) {
          list(context, domain);
          context.notify('This domain is already saved.');
          return;
        }
        review(context, 'add', domain);
      },
      chord(context) {
        if (context.stepIndex() !== REVIEW || pending === undefined) return;
        const { action, domain, edit } = pending;
        pending = undefined;
        try {
          const outcome = edit.publish();
          list(context, action === 'add' ? domain : undefined);
          context.notify(
            outcome === 'unconfirmed'
              ? 'Written. Disk sync unconfirmed. Recheck before restart.'
              : action === 'add'
                ? 'Saved for next launch. Keep your draft before restart.'
                : 'Global allowance removed.',
          );
        } catch (error) {
          fail(context, error);
        }
      },
      stepChanged(_context, from) {
        if (from === REVIEW) pending = undefined;
      },
      closed() {
        pending = undefined;
      },
    },
  );
  if (opened.opened) {
    const { context } = opened;
    startPopupWork(
      owner,
      async () => {
        await port.ready();
        if (!context.signal.aborted) list(context);
      },
      () => {
        if (!context.signal.aborted)
          context.setContent(
            LIST,
            {
              kind: 'error',
              what: 'Cannot prepare local permissions.',
              next: 'Close and reopen Web access.',
            },
            [],
            false,
          );
      },
    );
  }
  return opened;
}

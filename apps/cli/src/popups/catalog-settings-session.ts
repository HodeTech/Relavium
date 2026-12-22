import { ProviderDigestSchema } from '@relavium/shared/provider-definition';
import type { CatalogOperationOutcome } from '../commands/signed-catalog.js';
import { CATALOG_PUBLIC_BASE } from '../engine/signed-catalog/catalog-profile.js';
import type { CatalogOperation } from '../commands/descriptors.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { pathLines, SETTINGS_REPORT_WIDTH } from './settings-path.js';

const ACTIONS = [
  {
    id: 'status',
    label: 'Catalog status',
    effect: 'Read the local generation, pin and trust state.',
  },
  { id: 'diff', label: 'Review changes', effect: 'Read changes in the selected local generation.' },
  {
    id: 'verify',
    label: 'Verify local catalog',
    effect: 'Check trust and the installed bundle offline.',
  },
  {
    id: 'update',
    label: 'Check for updates',
    effect:
      'Download and install signed model and connection data from the configured public publisher. Local prices stay in effect.',
  },
  {
    id: 'import',
    label: 'Import signed bundle',
    effect: 'Verify and install a local signed bundle.',
  },
  {
    id: 'export',
    label: 'Export signed bundle',
    effect: 'Write the verified bundle to a new file.',
  },
  {
    id: 'pin',
    label: 'Pin a generation',
    effect: 'Select a verified local manifest by its full digest.',
  },
  { id: 'unpin', label: 'Clear the pin', effect: 'Return to the active verified generation.' },
] as const satisfies readonly { id: CatalogOperation; label: string; effect: string }[];

type Action = (typeof ACTIONS)[number];

function report(message: string): PopupContent {
  return {
    kind: 'report',
    lines: message
      .split('\n')
      .flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

// Generation in the command's report is the selected generation, which may be pinned.
// Identify the active installation separately, including a partially installed first update.
export function catalogSettingsSummary({
  record,
  message,
}: Pick<CatalogOperationOutcome, 'record' | 'message'>) {
  const digest = (field: string) => ProviderDigestSchema.safeParse(record[field]).data;
  const active = digest('activeManifestSha256');
  const pin = digest('pinnedManifestSha256');
  const verificationNotes = () => {
    if (record['reason'] === 'verification_failed') return ['Verification failed'];
    if (record['verified'] === false) return ['Selection withdrawn'];
    return [];
  };
  const holds = [
    ...(record['clockRewound'] === true ? ['Check the system clock'] : []),
    ...(record['downloadPending'] === true ? ['Installation pending'] : []),
    ...verificationNotes(),
  ];
  const catalogStatus = () => {
    if (active) return 'Active ' + active.slice(0, 12);
    if (record['reason'] === 'empty') return 'Bundled models · manual signed updates';
    if (record['reason'] === 'unconfigured')
      return 'Shipped model list · signed updates unavailable';
    if (pin) return 'No active generation';
    return scrubPopupText(message.split('\n')[0] ?? 'Catalog');
  };
  const base = catalogStatus();
  const lead = [base, ...(pin ? ['Pin ' + pin.slice(0, 12)] : []), ...holds].join(' · ');
  const detail = [
    ...(active ? ['Active generation ' + active] : []),
    ...(pin ? ['Pinned selection ' + pin] : []),
    ...holds,
    message,
  ].join('\n');
  return { lead, detail };
}

export function openCatalogSettings(
  parent: PopupContext,
  origin: PopupOrigin,
  run: NonNullable<OperatorSettingsPort['catalog']>,
  owner: PopupWorkOwner | undefined,
  readBase: () => string = () => CATALOG_PUBLIC_BASE,
): void {
  const menu = 0;
  const argument = 1;
  const confirm = 2;
  const receipt = 3;
  let active: AbortController | undefined;
  let status: string | undefined;
  let unconfigured = false;
  let empty = false;
  let selection:
    | { readonly action: Action; readonly value?: string; readonly base?: string }
    | undefined;
  const stop = (): void => {
    active?.abort();
    active = undefined;
  };
  const showMenu = (context: PopupContext, focus?: string): void => {
    context.setContent(menu, {
      kind: 'list',
      ...(status === undefined ? {} : { lead: status }),
      rows: ACTIONS.filter(
        ({ id }) =>
          id === 'status' || (!unconfigured && (!empty || id === 'update' || id === 'import')),
      ),
      initialRow: focus,
    });
  };
  const perform = (
    context: PopupContext,
    action: Action,
    value?: string,
    initial = false,
    reviewedBase?: string,
  ): void => {
    stop();
    const controller = new AbortController();
    active = controller;
    const signal = AbortSignal.any([controller.signal, context.signal]);
    if (!initial) {
      context.setContent(receipt, { kind: 'loading', what: action.label }, [], false);
      context.goToStep(receipt);
    }
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (signal.aborted) return;
        const outcome =
          reviewedBase === undefined
            ? await run(action.id, value, signal)
            : await run(action.id, value, signal, reviewedBase);
        if (signal.aborted || active !== controller) return;
        if (!initial)
          context.setContent(
            receipt,
            report(
              action.id === 'status' ? catalogSettingsSummary(outcome).detail : outcome.message,
            ),
            [],
            false,
          );
        const changed =
          ['update', 'import', 'pin', 'unpin'].includes(action.id) && outcome.exit === 0;
        const current =
          action.id === 'status'
            ? outcome
            : changed
              ? await run('status', undefined, signal)
              : undefined;
        if (signal.aborted || active !== controller) return;
        if (current !== undefined) {
          unconfigured = current.record['reason'] === 'unconfigured';
          empty = current.record['reason'] === 'empty';
          status = catalogSettingsSummary(current).lead;
        }
        showMenu(context, action.id);
      },
      () => {
        if (!signal.aborted)
          context.setContent(
            initial ? menu : receipt,
            {
              kind: 'error',
              what: 'Catalog operation could not finish.',
              next: 'Check local storage, then reopen Catalog in /settings.',
            },
            [],
            false,
          );
      },
    );
  };
  const review = (context: PopupContext, action: Action, value?: string): void => {
    const base = action.id === 'update' ? readBase() : undefined;
    const origin = base === undefined ? undefined : URL.parse(base)?.origin;
    if (base !== undefined && (!origin || !origin.startsWith('https://'))) {
      context.notify('Check the catalog HTTPS destination in your configuration.');
      return;
    }
    const disclosure =
      origin === undefined
        ? []
        : [
            'Server  ' + origin,
            'The server sees your IP address and the client name relavium-catalog/1.',
            'Automatic updates are off. Cancel to stay offline.',
          ];
    selection = {
      action,
      ...(base === undefined ? {} : { base }),
      ...(value === undefined ? {} : { value }),
    };
    context.setContent(
      confirm,
      report(
        [
          action.label,
          action.effect,
          ...disclosure,
          ...(value === undefined ? [] : pathLines(value)),
        ].join('\n'),
      ),
      [],
      'review',
    );
    context.goToStep(confirm);
  };
  const opened = parent.openChild(
    {
      id: 'signed-catalog-settings',
      title: 'Catalog',
      origin,
      steps: [
        { name: 'Catalog', content: { kind: 'loading', what: 'Reading catalog' }, enter: 'open' },
        {
          name: 'Input',
          back: menu,
          content: report(''),
          filter: true,
          textEntry: true,
          entryLabel: 'Path or digest',
          deliberateEnter: true,
          enter: 'review',
        },
        {
          name: 'Review',
          back: menu,
          content: report(''),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'continue' },
          enter: 'review',
        },
        { name: 'Result', back: menu, content: report('') },
      ],
    },
    {
      enter: (context, row, text) => {
        if (context.stepIndex() === confirm && selection !== undefined) {
          if (!context.reportRead()) {
            context.notify('Read the full catalog action before confirming.');
            return;
          }
          context.setContent(confirm, report(selection.action.label), [], false);
          context.armReviewedChord();
          return;
        }
        if (context.stepIndex() === argument && selection !== undefined) {
          const value = text?.trim();
          if (value === undefined || value.length === 0 || containsCredentialText(value)) {
            context.notify('Enter a catalog path or manifest digest.');
            return;
          }
          review(context, selection.action, value);
          return;
        }
        const action = ACTIONS.find(({ id }) => id === row?.id);
        if (action === undefined) return;
        if (action.id === 'pin' || action.id === 'import' || action.id === 'export') {
          selection = { action };
          context.setContent(
            argument,
            report(
              action.id === 'pin'
                ? 'Enter the full manifest digest.'
                : 'Enter the bundle file path.',
            ),
            undefined,
            'review',
            { value: '' },
          );
          context.goToStep(argument);
        } else if (action.id === 'update' || action.id === 'unpin') review(context, action);
        else perform(context, action);
      },
      chord: (context) => {
        const choice = selection;
        selection = undefined;
        if (choice !== undefined && context.stepIndex() === confirm)
          perform(context, choice.action, choice.value, false, choice.base);
      },
      stepChanged: (_context, from) => {
        if (from === receipt) stop();
        selection = undefined;
      },
      closed: stop,
    },
  );
  const statusAction = ACTIONS[0];
  if (opened.opened) perform(opened.context, statusAction, undefined, true);
}

import { NodeSetupError } from '../engine/tool-host/confinement/node-local.js';
import { inProcessNodeTestCommand } from '../chat/command-classifier.js';
import {
  createNodeSetup,
  nodeSetupFailure,
  type NodeChoice,
  type NodeDownload,
  type NodeScan,
  type NodeSetup,
} from '../engine/tool-host/confinement/node-setup.js';
import {
  supportsNodeTestMajor,
  unavailableDetail,
  type ConfinementAvailability,
  type ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { flowLine } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { displayWidth } from '../render/tui/viewport.js';
import {
  wrapRows,
  type PopupContent,
  type PopupListRow,
  type PopupOrigin,
  type ReportEmphasis,
} from './frame-model.js';
import type { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import type { PopupContext } from './popup-host.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { exactReviewPath, reviewedPath, SETTINGS_REPORT_WIDTH } from './settings-path.js';

const CHOOSE = 0;
const REVIEW = 1;
const RESULT = 2;
const FILE = 3;
const RETRY: PopupListRow = { id: 'retry', label: 'Check again', enterVerb: 'check' };
const BACK: PopupListRow = { id: 'back', label: 'Back', enterVerb: 'return' };
const DOWNLOADED = 'Downloaded · No project change';
const NEW_CHECK = 'Open Node for confined tests again to check the current setting.';
const ACCESS = 'Review Current project confinement in /settings safeguards.';
const CANNOT_VERIFY = 'Couldn’t verify readiness. Check /doctor.';
const report = (lines: readonly string[], page = true): PopupContent => ({
  kind: 'report',
  lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
  emphasis: new Map<number, ReportEmphasis>([[0, 'heading']]),
  ...(page ? { page: true } : {}),
});

interface NodeSetupInput {
  readonly parent: PopupContext;
  readonly origin: PopupOrigin;
  readonly confinement: ConfinementAvailability;
  readonly owner:
    | (PopupWorkOwner & Partial<Pick<InvocationWorkOwner, 'signal' | 'work' | 'assertAdmitting'>>)
    | undefined;
  readonly assertAdmitting?: () => void;
  readonly onReturn: () => void;
  readonly setup?: NodeSetup;
}

type Change =
  | { readonly kind: 'download'; readonly offer: NodeDownload }
  | { readonly kind: 'use' | 'remove'; readonly choice: NodeChoice };

function reason(issue: NodeScan['issue']): string {
  switch (issue?.kind) {
    case 'file':
      return 'The selected file is missing or can’t be used.';
    case 'selection':
      return 'Review the private copy for this project first.';
    case 'withdrawn':
      return 'This Node release was withdrawn. Choose another copy.';
    case 'architecture':
      return 'This Node build doesn’t match the processor type used by Relavium.';
    case 'signature':
      return 'This copy didn’t pass the official Node.js signature check.';
    case 'version':
      return issue.version ? `Node ${issue.version} doesn’t match.` : 'Version mismatch.';
    case 'unknown':
      return 'Couldn’t finish checking Node.';
    case undefined:
      return '';
  }
}

// Ordinary single spaces in the fixed install directory are unambiguous when
// rendered on their own line. Leave the operator-controlled parts fully escaped.
const INSTALL_SEGMENT = 'Application Support/Relavium/Test Runtimes/';
const encodedSegment = reviewedPath(INSTALL_SEGMENT);

function runtimeLines(label: string) {
  const at = label.lastIndexOf('/' + encodedSegment);
  if (at < 0) return [label];
  return [label.slice(0, at + 1), INSTALL_SEGMENT, label.slice(at + 1 + encodedSegment.length)];
}

function shortPath(path: string, width = SETTINGS_REPORT_WIDTH): string {
  const safe = reviewedPath(path).replace(encodedSegment, INSTALL_SEGMENT);
  if (displayWidth(safe) <= width) return safe;
  const tail = Array.from(safe).slice(-14).join('');
  return clipLine(safe, width - displayWidth(tail)) + tail;
}

function architecture(offer: NodeDownload): string {
  if (offer.architecture === 'arm64') return 'Apple silicon (arm64)';
  if (offer.architecture === 'x64') return 'Intel (x64)';
  return offer.architecture;
}

function setupRows(scan: NodeScan, retryFirst: boolean, current: boolean): PopupListRow[] {
  const rows: PopupListRow[] = [];
  if (retryFirst)
    rows.push(
      scan.more ? { ...RETRY, label: 'Continue checking this Mac', enterVerb: 'continue' } : RETRY,
    );
  for (const [index, item] of scan.choices.entries()) {
    rows.push({
      id: 'choice-' + String(index),
      label: `Node ${item.version} · ${flowLine(item.source)}`,
      status: 'completed',
      detail: item.current ? 'Current' : 'Verified',
      effect: shortPath(item.path),
      enterVerb: item.current ? 'check status' : 'review',
    });
  }
  const offer = scan.download;
  if (offer && !retryFirst && scan.choices.length === 0)
    rows.push({
      id: 'download',
      label: 'Review download',
      detail: 'nodejs.org · ' + architecture(offer),
      enterVerb: 'review',
    });
  rows.push({
    id: 'file',
    label: current ? 'Change · Choose an existing file' : 'Choose an existing file',
    detail: 'Offline',
    enterVerb: 'choose',
  });
  if (!retryFirst) rows.push(RETRY);
  if (scan.removable)
    rows.push({
      id: 'remove',
      label: 'Remove downloaded copy',
      detail: 'Node ' + scan.removable.version + (scan.removable.withdrawn ? ' · Withdrawn' : ''),
      enterVerb: 'review',
    });
  rows.push(BACK);
  return rows;
}
function choices(scan: NodeScan, message?: string): PopupContent {
  const current = scan.choices.some((item) => item.current);
  const retryFirst =
    scan.gitIssue !== undefined || scan.incomplete || scan.issue?.kind === 'unknown';
  const rows = setupRows(scan, retryFirst, current);
  const offer = scan.download;
  const scanHeading = () => {
    if (scan.gitIssue) return 'Download unavailable · Git isolation';
    if (retryFirst) return 'Check incomplete · ' + flowLine(scan.incompleteSource ?? 'Check again');
    if (current) return 'Current Node verified';
    if (scan.choices.length === 0) return 'No verified copy found in the locations checked.';
    return 'Choose a verified copy';
  };
  const heading = scanHeading();
  const lead = [
    message,
    scan.gitIssue,
    'Current · ' + (scan.currentSource ? flowLine(scan.currentSource) : shortPath(scan.current)),
    current ? undefined : reason(scan.issue),
    current ? undefined : 'Required here · Node ' + scan.versions.join(' or '),
    !retryFirst && scan.choices.length === 0 && !offer ? scan.unavailable : undefined,
  ]
    .filter(Boolean)
    .join('  ');
  return {
    kind: 'list',
    heading:
      current && !retryFirst
        ? { status: 'completed', statusWord: 'verified', text: heading }
        : { status: 'warning', statusWord: 'warning', text: heading },
    lead,
    rows,
  };
}

function majorOf(choice: NodeChoice) {
  const major = choice.version.split('.')[0];
  return major === '22' || major === '24' ? major : undefined;
}

function downloadSize(offer: NodeDownload): string {
  return offer.bytes.toLocaleString('en-US') + ' bytes';
}

function disclosure(scan: NodeScan, change: Change): readonly string[] | undefined {
  if (change.kind === 'download') {
    const { offer } = change;
    const destination = exactReviewPath(offer.path);
    if (!destination) return undefined;
    const at = offer.url.lastIndexOf('/') + 1;
    return [
      'Keep a private copy for isolated tests?',
      `Node ${offer.version} · ${architecture(offer)}`,
      offer.url.slice(0, at),
      offer.url.slice(at),
      `Download  ${(offer.bytes / 1_000_000).toFixed(1)} MB (${downloadSize(offer)})`,
      `On disk   Up to ${Math.ceil(offer.diskBytes / 1_000_000)} MB (${offer.diskBytes.toLocaleString('en-US')} bytes)`,
      'Save to',
      ...runtimeLines(destination),
      'nodejs.org sees the request and your IP address. No chat or project content is sent.',
      'The copy stays here even if you skip project setup. System Node, Homebrew and your shell stay unchanged.',
    ];
  }
  const { choice } = change;
  const path = exactReviewPath(choice.path);
  if (!path) return undefined;
  if (change.kind === 'remove')
    return [
      `Remove the private Node ${choice.version} copy?`,
      ...runtimeLines(path),
      'This copy will no longer be available to any project. Removal requires a fresh check that it is unused.',
      'Project settings and other Node installations stay unchanged.',
    ];
  const project = exactReviewPath(scan.project);
  const major = majorOf(choice);
  if (!project || !major) return undefined;
  return [
    `Verified Node ${choice.version} · ${flowLine(choice.source)}`,
    'Use this copy for isolated tests across this project’s chats?',
    'Project',
    project,
    'Node',
    ...runtimeLines(path),
    inProcessNodeTestCommand(major),
    'Tests share one process. Pending tests or writes using the previous choice may stop.',
    'Future launches keep this path. Your shell and project access stay unchanged.',
    scan.granted
      ? 'Go back for other options.'
      : 'Project access is off. Review access separately.',
  ];
}

function confirmation(scan: NodeScan, change: Change): PopupContent {
  if (change.kind === 'download') {
    const { offer } = change;
    return report(
      [
        `Download Node ${offer.version} from nodejs.org?`,
        `${downloadSize(offer)} · ${architecture(offer)} · Private copy`,
        'You’ll choose whether to use it after verification.',
      ],
      false,
    );
  }
  const { choice } = change;
  return report(
    change.kind === 'remove'
      ? [`Remove the downloaded Node ${choice.version} copy?`, shortPath(choice.path)]
      : [
          `Use Node ${choice.version} for this project? · ${flowLine(choice.source)}`,
          'Project  ' + shortPath(scan.project, 49),
          'Node     ' + shortPath(choice.path, 49),
        ],
    false,
  );
}

function readiness(state: ConfinementState | undefined, choice: NodeChoice, home: boolean): string {
  if (!state) return CANNOT_VERIFY;
  if (state.kind === 'off')
    return home
      ? 'Confinement is off. Review your operator preferences before starting a new chat.'
      : 'Confinement is off in this chat. Review your preferences and start a new chat.';
  if (state.kind === 'unavailable') {
    switch (state.reason) {
      case 'current-project-grant-required':
      case 'current-project-grant-changed':
        return ACCESS;
      case 'node-test-opt-in':
        return 'Review Confinement for Node tests in /settings safeguards and start a new chat.';
      case 'node-launch-unverified':
      case 'current-project-runtime-required':
        return (reason(state.nodeIssue) || 'Couldn’t verify Node.') + ' ' + NEW_CHECK;
      default:
        return unavailableDetail(state) + '. See /doctor.';
    }
  }
  const major = majorOf(choice);
  if (state.currentProject !== true || !major || !supportsNodeTestMajor(state, major))
    return CANNOT_VERIFY;
  const scope = home ? 'in new chats' : 'in this chat';
  return `Ready for eligible Auto tests ${scope}. Project files are checked when the test starts.`;
}

/** A child owns every local check, review and consent. The invoking popup keeps its focus. */
export function openNodeSetup(input: NodeSetupInput): void {
  const { parent, origin, confinement, owner } = input;
  if (!confinement.currentProject || !confinement.nodeSetup?.profile()) {
    parent.notify('Node setup is unavailable for this Mac or checkout. See /doctor.');
    return;
  }
  const setup: NodeSetup =
    input.setup ??
    createNodeSetup(confinement, {
      work: owner?.work,
      assertAdmitting: input.assertAdmitting ?? owner?.assertAdmitting,
    });
  let work: AbortController | undefined;
  let scan: NodeScan | undefined;
  let review: Change | undefined;
  let armed = false;
  let downloaded: NodeChoice | undefined;
  let downloading = false;

  function stop(): void {
    work?.abort();
    work = undefined;
  }

  function run(
    context: PopupContext,
    step: number,
    what: string,
    operation: (signal: AbortSignal) => Promise<void>,
    fail: (message: string) => void,
    cancelled?: (error?: unknown) => void,
  ): void {
    stop();
    work = new AbortController();
    const signal = AbortSignal.any([
      context.signal,
      work.signal,
      ...(owner?.signal ? [owner.signal] : []),
    ]);
    context.setContent(step, { kind: 'loading', what }, [], false);
    context.goToStep(step);
    const failed = (error: unknown) => {
      if (!signal.aborted) fail(nodeSetupFailure(error));
      else if (!context.signal.aborted && !owner?.signal?.aborted) cancelled?.(error);
    };
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (signal.aborted) return failed(signal.reason);
        try {
          await operation(signal);
        } catch (error) {
          failed(error);
          return;
        }
        if (signal.aborted) failed(signal.reason);
      },
      failed,
    );
  }

  function showList(context: PopupContext, message?: string): void {
    review = undefined;
    armed = false;
    context.setContent(
      CHOOSE,
      scan ? choices(scan, message) : { kind: 'list', lead: message, rows: [RETRY, BACK] },
      [],
      'open',
    );
    context.goToStep(CHOOSE);
  }

  function showReview(context: PopupContext, change: Change): void {
    if (!scan) return;
    const lines = disclosure(scan, change);
    if (!lines) {
      showList(context, 'Couldn’t display the full choice safely. Choose another file.');
      return;
    }
    review = change;
    armed = false;
    const fresh = change.kind === 'use' && change.choice === downloaded;
    context.setContent(REVIEW, report(fresh ? [DOWNLOADED, ...lines] : lines), [], 'continue');
    context.goToStep(REVIEW);
  }

  function find(context: PopupContext, message?: string): void {
    scan = undefined;
    downloaded = undefined;
    review = undefined;
    run(
      context,
      CHOOSE,
      'Checking this Mac',
      async (signal) => {
        const result = await setup.scan(signal);
        if (signal.aborted) return;
        scan = result;
        showList(context, message);
        const [only] = result.choices;
        if (
          !message &&
          !result.incomplete &&
          result.issue?.kind !== 'unknown' &&
          result.choices.length === 1 &&
          only &&
          !only.current
        )
          showReview(context, { kind: 'use', choice: only });
      },
      (failure) => showList(context, message ? message + ' ' + failure : failure),
    );
  }

  function file(context: PopupContext, value = '', message?: string): void {
    context.setContent(
      FILE,
      report([
        'Enter the full path to a local Node file outside this project.',
        'Enter completes a unique match or checks the selected file.',
        ...(scan ? ['Required here · Node ' + scan.versions.join(' or ')] : []),
        ...(message ? [message] : []),
      ]),
      [],
      'check',
      { value, append: true },
    );
    context.goToStep(FILE);
  }

  function check(context: PopupContext, path: string): void {
    if ((!path.startsWith('/') && !path.startsWith('~/')) || /[\p{Cc}\p{Cf}]/u.test(path)) {
      context.notify('Start the path with / or ~/ and omit control characters.');
      return;
    }
    run(
      context,
      REVIEW,
      'Checking local file',
      async (signal) => {
        if (!path.endsWith('/node')) {
          const match = await setup.complete(path, signal);
          if (signal.aborted) return;
          if (match && match !== path) {
            file(context, match, 'Check the completed path before continuing.');
            return;
          }
        }
        const choice = await setup.check(path, signal);
        if (signal.aborted) return;
        select(context, choice);
      },
      (message) => file(context, path, message),
    );
  }

  function acquire(context: PopupContext, offer: NodeDownload): void {
    downloading = true;
    run(
      context,
      REVIEW,
      'Preparing download',
      async (signal) => {
        const choice = await setup.acquire(
          offer,
          signal,
          (what) => {
            if (!signal.aborted && downloading)
              context.setContent(REVIEW, { kind: 'loading', what }, [], false);
          },
          () => {
            if (signal.aborted) return;
            downloading = false;
            context.setContent(
              RESULT,
              { kind: 'loading', what: 'Downloaded · Checking the saved copy' },
              [],
              false,
            );
            context.goToStep(RESULT);
          },
        );
        if (signal.aborted || !scan) return;
        downloading = false;
        downloaded = choice;
        scan = { ...scan, choices: [choice], removable: choice };
        showList(context, DOWNLOADED);
        showReview(context, { kind: 'use', choice });
      },
      (message) => {
        downloading = false;
        find(context, message);
      },
      (error) => {
        if (context.stepIndex() !== CHOOSE) return;
        if (error instanceof NodeSetupError && error.reason === 'cleanup') {
          scan = undefined;
          showList(context, nodeSetupFailure(error));
        } else find(context, 'Download stopped. Check for a retained copy before retrying.');
      },
    );
  }

  function finish(context: PopupContext, lines: readonly string[]): void {
    context.setContent(RESULT, report(lines), [], 'done');
    context.goToStep(RESULT);
  }

  // A refresh fault cannot undo an already confirmed write. Establish the
  // effective project twice so a concurrent edit cannot inherit readiness.
  async function recheck(choice?: NodeChoice): Promise<string> {
    try {
      const before = confinement.currentProject?.status();
      const state = await confinement.refresh?.();
      if (!choice) return 'Project settings are unchanged.';
      const after = confinement.currentProject?.status();
      if (!before || before.kind === 'unavailable' || !after || after.kind === 'unavailable')
        return CANNOT_VERIFY;
      if (
        before.identity !== after.identity ||
        before.revision !== after.revision ||
        before.runtime !== after.runtime ||
        before.kind !== after.kind ||
        after.replaced ||
        (after.runtime !== choice.path && !(choice.current && after.runtime === undefined))
      )
        return 'Project choice changed. ' + NEW_CHECK;
      return after.kind === 'granted' ? readiness(state, choice, origin === 'home') : ACCESS;
    } catch {
      return CANNOT_VERIFY;
    }
  }

  function publish(context: PopupContext, change: Exclude<Change, { kind: 'download' }>): void {
    const { choice } = change;
    const removing = change.kind === 'remove';
    const choiceAction = () => {
      if (removing) return 'Removing downloaded copy';
      if (choice.current) return 'Checking readiness';
      return 'Saving choice';
    };
    const what = choiceAction();
    const choiceFailure = () => {
      if (removing) return 'Couldn’t confirm removal.';
      if (choice.current) return CANNOT_VERIFY;
      return 'Not saved.';
    };
    run(
      context,
      choice.current ? REVIEW : RESULT,
      what,
      async (signal) => {
        if (removing) {
          await setup.remove(choice, signal);
          finish(context, ['Downloaded copy removed.', await recheck()]);
          return;
        }
        const outcome = await setup.save(choice, signal);
        if (signal.aborted) return;
        const detail = await recheck(choice);
        if (signal.aborted) return;
        if (outcome === 'uncertain') {
          finish(context, ['Couldn’t confirm the project setting.', NEW_CHECK]);
          return;
        }
        const saved = outcome === 'saved' ? 'Saved' : 'Unchanged';
        finish(context, [
          `${saved} · Node ${choice.version} · ${flowLine(choice.source)}`,
          detail,
          ...runtimeLines(reviewedPath(choice.path)),
        ]);
      },
      (message) => finish(context, [choiceFailure(), message, NEW_CHECK]),
    );
  }

  function select(context: PopupContext, choice: NodeChoice): void {
    if (choice.current) publish(context, { kind: 'use', choice });
    else showReview(context, { kind: 'use', choice });
  }

  function choose(context: PopupContext, id: string | undefined): void {
    if (id === 'back') context.close();
    else if (id === 'retry') find(context);
    else if (scan) {
      if (id === 'file') file(context);
      else if (id === 'download' && scan.download)
        showReview(context, { kind: 'download', offer: scan.download });
      else if (id === 'remove' && scan.removable)
        showReview(context, { kind: 'remove', choice: scan.removable });
      else {
        const choice = scan.choices.find((_, index) => id === 'choice-' + String(index));
        if (choice) select(context, choice);
      }
    }
  }

  const opened = parent.openChild(
    {
      id: 'node-setup',
      title: 'Node for confined tests',
      origin,
      rail: 'path',
      steps: [
        { name: 'Choose', content: { kind: 'loading', what: 'Checking this Mac' } },
        {
          name: 'Review',
          back: CHOOSE,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          deliberateEnter: true,
          chord: { verb: 'confirm', disarmOnResize: true },
        },
        {
          name: 'Result',
          back: REVIEW,
          final: true,
          waitForResult: true,
          exitVerb: 'done',
          content: report([]),
        },
        {
          name: 'Existing file',
          back: CHOOSE,
          content: report([]),
          textEntry: true,
          filter: true,
          deliberateEnter: true,
          exactPaste: true,
          entryLabel: 'Path',
          entryDisplay: reviewedPath,
        },
      ],
    },
    {
      enter: (context, row, entry) => {
        const step = context.stepIndex();
        if (step === CHOOSE) choose(context, row?.id);
        else if (step === FILE && entry !== undefined) check(context, entry);
        else if (step === REVIEW && scan && review) {
          if (!context.reportRead()) {
            context.notify('Read all pages before confirming.');
            return;
          }
          context.setContent(REVIEW, confirmation(scan, review), [], false);
          armed = context.armReviewedChord();
          if (!armed) showReview(context, review);
        }
      },
      chord: (context) => {
        if (context.stepIndex() !== REVIEW || !armed || !review) return;
        const change = review;
        armed = false;
        review = undefined;
        if (change.kind === 'download') acquire(context, change.offer);
        else publish(context, change);
      },
      stepChanged: (context, from) => {
        stop();
        if (from === REVIEW && armed && review) {
          showReview(context, review);
          return;
        }
        review = undefined;
        if (downloading) {
          downloading = false;
          context.setContent(
            CHOOSE,
            { kind: 'loading', what: 'Stopping download and checking private files' },
            [],
            false,
          );
        }
      },
      chordRefused: (context) => context.notify('No confirmation. Review the details again.'),
      closed: () => {
        stop();
        if (!parent.signal.aborted && parent.stepIndex() !== undefined) input.onReturn();
      },
    },
  );
  if (opened.opened) find(opened.context);
}

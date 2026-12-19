import { incident } from '../diagnostics/source.js';
import { byCodeUnit } from '@relavium/shared';
import {
  instructionDisplayPath,
  instructionDisplayText,
} from '../render/tui/instruction-consent-card.js';
import { listSkillFiles } from '../skills/files.js';
import {
  SkillImportError,
  type SkillImportCandidate,
  type SkillImportOutcome,
  type SkillImportReview,
} from '../skills/import-candidates.js';
import type { SkillsInventory } from '../skills/inventory.js';
import {
  contextApprovalSpec,
  withdrawInstructionLine,
  withdrawalNotice,
  withdrawalRefused,
} from './context-popup.js';
import { copyReport } from './popup-copy.js';
import type { PopupListRow, PopupRowControl } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { wrapPopupText } from './popup-text.js';
import { macrotask, popupFailure, startPopupWork } from './popup-work.js';
import type { SkillPopupRow, SkillsOpenRequest, SkillWithdrawal } from './skills-port.js';
import { confirmInstructionInPopup } from './instruction-confirmation.js';
import { skillImportReviewLines, type SkillImportRefusal } from './skill-import-review.js';

const LIST = 0;
const DETAIL = 1;
const IMPORT_REVIEW = 2;
const IMPORT_RESULT = 3;
const WITHDRAW = 4;
const BUILTIN_TAB = 2;
const IMPORT_TAB = 3;
const COPY = { key: 'c', verb: 'copy details', short: 'copy' } as const;
const VIEW = { key: 'v', verb: 'details' } as const;
const LOADING = { kind: 'loading', what: 'Reading Skills and rules' } as const;

function words(
  entry: SkillPopupRow,
  active: boolean,
  suppressed: boolean,
  readonly: boolean,
): string {
  if (active) return 'active';
  if (suppressed) return 'stopped';
  switch (entry.status) {
    case 'shadowed':
      return 'shadowed';
    case 'skipped':
      return entry.reason === 'bad_header' ? 'invalid header' : entry.reason.replaceAll('_', ' ');
    case 'not_approved':
      return readonly ? 'available to review' : 'not approved';
    case 'available':
      return 'header' in entry && 'mode' in entry.header
        ? { always: 'always on', scoped: 'on a match', manual: 'on request' }[entry.header.mode]
        : 'ready';
  }
}

function listDetail(entry: SkillPopupRow): string | undefined {
  const facts: string[] = [];
  if ('scope' in entry && entry.scope !== 'builtin') facts.push(entry.scope);
  if ('manifest' in entry) facts.push(instructionDisplayText(entry.header.description));
  if ('file' in entry && entry.header.mode === 'scoped')
    facts.push('Matches ' + entry.header.paths.map(instructionDisplayText).join(', '));
  if (entry.status === 'shadowed')
    facts.push(
      entry.nearer === 'builtin'
        ? 'Uses the built-in skill'
        : 'Uses ' + instructionDisplayPath(entry.nearer),
    );
  if (entry.status === 'skipped' && entry.fault !== undefined)
    facts.push(
      (typeof entry.fault === 'string' ? entry.fault : entry.fault.fault).replaceAll('_', ' '),
    );
  return facts.length === 0 ? undefined : facts.join(' · ');
}

function describe(entry: SkillPopupRow, status: string): string[] {
  const lines = [
    'scope' in entry && entry.scope === 'builtin'
      ? 'Built-in · Relavium'
      : instructionDisplayPath(entry.path),
    status,
  ];
  if (entry.status === 'shadowed')
    lines.push(
      entry.nearer === 'builtin'
        ? 'Nearest source · the built-in skill'
        : 'Nearest source · ' + instructionDisplayPath(entry.nearer),
    );
  if (entry.status === 'skipped' && entry.fault !== undefined) {
    const fault = typeof entry.fault === 'string' ? entry.fault : entry.fault.fault;
    lines.push('Header · ' + fault.replaceAll('_', ' '));
  }
  if ('manifest' in entry) {
    lines.push(instructionDisplayText(entry.header.description));
    if (entry.header.ignoredAllowedTools)
      lines.push('allowed-tools is ignored. It approves no command.');
    for (const file of listSkillFiles(entry))
      lines.push((file.script ? 'Script · ' : 'File · ') + instructionDisplayPath(file.path));
  }
  if ('file' in entry) {
    for (const path of entry.header.paths) lines.push('Matches · ' + instructionDisplayText(path));
  }
  return lines.flatMap((line) => wrapPopupText(line));
}

function importMayHavePublished(outcome: SkillImportOutcome): boolean {
  return outcome.kind !== 'failed';
}

function importRefusalLines({
  candidate,
  reason,
}: Pick<SkillImportRefusal, 'candidate' | 'reason'>): readonly string[] {
  return [
    candidate.name,
    reason,
    `From · ${instructionDisplayPath(candidate.source)}`,
    `Destination · ${instructionDisplayPath(candidate.destination)}`,
    '',
  ];
}

export function openSkillsPopup(request: SkillsOpenRequest): PopupOpenResult {
  const { host, skills, origin, turnInFlight, workOwner } = request;
  const readonly = skills.use === undefined;
  let tab = 0;
  let inventory: SkillsInventory | undefined;
  let visible: readonly SkillPopupRow[] = [];
  let selected: SkillPopupRow | undefined;
  let withdrawal: SkillWithdrawal | undefined;
  let details: readonly string[] = [];
  let working = false;
  let candidates: readonly SkillImportCandidate[] = [];
  let importReadFailed = false;
  let rescanImportsOnReturn = false;
  let selectAll: readonly SkillImportCandidate[] = [];
  const selectedImports = new Map<string, SkillImportCandidate>();
  let pendingImport:
    | {
        readonly ready: readonly SkillImportReview[];
        readonly refused: readonly SkillImportRefusal[];
      }
    | undefined;
  let refreshNotice: string | undefined;
  let copyAbort: AbortController | undefined;
  let disposed = false;
  const imports = skills.imports;

  const status = (entry: SkillPopupRow) =>
    words(
      entry,
      skills.isActive?.(entry) === true,
      skills.isSuppressed?.(entry) === true,
      readonly,
    );

  function skillAction(entry: SkillPopupRow): 'use' | 'review and use' | undefined {
    if (readonly || !('name' in entry) || skills.isActive?.(entry) === true) return;
    if (entry.status === 'available') return 'use';
    if (entry.status === 'not_approved' && skills.approve !== undefined) return 'review and use';
    return undefined;
  }

  function controls(entry: SkillPopupRow, detail: boolean): PopupRowControl[] {
    const keys: PopupRowControl[] = detail ? [COPY] : [];
    if (readonly) return keys;
    if (!detail && skillAction(entry) !== undefined) keys.push(VIEW);
    if (detail && withdrawal) keys.push({ key: 't', verb: 'withdraw approval', short: 'withdraw' });
    if (skills.isActive?.(entry) === true)
      keys.push({ key: 'd', verb: 'stop using', short: 'stop' });
    else if (entry.status === 'available' && !('file' in entry && entry.header.mode === 'always'))
      keys.push({ key: 'u', verb: 'use now', short: 'use' });
    if (
      skills.approve !== undefined &&
      (entry.status === 'not_approved' ||
        (entry.status === 'available' && 'scope' in entry && entry.scope === 'global'))
    )
      keys.push({ key: 'a', verb: 'approve' });
    return keys;
  }

  function render(context: PopupContext): void {
    if ((tab === IMPORT_TAB || tab === BUILTIN_TAB) && inventory === undefined) tab = 0;
    visible =
      tab === 0
        ? (inventory?.skills ?? [])
        : tab === 1
          ? (inventory?.rules ?? [])
          : tab === BUILTIN_TAB
            ? (inventory?.builtins ?? [])
            : [];
    const rows: PopupListRow[] = visible.map((entry, index) => ({
      id: String(index),
      label: 'name' in entry ? entry.name : instructionDisplayPath(entry.path),
      detail: listDetail(entry),
      tag: status(entry),
      controls: controls(entry, false),
      enterVerb: skillAction(entry) ?? 'details',
    }));
    if (rows.length === 0)
      rows.push({
        id: 'empty',
        label:
          inventory === undefined
            ? 'Skills are unavailable for this folder.'
            : tab === 0
              ? 'No skills found. Add a folder with SKILL.md under .agents/skills.'
              : 'No rules found. Add a Markdown file under .relavium/rules.',
        section: true,
        enabled: false,
      });
    const lead = readonly ? 'Start a chat to use a skill.' : undefined;
    const limited = inventory?.skillsLimited === true || inventory?.rulesLimited === true;
    const labels = [
      `Skills ${inventory?.skills.length ?? 0}`,
      `Rules ${inventory?.rules.length ?? 0}`,
      `Built-in ${inventory?.builtins.length ?? 0}`,
      ...(imports === undefined || inventory === undefined ? [] : ['Import']),
    ];
    if (tab === IMPORT_TAB) {
      renderImportList(context, labels);
      return;
    }
    context.setContent(
      LIST,
      {
        kind: 'list',
        rows,
        tabs: {
          labels,
          selected: tab,
        },
        lead: limited ? [lead, 'Scan limit reached.'].filter(Boolean).join(' ') : lead,
      },
      [],
      visible.length > 0 ? 'details' : false,
    );
  }

  function renderImportList(context: PopupContext, labels: readonly string[]): void {
    const count = selectedImports.size;
    const markedAll = selectAll.every((candidate) => selectedImports.has(candidate.name));
    const rows: PopupListRow[] = candidates.map((candidate) => {
      const marked = selectedImports.get(candidate.name) === candidate;
      return {
        id: candidate.source,
        label: candidate.name,
        detail: instructionDisplayPath(candidate.source),
        ...(marked ? { status: 'completed', statusWord: 'selected' } : {}),
        controls: [
          { key: 'x', verb: marked ? 'unselect' : 'select' },
          ...(selectAll.length === 0
            ? []
            : [{ key: 'a', verb: markedAll ? 'clear selection' : 'select all' }]),
        ],
      };
    });
    const hasCandidates = rows.length > 0;
    const lead = hasCandidates
      ? `${count} selected. ${selectAll.length < rows.length ? 'Select a source for each repeated name.' : 'Choose skills to copy into .agents/skills.'}`
      : undefined;
    if (!hasCandidates)
      rows.push({
        id: 'empty-imports',
        label: importReadFailed
          ? 'Could not read imports. Switch tabs to retry.'
          : 'No skills to import.',
        section: true,
        enabled: false,
      });
    context.setContent(
      LIST,
      { kind: 'list', lead, rows, tabs: { labels, selected: tab } },
      [],
      !hasCandidates ? false : count === 0 ? 'review copy' : 'review selection',
    );
  }

  async function readImportList(context: PopupContext): Promise<void> {
    if (imports === undefined) return;
    let found: readonly SkillImportCandidate[];
    try {
      found = await imports.read();
      importReadFailed = false;
    } catch (cause) {
      if (context.signal.aborted) return;
      popupFailure(cause);
      workOwner?.failure(cause);
      candidates = [];
      selectAll = [];
      importReadFailed = true;
      render(context);
      return;
    }
    if (context.signal.aborted) return;
    candidates = [...found].sort(
      (left, right) => byCodeUnit(left.name, right.name) || byCodeUnit(left.source, right.source),
    );
    const counts = new Map<string, number>();
    for (const { name } of candidates) counts.set(name, (counts.get(name) ?? 0) + 1);
    selectAll = candidates.filter(({ name }) => counts.get(name) === 1);
    for (const [name, previous] of selectedImports) {
      const current = candidates.find(({ source }) => source === previous.source);
      if (current === undefined) selectedImports.delete(name);
      else selectedImports.set(name, current);
    }
    render(context);
  }

  function markImports(context: PopupContext, key: string, row: PopupListRow | undefined): void {
    if (key === 'a') {
      if (selectAll.every((candidate) => selectedImports.has(candidate.name)))
        selectedImports.clear();
      else for (const candidate of selectAll) selectedImports.set(candidate.name, candidate);
    } else if (key === 'x') {
      const candidate = candidates.find(({ source }) => source === row?.id);
      if (candidate === undefined) return;
      if (selectedImports.get(candidate.name) === candidate) selectedImports.delete(candidate.name);
      else selectedImports.set(candidate.name, candidate);
    }
    render(context);
  }

  function work(context: PopupContext, operation: () => void | Promise<void>): void {
    if (working || context.signal.aborted) return;
    working = true;
    startPopupWork(
      workOwner,
      async () => {
        try {
          await macrotask();
          if (!context.signal.aborted) await operation();
        } finally {
          try {
            if (rescanImportsOnReturn && !context.signal.aborted && context.stepIndex() === LIST)
              await readImportList(context);
          } finally {
            rescanImportsOnReturn = false;
            working = false;
          }
        }
      },
      (cause) => {
        if (!context.signal.aborted) popupFailure(cause);
        working = false;
        context.notify('Skills could not finish this action.');
        if (context.stepIndex() !== LIST) context.goToStep(LIST);
        render(context);
      },
    );
  }

  function showDetails(context: PopupContext, entry: SkillPopupRow): void {
    selected = entry;
    context.setContent(DETAIL, LOADING, [], false);
    context.goToStep(DETAIL);
    work(context, () => {
      withdrawal = readonly ? undefined : skills.withdrawalFor?.(entry);
      const actions = controls(entry, true);
      details = [
        ...(withdrawal ? ['Withdrawal affects future use.'] : []),
        ...(actions.some((action) => action.key === 'd')
          ? ['Stopping use in this chat keeps saved approvals.']
          : []),
        ...describe(entry, status(entry)),
        ...(readonly && !('builtin' in entry) ? ['Manage approvals in a chat with /context.'] : []),
      ];
      context.setContent(DETAIL, { kind: 'report', page: true, lines: details }, actions, false);
    });
  }

  async function approve(context: PopupContext, path: string) {
    return skills.approve?.(
      path,
      confirmInstructionInPopup(context, turnInFlight, (consent) =>
        contextApprovalSpec(consent, origin, true),
      ),
      context.signal,
    );
  }

  function useInChat(context: PopupContext, entry: SkillPopupRow, review: boolean): void {
    if (turnInFlight()) return;
    work(context, async () => {
      if (turnInFlight()) return;
      let reviewed = entry;
      if (review) {
        const result = await approve(context, entry.path);
        if (context.signal.aborted) return;
        inventory = await skills.read();
        render(context);
        if (result?.saved !== true) {
          if (result !== undefined) context.notify(result.text);
          return;
        }
        const current = inventory?.skills.find((candidate) => candidate.path === entry.path);
        if (current?.status !== 'available') return;
        reviewed = current;
      }
      if (context.signal.aborted || turnInFlight()) return;
      const used = skills.use?.(reviewed);
      if (used?.used === true) context.close(used.text);
      else if (used !== undefined) context.notify(used.text);
    });
  }

  function importReview(context: PopupContext, chosen: readonly SkillImportCandidate[]): void {
    if (imports === undefined || turnInFlight()) return;
    context.setContent(
      IMPORT_REVIEW,
      { kind: 'loading', what: 'Checking selected skills' },
      [],
      false,
    );
    context.goToStep(IMPORT_REVIEW);
    work(context, async () => {
      const ready: SkillImportReview[] = [];
      const refused: SkillImportRefusal[] = [];
      for (const candidate of chosen) {
        if (context.signal.aborted || context.stepIndex() !== IMPORT_REVIEW || turnInFlight())
          return;
        try {
          ready.push(await imports.review(candidate, context.signal));
        } catch (cause) {
          refused.push({
            candidate,
            reason:
              cause instanceof SkillImportError
                ? cause.conflictPath === undefined
                  ? cause.message
                  : `${instructionDisplayPath(cause.conflictPath.join('/'))} · ${cause.message}`
                : 'Could not review this skill.',
            conflict: cause instanceof SkillImportError && cause.destinationOccupied,
          });
        }
        await macrotask();
      }
      if (context.signal.aborted || context.stepIndex() !== IMPORT_REVIEW || turnInFlight()) return;
      pendingImport = ready.length === 0 ? undefined : { ready, refused };
      context.setContent(
        IMPORT_REVIEW,
        { kind: 'report', page: true, lines: skillImportReviewLines(ready, refused, inventory) },
        [],
        ready.length > 0 ? 'continue' : false,
      );
    });
  }

  function showImportResult(
    context: PopupContext,
    outcomes: readonly SkillImportOutcome[],
    refused: readonly SkillImportRefusal[],
    notAttempted: number,
  ): void {
    const copied = outcomes.filter((outcome) => outcome.kind === 'copied');
    const failed = outcomes.filter((outcome) => outcome.kind !== 'copied');
    const summary =
      `${copied.length} copied · ${refused.length} skipped · ${failed.length} need attention` +
      (notAttempted > 0 ? ` · ${notAttempted} stopped` : '');
    refreshNotice = outcomes.some(importMayHavePublished) ? summary : undefined;
    const lines = [
      summary,
      ...copied.map(({ candidate }) => `Copied · ${instructionDisplayPath(candidate.destination)}`),
      ...(refused.length === 0
        ? []
        : ['', 'Skipped in review', ...refused.flatMap(importRefusalLines)]),
      ...(failed.length === 0 ? [] : ['', 'Need attention', ...failed.flatMap(importRefusalLines)]),
    ];
    context.setContent(
      IMPORT_RESULT,
      { kind: 'report', page: true, lines: lines.flatMap((line) => wrapPopupText(line)) },
      [],
      'back to imports',
    );
    context.goToStep(IMPORT_RESULT);
  }

  function finishImport(context: PopupContext): void {
    const notice = refreshNotice;
    refreshNotice = undefined;
    context.goToStep(LIST);
    working = true;
    startPopupWork(
      workOwner,
      async () => {
        try {
          await macrotask();
          if (disposed) return;
          if (!context.signal.aborted) await readImportList(context);
          if (notice === undefined) return;
          await imports?.refresh?.(() => context.close(notice));
          if (context.signal.aborted) return;
          inventory = await skills.read();
          if (!context.signal.aborted) render(context);
        } finally {
          working = false;
        }
      },
      () => {
        working = false;
        context.notify(
          notice === undefined
            ? 'Imports could not refresh. Switch tabs to retry.'
            : `${notice}. Reopen Skills to refresh the catalog.`,
        );
      },
    );
  }

  function refreshClosedImport(): void {
    refreshNotice = undefined;
    const refresh = imports?.refresh;
    if (refresh === undefined || disposed) return;
    startPopupWork(
      workOwner,
      async () => {
        await macrotask();
        if (!disposed) await refresh(() => {});
      },
      () => {},
    );
  }

  function copySkills(context: PopupContext): void {
    const plan = pendingImport;
    pendingImport = undefined;
    if (imports === undefined || plan === undefined || turnInFlight() || working) return;
    const abort = new AbortController();
    copyAbort = abort;
    const signal = AbortSignal.any([context.signal, abort.signal]);
    context.setContent(
      IMPORT_REVIEW,
      { kind: 'loading', what: `Copying ${plan.ready.length} selected skills` },
      [],
      false,
    );
    work(context, async () => {
      try {
        if (turnInFlight()) {
          context.goToStep(LIST);
          return;
        }
        const outcomes = await imports.publish(plan.ready, signal);
        for (const outcome of outcomes) {
          if (outcome.kind === 'unconfirmed') incident('write_uncertain');
          else if (outcome.kind === 'failed' && !signal.aborted) incident('access_failed');
        }
        if (context.signal.aborted) {
          if (outcomes.some(importMayHavePublished)) refreshClosedImport();
          return;
        }
        if (abort.signal.aborted && outcomes.length === 0) {
          context.notify('Copy cancelled.');
          return;
        }
        selectedImports.clear();
        showImportResult(context, outcomes, plan.refused, plan.ready.length - outcomes.length);
      } finally {
        copyAbort = undefined;
      }
    });
  }

  const opened = host.openForUser(
    {
      id: 'skills',
      title: 'Skills',
      origin,
      steps: [
        { name: 'Catalog', content: LOADING },
        {
          name: 'Details',
          content: LOADING,
          legendKeep: ['t', 'd', 'u', 'a'],
          closeGivesWay: true,
        },
        {
          name: 'Review import',
          content: LOADING,
          back: LIST,
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'copy' },
        },
        { name: 'Import results', content: LOADING, back: LIST },
        {
          name: 'Withdraw approval',
          content: LOADING,
          back: DETAIL,
          holds: 'chord',
          chord: { verb: 'withdraw', key: 'enter', armedBy: 't' },
          exitVerb: 'cancel',
        },
      ],
    },
    {
      switchList: (context, direction) => {
        if (working) return;
        const last = imports === undefined || inventory === undefined ? BUILTIN_TAB : IMPORT_TAB;
        tab = Math.max(0, Math.min(last, tab + direction));
        if (tab !== IMPORT_TAB || imports === undefined) render(context);
        else work(context, () => readImportList(context));
      },
      enter: (context, row) => {
        if (working) return;
        if (context.stepIndex() === IMPORT_RESULT) {
          finishImport(context);
          return;
        }
        if (context.stepIndex() === IMPORT_REVIEW) {
          if (pendingImport === undefined) return;
          if (!context.reportRead()) {
            context.notify('Read the full import review before confirming.');
            return;
          }
          const count = pendingImport.ready.length;
          const subject = count === 1 ? '1 skill' : `${count} skills`;
          const skipped = pendingImport.refused.length;
          context.setContent(
            IMPORT_REVIEW,
            {
              kind: 'report',
              lines: [
                `Copy ${subject} into .agents/skills?`,
                ...(skipped > 0 ? [`${skipped} skipped. Originals stay in place.`] : []),
              ],
            },
            [],
            false,
          );
          context.armReviewedChord();
          return;
        }
        if (tab === IMPORT_TAB) {
          const candidate = candidates.find(({ source }) => source === row?.id);
          const chosen = candidates.filter((entry) => selectedImports.get(entry.name) === entry);
          if (chosen.length > 0) importReview(context, chosen);
          else if (candidate !== undefined) importReview(context, [candidate]);
          return;
        }
        const entry = row === undefined ? undefined : visible[Number(row.id)];
        if (entry === undefined) return;
        const action = skillAction(entry);
        if (action === undefined) showDetails(context, entry);
        else useInChat(context, entry, action === 'review and use');
      },
      control: (context, key, row) => {
        if (tab === IMPORT_TAB) {
          if (!working && context.stepIndex() === LIST) markImports(context, key, row);
          return;
        }
        const entry = context.stepIndex() === DETAIL ? selected : visible[Number(row?.id)];
        if (entry === undefined || working) return;
        if (key === VIEW.key) {
          showDetails(context, entry);
          return;
        }
        if (key === 'c') {
          copyReport(context, request, 'Skills', details);
          return;
        }
        if (readonly || turnInFlight()) return;
        if (key === 't' && context.stepIndex() === DETAIL && withdrawal) {
          context.setContent(WITHDRAW, withdrawInstructionLine(withdrawal.source));
          context.goToStep(WITHDRAW);
          return;
        }
        if (key === 'u') {
          useInChat(context, entry, false);
          return;
        }
        work(context, async () => {
          if (turnInFlight()) return;
          let notice: string | undefined;
          if (key === 'd') notice = skills.stop?.(entry);
          if (key === 'a') {
            notice = (await approve(context, entry.path))?.text;
            inventory = await skills.read();
          }
          if (context.signal.aborted) return;
          if (notice !== undefined) context.notify(notice);
          if (context.stepIndex() === DETAIL) context.goToStep(LIST);
          render(context);
        });
      },
      chord: (context) => {
        if (context.stepIndex() !== WITHDRAW) {
          copySkills(context);
          return;
        }
        const offer = withdrawal;
        withdrawal = undefined;
        if (!offer || working || turnInFlight()) {
          context.goToStep(LIST);
          context.notify('Nothing withdrawn. Review the approval again.');
          return;
        }
        const confirmed = offer.withdraw();
        context.goToStep(LIST);
        context.notify(withdrawalNotice(confirmed));
        work(context, async () => {
          inventory = await skills.read();
          if (context.signal.aborted) return;
          render(context);
        });
      },
      chordRefused: (context, reason) => {
        if (context.stepIndex() === DETAIL && withdrawal) context.notify(withdrawalRefused(reason));
      },
      stepChanged: (context, from, to) => {
        if (from === IMPORT_REVIEW) {
          pendingImport = undefined;
          copyAbort?.abort();
          if (to === LIST) {
            if (working) rescanImportsOnReturn = true;
            else work(context, () => readImportList(context));
          }
        }
        if (from === IMPORT_RESULT) finishImport(context);
      },
      closed: (reason) => {
        disposed = reason === 'dispose';
        if (refreshNotice !== undefined) refreshClosedImport();
      },
    },
  );
  if (opened.opened)
    work(opened.context, async () => {
      inventory = await skills.read();
      render(opened.context);
      const invocation = request.invocation;
      if (invocation === undefined || opened.context.signal.aborted || turnInFlight()) return;
      const entry = inventory?.skills.find(({ name }) => name === invocation.name);
      if (entry?.status !== 'not_approved') return;
      const result = await approve(opened.context, entry.path);
      if (opened.context.signal.aborted) return;
      if (result?.saved === true && !turnInFlight()) {
        opened.context.close();
        await request.submitApproved?.(invocation.display ?? `/skills ${invocation.input}`);
      } else if (result !== undefined) opened.context.notify(result.text);
    });
  return opened;
}

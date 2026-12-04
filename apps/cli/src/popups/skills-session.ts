import { relative, sep } from 'node:path';
import {
  instructionDisplayPath,
  instructionDisplayText,
} from '../render/tui/instruction-consent-card.js';
import { listSkillFiles } from '../skills/files.js';
import {
  SkillImportError,
  type SkillImportCandidate,
  type SkillImportPlan,
} from '../skills/import-candidates.js';
import type { SkillsInventory } from '../skills/inventory.js';
import { contextApprovalSpec } from './context-popup.js';
import { copyReport } from './popup-copy.js';
import type { PopupListRow, PopupRowControl } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { wrapPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import type { SkillPopupRow, SkillsOpenRequest } from './skills-port.js';
import { confirmInstructionInPopup } from './instruction-confirmation.js';

const LIST = 0;
const DETAIL = 1;
const IMPORT_REVIEW = 2;
const IMPORT_TAB = 2;
const COPY = { key: 'c', verb: 'copy details' } as const;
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
  if ('scope' in entry) facts.push(entry.scope);
  if ('manifest' in entry) facts.push(instructionDisplayText(entry.header.description));
  if ('file' in entry && entry.header.mode === 'scoped')
    facts.push('Matches ' + entry.header.paths.map(instructionDisplayText).join(', '));
  if (entry.status === 'shadowed') facts.push('Uses ' + instructionDisplayPath(entry.nearer));
  if (entry.status === 'skipped' && entry.fault !== undefined)
    facts.push(
      (typeof entry.fault === 'string' ? entry.fault : entry.fault.fault).replaceAll('_', ' '),
    );
  return facts.length === 0 ? undefined : facts.join(' · ');
}

function describe(entry: SkillPopupRow, status: string): string[] {
  const lines = [instructionDisplayPath(entry.path), status];
  if (entry.status === 'shadowed')
    lines.push('Nearest source · ' + instructionDisplayPath(entry.nearer));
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

function importPrecedence(
  plan: SkillImportPlan,
  inventory: SkillsInventory | undefined,
): readonly string[] {
  const candidate = plan.candidate;
  const current = inventory?.skills.find(
    (entry) => entry.name === candidate.name && entry.status !== 'shadowed',
  );
  if (current === undefined) return [];
  const destination = relative(plan.work.root, candidate.destination).split(sep).join('/');
  const replacesLookup =
    current.scope === 'global' ||
    current.path.split('/').length < destination.split('/').length + 1;
  const source = instructionDisplayPath(current.path);
  return [
    replacesLookup
      ? `This copy will take precedence over ${source}.`
      : `The closer source ${source} keeps precedence in this folder.`,
  ];
}

export function openSkillsPopup(request: SkillsOpenRequest): PopupOpenResult {
  const { host, skills, origin, turnInFlight, workOwner } = request;
  const readonly = skills.use === undefined;
  let tab = 0;
  let inventory: SkillsInventory | undefined;
  let visible: readonly SkillPopupRow[] = [];
  let selected: SkillPopupRow | undefined;
  let details: readonly string[] = [];
  let working = false;
  let candidates: readonly SkillImportCandidate[] = [];
  let pendingImport: SkillImportPlan | undefined;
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
    if (skills.isActive?.(entry) === true) keys.push({ key: 'd', verb: 'stop' });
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
    visible = tab === 0 ? (inventory?.skills ?? []) : (inventory?.rules ?? []);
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
      ...(imports === undefined || inventory === undefined ? [] : ['Import']),
    ];
    if (tab === IMPORT_TAB) {
      context.setContent(
        LIST,
        {
          kind: 'list',
          lead:
            candidates.length === 0
              ? 'No local skill folders found in .claude/skills or .opencode/skills.'
              : 'Choose a project skill to copy into .agents/skills.',
          rows: candidates.map((candidate, index) => ({
            id: String(index),
            label: candidate.name,
            detail: instructionDisplayPath(candidate.source),
          })),
          tabs: { labels, selected: tab },
        },
        [],
        candidates.length === 0 ? false : 'review copy',
      );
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
          working = false;
        }
      },
      () => {
        working = false;
        context.notify('Skills could not finish this action.');
        if (context.stepIndex() === DETAIL) context.goToStep(LIST);
        render(context);
      },
    );
  }

  function showDetails(context: PopupContext, entry: SkillPopupRow): void {
    selected = entry;
    context.setContent(DETAIL, LOADING, [], false);
    context.goToStep(DETAIL);
    work(context, () => {
      details = describe(entry, status(entry));
      context.setContent(
        DETAIL,
        { kind: 'report', page: true, lines: details },
        controls(entry, true),
        false,
      );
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

  function importReview(context: PopupContext, candidate: SkillImportCandidate): void {
    if (imports === undefined || turnInFlight()) return;
    work(context, async () => {
      try {
        const plan = await imports.review(candidate);
        if (context.signal.aborted || turnInFlight()) return;
        pendingImport = plan;
        const lines = [
          'Copy this skill into the project?',
          `From · ${instructionDisplayPath(candidate.source)}`,
          `To · ${instructionDisplayPath(candidate.destination)}`,
          'The original stays in place. Review the installed skill separately before using it.',
          ...importPrecedence(plan, inventory),
          '',
          ...plan.entries.map((entry) => {
            const path = entry.parts.join('/');
            const kind =
              entry.kind === 'directory'
                ? 'Folder'
                : entry.executable || entry.parts[0] === 'scripts'
                  ? 'Script'
                  : 'File';
            return `${kind} · ${instructionDisplayPath(path)}`;
          }),
        ];
        context.setContent(
          IMPORT_REVIEW,
          { kind: 'report', page: true, lines: lines.flatMap((line) => wrapPopupText(line)) },
          [],
          'confirm',
        );
        context.goToStep(IMPORT_REVIEW);
      } catch (cause) {
        if (cause instanceof SkillImportError && cause.code === 'conflict') {
          const lines = [
            cause.message,
            `From · ${instructionDisplayPath(candidate.source)}`,
            `Existing · ${instructionDisplayPath(candidate.destination)}`,
          ];
          context.setContent(
            IMPORT_REVIEW,
            { kind: 'report', page: true, lines: lines.flatMap((line) => wrapPopupText(line)) },
            [],
            false,
          );
          context.goToStep(IMPORT_REVIEW);
          return;
        }
        context.notify(
          cause instanceof SkillImportError ? cause.message : 'Could not review this skill folder.',
        );
      }
    });
  }

  function copySkill(context: PopupContext): void {
    const plan = pendingImport;
    pendingImport = undefined;
    if (imports === undefined || plan === undefined || turnInFlight()) return;
    work(context, async () => {
      if (turnInFlight()) return;
      try {
        await imports.publish(plan, context.signal);
      } catch (cause) {
        if (context.signal.aborted) return;
        context.goToStep(LIST);
        context.notify(
          cause instanceof SkillImportError
            ? cause.message
            : 'Could not copy this skill. Review it again.',
        );
        return;
      }
      if (context.signal.aborted) return;
      const done = `Copied ${plan.candidate.name} to .agents/skills.`;
      try {
        await imports.refresh?.(() => context.close(done));
      } catch {
        if (!context.signal.aborted)
          context.close(`${done} Reopen the chat to refresh the catalog.`);
        return;
      }
      if (context.signal.aborted) return;
      inventory = await skills.read();
      tab = 0;
      render(context);
      context.goToStep(LIST);
      context.notify(done);
    });
  }

  const opened = host.openForUser(
    {
      id: 'skills',
      title: 'Skills',
      origin,
      steps: [
        { name: 'Catalog', content: LOADING },
        { name: 'Details', content: LOADING },
        {
          name: 'Review import',
          content: LOADING,
          back: LIST,
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'copy skill' },
        },
      ],
    },
    {
      switchList: (context, direction) => {
        if (working) return;
        const last = imports === undefined || inventory === undefined ? 1 : IMPORT_TAB;
        tab = Math.max(0, Math.min(last, tab + direction));
        if (tab !== IMPORT_TAB || imports === undefined) render(context);
        else
          work(context, async () => {
            candidates = await imports.read();
            render(context);
          });
      },
      enter: (context, row) => {
        if (working) return;
        if (context.stepIndex() === IMPORT_REVIEW) {
          if (pendingImport === undefined) return;
          if (!context.reportRead()) {
            context.notify('Read the full file list before confirming.');
            return;
          }
          const { name } = pendingImport.candidate;
          context.setContent(
            IMPORT_REVIEW,
            { kind: 'report', lines: [`Copy ${name} into .agents/skills?`] },
            [],
            false,
          );
          context.armReviewedChord();
          return;
        }
        if (tab === IMPORT_TAB) {
          const candidate = candidates[Number(row?.id)];
          if (candidate !== undefined) importReview(context, candidate);
          return;
        }
        const entry = row === undefined ? undefined : visible[Number(row.id)];
        if (entry === undefined) return;
        const action = skillAction(entry);
        if (action === undefined) showDetails(context, entry);
        else useInChat(context, entry, action === 'review and use');
      },
      control: (context, key, row) => {
        if (tab === IMPORT_TAB) return;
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
      chord: copySkill,
      stepChanged: (_context, from) => {
        if (from === IMPORT_REVIEW) pendingImport = undefined;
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

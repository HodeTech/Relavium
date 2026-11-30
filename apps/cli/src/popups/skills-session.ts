import {
  instructionDisplayPath,
  instructionDisplayText,
} from '../render/tui/instruction-consent-card.js';
import { listSkillFiles } from '../skills/files.js';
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
const COPY = { key: 'c', verb: 'copy details' } as const;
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
      lines.push('allowed-tools is ignored. Commands still ask.');
    for (const file of listSkillFiles(entry))
      lines.push((file.script ? 'Script · ' : 'File · ') + instructionDisplayPath(file.path));
  }
  if ('file' in entry) {
    for (const path of entry.header.paths) lines.push('Matches · ' + instructionDisplayText(path));
  }
  return lines.flatMap((line) => wrapPopupText(line));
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

  const status = (entry: SkillPopupRow) =>
    words(
      entry,
      skills.isActive?.(entry) === true,
      skills.isSuppressed?.(entry) === true,
      readonly,
    );
  function controls(entry: SkillPopupRow, detail: boolean): PopupRowControl[] {
    const keys: PopupRowControl[] = detail ? [COPY] : [];
    if (readonly) return keys;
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
    context.setContent(
      LIST,
      {
        kind: 'list',
        rows,
        tabs: {
          labels: [
            `Skills ${inventory?.skills.length ?? 0}`,
            `Rules ${inventory?.rules.length ?? 0}`,
          ],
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

  const opened = host.openForUser(
    {
      id: 'skills',
      title: 'Skills',
      origin,
      steps: [
        { name: 'Catalog', content: LOADING },
        { name: 'Details', content: LOADING },
      ],
    },
    {
      switchList: (context, direction) => {
        if (working) return;
        tab = Math.max(0, Math.min(1, tab + direction));
        render(context);
      },
      enter: (context, row) => {
        const entry = row === undefined ? undefined : visible[Number(row.id)];
        if (entry !== undefined && !working) showDetails(context, entry);
      },
      control: (context, key, row) => {
        const entry = context.stepIndex() === DETAIL ? selected : visible[Number(row?.id)];
        if (entry === undefined || working) return;
        if (key === 'c') {
          copyReport(context, request, 'Skills', details);
          return;
        }
        if (readonly || turnInFlight()) return;
        work(context, async () => {
          if (turnInFlight()) return;
          let notice: string | undefined;
          if (key === 'u') {
            const used = skills.use?.(entry);
            if (used?.used === true) {
              context.notify(used.text);
              context.close();
              return;
            }
            notice = used?.text;
          }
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
        await skills.invoke?.(invocation.input);
      } else if (result !== undefined) opened.context.notify(result.text);
    });
  return opened;
}

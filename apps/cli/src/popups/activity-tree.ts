import { byCodeUnit, type DelegationSnapshot } from '@relavium/shared';
import { activityReference } from '../chat/session-title.js';
import {
  ACTIVITY_PAGE_SIZE,
  type ActivityWorker,
  type WorkerActivity,
  type WorkerPage,
} from '../delegation/worker-activity.js';
import { countWorkers } from '../delegation/worker-counts.js';
import type { HostedActivityPort } from '../home/hosted-activity.js';
import type { StatusGlyphRole } from '../render/tui/glyphs.js';
import { flowLine } from '../render/tui/flow-text.js';
import { displayWidth, padTo } from '../render/tui/viewport.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { formatElapsed, formatWorkerCost } from '../render/notation.js';
import type { PopupListRow } from './frame-model.js';

export const refreshControl = { key: 'r', verb: 'refresh' };
export const stopControl = { key: 's', verb: 'review stop', firstPressOnly: true } as const;
/** Sample only on a view read. The projection never ticks or rewrites settled time. */
export function liveWorkerElapsed(worker: DelegationSnapshot): number {
  return worker.status === 'running' || worker.status === 'starting'
    ? Math.max(0, Date.now() - worker.startedAt)
    : worker.elapsedMs;
}

export function workerStatus(worker: DelegationSnapshot): string {
  if (
    (worker.status === 'starting' || worker.status === 'running') &&
    worker.question !== undefined
  )
    return 'waiting';
  return worker.status;
}

export function workerRole(worker: DelegationSnapshot): StatusGlyphRole {
  if (workerStatus(worker) === 'waiting') return 'warning';
  switch (worker.status) {
    case 'starting':
      return 'starting';
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'cancelled';
    case 'idle':
      return 'pending';
  }
}

export function workerParent(op: WorkerActivity | undefined, worker: ActivityWorker): string {
  if (worker.parentId === undefined) return worker.depth === 1 ? 'Main chat' : 'Parent unavailable';
  const parent = op?.worker(worker.parentId);
  return parent ? flowLine(parent.name) + ' · ' + flowLine(parent.id) : 'Parent unavailable';
}

// A historical relationship needs two independently visible, consistent
// summaries. Never infer an edge from a name, ordering or a live row.
export function recordedParent(port: HostedActivityPort, worker: ActivityWorker) {
  const { history, delegations } = port;
  const id = worker.parentId;
  if (
    !id ||
    !history?.workers.has(id) ||
    !history.workers.has(worker.id) ||
    delegations?.operator?.worker(id) ||
    delegations?.operator?.worker(worker.id)
  )
    return;
  const parent = history.workerEvidence?.get(id)?.activity;
  if (
    parent &&
    parent.id === id &&
    parent.depth + 1 === worker.depth &&
    parent.rootId === worker.rootId
  )
    return parent;
  return undefined;
}

function attention(worker: ActivityWorker): boolean {
  return (
    workerStatus(worker) === 'waiting' ||
    (worker.descendantAlerts ?? 0) > 0 ||
    worker.status === 'failed' ||
    worker.descendants.waiting + worker.descendants.failed > 0
  );
}

function priority(worker: ActivityWorker): string {
  const { waiting, failed } = worker.descendants;
  const alerts = worker.descendantAlerts ?? 0;
  return [
    ...(waiting ? [String(waiting) + ' waiting'] : []),
    ...(alerts ? [String(alerts) + (alerts === 1 ? ' alert' : ' alerts')] : []),
    ...(failed ? [String(failed) + ' failed'] : []),
  ].join(' · ');
}

// The usual 24-row sheet has room for eight workers, plus the selected preview.
const OPEN_TREE_ROWS = 8;

export function callCount(worker: ActivityWorker): string {
  const { calls, errors } = worker;
  const count = String(calls) + (calls === 1 ? ' call' : ' calls');
  return errors ? count + ' · ' + String(errors) + (errors === 1 ? ' error' : ' errors') : count;
}

export function branchProgress(worker: ActivityWorker, open: boolean): string {
  const { current, running, idle, finished } = worker.descendants;
  if (!current) return '';
  const issues = priority(worker);
  if (open && !issues && !idle) return String(finished) + '/' + String(current) + ' finished';
  const count = String(current) + (open ? ' nested' : ' hidden');
  const progress =
    issues ||
    [
      ...(running ? [String(running) + ' running'] : []),
      ...(idle ? [String(idle) + ' idle'] : []),
      ...(finished ? [String(finished) + ' finished'] : []),
    ].join(' · ');
  return progress ? count + ' · ' + progress : count;
}

function reportStatus(worker: ActivityWorker) {
  if (worker.status === 'completed') return worker.resultAvailable ? 'local report' : 'no report';
  if (worker.status === 'failed') return worker.resultAvailable ? 'partial report' : 'no report';
  return '';
}

// Only host-generated metrics are split. Names, task text and results
// never take part in this fit decision.
function compactMetrics(
  summary: string,
  priorityText: string,
  calls: string,
  elapsed: string,
  report: string,
) {
  if (!summary)
    return [
      [calls, elapsed, report].filter(Boolean).join(' · '),
      calls + ' · ' + elapsed,
      calls,
      calls.split(' · ')[1] ?? calls,
    ];
  const parts = (priorityText || summary).split(' · ');
  return [
    summary,
    ...parts.map((_, index) => parts.slice(0, parts.length - index).join(' · ')),
    ...(priorityText ? ['alert'] : []),
  ];
}

function workerLabel(worker: ActivityWorker): string {
  return clipLine(flowLine(worker.name), 21);
}

function treeLabel(name: string, level: number, branch: boolean, open: boolean) {
  const indent = '  '.repeat(Math.min(4, Math.max(0, level - 1)));
  const marker = open ? '- ' : '+ ';
  return indent + (branch ? marker : '') + 'L' + String(level) + ' ' + name;
}

interface Cursor {
  readonly parent?: string;
  readonly offset: number;
}

interface PageFrame {
  readonly cursor: Cursor;
  readonly focus: string;
  readonly order: string[];
}

/** Sibling pages are independent of the totals. Keep a bounded working set even
 * with unlimited launches. A larger subtree opens in this same list. */
export class ActivityTree {
  readonly #operator: WorkerActivity | undefined;
  readonly #roots: ((offset: number) => WorkerPage) | undefined;
  readonly #folded = new Map<string, boolean>();
  readonly #earlierFolded = new Set<string>();
  readonly #path: PageFrame[] = [];
  #cursor: Cursor = { offset: 0 };
  #order: string[] = [];
  #page: WorkerPage | undefined;
  #visible: ActivityWorker[] = [];
  readonly #expanded = new Set<string>();
  earlier: readonly DelegationSnapshot[] = [];
  current: readonly DelegationSnapshot[] = [];
  counts = countWorkers([]);

  readonly #port: HostedActivityPort;
  constructor(port: HostedActivityPort) {
    this.#port = port;

    this.#operator = port.delegations?.operator;
    this.#roots = this.#operator?.openRoots?.();
    this.refresh();
  }

  get parent(): string | undefined {
    return this.#cursor.parent;
  }
  get previous(): boolean {
    return this.#cursor.offset > 0 || this.#path.length > 0;
  }
  get next(): boolean {
    return this.#page !== undefined && this.#page.offset < this.#page.omitted;
  }
  get unresolved(): number {
    return this.#page?.unresolved ?? 0;
  }
  get overview(): string {
    const page = this.#page;
    if (!page || this.parent !== undefined || !this.#operator?.branch) return '';
    const roots = page.workers.length + page.omitted;
    const nested = page.counts.current - roots;
    return nested > 0 ? String(roots) + ' top-level · ' + String(nested) + ' nested' : '';
  }
  get pageLabel(): string {
    const page = this.#page;
    if (!page) return '';
    const label =
      this.parent === undefined
        ? 'Current'
        : 'Children of ' +
          clipLine(flowLine(this.#operator?.worker(this.parent)?.name ?? 'unavailable'), 20);
    return (
      label +
      (page.omitted > 0
        ? ' · ' +
          String(page.offset + 1) +
          '–' +
          String(page.offset + page.workers.length) +
          ' of ' +
          String(page.omitted + page.workers.length)
        : '')
    );
  }
  get live(): boolean {
    return this.#operator !== undefined;
  }

  refresh(): void {
    const { history, delegations } = this.#port;
    const op = this.#operator;
    const needsList = !op || (history !== undefined && !history.earlier);
    const list = needsList ? (delegations?.list() ?? []) : [];
    this.earlier = (history?.earlier ?? list).filter(
      (row) => history?.workers.has(row.id) && !op?.worker(row.id),
    );
    if (!op) {
      this.current = list.filter((row) => !history?.workers.has(row.id));
      this.counts = countWorkers(this.current);
      return;
    }
    const page =
      this.parent === undefined && this.#roots
        ? this.#roots(this.#cursor.offset)
        : (op.branch?.(this.parent, this.#cursor.offset) ?? op.snapshot(this.#cursor.offset));
    this.#page = page;
    this.counts = page.counts;
    const initial = this.#order.length === 0;
    const rank = new Map(this.#order.map((id, i) => [id, i]));
    const previous = new Map(this.#visible.map((row, i) => [row.id, i]));
    const appended = this.#visible.length;
    const ordered = [...page.workers].sort((a, b) => {
      if (this.parent === undefined && this.#roots) return 0;
      if (!initial) return (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size);
      if (this.parent === undefined && attention(a) !== attention(b)) return attention(a) ? -1 : 1;
      return a.startedAt - b.startedAt || byCodeUnit(a.id, b.id);
    });
    this.#order = ordered.map((row) => row.id);
    this.#visible = [];
    const previouslyOpen = new Set(this.#expanded);
    this.#expanded.clear();
    const crowded = page.counts.current > OPEN_TREE_ROWS;
    // Never close a branch underneath its reader. New busy branches with
    // questions or alerts start open, unless explicitly folded by the user.
    const folded = (worker: ActivityWorker) =>
      this.#folded.get(worker.id) ??
      (crowded && !previouslyOpen.has(worker.id) && !attention(worker));
    // Reserve a whole sibling set before descending. Additional children
    // remain discoverable via Children, even when the drawing budget is full.
    let left = ACTIVITY_PAGE_SIZE * 3 - page.workers.length;
    const append = (worker: ActivityWorker): void => {
      this.#visible.push(worker);
      if (!worker.descendants.current || !op.branch || left <= 0 || folded(worker)) return;
      const children = op.branch(worker.id);
      if (children.omitted > 0 || children.workers.length > left || children.workers.length === 0)
        return;
      left -= children.workers.length;
      this.#expanded.add(worker.id);
      const siblings = [...children.workers];
      const known = siblings.some((child) => previous.has(child.id));
      siblings.sort((a, b) =>
        known
          ? (previous.get(a.id) ?? appended) - (previous.get(b.id) ?? appended)
          : a.startedAt - b.startedAt || byCodeUnit(a.id, b.id),
      );
      for (const child of siblings) append(child);
    };
    for (const worker of ordered) append(worker);
    this.current = this.#visible;
  }

  /** Arrivals can push a branch over the drawing limit. Keep the worker
   * on its own sibling page when possible, otherwise choose the closest
   * ancestor still shown. Never navigate by the old screen position. */
  refreshKeeping(id: string | undefined): string | undefined {
    const path: string[] = [];
    const prior = new Map(this.#visible.map((row) => [row.id, row]));
    let row = id === undefined ? undefined : prior.get(id);
    while (row) {
      path.unshift(row.id);
      row = row.parentId === undefined ? undefined : prior.get(row.parentId);
    }
    this.refresh();
    if (!id || !path.length || this.current.some((worker) => worker.id === id)) return;
    let parent: string | undefined;
    for (const target of path) {
      if (!this.current.some((worker) => worker.id === target)) {
        if (!parent || !this.#operator?.worker(target)) break;
        this.children(parent);
        if (!this.current.some((worker) => worker.id === target)) return this.movePage(-1);
      }
      parent = target;
    }
    return parent ? 'delegate:' + parent : undefined;
  }

  children(id: string): string | undefined {
    if (!this.#operator?.branch) return;
    if (!this.#expanded.has(id)) {
      this.#folded.set(id, false);
      this.refresh();
    }
    const firstChild = this.#visible.find((row) => row.parentId === id);
    if (firstChild) return 'delegate:' + firstChild.id;
    this.#path.push({ cursor: this.#cursor, focus: 'delegate:' + id, order: this.#order });
    this.#cursor = { parent: id, offset: 0 };
    this.#order = [];
    this.refresh();
    return this.first();
  }
  first(): string {
    const row = this.current[0];
    return row ? 'delegate:' + row.id : 'close';
  }
  movePage(direction: 1 | -1): string {
    if (direction === -1 && this.#cursor.offset === 0) {
      const last = this.#path.pop();
      if (last) {
        this.#cursor = last.cursor;
        this.#order = last.order;
        this.refresh();
        return last.focus;
      }
    } else {
      this.#cursor = {
        ...this.#cursor,
        offset: Math.max(0, this.#cursor.offset + direction * ACTIVITY_PAGE_SIZE),
      };
      this.#order = [];
      this.refresh();
    }
    return this.first();
  }

  /** The journal itself is bounded to 32 rows. Fold by stable reference,
   * independently of live branches, keeping detached entries inspectable. */
  earlierRows(render: (row: DelegationSnapshot) => PopupListRow): PopupListRow[] {
    const port = this.#port;
    const history = port.history;
    const known = new Set(this.earlier.map((row) => row.id));
    const branches = new Map<string, DelegationSnapshot[]>();
    const roots: DelegationSnapshot[] = [];
    const evidence = (row: DelegationSnapshot) => history?.workerEvidence?.get(row.id)?.activity;
    for (const row of this.earlier) {
      const item = evidence(row);
      const parent = item && recordedParent(port, item);
      if (!parent || !known.has(parent.id)) roots.push(row);
      else {
        const children = branches.get(parent.id) ?? [];
        children.push(row);
        branches.set(parent.id, children);
      }
    }
    const result: PopupListRow[] = [];
    const append = (row: DelegationSnapshot) => {
      const children = branches.get(row.id);
      const original = render(row);
      const item = evidence(row);
      const folded = this.#earlierFolded.has(row.id);

      result.push({
        ...original,
        label:
          item && (item.depth > 1 || children)
            ? treeLabel(original.label, item.depth, !!children, !folded)
            : original.label,
        ...(children
          ? { controls: [refreshControl, { key: ' ', verb: folded ? 'expand' : 'fold' }] }
          : {}),
      });
      if (!folded) children?.forEach(append);
    };
    roots.forEach(append);
    return result;
  }
  toggle(id: string): string | undefined {
    if (this.earlier.some((row) => row.id === id)) {
      if (!this.#earlierFolded.delete(id)) this.#earlierFolded.add(id);
      this.refresh();
      return 'delegate:' + id;
    }
    const open = this.#expanded.has(id);
    this.#folded.set(id, open);
    this.refresh();
    if (!open && !this.#expanded.has(id)) return this.children(id);
    return 'delegate:' + id;
  }
  // One stop per visible issue. Skip an open ancestor whose only issue is
  // already represented by a child. A folded branch stands in for its subtree.
  #issues(): Set<string> {
    const issues = new Set<string>();
    const op = this.#operator;
    for (const worker of this.#visible) {
      const own = op?.alert ? op.alert(worker.id) : worker.status === 'failed';
      const nested =
        worker.descendants.waiting ||
        (op?.alert ? worker.descendantAlerts : worker.descendants.failed);
      if (own || workerStatus(worker) === 'waiting' || (nested && !this.#expanded.has(worker.id)))
        issues.add(worker.id);
    }
    return issues;
  }

  nextIssue(id: string): string | undefined {
    const from = this.#visible.findIndex((worker) => worker.id === id);
    if (from < 0) return;
    const issues = this.#issues();
    for (let step = 1; step < this.#visible.length; step++) {
      const next = this.#visible[(from + step) % this.#visible.length];
      if (next && issues.has(next.id)) return 'delegate:' + next.id;
    }
    return;
  }

  rows(): PopupListRow[] {
    const op = this.#operator;
    // Compare only summaries already visible on this bounded page. Similar
    // wording alone cannot establish that two workers did the same job.
    const issues = this.#issues();
    const visibleIds = new Set(this.#visible.map((worker) => worker.id));
    const briefs = new Set<string>();
    const shared = new Set<string>();
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const worker of this.#visible) {
      const name = workerLabel(worker);
      const task = flowLine(worker.task).trim();
      if (task && briefs.has(task)) shared.add(task);
      briefs.add(task);
      if (names.has(name)) duplicates.add(name);
      names.add(name);
    }
    const labels = this.#visible.map((worker) => {
      const name = workerLabel(worker);
      const unique = duplicates.has(name)
        ? '#' + activityReference('worker', worker.id) + ' ' + name
        : name;
      const label = treeLabel(
        unique,
        worker.depth,
        worker.descendants.current > 0,
        this.#expanded.has(worker.id),
      );
      // Keep the full disambiguating reference before the name. At the
      // terminal floor reserve the remaining cells for the branch alert.
      return duplicates.has(name) ? clipLine(label, 26) : label;
    });
    // Align the metrics without letting a long or duplicate label steal another row's space.
    const column = Math.min(26, Math.max(0, ...labels.map((label) => displayWidth(label))));
    return this.#visible.map((worker, index) => {
      const branch = worker.descendants.current > 0;
      const open = this.#expanded.has(worker.id);
      const state = workerStatus(worker);
      const label = labels[index] ?? '';
      const same = shared.has(flowLine(worker.task).trim());
      const report = reportStatus(worker);
      const delivery = op?.delivery?.(worker.id, worker.revision);
      const cost = formatWorkerCost(worker).full;
      const alert = op?.alert?.(worker.id)?.reason;
      const conditions = branch ? priority(worker) : '';
      const elapsed = formatElapsed(liveWorkerElapsed(worker));
      const parent = worker.parentId ? op?.worker(worker.parentId) : undefined;
      const family = parent
        ? 'Parent · ' +
          clipLine(flowLine(parent.name), 24) +
          (duplicates.has(workerLabel(parent)) || !visibleIds.has(parent.id)
            ? ' · #' + activityReference('worker', parent.id)
            : '')
        : '';
      const flat = !branch && worker.depth === 1;
      const progress = branchProgress(worker, open);
      const calls = callCount(worker);
      const summary = [progress, alert && flowLine(alert)].filter(Boolean).join(' · ');
      const detail = [
        summary,
        flat && !same ? clipLine(flowLine(worker.task), 18) : '',
        calls,
        !branch ? elapsed : '',
        ...(flat
          ? [report, worker.effort ? 'host ' + worker.effort : '', same ? 'same task summary' : '']
          : []),
      ]
        .filter(Boolean)
        .join(' · ');
      const controls = [refreshControl];
      if (branch && op?.branch) controls.push({ key: ' ', verb: open ? 'fold' : 'expand' });
      if (issues.size > Number(issues.has(worker.id)))
        controls.push({ key: 'n', verb: 'next issue' });
      if (op?.previewStop(worker.id)) controls.push(stopControl);
      return {
        id: 'delegate:' + worker.id,
        label: conditions || alert ? label : padTo(label, column),
        detail,
        previewTitle: 'Agent · ' + flowLine(worker.name),
        effect: [report, 'Host ' + (worker.effort ?? 'unset'), cost, calls, elapsed]
          .filter(Boolean)
          .join(' · '),
        effectDetails: [
          ...(alert ? ['Alert · ' + flowLine(alert)] : []),
          ...(conditions || (branch && worker.descendants.idle)
            ? ['Children · ' + (conditions || progress)]
            : []),
          (same ? 'Task (same task summary) · ' : 'Task · ') +
            clipLine(flowLine(worker.task), same ? 35 : 52),
          ...(family ? [family] : []),
          ...(delivery ? ['Delivery · ' + clipLine(flowLine(delivery), 46)] : []),
        ],
        columns: {
          strongLabel: branch,
          attention: Boolean(conditions || alert),
          compact: compactMetrics(
            summary,
            conditions || (alert && flowLine(alert)) || '',
            calls,
            elapsed,
            report,
          ),
        },
        tail: { status: workerRole(worker), words: state },
        enterVerb: 'inspect',
        controls,
      };
    });
  }
}

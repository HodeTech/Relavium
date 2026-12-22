import { dirname } from 'node:path';
import { DIAGNOSTIC_SITES, type DiagnosticRecord } from '@relavium/shared';
import type { Health } from '../diagnostics/controller.js';
import type { diagnosticsAccess } from '../diagnostics/entry.js';

import { classified } from '../diagnostics/source.js';
import { failure, type Options, type Issue } from '../diagnostics/schema.js';
import type { Snapshot, Reply } from '../diagnostics/protocol.js';
import { deliveryWord, type Selection } from '../diagnostics/report.js';
import { flowLine } from '../render/tui/flow-text.js';
import { concisePath } from './settings-path.js';
import { type PopupContent, type PopupListRow } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupControl, PopupStep } from './popup-reducer.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import type { SettingsOpenRequest } from './settings-port.js';
import { startPopupWork } from './popup-work.js';
import {
  warning,
  waiting,
  days,
  seconds,
  duration,
  menu,
  overview,
  page,
  listing,
  incidentRow,
  message,
  folder,
  defaultOptions,
  destination,
  when,
  partial,
  resultSummary,
  incomplete,
  reviewLines,
} from './diagnostics-view.js';

export type OpenDiagnostics = NonNullable<ReturnType<typeof diagnosticsAccess>>;
type Access = NonNullable<Awaited<ReturnType<OpenDiagnostics>>>;
const MAIN = 0,
  PREF = 1,
  FOLDER = 2,
  INTERVAL = 3,
  LIBRARY = 4,
  PLACES = 5,
  LOG = 6,
  CHOOSE = 7,
  PREVIEW = 8,
  APPROVE = 9,
  REMOVE = 10,
  DONE = 11,
  DISCARD = 12,
  PATH = 13;
const guarded = (name: string, back: number, verb: string): PopupStep => ({
  name,
  back,
  content: waiting,
  holds: 'chord',
  chordOnDemand: true,
  chord: { verb, deny: 'Cancel', disarmOnResize: true },
  closeGivesWay: true,
});
const choose = (name: string, back: number): PopupStep => ({
  name,
  back,
  content: waiting,
  deliberateEnter: true,
});
const steps: PopupStep[] = [
  { name: 'Diagnostics', content: waiting },
  choose('Preference', MAIN),
  {
    ...choose('Local parent', PREF),
    filter: true,
    textEntry: true,
    exactPaste: true,
    entryLabel: 'Parent',
    entryDisplay: flowLine,
  },
  { ...choose('Write every', PREF), filter: true, integerEntry: true, entryLabel: 'Seconds' },
  choose('Saved files', MAIN),
  choose('Locations', LIBRARY),
  choose('Recording', LIBRARY),
  choose('Incident', LOG),
  guarded('Preview', CHOOSE, 'Save copy'),
  guarded('Review', MAIN, 'Confirm'),
  guarded('Removal', LIBRARY, 'Remove'),
  choose('Result', MAIN),
  guarded('Change review', MAIN, 'Confirm'),
  choose('Locations', MAIN),
];
const control = (key: string, verb: string): PopupControl => ({ key, verb, firstPressOnly: true });
const refresh = control('r', 'refresh');
const actions = [refresh, control('d', 'default'), control('f', 'config path')];
type Review = {
  step: number;
  ticket: string;
  prompt: string;
  settings?: Options;
  previous?: string;
  removing?: 'report' | 'log';
  repair?: Snapshot['repair'];
};
type Log = Reply<'collection'>['logs'][number];

export function openDiagnostics(request: SettingsOpenRequest, port: OperatorSettingsPort) {
  let access: Access | undefined;
  let state: Snapshot | undefined;
  let field: keyof Options = 'folder';
  let pending: Review | undefined;
  let place = 0;
  let collection: Reply<'collection'> | undefined;
  let log: Log | undefined;
  let incidents: Reply<'incidents'> | undefined;
  let offset = 0;
  let event: DiagnosticRecord | undefined;
  let environment = false;
  let running = false;
  let stale = false;
  let epoch = 0;
  let unsubscribe: (() => void) | undefined;
  let ctx: PopupContext;
  function show(
    step: number,
    content: PopupContent,
    enter: string | false = 'choose',
    controls: PopupControl[] = [],
    value?: string,
  ) {
    // The overview's transient receipt describes one snapshot. A fresh
    // event, peer change or navigation can supersede it before timeout.
    if (ctx.stepIndex() === MAIN) ctx.discardNotices();
    const inputOptions = () => {
      if (value === undefined) return undefined;
      if (step === INTERVAL) return { value, min: 1, max: 300 };
      return { value };
    };
    ctx.setContent(step, content, controls, enter, inputOptions());
    if (ctx.stepIndex() !== step) ctx.goToStep(step);
  }
  function receipt(...lines: string[]) {
    pending = undefined;
    show(DONE, page(lines), 'back');
  }
  function problem(issue: Issue) {
    if (ctx.signal.aborted) return;
    if (issue === 'changed' || issue === 'expired' || issue === 'withdrawn') {
      state = undefined;
      receipt(
        message(issue),
        'Return to check effective settings. Review again before changing anything.',
      );
    } else if (ctx.stepIndex() === MAIN && !state) {
      show(
        MAIN,
        {
          kind: 'error',
          what: message(issue),
          next:
            issue === 'unsupported'
              ? 'Use the matching build on a supported device.'
              : 'Check private storage. Refresh to try again.',
          safetyNotice: warning,
        },
        false,
        [refresh],
      );
    } else receipt(message(issue), 'Check effective settings and saved files before trying again.');
  }
  function work(body: (current: () => boolean) => Promise<void>) {
    if (running || ctx.signal.aborted) return;
    running = true;
    const task = ++epoch;
    const current = () => !ctx.signal.aborted && epoch === task;
    startPopupWork(
      request.port.workOwner,
      async () => {
        try {
          if (current()) await body(current);
        } catch (cause) {
          if (current()) {
            classified('storage_failed', cause);
            problem(failure(cause));
          }
        } finally {
          if (current()) {
            running = false;
            // A save can be the first operation to learn of a peer edit.
            // Reload before accepting actions against the old revision.
            if (stale && state && ctx.stepIndex() === MAIN) load();
          }
        }
      },
      () => {
        running = false;
        if (current()) problem('unavailable');
      },
    );
  }
  function main() {
    if (!state || !access) return;
    show(
      MAIN,
      overview(state, access.controller.health()),
      'open',
      state.degraded ? [refresh] : actions,
    );
  }
  function load() {
    if (running) return;
    state = undefined;
    show(MAIN, waiting, false);
    work(async (current) => {
      const link = access ?? (await port.diagnostics?.());
      if (!current()) return;
      if (!link) {
        problem('unsupported');
        return;
      }
      access = link;
      unsubscribe ??= link.controller.subscribe(() => {
        if (!state) return;
        const health = link.controller.health();
        if (
          state.active &&
          (health.active
            ? link.controller.revision() !== state.active.revision
            : health.paused === 'authority' ||
              health.paused === 'expired' ||
              health.paused === 'withdrawn')
        )
          stale = true;
        if (!running && ctx.stepIndex() === MAIN) back();
      });
      const answer = await link.controller.request({ kind: 'state' });
      if (!current()) return;
      if (answer.kind !== 'view') {
        problem(answer.kind === 'failed' ? answer.reason : 'unavailable');
        return;
      }
      state = answer.state;
      stale = false;
      main();
    });
  }
  // A terminal already open when another command starts recording must
  // track the operator's switch without joining the recording. Only read
  // the overview. Never invalidate an open review or replace its content.
  let checking = false;
  function refreshOverview() {
    if (
      ctx.signal.aborted ||
      running ||
      checking ||
      !state ||
      !access ||
      ctx.stepIndex() !== MAIN ||
      access.controller.health().active
    )
      return;
    const snapshot = state;
    const link = access;
    const started = epoch;
    checking = true;
    startPopupWork(
      request.port.workOwner,
      async () => {
        try {
          const result = await link.controller.request({ kind: 'state' });
          if (
            ctx.signal.aborted ||
            running ||
            started !== epoch ||
            ctx.stepIndex() !== MAIN ||
            snapshot !== state
          )
            return;
          if (result.kind !== 'view') {
            // A transient lock or channel stall says nothing about the
            // last verified revision. The next tick retries this read.
            if (
              result.kind === 'failed' &&
              (result.reason === 'busy' || result.reason === 'timeout')
            )
              return;
            state = undefined;
            problem(result.kind === 'failed' ? result.reason : 'unavailable');
          } else if (result.state.revision !== snapshot.revision) {
            state = result.state;
            main();
          }
        } finally {
          checking = false;
        }
      },
      () => {
        checking = false;
      },
    );
  }
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  function back() {
    if (state && access && !stale) main();
    else load();
  }
  function review(next: Review, lines: string[]) {
    pending = next;
    show(next.step, page(lines), 'continue');
  }
  function prepare(settings: Options, start = false, incomplete = false) {
    const link = access,
      original = state;
    if (!link || !original || original.degraded) return;
    const reviewChange = (): 'start' | 'change' | 'preferences' => {
      if (start) return 'start';
      if (original.active) return 'change';
      return 'preferences';
    };
    const change = reviewChange();
    work(async (current) => {
      const reply = await link.controller.request({
        kind: 'prepare',
        revision: original.revision,
        change,
        settings,
      });
      if (!current()) return;
      if (reply.kind !== 'review') {
        if (
          ctx.stepIndex() === FOLDER &&
          reply.kind === 'failed' &&
          ['unsafe', 'invalid', 'unavailable'].includes(reply.reason)
        ) {
          ctx.notify('Check folder access or go back for the default.');
          return;
        }
        problem(reply.kind === 'failed' ? reply.reason : 'unavailable');
        return;
      }
      const previous = incomplete ? link.controller.health() : undefined;
      const discard = previous?.pending;
      const reviewPrompt = () => {
        if (discard === 0) return 'Change settings with the previous end unconfirmed?';
        if (discard !== undefined)
          return 'Discard ' + String(discard) + ' pending events and apply this change?';
        if (start) return 'Start local recording with the reviewed settings?';
        if (change === 'change') return 'Apply these changes to the recording?';
        return 'Save these preferences and keep recording off?';
      };
      review(
        {
          step: discard === undefined ? APPROVE : DISCARD,
          ticket: reply.ticket,
          settings: reply.settings,
          prompt: reviewPrompt(),
          ...(previous === undefined ? {} : { previous: resultSummary(previous) }),
        },
        reviewLines(reply, original, previous),
      );
    });
  }
  function repair() {
    const link = access,
      original = state,
      damaged = state?.repair;
    if (!link || !original || !damaged) return;
    work(async (current) => {
      const reply = await link.controller.request({ kind: 'repair', revision: original.revision });
      if (!current()) return;
      if (reply.kind !== 'repair') {
        problem(reply.kind === 'failed' ? reply.reason : 'unavailable');
        return;
      }
      review(
        {
          step: APPROVE,
          ticket: reply.ticket,
          repair: damaged,
          prompt: 'Reset the damaged files and keep recording off?',
        },
        [
          'Repair local diagnostic settings for this operator home',
          ...(damaged === 'settings'
            ? []
            : ['Replace unreadable consent with Off. A new recording requires separate approval.']),
          ...(damaged === 'consent'
            ? ['Preferences and remembered folders stay unchanged.']
            : [
                'Replace unreadable preferences with defaults and clear remembered folder links.',
                'Use Log folder to reconnect each previous location after the reset.',
              ]),
          'Saved logs and support copies stay in place. Nothing is sent.',
        ],
      );
    });
  }
  function confirm() {
    const item = pending,
      link = access;
    if (!item || !link || ctx.stepIndex() !== item.step || running) return;
    pending = undefined;
    if (item.previous !== undefined && resultSummary(link.controller.health()) !== item.previous) {
      problem('changed');
      return;
    }
    show(MAIN, waiting, false);
    work(async (current) => {
      const reply = await link.controller.request({
        kind: 'confirm',
        ticket: item.ticket,
        ...(item.previous !== undefined ? { discard: true } : {}),
      });
      if (!current()) return;
      function updateRecord(
        previous: Health,
        was: Snapshot['active'] | undefined,
        active: Snapshot['active'],
      ) {
        const recordingNotice = () => {
          if (active) {
            if (was) return 'Recording updated.';
            return 'Recording started on this device.';
          }
          if (was) return 'Recording ended.';
          return 'Saved. Recording stays off.';
        };
        if (was && was.generation !== active?.generation && incomplete(previous))
          receipt(
            'Recording settings changed. Previous recording in this CLI',
            resultSummary(previous),
          );
        else ctx.notify(recordingNotice(), 'success');
      }
      switch (reply.kind) {
        case 'view': {
          const was = state?.active;
          state = reply.state;
          stale = false;
          main();
          if (item.repair) {
            receipt(
              'Diagnostic settings repaired. Recording is off.',
              item.repair === 'consent'
                ? 'Open Review logs to inspect saved files.'
                : 'Open Log folder and select Use default folder or Choose local parent for each previous location. Confirm the path, then open Review logs.',
            );
            return;
          }
          updateRecord(link.controller.previousHealth(), was, state.active);
          return;
        }
        case 'removed':
          receipt(
            'Removed the selected ' +
              (item.removing === 'report' ? 'support report.' : 'closed recording.'),
            'Other recordings, reports and chat history are unchanged.',
          );
          return;
        case 'copied':
          receipt(
            'Private support copy saved · ' + String(reply.bytes) + ' bytes',
            destination(reply.path),
            'Nothing was sent. Share this file yourself only after checking it.',
          );
          return;
        case 'failed':
          if (reply.reason === 'incomplete' && item.settings) {
            running = false;
            prepare(item.settings, false, true);
            return;
          }
          state = undefined;
          problem(reply.reason);
          return;
        default:
          problem('uncertain');
      }
    });
  }
  function save(stop: boolean) {
    const link = access,
      active = state?.active;
    if (!link || !active) return;
    work(async (current) => {
      if (!stop) {
        const ok = await link.controller.save();
        if (current() && !stale) {
          main();
          if (!ok) ctx.notify('Save unconfirmed. Check recording status.');
          else if (!link.controller.health().pending) ctx.notify('No pending events in this CLI.');
        }
        return;
      }
      const local = link.controller.health().active;
      const reply = await link.controller.request({
        kind: 'stop',
        generation: active.generation,
        revision: active.revision,
      });
      if (!current()) return;
      state = undefined;
      const health = link.controller.health();
      receipt(
        reply.kind === 'stopped'
          ? 'Recording stopped for this operator home.'
          : 'Intake ended here. Stop is unconfirmed for other commands. Refresh and retry.',
        ...(local
          ? ['This CLI · ' + resultSummary(health)]
          : [
              'This CLI was not recording.',
              ...(incomplete(health) ? ['Previous · ' + resultSummary(health)] : []),
            ]),
        ...(health.endUnconfirmed
          ? ['The recording end is unconfirmed. Review the last saved events.']
          : []),
        'Other commands may have lost unsaved events. Saved files stay available for review.',
      );
    });
  }
  function preference(id: keyof Options, reset: boolean) {
    if (!access || !state || state.degraded) return;
    const preset = defaultOptions(access.home);
    field = id;
    if (reset) {
      prepare({ ...state.settings, [field]: preset[field] });
      return;
    }
    const settings = state.settings;
    const choices: PopupListRow[] = [];
    switch (id) {
      case 'folder':
        choices.push(
          {
            id: 'edit',
            label: 'Choose local parent',
            effect: 'Use an existing folder. Logs go in a dedicated .relavium-diagnostics folder.',
          },
          { id: 'reset', label: 'Use default folder', effect: concisePath(preset.folder, 55) },
          { id: 'full', label: 'Show full location', effect: 'Read the current log folder path.' },
        );
        break;
      case 'minutes':
        for (const minutes of [15, 30, 60, null] as const)
          choices.push({
            id: String(minutes),
            label: duration(minutes),
            effect:
              minutes === null
                ? 'Includes future commands until you stop recording.'
                : 'Shortening an active window can stop it immediately.',
          });
        break;
      case 'days':
        for (const n of [1, 3, 7, 14])
          choices.push({
            id: String(n),
            label: days(n),
            effect:
              'Closed logs may be removed earlier at the space limit. Reports stay until you remove them.',
          });
        break;
      case 'interval':
        for (const n of [1, 5, 10, 30, 60]) choices.push({ id: String(n), label: seconds(n) });
        choices.push({ id: 'custom', label: 'Custom interval', detail: '1 to 300 seconds' });
        break;
    }
    const value = field === 'folder' ? 'edit' : String(settings[field]);
    const title = {
      folder: 'Log folder',
      interval: 'Write every',
      minutes: 'Stop after',
      days: 'Keep logs',
    };
    const focus = choices.some((c) => c.id === value) ? value : 'custom';
    show(PREF, menu(choices, title[field], focus, focus));
  }
  function chooseInterval(id: string, s: Options) {
    const interval = Number(id);
    if (id === 'custom')
      show(
        INTERVAL,
        page(['Whole seconds from 1 to 300. The oldest pending event sets the next write.']),
        'review',
        [],
        String(s.interval),
      );
    else if ([1, 5, 10, 30, 60].includes(interval)) prepare({ ...s, interval });
  }
  function choosePreference(id: string) {
    if (!state || !access) return;
    const s = state.settings;
    switch (field) {
      case 'interval': {
        chooseInterval(id, s);
        break;
      }
      case 'days': {
        const days = Number(id);
        if (days === 1 || days === 3 || days === 7 || days === 14) prepare({ ...s, days });
        break;
      }
      case 'minutes': {
        const minutes = id === 'null' ? null : Number(id);
        if (minutes === null || minutes === 15 || minutes === 30 || minutes === 60)
          prepare({ ...s, minutes });
        break;
      }
      case 'folder':
        if (id === 'reset') preference('folder', true);
        else if (id === 'full')
          show(PATH, page(['Current log folder', destination(s.folder)]), 'back');
        else if (id === 'edit')
          show(
            FOLDER,
            page([
              'Use an absolute local path or ~/. Choose a folder without sync.',
              'A private .relavium-diagnostics folder will hold new logs. Existing logs stay in place.',
            ]),
            'review',
            [],
            s.folder === defaultOptions(access.home).folder ? '' : dirname(s.folder),
          );
    }
  }
  function scope() {
    if (!state) throw new Error('No verified location');
    return { place, revision: state.revision };
  }
  function readLibrary(index: number) {
    const link = access,
      s = state;
    if (!link || !s) return;
    const target = s.places[index];
    if (!target) {
      show(
        LIBRARY,
        page([
          'No linked log folders. To reconnect saved files, choose the previous location in Log folder.',
          'Start Diagnose mode before reproducing a problem. Check for existing effects before repeating any work.',
        ]),
        'back',
      );
      return;
    }
    place = index;
    collection = undefined;
    show(LIBRARY, waiting, false);
    function showCollection(reply: Reply<'collection'>, rows: PopupListRow[], path: string) {
      collection = reply;
      for (const [i, item] of reply.logs.entries()) {
        const fileStatus = () => {
          if (!item.closed) return 'In use';
          if (item.unconfirmed) return 'End unknown';
          return 'Closed';
        };
        const detail = fileStatus() + (partial(item.lost) ? ' · Partial' : '');
        rows.push({
          id: 'l' + String(i),
          label: 'Log ' + String(i + 1) + ' · ' + when(item.at),
          detail,
          effect: String(item.bytes) + ' bytes. Inspect a saved incident or remove a closed log.',
          enterVerb: 'inspect',
        });
      }
      for (const [i, item] of reply.reports.entries())
        rows.push({
          id: 'r' + String(i),
          label: 'Report ' + String(i + 1) + ' · ' + when(item.at),
          detail: String(item.bytes) + ' bytes',
          effect: 'Separate local copy. Review the complete path before removal.',
          enterVerb: 'review removal',
        });
      const empty = !reply.logs.length && !reply.reports.length;
      const lead = empty ? 'No saved logs or reports in this folder.' : concisePath(path, 56);
      const libraryContent = () => {
        if (rows.length) return menu(rows, lead, reply.logs.length ? 'l0' : undefined);
        return page([lead, 'Idle intervals create no files.']);
      };
      show(LIBRARY, libraryContent(), rows.length ? 'open' : 'back', [refresh]);
    }
    work(async (current) => {
      const reply = await link.controller.request({ kind: 'collection', ...scope() });
      if (!current()) return;
      const rows: PopupListRow[] = [];
      if (s.places.length > 1)
        rows.push({
          id: 'places',
          label: 'Other folders',
          effect: 'Review earlier destinations without moving anything.',
        });
      if (reply.kind !== 'collection') {
        if (reply.kind === 'failed' && reply.reason === 'changed') {
          problem('changed');
          return;
        }
        if (!rows.length) {
          problem(reply.kind === 'failed' ? reply.reason : 'unavailable');
          return;
        }
        show(LIBRARY, menu(rows, 'Could not verify this location. Review other folders.'));
        return;
      }
      showCollection(reply, rows, target);
    });
  }
  function readLog(item: Log, start: number) {
    const link = access;
    if (!link) return;
    log = item;
    offset = start;
    show(LOG, waiting, false);
    work(async (current) => {
      const reply = await link.controller.request({
        kind: 'incidents',
        ...scope(),
        recording: item.id,
        offset: start,
      });
      if (!current()) return;
      if (reply.kind !== 'incidents') {
        problem(reply.kind === 'failed' ? reply.reason : 'unavailable');
        return;
      }
      incidents = reply;
      const { records, latest } = listing(reply);
      const highlight = start === 0 ? latest : undefined;
      const label = highlight ? 'Last error · #' + String(highlight.order) : undefined;
      const rows = records.map((r, i) =>
        incidentRow(r, 'e' + String(i), r.order === highlight?.order ? label : undefined),
      );
      if (highlight && !records.some((r) => r.order === highlight.order))
        rows.unshift(incidentRow(highlight, 'latest', label));
      if (start > 0) rows.unshift({ id: 'newer', label: 'Newer events' });
      if (reply.count > start + records.length) rows.push({ id: 'older', label: 'Older events' });
      if (item.closed)
        rows.push({
          id: 'remove',
          label: 'Remove this recording',
          effect: 'Review removal of this log only. Existing support copies stay.',
        });
      const status = reply.gaps ? ' · Events missing or unreadable' : '';
      const lead =
        String(reply.count) +
        (reply.count === 1 ? ' saved event' : ' saved events') +
        status +
        (reply.unconfirmed ? ' · End unconfirmed' : '');
      show(LOG, rows.length ? menu(rows, lead) : page([lead, 'No readable events yet.']), 'open', [
        refresh,
      ]);
    });
  }
  function chooseIncident(selected: DiagnosticRecord, fresh = true) {
    event = selected;
    const [, layer, operation, description] = DIAGNOSTIC_SITES[selected.site];
    const rows: PopupListRow[] = [
      {
        id: 'incident',
        label: 'Preview this incident',
        detail: '1 event',
        effect: description + ' Delivery ' + deliveryWord(selected.delivery) + '.',
      },
    ];
    if (selected.operation !== undefined)
      rows.push({
        id: 'operation',
        label: 'Include related attempts',
        effect: 'Only events with a verified link to this operation.',
      });
    rows.push(
      {
        id: 'window',
        label: 'Include nearby events',
        effect:
          'Up to 12 events within 30 seconds on either side in this recording. Unrelated events may appear.',
      },
      {
        id: 'environment',
        label: 'Include environment',
        detail: environment ? 'Yes' : 'No',
        effect: 'Optional CLI version, Node version and operating system only.',
        enterVerb: 'toggle',
      },
    );
    show(
      CHOOSE,
      menu(
        rows,
        '#' + String(selected.order) + ' · ' + layer + ' · ' + operation,
        'incident',
        fresh ? 'incident' : undefined,
      ),
      'preview',
    );
  }
  function preview(kind: Selection['scope']) {
    const link = access,
      item = log,
      selected = event,
      page = incidents;
    if (!link || !item || !selected || !page) return;
    work(async (current) => {
      const reply = await link.controller.request({
        kind: 'preview',
        ...scope(),
        stamp: page.stamp,
        selected: {
          scope: kind,
          order: selected.order,
          recording: item.id,
          environment,
          ...(selected.operation !== undefined ? { operation: selected.operation } : {}),
        },
      });
      if (!current()) return;
      if (reply.kind !== 'preview') {
        problem(reply.kind === 'failed' ? reply.reason : 'uncertain');
        return;
      }
      const text = link.format(reply.output);
      if (Buffer.byteLength(text) !== reply.bytes) {
        problem('changed');
        return;
      }
      const count =
        String(reply.output.lines.length) +
        (reply.output.lines.length === 1 ? ' event' : ' events');
      review(
        {
          step: PREVIEW,
          ticket: reply.ticket,
          prompt: 'Save the reviewed private copy · ' + String(reply.bytes) + ' bytes?',
        },
        [
          'Private copy · ' + count + ' · ' + String(reply.bytes) + ' bytes · UTF-8',
          destination(reply.path),
          'Nothing is sent. Absolute times and identifying details are omitted. Lines wrap for display.',
          'Start of report',
          ...text.split('\n'),
          'End of report',
        ],
      );
    });
  }
  function remove(selected: Reply<'removal'>['selected']) {
    const link = access;
    if (!link) return;
    work(async (current) => {
      const reply = await link.controller.request({ kind: 'remove', ...scope(), selected });
      if (!current()) return;
      if (reply.kind !== 'removal') {
        problem(reply.kind === 'failed' ? reply.reason : 'unavailable');
        return;
      }
      const report = selected.kind === 'report';
      review(
        {
          step: REMOVE,
          ticket: reply.ticket,
          prompt: report
            ? 'Permanently remove this support report?'
            : 'Permanently remove this closed recording?',
          removing: selected.kind,
        },
        [
          report
            ? 'Remove this saved support report'
            : 'Remove this closed recording and all its parts',
          when(reply.at) + ' · ' + String(reply.bytes) + ' bytes',
          destination(reply.path),
          ...(report ? [] : ['Recording reference · ' + selected.item]),
          report ? 'The source recording stays intact.' : 'Saved reports stay intact.',
          'Removal cannot be undone. Chat history stays unchanged.',
        ],
      );
    });
  }
  function activate(id: string) {
    switch (id) {
      case 'repair':
        repair();
        return;
      case 'mode':
        if (state?.active) save(true);
        else if (state) prepare(state.settings, true);
        return;
      case 'save':
        save(false);
        return;
      case 'logs':
        readLibrary(0);
        return;
      case 'folder':
      case 'minutes':
      case 'days':
      case 'interval':
        preference(id, false);
    }
  }
  function libraryItem(id: string) {
    if (id === 'places' && state) {
      show(
        PLACES,
        menu(
          state.places.map((target, i) => ({
            id: String(i),
            label: 'Folder ' + String(i + 1),
            detail: concisePath(target, 40),
            effect: concisePath(target, 100),
          })),
          'Choose a saved log folder',
          String(place),
        ),
      );
      return;
    }
    if (!collection) {
      back();
      return;
    }
    const index = Number(id.slice(1));
    if (id.startsWith('l')) {
      const item = collection.logs[index];
      if (item) readLog(item, 0);
    } else if (id.startsWith('r')) {
      const item = collection.reports[index];
      if (item) remove({ kind: 'report', item: item.name.slice(8, -4) });
    } else back();
  }
  function inspect(id: string) {
    if (!log || !incidents) return;
    if (id === 'older') {
      readLog(log, offset + incidents.lines.length);
      return;
    }
    if (id === 'newer') {
      readLog(log, Math.max(0, offset - 32));
      return;
    }
    if (id === 'remove') {
      remove({ kind: 'log', item: log.id });
      return;
    }
    const { records, latest } = listing(incidents);
    const selected = id === 'latest' ? latest : records[Number(id.slice(1))];
    if (!selected) {
      readLibrary(place);
      return;
    }
    environment = false;
    chooseIncident(selected);
  }
  function confirmReview(step: number, prompt: string) {
    if (!ctx.reportRead()) {
      ctx.notify('Read every page before confirming.');
      return;
    }
    ctx.discardNotices();
    ctx.setContent(step, { kind: 'report', lines: [prompt], safetyNotice: warning }, [], false);
    if (!ctx.armReviewedChord()) problem('changed');
  }
  function answer(id: string, entry?: string) {
    if (running) return;
    const step = ctx.stepIndex();
    if (pending && step === pending.step) {
      return confirmReview(step, pending.prompt);
    }
    switch (step) {
      case MAIN:
        activate(id);
        return;
      case DONE:
      case PATH:
        back();
        return;
      case PREF:
        choosePreference(id);
        return;
      case FOLDER: {
        const path = access && entry && folder(access.home, entry);
        if (!path || !state) {
          ctx.notify('Use an absolute path or ~/. Go back for the default.');
          return;
        }
        prepare({ ...state.settings, folder: path });
        return;
      }
      case INTERVAL: {
        const interval = Number(entry);
        if (!state || !entry || !/^[1-9]\d{0,2}$/u.test(entry) || interval > 300) {
          ctx.notify('Use a whole number from 1 to 300.');
          return;
        }
        prepare({ ...state.settings, interval });
        return;
      }
      case PLACES:
        readLibrary(Number(id));
        return;
      case LIBRARY:
        libraryItem(id);
        return;
      case LOG:
        inspect(id);
        return;
      case CHOOSE:
        if (id === 'environment' && event) {
          environment = !environment;
          chooseIncident(event, false);
        } else if (id === 'window' || id === 'operation' || id === 'incident') preview(id);
    }
  }
  const opened = request.host.openForUser(
    {
      id: 'diagnostics',
      title: '/settings diagnostics',
      origin: request.origin,
      rail: 'path',
      steps,
    },
    {
      enter: (_, row, entry) => answer(row?.id ?? '', entry),
      chord: confirm,
      chordRefused: () => ctx.notify('Nothing changed. Review again to confirm.'),
      chordDenied: () => ctx.notify('Cancelled. Nothing changed.'),
      control(_, key, row) {
        if (running) return;
        if (key === 'r') {
          if (ctx.stepIndex() === LOG && log) readLog(log, 0);
          else if (ctx.stepIndex() === LIBRARY) readLibrary(place);
          else load();
        }
        if (ctx.stepIndex() !== MAIN) return;
        if (key === 'f') {
          try {
            show(
              PATH,
              page([
                'Operator config',
                destination(port.target),
                'Diagnose mode has separate local settings.',
              ]),
              'back',
            );
          } catch {
            ctx.notify('The complete path cannot be shown.');
          }
        }
        if (key === 'd') {
          const key = row?.id;
          if (key === 'folder' || key === 'minutes' || key === 'days' || key === 'interval')
            preference(key, true);
          else ctx.notify('Choose a preference to review its default.');
        }
      },
      stepChanged(_, from, to) {
        ++epoch;
        running = false;
        if (pending?.step === from) pending = undefined;
        if (to === MAIN) {
          back();
          refreshOverview();
        }
      },
      closed(reason) {
        ++epoch;
        pending = undefined;
        clearInterval(refreshTimer);
        unsubscribe?.();
        if (reason === 'escape') request.returnToSettings?.();
      },
    },
  );
  if (opened.opened) {
    ctx = opened.context;
    refreshTimer = setInterval(refreshOverview, 1000);
    refreshTimer.unref();
    load();
  }
  return opened;
}

/**
 * The `/permissions` popup's state machine in a chat ([ADR-0137](../../../../docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)
 * §2, [ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3, §6, §10): what is read when,
 * what each key does and what a confirmed withdrawal does. Loaded with the settings popups (`settings-session.ts`); its words are
 * `permissions-popup.ts`.
 *
 * **Reading.** The lists are read when the popup opens and again after each withdrawal, synchronously (the session's approvals are in this
 * process, as they were for the sheet), through the chat's own port (`createPermissionsPort`, which never throws and
 * says what it could not read in a sentence). A port that throws anyway is a defect: the step says so and offers nothing; it never shows a list
 * it could not read.
 *
 * **A withdrawal is two keys, and the second is answered by the host.** `[d]` (or `Del`) on a row arms its line: the line names the row and what
 * withdrawing it changes, and is answered by `Enter` through the popup host's guard and by nothing else (`chord.key: 'enter'`: its frame seen
 * at least 800 ms before, at most 10 s before, no key typed since `[d]`, nothing typed before `[d]` since the last arrow key; the guard's numbers
 * and rules are the host's, not this module's). At the answer, and only then, this module withdraws the row it armed, by its identity (a
 * session approval's exact argv, the verify kind, a tool's id), reads the lists again, goes back to them and announces the result on the HOST's
 * channel (`SettingsPort.announce`), which outlives the popup. Nothing is written into the transcript or a Home notice.
 *
 * **Session approvals.** A withdrawal removes a session approval, the verify kind or a tool approval; it can make the chat ask more, never less.
 * It writes nothing to disk: the cache is in memory. A port that threw says its code only on the host channel. The bare Home has no session,
 * so its local command report has no row to withdraw. Web and MCP editors are separate child steps.
 */

import { keyToken } from '../render/tui/legend.js';
import type {
  PermissionEntry,
  PermissionsSnapshot,
  WithdrawAnswer,
} from '../permissions/chat-permissions.js';
import { openAccessOverview } from './access-overview.js';
import {
  DECISIONS_CONTROL,
  recentDecisionsContent,
  entryOfRow,
  PERMISSIONS_STEP,
  PERMISSIONS_UNREADABLE_AGAIN_CONTENT,
  PERMISSIONS_UNREADABLE_CONTENT,
  homePermissionsContent,
  permissionsContent,
  permissionsControls,
  permissionsSpec,
  permissionReview,
  WITHDRAW_CONTROL,
  withdrawLineContent,
  withdrawnAnnouncement,
  withdrawRefusedText,
} from './permissions-popup.js';
import type { PopupContext, PopupHandlers, PopupOpenResult } from './popup-host.js';
import { faultCode, popupFailure, startPopupWork } from './popup-work.js';
import type { SettingsOpenRequest } from './settings-port.js';

/** The answer a withdrawal gets when the port itself throws: nothing is known to have changed. */
const WITHDRAW_FAULT: WithdrawAnswer = {
  tone: 'failed',
  text: 'Could not withdraw that row; nothing changed.',
};

/** Open the `/permissions` popup over `request.host` with the chat's port; see the module header. */
export function openPermissionsPopup(request: SettingsOpenRequest): PopupOpenResult {
  if (request.port.operator)
    return openAccessOverview(request, (parent, back) => {
      openCommands(request, parent, back);
    });
  return openCommands(request);
}

function openCommands(
  request: SettingsOpenRequest,
  parent?: PopupContext,
  back?: () => void,
): PopupOpenResult {
  const { host, port, origin } = request;
  const permissions = port.permissions;
  if (permissions === undefined) return { opened: false, reason: 'closed' };
  /** The lists as last read: what the rows on screen were built from, so a row's id names its entry. */
  let snapshot: PermissionsSnapshot | undefined;
  /** The entry the line was armed for, while it is up. */
  let armed: PermissionEntry | undefined;
  let inspected: PermissionEntry | undefined;
  const detail = 3;
  /** The bare Home has no chat: a `project` port draws the Home's read-only report (the repository's allowlist), which has no row and no key. */
  const forHome = permissions.port.surface === 'project';
  /** The lists read now, or `undefined` when the port threw (a defect: nothing it could not read is shown). */
  const read = (): PermissionsSnapshot | undefined => {
    try {
      return permissions.port.load();
    } catch (cause) {
      popupFailure(cause);
      return undefined;
    }
  };

  /** Read the lists and put them in the first step, with what the last withdrawal said; `[d]` only while there is a row. */
  const land = (context: PopupContext, result?: WithdrawAnswer): void => {
    snapshot = read();
    if (snapshot === undefined) {
      context.setContent(
        PERMISSIONS_STEP.list,
        result === undefined
          ? PERMISSIONS_UNREADABLE_CONTENT
          : PERMISSIONS_UNREADABLE_AGAIN_CONTENT,
        [],
      );
      return;
    }
    const local = forHome ? [] : permissionsControls(snapshot);
    const summary = forHome
      ? homePermissionsContent(snapshot, permissions.confinement?.peek())
      : permissionsContent(
          snapshot,
          permissions.mode?.() ?? 'ask',
          result,
          permissions.confinement?.peek(),
          permissions.autoAccepted?.(),
        );
    context.setContent(
      PERMISSIONS_STEP.list,
      summary,
      local,
      parent && summary.kind === 'list' ? 'inspect' : false,
    );
  };

  const handlers: PopupHandlers = {
    enter(context, row) {
      if (!parent || !snapshot || context.stepIndex() !== PERMISSIONS_STEP.list) return;
      const entry = entryOfRow(snapshot, row);
      if (!entry) return;
      inspected = entry;
      context.setContent(detail, permissionReview(entry, snapshot), [WITHDRAW_CONTROL]);
      context.goToStep(detail);
    },
    control: (context, key, row) => {
      if (context.stepIndex() === detail && key === 'd' && inspected) {
        if (!context.reportRead())
          return context.notify('Read the approval review before withdrawing.');
        armed = inspected;
        inspected = undefined;
        context.setContent(PERMISSIONS_STEP.withdraw, withdrawLineContent(armed));
        context.goToStep(PERMISSIONS_STEP.withdraw);
        return;
      }
      if (context.stepIndex() !== PERMISSIONS_STEP.list) return;
      if (key === DECISIONS_CONTROL.key && snapshot?.decisions !== undefined) {
        context.setContent(PERMISSIONS_STEP.decisions, recentDecisionsContent(snapshot.decisions));
        context.goToStep(PERMISSIONS_STEP.decisions);
        return;
      }
      if (key !== WITHDRAW_CONTROL.key) return;
      const entry = snapshot === undefined ? undefined : entryOfRow(snapshot, row);
      if (entry === undefined) return;
      const review = parent && snapshot ? permissionReview(entry, snapshot) : undefined;
      if (review && review.lines.length > 9) {
        inspected = entry;
        context.setContent(detail, review, [WITHDRAW_CONTROL]);
        context.goToStep(detail);
        return;
      }
      armed = entry;
      context.setContent(PERMISSIONS_STEP.withdraw, review ?? withdrawLineContent(entry));
      context.goToStep(PERMISSIONS_STEP.withdraw);
    },
    chord: (context) => {
      const entry = armed;
      armed = undefined;
      if (entry === undefined) return;
      let answer: WithdrawAnswer;
      let code: string | undefined;
      try {
        answer = permissions.port.withdraw(entry);
      } catch (cause) {
        popupFailure(cause);
        answer = WITHDRAW_FAULT;
        code = faultCode(cause);
      }
      // The lists read again, then back to them, then the result: on the host's channel, once the line (which holds it) is gone.
      land(context, answer);
      context.goToStep(PERMISSIONS_STEP.list);
      port.announce(withdrawnAnnouncement(entry, answer, code));
    },
    // However it closed (never an answer): a bare `relavium permissions` ends with it, which is the opener's to know.
    closed: (reason) => {
      if (reason === 'escape') back?.();
      if (!parent) request.closed?.();
    },
    // Not an answer: the host disarmed the line, or refused the `[d]` that would have armed it. Nothing was withdrawn, and the person is told
    // why. (`armed` is read only by the line's answer, which the host gives only on a line `[d]` armed afresh, so a disarmed one needs no reset.)
    chordRefused: (context, reason) => {
      armed = undefined;
      context.notify(
        parent
          ? `Nothing changed. Press ${keyToken('d')} again, then wait for ${keyToken('Enter')}.`
          : withdrawRefusedText(reason),
      );
    },
  };

  const open = parent?.openChild ?? host.openForUser;
  const spec = permissionsSpec(origin, { kind: 'loading', what: 'Reading the permissions' }, []);
  const opened = open(
    parent
      ? {
          ...spec,
          title: 'Commands and tools',
          steps: [
            ...spec.steps,
            { name: 'Approval', back: 0, content: { kind: 'report', lines: [] } },
          ],
        }
      : spec,
    handlers,
  );
  if (!opened.opened) return opened;
  const { context } = opened;
  const confinement = permissions.confinement;
  // Home follows the current preferences for new chats. A chat keeps its own settings.
  if (
    confinement !== undefined &&
    (forHome || confinement.currentProject || confinement.peek() === undefined)
  ) {
    startPopupWork(
      port.workOwner,
      async () => {
        await confinement.detect(context.signal).catch((cause: unknown) => {
          if (!context.signal.aborted) throw cause;
        });
        if (!context.signal.aborted) land(context);
      },
      () => {
        if (!context.signal.aborted) land(context);
      },
    );
  } else land(context);
  return opened;
}

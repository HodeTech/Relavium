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

import type {
  PermissionEntry,
  PermissionsSnapshot,
  WithdrawAnswer,
} from '../permissions/chat-permissions.js';
import { keyHint } from '../render/tui/legend.js';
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
  WITHDRAW_CONTROL,
  withdrawLineContent,
  withdrawnAnnouncement,
  withdrawRefusedText,
} from './permissions-popup.js';
import type { PopupContent } from './frame-model.js';
import { openWebAccess } from './web-access-session.js';
import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import { openMcpManagement } from './mcp-management-session.js';
import type { PopupContext, PopupHandlers, PopupOpenResult } from './popup-host.js';
import { faultCode, startPopupWork } from './popup-work.js';
import type { SettingsOpenRequest } from './settings-port.js';

/** The answer a withdrawal gets when the port itself throws: nothing is known to have changed. */
const WITHDRAW_FAULT: WithdrawAnswer = {
  tone: 'failed',
  text: 'Could not withdraw that row; nothing changed.',
};

/** Open the `/permissions` popup over `request.host` with the chat's port; see the module header. */
export function openPermissionsPopup(request: SettingsOpenRequest): PopupOpenResult {
  const { host, port, origin } = request;
  const permissions = port.permissions;
  if (permissions === undefined) return { opened: false, reason: 'closed' };
  /** The lists as last read: what the rows on screen were built from, so a row's id names its entry. */
  let snapshot: PermissionsSnapshot | undefined;
  /** The entry the line was armed for, while it is up. */
  let armed: PermissionEntry | undefined;
  /** The bare Home has no chat: a `project` port draws the Home's read-only report (the repository's allowlist), which has no row and no key. */
  const forHome = permissions.port.surface === 'project';
  const web = port.operator?.web;
  const { models, operator } = port;
  const switchModel = models?.switchModel;
  const activeMode = operator?.activeMode;
  const refreshTools =
    web?.runtimeTools && models?.scope === 'chat' && switchModel && activeMode
      ? () => {
          const modelId = models.current();
          const provider = models.currentProvider();
          const effort = models.currentEffort();
          if (!modelId || !provider)
            return port.announce('No active model. Open a new chat to refresh tools.');
          const mode = activeMode();
          if (mode === 'plan')
            return port.announce('Switch to Ask before connecting network tools.');
          switchModel({
            modelId,
            provider,
            refreshTools: mode === 'auto' && web.configuredAuto?.() ? 'configured-auto' : mode,
            ...(effort ? { reasoningEffort: effort } : {}),
          });
        }
      : undefined;
  const network = [
    ...(web === undefined ? [] : [{ key: 'w', verb: 'Web access' }]),
    ...(port.operator?.mcp === undefined
      ? []
      : [{ key: 'm', verb: refreshTools ? 'MCP' : 'MCP permissions' }]),
    ...(refreshTools ? [{ key: 't', verb: 'Refresh tools' }] : []),
  ];

  /** The lists read now, or `undefined` when the port threw (a defect: nothing it could not read is shown). */
  const read = (): PermissionsSnapshot | undefined => {
    try {
      return permissions.port.load();
    } catch {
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
        network,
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
    // The 80-column legend prioritizes withdrawal. Keep network and history
    // shortcuts discoverable even when that leaves no room for another key.
    const shortcuts = keyHint(
      [...network, ...local.filter((control) => control.key !== 'd')].map(({ key, verb }) => ({
        keys: key,
        verb,
      })),
    );
    let content: PopupContent = summary;
    if (network.length && shortcuts) {
      if (summary.kind === 'list') content = { ...summary, lead: shortcuts };
      else if (summary.kind === 'report')
        content = { ...summary, lines: [shortcuts, '', ...summary.lines] };
      else if (summary.kind === 'empty')
        content = { kind: 'report', lines: [shortcuts, '', summary.what, summary.next] };
    }
    context.setContent(PERMISSIONS_STEP.list, content, [...local, ...network]);
  };

  const handlers: PopupHandlers = {
    control: (context, key, row) => {
      if (context.stepIndex() !== PERMISSIONS_STEP.list) return;
      const launch = (
        permissions: PopupContext,
        selection?: McpRegistrationSelection,
        returnToSearch?: (parent: PopupContext) => void,
      ) => {
        openMcpManagement(
          request,
          permissions,
          selection,
          (current) => {
            const reopened = openPermissionsPopup(request);
            if (reopened.opened) launch(reopened.context, current, returnToSearch);
          },
          returnToSearch,
        );
      };
      if (key === 't' && refreshTools) {
        context.close();
        refreshTools();
        return;
      }
      if (key === 'w' && web !== undefined) {
        const member = port.mode;
        openWebAccess(
          context,
          origin,
          web,
          port.workOwner,
          operator?.mcp ? launch : undefined,
          undefined,
          refreshTools
            ? {
                refresh: refreshTools,
                ...(member?.scope === 'chat' ? { ask: () => member.apply('ask') } : {}),
              }
            : undefined,
          (message) => {
            const opened = openPermissionsPopup(request);
            if (!opened.opened) {
              port.announce(message);
              return undefined;
            }
            opened.context.notifyHost(message);
            return opened.context;
          },
        );
        return;
      }
      if (key === 'm' && port.operator?.mcp !== undefined) {
        launch(context);
        return;
      }
      if (key === DECISIONS_CONTROL.key && snapshot?.decisions !== undefined) {
        context.setContent(PERMISSIONS_STEP.decisions, recentDecisionsContent(snapshot.decisions));
        context.goToStep(PERMISSIONS_STEP.decisions);
        return;
      }
      if (key !== WITHDRAW_CONTROL.key) return;
      const entry = snapshot === undefined ? undefined : entryOfRow(snapshot, row);
      if (entry === undefined) return;
      armed = entry;
      context.setContent(PERMISSIONS_STEP.withdraw, withdrawLineContent(entry));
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
        answer = WITHDRAW_FAULT;
        code = faultCode(cause);
      }
      // The lists read again, then back to them, then the result: on the host's channel, once the line (which holds it) is gone.
      land(context, answer);
      context.goToStep(PERMISSIONS_STEP.list);
      port.announce(withdrawnAnnouncement(entry, answer, code));
    },
    // However it closed (never an answer): a bare `relavium permissions` ends with it, which is the opener's to know.
    closed: () => {
      request.closed?.();
    },
    // Not an answer: the host disarmed the line, or refused the `[d]` that would have armed it. Nothing was withdrawn, and the person is told
    // why. (`armed` is read only by the line's answer, which the host gives only on a line `[d]` armed afresh, so a disarmed one needs no reset.)
    chordRefused: (context, reason) => {
      context.notify(withdrawRefusedText(reason));
    },
  };

  const opened = host.openForUser(
    permissionsSpec(origin, { kind: 'loading', what: 'Reading the permissions' }, []),
    handlers,
  );
  if (!opened.opened) return opened;
  const { context } = opened;
  const confinement = permissions.confinement;
  if (confinement !== undefined && confinement.peek() === undefined) {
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

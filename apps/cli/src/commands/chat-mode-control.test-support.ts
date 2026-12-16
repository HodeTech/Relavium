import { randomUUID } from 'node:crypto';
import { noInstructions } from '../instructions/options.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  SessionStreamHandleEvent,
  ToolApprovalDecision,
  ToolApprovalLiveContext,
  ToolApprovalRequest,
} from '@relavium/core';
import { vi } from 'vitest';

import type { AutoAcceptance } from '../chat/auto-acceptance.js';
import { acceptanceStub } from '../chat/auto-acceptance.test-support.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import type { DisplayPathRoots } from '../render/notation.js';
import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { createChatModeControl, type ChatModeControl } from './chat.js';

/** The two lifecycle events that put a store's turn status to `running` and back to `idle`. */
export const TURN_STARTED: SessionStreamHandleEvent = {
  type: 'session:turn_started',
  sessionId: 'mode-control',
  sequenceNumber: 1,
  timestamp: '2026-11-17T00:00:00.000Z',
};
export const TURN_COMPLETED: SessionStreamHandleEvent = {
  type: 'session:turn_completed',
  sessionId: 'mode-control',
  sequenceNumber: 2,
  timestamp: '2026-11-17T00:00:01.000Z',
  stopReason: 'stop',
  tokensUsed: { input: 1, output: 1 },
};

export interface RealModeControl {
  readonly store: ChatStoreController;
  /** The control `relavium chat` and the Home both receive: the one that owns the footer and the turn policy. */
  readonly control: ChatModeControl;
  /** How many turn policies the session was given: one for the initial mode, one more per mode that really applied. */
  readonly policyPushes: () => number;
  /** The turn policy the session holds now (the last one pushed), whose `confirm` is what decides a governed call. */
  readonly policy: () =>
    | {
        readonly confirm?: (
          request: ToolApprovalRequest,
          signal?: undefined,
          live?: ToolApprovalLiveContext,
        ) => Promise<ToolApprovalDecision>;
      }
    | undefined;
  readonly workspace: string;
  readonly built: Awaited<ReturnType<typeof buildChatSession>>;
  /** What the control announced on its host's notification channel (`announce`), in order: the texts, whatever their topic. */
  readonly announced: readonly string[];
  readonly dispose: () => Promise<void>;
}

/**
 * The production mode control over a real built session and store (default `ask` start), so a surface test can press
 * Shift+Tab and observe the footer mode, the turn policy the session received and the notice — not a stub of them.
 */
export async function realModeControl(options?: {
  /**
   * What the command card shortens the session workspace against (the project and the home), as the chat handler passes it; a function
   * when the roots depend on the workspace, which the helper creates.
   */
  readonly commandPaths?: DisplayPathRoots | ((workspace: string) => DisplayPathRoots);
  /** `false` builds the control with NO notification channel (a host that has none); by default it has the chat handler's. */
  readonly announce?: false;
  /** The operator's acceptance of `auto`'s risks (ADR-0174 §3); by default the current text is accepted, so a test of a mode change can reach `auto`. */
  readonly autoAcceptance?: AutoAcceptance;
  /** Chat settings laid over the defaults (the reviewer's `[reviewer]` section, for one). */
  readonly chat?: Partial<ReturnType<typeof resolveConfig>['chat']>;
}): Promise<RealModeControl> {
  const workspace = mkdtempSync(join(tmpdir(), 'relavium-mode-control-'));
  const built = await buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: { ...resolveConfig({}).chat, ...options?.chat },
    operatorHomeDir: workspace,
    outputStoreFactory: () => Promise.resolve(undefined),
    agentRef: undefined,
    cwd: workspace,
    projectConfigDir: undefined,
    providers: {
      ...scriptedResolver([]),
      endpointKind: () => 'official',
      captureConnection: () => () => true,
    },
    now: Date.now,
    uuid: randomUUID,
  });
  const pushes = vi.spyOn(built.session, 'setTurnPolicy');
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  // The host's channel, as the chat handler gives it (it always has one): a control with none says a refusal in the transcript instead.
  const announced: string[] = [];
  const control = createChatModeControl(built, store, {
    ...(options?.announce === false
      ? {}
      : {
          announce: (text: string) => {
            announced.push(text);
          },
        }),
    autoAcceptance: options?.autoAcceptance ?? acceptanceStub().acceptance,
    commandPaths:
      typeof options?.commandPaths === 'function'
        ? options.commandPaths(workspace)
        : options?.commandPaths,
  });
  return {
    store,
    control,
    policyPushes: () => pushes.mock.calls.length,
    policy: () => pushes.mock.calls.at(-1)?.[0],
    workspace,
    built,
    announced,
    dispose: async () => {
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
      rmSync(workspace, { recursive: true, force: true });
    },
  };
}

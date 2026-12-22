import { legendStates } from '../frames.js';
import { MarkdownStream } from '../../../markdown/stream.js';
import { label, type Producer, type Recorder } from '../golden.js';
import { isHintShaped } from '../hint-shape.js';
import { CHAT_MODES } from '@relavium/shared';
import { effortUnavailableNote } from '../../../../chat/effort-notice.js';
import { STARTING_MODE_HINT } from '../../../../chat/starting-mode-hint.js';
import {
  commandsOf,
  placementOf,
  type PaletteSurface,
} from '../../../../commands/repl-commands.js';
import {
  providerKeyAvailabilityMessage,
  providerRowHint,
  type ProviderKeyAvailability,
} from '../../../../engine/providers.js';
import type { Surface } from '../../../surface.js';
import { AttachmentBar } from '../../attachment-bar.js';
import { ChatView, idleHint, runningHint, type ChatHost } from '../../chat-ink.js';
import { MODE_CHANGE_RUNNING_NOTICE, emptyEditor } from '../../chat-input.js';
import { formatBusyLine, formatReasoningPanel, streamingAbortHint } from '../../chat-projection.js';
import { createChatStore } from '../../chat-store.js';
import { spinnerFrame } from '../../format.js';
import { FULLSCREEN_TRANSCRIPT_BOUND, type SessionViewState } from '../../session-view-model.js';
import { shellDenyHint } from '../../shell.js';
import {
  EMPTY_QUEUE,
  enqueueDraft,
  pauseQueue,
  type QueueControls,
  type QueueState,
} from '../../type-ahead-queue.js';

/**
 * The chat's own hints ([ADR-0057](../../../../../../../docs/decisions/0057-cli-chat-modes-and-per-tool-approval.md),
 * [ADR-0122](../../../../../../../docs/decisions/0122-the-home-is-the-interactive-product.md)) and the sentences elsewhere that name a key:
 * the idle prompt's hint bar, the in-flight busy line and its abort hint, the reasoning panel's toggle, the interrupt line, the notice a
 * mode change refuses with, the shell deny hint, the attachment bar, the registry's descriptions, and the provider and effort notices.
 */

export const CHAT_MISC_PRODUCERS: readonly Producer[] = [
  {
    id: 'chat-view-hints',
    file: 'render/tui/chat-ink.tsx',
    describe:
      'the chat view’s hint rows (idle bar, busy line, Interrupting line, display-paused line, thinking toggle) by running x draft x armed x approval x compaction x command x reasoning, drawn with and without colour',
  },
  {
    id: 'chat-idle-hint',
    file: 'render/tui/chat-ink.tsx',
    describe:
      '`idleHint(armed, emptyDraft, host)` and `runningHint(armed, host)`: the prompt’s hint bar for its states, in the stand-alone chat and in the chat the Home hosts',
  },
  {
    id: 'chat-busy-line',
    file: 'render/tui/chat-projection.ts',
    describe:
      'the in-flight busy line (`… · Esc to stop`) and the abort hint under streamed content, by what the turn is doing',
  },
  {
    id: 'chat-reasoning-header',
    file: 'render/tui/chat-projection.ts',
    describe: 'the reasoning panel’s header with its `Ctrl+T` toggle, collapsed and expanded',
  },
  {
    id: 'chat-input-notice',
    file: 'render/tui/chat-input.ts',
    describe: 'the notice `Shift+Tab` answers with while a turn runs',
  },
  {
    id: 'shell-deny-hint',
    file: 'render/tui/shell.ts',
    describe: 'the line a refused `!` command leaves, which names `Shift+Tab` in plan mode',
  },
  {
    id: 'attachment-bar',
    file: 'render/tui/attachment-bar.tsx',
    describe: 'the chip bar above the prompt and its `Esc to clear` tail',
  },
  {
    id: 'repl-command-words',
    file: 'commands/repl-commands.ts',
    describe:
      'the registry words that name a key (a command’s description on a surface, its reject hint), by surface',
  },
  {
    id: 'provider-key-hints',
    file: 'engine/providers.ts',
    describe:
      'the provider row’s hint (`Enter to review it`) and the no-key remedy sentence, by key status and surface',
  },
  {
    id: 'effort-unavailable-note',
    file: 'chat/effort-notice.ts',
    describe:
      'the reasoning-effort note that names `Ctrl+R` (TUI) or a shell command (shell) for a model the catalog does not know',
  },
  {
    id: 'starting-mode-hint',
    file: 'chat/starting-mode-hint.ts',
    describe:
      'the one-time notice that names `Shift+Tab` and `/mode` when a chat starts in ask mode',
  },
];

// ── the chat view ────────────────────────────────────────────────────────────────────────────────────────────────────────

const base = (): SessionViewState =>
  createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND).getSnapshot().state;

interface ChatCase {
  readonly state: string;
  readonly running?: boolean;
  readonly text?: string;
  readonly armed?: boolean;
  readonly patch?: Partial<SessionViewState>;
  readonly busyCommand?: string;
  readonly suspended?: boolean;
  readonly reasoningVisible?: boolean;
  /** Characters the markdown stream was given: the answer is drawn through it, with an `…` once it holds more than it keeps live. */
  readonly streamed?: number;
  /** The chat's host: the Home's chat (the second `Ctrl+C` goes back to the Home) or the stand-alone chat. Absent ⇒ stand-alone. */
  readonly host?: ChatHost;
  /** A sheet is docked below the chat (ADR-0147 §1): it takes the prompt block's place, so the chat draws no hint of its own. */
  readonly cardDocked?: boolean;
  readonly reports?: boolean;
  readonly queue?: QueueState;
  readonly queueControls?: QueueControls['kind'];
}

const queued = enqueueDraft(EMPTY_QUEUE, 'review the changes', [], true);
if (typeof queued === 'string') throw new Error(queued);

const CHAT_CASES: readonly ChatCase[] = [
  { state: 'idle, empty draft' },
  { state: 'idle rename shortcut', queueControls: 'prefix' },
  { state: 'idle rename or queue shortcut', queueControls: 'prefix', queue: queued },
  { state: 'draft with selected report', reports: true, text: 'Compare' },
  { state: 'idle, a draft', text: 'hello' },
  { state: 'idle, armed', armed: true },
  { state: 'running, before the first token', running: true, patch: { turnStartedAtMs: 0 } },
  {
    state: 'running with a waiting queue',
    running: true,
    queue: queued,
    patch: { status: 'running' },
  },
  {
    state: 'queue shortcut prefix',
    running: true,
    queue: queued,
    queueControls: 'prefix',
    patch: { status: 'running' },
  },
  {
    state: 'queue removal preview',
    running: true,
    queue: queued,
    queueControls: 'remove',
    patch: { status: 'running' },
  },
  { state: 'idle with a paused queue', queue: pauseQueue(queued) },
  {
    state: 'idle with a paused queue and a draft',
    text: 'another message',
    queue: pauseQueue(queued),
  },
  { state: 'armed with a paused queue', armed: true, queue: pauseQueue(queued) },
  {
    state: 'running, armed (Interrupting)',
    running: true,
    armed: true,
    patch: { turnStartedAtMs: 0 },
  },
  {
    state: 'running, the model is reasoning',
    running: true,
    patch: { turnStartedAtMs: 0, liveReasoning: 'thinking about it' },
  },
  {
    state: 'running, reasoning panel expanded',
    running: true,
    reasoningVisible: true,
    patch: { turnStartedAtMs: 0, liveReasoning: 'thinking about it' },
  },
  { state: 'running, answer streaming', running: true, patch: { liveTokens: 'The answer so far' } },
  {
    state: 'running, answer streaming through the markdown stream',
    running: true,
    streamed: 20,
    patch: { liveTokens: 'The answer so far' },
  },
  {
    state: 'running, a long answer streaming (the head is elided)',
    running: true,
    streamed: 6000,
    patch: { liveTokens: 'The answer so far' },
  },
  {
    // The approval's sheet is docked: the chat draws no hint and no busy line (the sheet's key lines are the legend, ADR-0147 §1).
    state: 'running, waiting for an approval',
    running: true,
    cardDocked: true,
    patch: { turnStartedAtMs: 0, approvalSinceMs: 1000 },
  },
  { state: 'running, compacting the conversation', running: true, patch: { compacting: true } },
  { state: 'running, a ! command', running: true, busyCommand: 'npm test' },
  { state: 'running, display paused', running: true, suspended: true },
  // The chat the Home hosts: the hint row names the Home (the second `Ctrl+C` goes back to it), in each state that changes the words.
  { state: 'in the Home’s chat, idle, empty draft', host: 'home-chat' },
  { state: 'in the Home’s chat, idle, a draft', host: 'home-chat', text: 'hello' },
  { state: 'in the Home’s chat, idle, armed', host: 'home-chat', armed: true },
  {
    state: 'in the Home’s chat, running',
    host: 'home-chat',
    running: true,
    patch: { turnStartedAtMs: 0 },
  },
  {
    state: 'in the Home’s chat, running, armed (Interrupting)',
    host: 'home-chat',
    running: true,
    armed: true,
    patch: { turnStartedAtMs: 0 },
  },
];

/** A markdown stream that was given `characters` characters of an answer, as the chat's live turn holds one. */
function streamOf(characters: number): MarkdownStream {
  const stream = new MarkdownStream();
  stream.append('word '.repeat(Math.ceil(characters / 5)).slice(0, characters));
  return stream;
}

const chatView = (item: ChatCase, color: boolean) => {
  const head = item.queue?.items[0];
  const store =
    head === undefined && item.queueControls === undefined
      ? undefined
      : createChatStore(color, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
  const queueControls = () => {
    if (item.queueControls === 'prefix' && !item.running)
      return { kind: 'prefix', head, rename: true } as const;
    if (head === undefined || item.queueControls === undefined) return undefined;
    return { kind: item.queueControls, head } as const;
  };
  return (
    <ChatView
      state={{ ...base(), ...item.patch }}
      tick={0}
      nowMs={5000}
      color={color}
      editor={
        item.text === undefined ? emptyEditor() : { text: item.text, cursor: item.text.length }
      }
      running={item.running === true}
      {...(item.queue === undefined ? {} : { queue: item.queue })}
      resultChips={
        item.reports
          ? {
              labels: ['Review'],
              mode: 'ask',
              phase: 'draft',
              remove: () => undefined,
              clear: () => undefined,
              submit: () => Promise.resolve(),
            }
          : undefined
      }
      queueStore={store}
      queueControls={queueControls()}
      mode="ask"
      reasoningVisible={item.reasoningVisible === true}
      interruptArmed={item.armed === true}
      busyCommand={item.busyCommand}
      displaySuspended={item.suspended === true}
      markdown={item.streamed === undefined ? undefined : streamOf(item.streamed)}
      {...(item.host === undefined ? {} : { surface: item.host })}
      cardDocked={item.cardDocked === true}
      columns={100}
      terminalRows={30}
    />
  );
};

const chatViewHints: Recorder = () => {
  const out: Record<string, readonly string[]> = {};
  for (const item of CHAT_CASES) {
    Object.assign(
      out,
      legendStates(item.state, (color) => chatView(item, color), { columns: 100 }),
    );
  }
  return out;
};

const idle: Recorder = () => {
  const out: Record<string, string> = {};
  for (const armed of [false, true]) {
    for (const emptyDraft of [true, false]) {
      out[label({ armed, emptyDraft })] = idleHint(armed, emptyDraft);
      // The Home's chat names the Home where the stand-alone chat names the end of the chat; the other keys read the same.
      out[label({ armed, emptyDraft, host: 'home-chat' })] = idleHint(
        armed,
        emptyDraft,
        'home-chat',
      );
    }
  }
  // The hint row while a turn runs (`runningHint`): the same two states, in the same words, for each host.
  for (const host of ['standalone-chat', 'home-chat'] as const)
    for (const armed of [false, true])
      out[label({ running: true, armed, host })] = runningHint(armed, host);
  return out;
};

const busyLine: Recorder = () => {
  const spinner = spinnerFrame(0);
  const common = { spinner, liveTokens: '', liveTokensTruncated: false };
  const cases: Record<string, ReturnType<typeof formatBusyLine>> = {
    compacting: formatBusyLine({ ...common, compacting: true }),
    'a ! command': formatBusyLine({ ...common, compacting: false, busyCommand: 'npm test' }),
    // No 'waiting for an approval' state any more: the sheet's rule carries the wait (ADR-0147 §2).
    'working, no timer yet': formatBusyLine({ ...common, compacting: false }),
    working: formatBusyLine({ ...common, compacting: false, elapsedMs: 5000 }),
    thinking: formatBusyLine({
      ...common,
      compacting: false,
      elapsedMs: 5000,
      reasoningActive: true,
    }),
    'streaming content': formatBusyLine({ ...common, compacting: false, liveTokens: 'The answer' }),
  };
  const out: Record<string, readonly string[]> = {};
  for (const [state, line] of Object.entries(cases)) {
    out[state] = [
      line.text,
      `dim=${String(line.dim)}`,
      `abort hint: ${streamingAbortHint(line) ?? '(none)'}`,
    ];
  }
  return out;
};

const reasoningHeader: Recorder = () => {
  const out: Record<string, string> = {};
  for (const visible of [false, true]) {
    out[label({ visible })] = formatReasoningPanel({
      liveReasoning: 'thinking',
      liveReasoningTruncated: false,
      visible,
      columns: 80,
    }).header;
  }
  return out;
};

const inputNotice: Recorder = () => ({
  'a mode change while a turn runs': MODE_CHANGE_RUNNING_NOTICE,
});

const shellDeny: Recorder = () => {
  const cmd = { command: 'npm', args: ['test'] };
  const out: Record<string, string> = {};
  for (const mode of CHAT_MODES)
    out[label({ mode, allowlist: false })] = shellDenyHint(cmd, false, mode);
  out[label({ allowlist: true })] = shellDenyHint(cmd, true, 'ask');
  return out;
};

const attachmentBar: Recorder = () =>
  legendStates(
    'two chips',
    (color) => (
      <AttachmentBar
        color={color}
        attachments={[
          { kind: 'file', path: 'src/a.ts', content: 'x', sizeBytes: 1 },
          {
            kind: 'command',
            cmd: { command: 'npm', args: ['test'] },
            exitCode: 0,
            stdout: '',
            stderr: '',
          },
        ]}
      />
    ),
    { columns: 100 },
  );

// ── sentences elsewhere ──────────────────────────────────────────────────────────────────────────────────────────────────

const replWords: Recorder = () => {
  const out: Record<string, string> = {};
  for (const surface of [
    'home',
    'standalone-chat',
    'home-chat',
  ] as const satisfies readonly PaletteSurface[]) {
    for (const command of commandsOf(surface)) {
      const description = placementOf(command.name, surface)?.description ?? '';
      if (isHintShaped(description))
        out[label({ surface, command: command.name, field: 'description' })] = description;
      if (command.rejectHint !== undefined && isHintShaped(command.rejectHint))
        out[label({ surface, command: command.name, field: 'rejectHint' })] = command.rejectHint;
    }
  }
  return out;
};

const AVAILABILITIES: readonly (readonly [string, ProviderKeyAvailability])[] = [
  [
    'present-standard-not-allowed',
    {
      status: 'present-standard-not-allowed',
      source: { kind: 'standard-env', name: 'ANTHROPIC_API_KEY' },
      keychainHealth: 'available',
    },
  ],
  [
    'ineligible-custom-endpoint',
    {
      status: 'ineligible-custom-endpoint',
      source: { kind: 'standard-env', name: 'OPENAI_API_KEY' },
      keychainHealth: 'available',
    },
  ],
  ['unavailable', { status: 'unavailable', keychainHealth: 'unavailable' }],
  ['missing', { status: 'missing', keychainHealth: 'available' }],
  [
    'usable',
    {
      status: 'usable',
      source: { kind: 'keychain', label: 'OS keychain' },
      keychainHealth: 'available',
    },
  ],
];

const providerHints: Recorder = () => {
  const out: Record<string, string> = {};
  for (const [status, availability] of AVAILABILITIES) {
    out[label({ status, text: 'row hint' })] = providerRowHint(availability);
    // A usable key has no remedy to name: one surface says it all.
    const surfaces: readonly Surface[] =
      status === 'usable' ? ['home'] : ['home', 'home-chat', 'standalone-chat', 'shell'];
    for (const surface of surfaces) {
      out[label({ status, text: 'message', surface })] = providerKeyAvailabilityMessage(
        'anthropic',
        availability,
        surface,
      );
    }
  }
  return out;
};

const effortNote: Recorder = () => ({
  'surface=tui': effortUnavailableNote('some-new-model', 'tui'),
  'surface=shell': effortUnavailableNote('some-new-model', 'shell'),
});

const startingMode: Recorder = () => ({
  'a chat starts in ask mode': STARTING_MODE_HINT,
});

export const CHAT_MISC_RECORDERS = {
  'chat-view-hints': chatViewHints,
  'chat-idle-hint': idle,
  'chat-busy-line': busyLine,
  'chat-reasoning-header': reasoningHeader,
  'chat-input-notice': inputNotice,
  'shell-deny-hint': shellDeny,
  'attachment-bar': attachmentBar,
  'repl-command-words': replWords,
  'provider-key-hints': providerHints,
  'effort-unavailable-note': effortNote,
  'starting-mode-hint': startingMode,
} as const satisfies Readonly<Record<string, Recorder>>;

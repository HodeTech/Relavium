import { isAbsolute, relative } from 'node:path';

import { prepareProjectInit, type ProjectInitResult } from '../authoring/project-init.js';
import type { NoticeFlush } from '../engine/effect-retention.js';
import type { PreparedInstructionInit, PublishInstructionInit } from '../instructions/init.js';
import { POPUP_NOTICE_MAX_COLUMNS } from '../popups/geometry.js';
import { CliError } from '../process/cli-error.js';
import { flowText } from '../render/tui/flow-text.js';
import {
  NativePromptVisibilityRefusedError,
  type NativeChordPort,
  type NativePromptFlow,
  type NativePromptUi,
} from '../render/tui/native-prompt-channel.js';
import { displayWidth } from '../render/tui/viewport.js';
import { framedFlow, type FramedChordFlow } from './framed-flow.js';

/**
 * `/init` on the Home, drawn as a popup ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §1, §3, §6): the shell's own prepared initialization (`prepareProjectInit`), rehosted with no other input owner and no model call.
 *
 * - **The rail is `Check · Confirm · Done`.** The check is the folder looked at (nothing is asked there: it is done when the popup opens), the
 *   confirmation is the chord card that names every directory it would create and that no config or instruction file is written, and the
 *   Done step names what was created, project-relative, and what to type next. A folder that is already a project opens nothing: one
 *   notification says where it is.
 * - **`Ctrl+Y` creates; nothing else does** (§3: a project write is a chord). `Ctrl+N`, `Esc`, `Ctrl+C`, a closed Home and every key that is
 *   not a chord create nothing, and the guard layers of the chord card are the channel's, unchanged.
 * - **The write is behind the visibility proof.** The directories are created only while the wait that says so is the frame on screen,
 *   measured and flushed (`ui.assertVisible` inside `publish`, after the renderer's own flush); a terminal that no longer shows it holds the
 *   write until it does again, or until the person leaves.
 * - **Nothing is left behind** (§6): the result is the Done step, a refusal is a step of the popup, and a cancel is one notification, the
 *   sentence this function resolves with. Nothing is written to the Home's notice or a transcript.
 */

const INIT_TITLE = '/init';
const INIT_STEPS = ['Check', 'Confirm', 'Done'] as const;
const INIT_INSTRUCTION_STEPS = ['Check', 'Confirm', 'AGENTS.md', 'Done'] as const;
const CHECK = 0;
const CONFIRM = 1;
const INSTRUCTIONS = 2;
const INSTRUCTION_PAGE_LINES = 8;

export const INIT_INSTRUCTION_QUESTION = 'Create AGENTS.md?';
const NO_CONFIG_FILES = 'No config files will be written.';
const NO_CONFIG_FILES_WRITTEN = 'No config files were written.';

export const INIT_QUESTION = 'Create these project directories?';
export const INIT_ALLOW_LABEL = 'Create them';
export const INIT_DENY_LABEL = 'Create nothing';
export const INIT_NO_FILES = 'No config or instruction files will be written.';
export const INIT_NO_FILES_WRITTEN = 'No config or instruction files were written.';
export const INIT_CREATING = 'Creating project directories…';
/** The notification after a cancel: what the person is told when the popup closed with nothing created. */
export const INIT_CANCELLED = 'Project initialization cancelled.';
/** The notification when the folder was already a project and its own place could not be named in the room a notification has. */
export const INIT_ALREADY_HERE = 'This folder is already in a project.';
/**
 * The Done step's sentence: what was done, with no path in it. The directories are the rows under it (the first of them, `.relavium/`, is the
 * target), so each is said once; a sentence that named the target as well would say it a second time.
 */
export const INIT_CREATED = 'Created the project directories';
/** What to type next, on the Done step: the Home's own words for what a project is for. */
export const INIT_NEXT = 'Next: /import brings a workflow or an agent into this project.';
export const INIT_REFUSED = 'Cannot initialize this folder.';
export const INIT_FAILED = 'Project initialization did not complete.';

/** `path` relative to the working directory, as a directory (`.relavium/`), through the full scrub; `undefined` when it is not relative there. */
function directoryLabel(cwd: string, path: string): string | undefined {
  const rel = relative(cwd, path);
  if (rel === '') return './';
  if (isAbsolute(rel)) return undefined;
  return `${flowText(rel.split('\\').join('/'))}/`;
}

/** The labels of `paths`, each project-relative (a path that is not is named by its last part: the flow never prints an absolute one). */
function directoryLabels(cwd: string, paths: readonly string[]): string[] {
  return paths.map(
    (path) => directoryLabel(cwd, path) ?? `${flowText(path.split(/[\\/]/u).at(-1) ?? '')}/`,
  );
}

/** The notification for a folder that is already a project: where it is, when that fits the row a notification has. */
export function alreadyInitializedNotice(cwd: string, projectConfigDir: string): string {
  const label = directoryLabel(cwd, projectConfigDir);
  const named = label === undefined ? undefined : `Already initialized at ${label}`;
  return named !== undefined && displayWidth(named) <= POPUP_NOTICE_MAX_COLUMNS
    ? named
    : INIT_ALREADY_HERE;
}

export interface HomeProjectInitDeps {
  readonly cwd: string;
  readonly home: string;
  /** The Home's native prompt flow: framed here as the `/init` popup. */
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly ui: NativePromptUi;
  readonly flushVisible: NoticeFlush;
  readonly assertAdmitting: () => void;
  readonly prepareInstructions?: () => PreparedInstructionInit | undefined;
}

/**
 * Publish the prepared directories while the wait that says so is the frame on screen: the renderer flushes, then `publish` asserts that
 * exact frame is measured and visible before every directory it creates. A frame that is not (a shrink, a lost screen) is waited out.
 */
async function publishVisibly<T>(
  deps: HomeProjectInitDeps,
  prepared: { readonly publish: (admit: () => void) => T },
  admit: () => void,
): Promise<T> {
  const snapshot = deps.ui.getSnapshot();
  for (;;) {
    await deps.flushVisible();
    try {
      return prepared.publish(() => {
        admit();
        deps.ui.assertVisible(snapshot);
      });
    } catch (error) {
      if (!(error instanceof NativePromptVisibilityRefusedError)) throw error;
      admit();
    }
  }
}

/** The persistent last step: what was created (project-relative) and what to type next, or that the folder became a project meanwhile. */
async function finish(
  flow: FramedChordFlow,
  cwd: string,
  result: ProjectInitResult,
  instructions?: PublishInstructionInit | 'skipped',
): Promise<undefined> {
  if (result.status === 'already-initialized' && instructions === undefined) {
    await flow.done({
      message: alreadyInitializedNotice(cwd, result.projectConfigDir),
      lines: ['Nothing was created: this folder became a project while the popup was open.'],
    });
    return undefined;
  }
  const detail =
    instructions === undefined
      ? [INIT_NO_FILES_WRITTEN]
      : [NO_CONFIG_FILES_WRITTEN, instructionResultText(instructions)];
  await flow.done({
    message: result.status === 'created' ? INIT_CREATED : 'Project initialization',
    lines: [...directoryLabels(cwd, result.created), ...detail, INIT_NEXT],
    target: directoryLabel(cwd, result.projectConfigDir) ?? '.relavium/',
  });
  return undefined;
}

function instructionResultText(result: PublishInstructionInit | 'skipped'): string {
  switch (result) {
    case 'saved':
      return 'Created and approved AGENTS.md as advice. In chat, withdraw in /context with [t].';
    case 'full':
      return 'Created AGENTS.md. The approval log is full. In chat, check /context.';
    case 'unconfirmed':
      return 'Created AGENTS.md. Approval unconfirmed. In chat, check /context.';
    case 'exists':
      return 'AGENTS.md already exists, so nothing was written to it.';
    case 'changed':
      return 'The instruction target changed. Its approval was not saved.';
    case 'failed':
      return 'AGENTS.md could not be created.';
    case 'skipped':
      return 'AGENTS.md was skipped.';
  }
}

/** Every preview page has to be visible before the final creation chord can be reached. */
async function reviewAndWriteInstructions(
  deps: HomeProjectInitDeps,
  flow: FramedChordFlow,
  signal: AbortSignal,
  prepared: PreparedInstructionInit,
  admit: () => void,
): Promise<PublishInstructionInit | 'skipped'> {
  const lines = prepared.content
    .split('\n')
    .slice(0, -1)
    .map((line) => `+ ${line}`);
  const pages = Math.ceil(lines.length / INSTRUCTION_PAGE_LINES);
  for (let page = 0; page < pages - 1; page += 1) {
    const start = page * INSTRUCTION_PAGE_LINES;
    const reviewed = await flow.at(INSTRUCTIONS).select({
      message: `AGENTS.md preview ${String(page + 1)} of ${String(pages)}`,
      details: lines.slice(start, start + INSTRUCTION_PAGE_LINES),
      options: [{ value: 'next', label: 'Next page', guarded: true }],
      escape: 'cancel',
    });
    if (reviewed !== 'next' || signal.aborted) return 'skipped';
  }
  const answer = await flow.at(INSTRUCTIONS).chord({
    message: INIT_INSTRUCTION_QUESTION,
    details: lines.slice((pages - 1) * INSTRUCTION_PAGE_LINES),
    allow: 'Create it',
    deny: INIT_DENY_LABEL,
    escape: 'cancel',
    signal,
  });
  if (answer !== 'allow' || signal.aborted) return 'skipped';
  admit();
  flow.at(INSTRUCTIONS).busy('Writing AGENTS.md…');
  return publishVisibly(deps, prepared, admit);
}

/** The folder, looked at before anything is drawn: what would be created, or why this folder cannot be made a project. */
type FolderCheck =
  | { readonly kind: 'ready'; readonly prepared: ReturnType<typeof prepareProjectInit> }
  | { readonly kind: 'refused'; readonly reason: string };

function checkFolder(deps: HomeProjectInitDeps): FolderCheck {
  try {
    return { kind: 'ready', prepared: prepareProjectInit(deps.cwd, deps.home) };
  } catch (error) {
    if (error instanceof CliError && error.code === 'invalid_invocation')
      return { kind: 'refused', reason: error.message };
    throw error;
  }
}

/** The confirmation, the write behind the visibility proof, and the Done step. Resolves with the notification of a No, else `undefined`. */
async function confirmAndCreate(
  deps: HomeProjectInitDeps,
  flow: FramedChordFlow,
  signal: AbortSignal,
  prepared: ReturnType<typeof prepareProjectInit>,
  instructions?: PreparedInstructionInit,
): Promise<string | undefined> {
  const admit = (): void => {
    deps.assertAdmitting();
    signal.throwIfAborted();
  };
  let result: ProjectInitResult;
  if (prepared.alreadyInitialized) {
    result = {
      status: 'already-initialized',
      projectConfigDir: prepared.projectConfigDir,
      created: [],
    };
  } else {
    const answer = await flow.at(CONFIRM).chord({
      message: INIT_QUESTION,
      details: [
        `Will create: ${directoryLabels(deps.cwd, prepared.directories).join(', ')}`,
        instructions === undefined ? INIT_NO_FILES : NO_CONFIG_FILES,
      ],
      allow: INIT_ALLOW_LABEL,
      deny: INIT_DENY_LABEL,
      escape: 'cancel',
      signal,
    });
    // Only an allow that the chord guard let through creates anything.
    if (answer !== 'allow' || signal.aborted) return INIT_CANCELLED;
    admit();
    flow.at(CONFIRM).busy(INIT_CREATING);
    try {
      result = await publishVisibly(deps, prepared, admit);
    } catch (error) {
      if (signal.aborted && error === signal.reason) return INIT_CANCELLED;
      if (!(error instanceof CliError && error.code === 'invalid_invocation')) throw error;
      await flow.done({ message: INIT_FAILED, lines: [flowText(error.message)], tone: 'failed' });
      return undefined;
    }
  }
  const instructionResult =
    instructions === undefined
      ? undefined
      : await reviewAndWriteInstructions(deps, flow, signal, instructions, admit);
  if (signal.aborted && result.status === 'created')
    return 'Project directories were created. AGENTS.md was skipped.';
  return finish(flow, deps.cwd, result, instructionResult);
}

/**
 * Run `/init` as a popup. Resolves with the ONE notification the Home shows (a cancel, a folder that is already a project), or `undefined`
 * when the popup itself said what happened (the Done step, a refusal). The folder is looked at first: one that is already a project opens no
 * popup at all. Otherwise the flow is begun here and ended here, whatever the answer.
 */
export async function runHomeProjectInit(deps: HomeProjectInitDeps): Promise<string | undefined> {
  deps.assertAdmitting();
  const checked = checkFolder(deps);
  const instructions = checked.kind === 'ready' ? deps.prepareInstructions?.() : undefined;
  if (checked.kind === 'ready' && checked.prepared.alreadyInitialized && instructions === undefined)
    return alreadyInitializedNotice(deps.cwd, checked.prepared.projectConfigDir);
  const flow = framedFlow(deps.flow, {
    title: INIT_TITLE,
    origin: 'home',
    stepNames: instructions === undefined ? INIT_STEPS : INIT_INSTRUCTION_STEPS,
    progress: 'manual',
  });
  const signal = flow.begin();
  try {
    if (checked.kind === 'refused') {
      // The refusal, where the question would have been: what is wrong, in the product's words. Writes nothing.
      await flow.fail(CHECK, INIT_REFUSED, flowText(checked.reason));
      return undefined;
    }
    return await confirmAndCreate(deps, flow, signal, checked.prepared, instructions);
  } catch (error) {
    if (signal.aborted && error === signal.reason) return INIT_CANCELLED;
    throw error;
  } finally {
    await flow.end();
  }
}

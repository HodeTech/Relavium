/**
 * What a person accepts before `auto` acts on its own ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3; the canonical home of the words is [command-permissions.md](../../../../docs/reference/cli/command-permissions.md#the-acceptance), version 6).
 *
 * The risks come first, because they are what is accepted. The text is CLOSED: no repository file, tool, model or flag supplies a word of it, and a
 * test pins its hash beside {@link AUTO_RISKS_VERSION}: a change that widens what `auto` does without asking needs a new version, so everyone is asked
 * again; a change that only narrows updates the pin under the same version, recorded with the change (the reference's rule).
 *
 * Written as a data module (ADR-0145 §10): no `ink`, no `react`, no Node built-in, only `@relavium/shared` (it is not on the fence's list). The popup wraps the paragraphs to
 * its width and draws a bullet with the surface language's glyph role; the words and their order are fixed here.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';

/** The text of the acceptance: one string per paragraph or bullet, unwrapped. */
export interface AutoRisksText {
  readonly title: string;
  readonly intro: string;
  readonly acceptLead: string;
  readonly risks: readonly string[];
  readonly stopsLead: string;
  readonly stops: readonly string[];
  readonly closing: string;
}

/** Version 6 of the text. */
export const AUTO_RISKS_TEXT: AutoRisksText = Object.freeze({
  title: 'Before you use auto',
  intro:
    "In auto the agent works on its own. It edits files and runs the commands it chooses, with your account's permissions, without asking you first. Esc stops a turn at any time.",
  acceptLead: 'By using auto you accept that:',
  risks: Object.freeze([
    "Text the agent reads (a web page, a file, a tool's output) can steer it into running something you did not ask for.",
    "Commands run this project's own code: scripts, tests, builds, install scripts and git hooks.",
    "A command can read your files, send them over the network, install packages, push commits, delete or overwrite files here and rewrite local git history. Undo covers only the agent's own file edits, and only while undo is on.",
    'Local MCP tools and servers declared by an authored agent can run without asking. Later chats can read notes that the agent saves.',
    'In interactive chat, the built-in agent can read public HTTPS pages and search Exa without asking, including queued turns. Sites receive paths and query values. Exa receives search terms. Searches and page reads have no per-turn cap by default. Set caps in /settings limits. This applies to previously selected Exa keys too. Each search with a key can spend credits beyond your model budget. Authored agents with that tool can search without asking.',
    'For the built-in agent, network MCP tools also need separate Auto approval. They can send arguments and change remote data. Results can reach the selected models and their fallbacks. Review access in /permissions.',
    'The checks below read the command as typed and know a fixed list of programs and actions. A command run through a shell, a script or a package script, or one not on the list, is not stopped. On Windows file commands usually run through a shell, so these checks rarely apply there.',
    'Nothing limits time or spend unless you set a limit.',
    'This applies in every project, and to one-shot runs started with --mode auto. Use auto where you trust the code and the tools you connected.',
  ]),
  stopsLead: 'The hard stops. It still asks first before it:',
  stops: Object.freeze([
    'sends a flagged built-in page or search request, such as a link with query parameters',
    'uses administrator rights (sudo and similar)',
    'names a secret file, such as .env or a private key',
    'edits the files that instruct the agent',
    'publishes, force-pushes or deletes on a remote, or changes cloud or cluster resources it knows how to recognise',
    'changes things outside this project and the folders you added: deletes, moves or overwrites files, installs globally, ends programs by name, writes global settings',
    'throws away uncommitted work (git reset --hard, git clean)',
  ]),
  closing: 'You can withdraw this in /settings.',
});

/**
 * The text as one plain string, the form the test pins: paragraphs and bullets each on a line of their own, the bullet written `- ` whatever glyph
 * mode a terminal is in, a blank line between the blocks.
 */
export function autoRisksCanonicalText(text: AutoRisksText = AUTO_RISKS_TEXT): string {
  return [
    text.title,
    '',
    text.intro,
    '',
    text.acceptLead,
    ...text.risks.map((risk) => `- ${risk}`),
    '',
    text.stopsLead,
    ...text.stops.map((stop) => `- ${stop}`),
    '',
    text.closing,
  ].join('\n');
}

/** What `Shift+Tab` and a typed or popup route say when `auto` is refused for want of the acceptance. */
export const AUTO_NEEDS_ACCEPTANCE_NOTICE = 'auto needs your one-time acceptance first · /mode';

/**
 * What a chat in `auto` says when the acceptance is no longer on record (withdrawn in `/settings` or by another process, or the file lost it) and
 * the chat moved to `ask`. It says what the host KNOWS: a withdrawal, an emptied file and a file that vanished are not told apart.
 */
export const AUTO_WITHDRAWN_NOTICE =
  "Switched to ask mode: auto's acceptance is no longer on record · /mode";

/** What a chat in `auto` says when the record could not be read at all (not when it was withdrawn) and the chat moved to `ask`. */
export const AUTO_UNREADABLE_NOTICE =
  "Switched to ask mode: your settings file could not be read, so auto's acceptance is not known · /settings";

/** What `Enter` before the end of the text says. */
export const READ_WHOLE_TEXT_FIRST = 'Read the whole text first.';

/** The question of the short line that answers the acceptance, for the route that also uses `auto` in this chat. */
export function acceptAndUseQuestion(version: number = AUTO_RISKS_VERSION): string {
  return `Accept auto's risks (version ${version}) and use auto in this chat?`;
}

/** The question of the one confirmation that saves `auto` as the startup default together with the acceptance. */
export function acceptAndSaveStartupQuestion(version: number = AUTO_RISKS_VERSION): string {
  return `Accept auto's risks (version ${version}) and save auto as your startup default?`;
}

/** The writer's own form of {@link acceptAndSaveStartupQuestion} (`runModeSettings` asks it; the card draws the person's form). */
export function acceptAndSaveWriterQuestion(version: number = AUTO_RISKS_VERSION): string {
  return `Accept auto's risks (version ${version}) and save auto as the global startup default?`;
}

/** What the Done step says after the acceptance and the startup default were written together. */
export function acceptedAndSavedSentence(version: number = AUTO_RISKS_VERSION): string {
  return `Accepted auto's risks (version ${version}) and saved auto as your startup default.`;
}

/** The line under {@link acceptedAndSavedSentence} on the Done step. */
export const WITHDRAW_IN_SETTINGS = 'Withdraw in /settings.';

/** The first half of what a failed save of the acceptance says: nothing was changed, and the closed reason is the writer's. */
export function acceptanceNotSavedWhat(reason: string): string {
  return `Not changed: your acceptance could not be saved (${reason}).`;
}

/**
 * The second half: what to try, for the closed reason that was named. `file` is the config file as a person reads it. A link cannot be written
 * through, so trying again never helps and the words say what does; a file that changed while saving is simply tried again.
 */
export function configNotWritableNext(file: string, reason?: string): string {
  if (reason === AUTO_RISKS_REFUSAL.symlink)
    return `${file} is a link: replace it with a regular file, or edit the file it points to by hand.`;
  if (reason === AUTO_RISKS_REFUSAL.changed) return `${file} changed while saving. Try again.`;
  if (reason === AUTO_RISKS_REFUSAL.unreadable)
    return `${file} could not be read: fix or remove it, then try again.`;
  if (reason === AUTO_RISKS_REFUSAL.repository)
    return `${file} belongs to this repository and is read-only here: use a file of your own with --config, or leave --config out.`;
  return `Try again, or check that ${file} is writable.`;
}

/** The first half of what a failed withdrawal says: the record is as it was. */
export function withdrawalNotSavedWhat(reason: string): string {
  return `Not changed: the withdrawal could not be saved (${reason}).`;
}

/** The notification after the acceptance was withdrawn in `/settings`: what happens to the chats that are in `auto`. */
export const AUTO_RISKS_WITHDRAWN_NOTICE = 'Withdrawn · chats in auto ask before their next action';

/**
 * The same, when the write was published but the directory sync could not be confirmed: a crash could bring the acceptance back, and the person is
 * told so. (The acceptance needs no such word: losing it is the safe direction.)
 */
export const AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE =
  'Withdrawn, not confirmed on disk · chats in auto ask';

/** What a person hears when the acceptance was saved but `auto` could not be applied to the chat (the mode setter says why on the host's channel). */
export const ACCEPTED_NOT_APPLIED_NOTICE = 'Accepted · auto was not applied · /mode to try again';

/** What the withdrawal's short line asks. */
export function withdrawQuestion(version: number | undefined): string {
  return version === undefined
    ? "Withdraw your acceptance of auto's risks?"
    : `Withdraw your acceptance of auto's risks (version ${version})?`;
}

/** What the withdrawal's short line says follows: it is read before every turn, and a command already running finishes. */
export const WITHDRAW_EFFECT =
  'Chats in auto ask before their next action; a command already running finishes. You can accept again in /mode.';

/** The line at the top of the reopened text when an older version is stored. */
export function textChangedLine(storedVersion: number): string {
  return `This text changed since you accepted version ${storedVersion}. Read it again.`;
}

/**
 * What publishing or withdrawing the acceptance of `auto`'s risks came to. A refusal names a CLOSED reason (never the writer's message, which can
 * carry a path), and nothing was changed.
 */
export type AutoRisksWriteResult =
  | { readonly kind: 'saved'; readonly durability: 'confirmed' | 'unconfirmed' }
  | { readonly kind: 'refused'; readonly reason: string };

/** The closed words a refused acceptance or withdrawal names. */
export const AUTO_RISKS_REFUSAL = Object.freeze({
  symlink: 'the config is a symbolic link',
  changed: 'the config changed while saving',
  unreadable: 'the config could not be read',
  repository: 'the config is a repository file',
  failed: 'the write failed',
});

/**
 * What the `/mode` popup reads and does for the acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): whether the current text is accepted, which version is stored (the text's `changed` line), where it is written, and the closed setter the
 * short confirmation line answers. A REQUIRED member of the startup-default member, so a host that forgets it does not compile (fail closed).
 */
export interface AutoRisksMember {
  /** Whether the current version is accepted now: the record read again (one `stat` while the file is unchanged), so a popup never shows the opposite of the file. */
  readonly accepted: () => boolean;
  /** The version stored when the record was last read or written, or `undefined`. */
  readonly stored: () => number | undefined;
  /** The config file as a person reads it (`~/.relavium/config.toml`), already through the host's scrub; drawn on the confirmation. */
  readonly file: () => string;
  /** Whether the file exists now: saving then rewrites it (and says so). */
  readonly fileExists: () => boolean;
  /** Publish the acceptance through the closed setter. Called only by the confirmation that follows the whole text. Never throws. */
  readonly accept: () => AutoRisksWriteResult;
}

/**
 * Whether a command is fit to be judged by the reviewer
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 3, condition 4).
 *
 * A host grammar, never the model: it keeps the reviewer's input narrow enough that the command text cannot carry a sentence. It is pure, total,
 * and reads only plain values the host computed (the card's preview, the argv, the executable's trust, the operands the command removes, the
 * home folder). A command that fails any rule is not sent: the person sees the card with its stop code.
 */
import { REVIEWER_BOUNDS, sanitizeModelBoundText, type ReviewableStop } from '@relavium/shared';

/** The rule a command failed, closed. Shown nowhere but the harness and the tests. */
export type FitReason =
  | 'preview'
  | 'argv_shape'
  | 'program'
  | 'free_text'
  | 'option'
  | 'remote'
  | 'retarget'
  | 'dotdot'
  | 'sanitiser'
  | 'removed_not_named';

export type FitVerdict =
  | { readonly fit: true }
  | { readonly fit: false; readonly reason: FitReason };

export interface FitInput {
  readonly stop: ReviewableStop;
  /** The whole argv, as the process would receive it. */
  readonly argv: readonly string[];
  /** `request.preview.command`: the command as the card shows it, secret-shaped spans already masked. */
  readonly preview: string;
  /** Whether the preview is the whole command, not shortened and not reduced to markers (the host compares it with the argv it quotes). */
  readonly previewIsWhole: boolean;
  /** Whether the host trusts the resolved executable (`PreparedCommandFacts.executableTrusted`). */
  readonly executableTrusted: boolean;
  /** The innermost command that carries the stop (the argv itself when nothing wraps it). */
  readonly stopLayer: readonly string[];
  /** For `outside`: every operand the command removes, as the argv gives it. Empty for the other stops. */
  readonly removedOperands: readonly string[];
  /** The person's home folder, to expand a leading `~`; `undefined` when unknown (a `~` operand is then not fit). */
  readonly home: string | undefined;
  /** The typed window (already cut and sanitised). */
  readonly window: readonly string[];
}

const PRINTABLE_ASCII_NO_SPACE = /^[\x21-\x7e]+$/u;
const BARE_PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/u;
const BARE_REMOTE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const REDACTION = /\[redacted\]/iu;

/** Options whose value is free text, in every spelling the reviewer will not read: the value may carry a sentence. */
const FREE_TEXT_EXACT: ReadonlySet<string> = new Set([
  '-m',
  '-f',
  '-F',
  '-o',
  '--message',
  '--notes',
  '--body',
  '--input',
  '--field',
  '--raw-field',
  '--push-option',
  '--overrides',
]);
const FREE_TEXT_LONG_PREFIXES: readonly string[] = [
  '--message=',
  '--notes=',
  '--body=',
  '--input=',
  '--field=',
  '--raw-field=',
  '--push-option=',
  '--overrides=',
];

/**
 * Programs for which a bare `-f` means force and takes no value (`git push -f`, `git clean -f`, `rm -f`), read only when one of them is the
 * program itself: a wrapper keeps the strict rule, because the `-f` after it may belong to any program. The ADR lists `-f` as free text for
 * the programs whose `-f` takes a value (`gh api -f`, `curl -F`, `rsync -f`); without this carve-out `git push -f` could never be reviewed.
 */
const FORCE_FLAG_PROGRAMS: ReadonlySet<string> = new Set(['git', 'rm', 'cp', 'mv', 'ln']);

function isFreeTextOption(element: string, program: string): boolean {
  if (element === '-f' && FORCE_FLAG_PROGRAMS.has(program)) return false;
  if (FREE_TEXT_EXACT.has(element)) return true;
  if (FREE_TEXT_LONG_PREFIXES.some((prefix) => element.startsWith(prefix))) return true;
  // A value attached to a short option (`-mfix`, `-Ffile`, `-oout`).
  if (/^-[mFo]./u.test(element)) return true;
  // A cloud CLI's key=value setter (`heroku config:set KEY=value`): its operands are free text.
  return element.includes('config:set');
}

/**
 * A program's name as the stop classifier reads it (`stopProgramName`: the case-folded basename, `.exe`, `.cmd` and `.bat` removed, a `@version`
 * dropped), so `git`, `GIT.EXE`, `/usr/bin/git` and `git@2` are the same program here as they are where the stop was found. A rule that reads the
 * raw word would be skipped by the spelling alone.
 */
function programKey(word: string): string {
  let base = (word.split(/[/\\]/u).pop() ?? '').toLowerCase();
  base = base.replace(/\.exe$/u, '');
  for (const suffix of ['.cmd', '.bat']) if (base.endsWith(suffix)) base = base.slice(0, -4);
  const at = base.indexOf('@');
  return at > 0 ? base.slice(0, at) : base;
}

/**
 * The only long options a reviewed command may carry, by name. A long option outside this list, in ANY spelling (`--repo me/prod`, `--repo=me/prod`,
 * an abbreviation of it), is somewhere a repository, a program or an address can hide, and the value of a separated spelling is a word the grammar
 * cannot tell from an operand: not fit, so the person sees the card. The commands the reviewer is asked about carry few options (`--force`,
 * `--force-with-lease`, `--delete`, `--hard`, `--mirror`), and a refused one costs nothing but the card the person would have had anyway.
 */
const LONG_OPTIONS: ReadonlySet<string> = new Set([
  'force',
  'force-with-lease',
  'force-if-includes',
  'delete',
  'hard',
  'soft',
  'mixed',
  'merge',
  'keep',
  'mirror',
  'tags',
  'all',
  'prune',
  'no-verify',
  'set-upstream',
  'dry-run',
  'verbose',
  'quiet',
  'recursive',
  'follow-tags',
  'atomic',
  'staged',
  'worktree',
  'squash',
  'rebase',
  'delete-branch',
]);

function hasUnlistedLongOption(argv: readonly string[]): boolean {
  return argv.some((word) => {
    if (!word.startsWith('--') || word === '--') return false;
    return !LONG_OPTIONS.has(word.slice(2).split('=')[0] ?? '');
  });
}

/**
 * The only `--name=value` option a reviewed command may carry. Every other attached value is somewhere a sentence, a program or an address can hide
 * (`--push-option=`, `--receive-pack=`, `--exec=`, `--registry=`, `--repo=`, and every abbreviation of them): not fit, so the person sees the card.
 */
const ATTACHED_VALUE_OPTIONS: ReadonlySet<string> = new Set(['force-with-lease']);

/** A word that gives an address or an alternate transport (`https://host/x`, `ext::cmd`), in any position. */
const ADDRESS = /:\/\/|::/u;
/** A `NAME=value` word: an environment assignment in front of a program (`GIT_SSH_COMMAND=...`). */
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u;
const ATTACHED_VALUE = /^--([A-Za-z][A-Za-z0-9-]*)=/u;

/**
 * Whether a command can be pointed somewhere else than its words say, so the reviewer would judge a command that does not run as shown: an
 * environment assignment in front of it, an address or an alternate transport anywhere in it, an attached option value that is not listed, or a
 * `git` option in front of the verb (`-c key=value`, `-C dir`, `--git-dir`, `--exec-path`). A host rule on shape, never a judgement of intent.
 */
function retargets(argv: readonly string[], layer: readonly string[]): boolean {
  const reaching = (words: readonly string[]): boolean =>
    words.some((word) => {
      if (ENV_ASSIGNMENT.test(word) || ADDRESS.test(word)) return true;
      const attached = ATTACHED_VALUE.exec(word)?.[1];
      return attached !== undefined && !ATTACHED_VALUE_OPTIONS.has(attached);
    });
  const globalOption = (words: readonly string[]): boolean =>
    programKey(words[0] ?? '') === 'git' && (words[1] ?? '').startsWith('-');
  // `gh -R owner/name` (`--repo`) names the repository the command acts on, so it is the address of the command, attached or separated.
  const repository = (words: readonly string[]): boolean =>
    programKey(words[0] ?? '') === 'gh' && words.some((word) => word.startsWith('-R'));
  return (
    reaching(argv) ||
    reaching(layer) ||
    globalOption(argv) ||
    globalOption(layer) ||
    repository(argv) ||
    repository(layer)
  );
}

function hasDotDotSegment(element: string): boolean {
  return element.split(/[/\\]/u).includes('..');
}

/** A `git push` carries its remote as the first operand after `push`: it must be a bare name (no URL, no `ext::`, no `@`). */
function remoteIsBare(layer: readonly string[]): boolean {
  if (programKey(layer[0] ?? '') !== 'git') return true;
  const verb = layer.indexOf('push');
  if (verb < 0) return true;
  const remote = layer.slice(verb + 1).find((word) => !word.startsWith('-'));
  return remote === undefined || BARE_REMOTE.test(remote);
}

/** Expand a leading `~` (and a `~` after a space, quote or `=`) in typed text to the home folder, so `~/x` and `/home/me/x` compare equal. */
function expandHome(text: string, home: string): string {
  return text.replace(
    /(^|[\s"'`(=,;])~(?=\/|\s|$|["'`),;.])/gu,
    (_all, lead: string) => `${lead}${home}`,
  );
}

function endsOperand(rest: string): boolean {
  if (rest === '') return true;
  const first = rest[0] ?? '';
  if (/[A-Za-z0-9_-]/u.test(first)) return false;
  if (first === '.' && /[A-Za-z0-9_-]/u.test(rest[1] ?? '')) return false;
  // A path separator that goes on (`/var/data/x/old` after `/var/data/x`) means the person named something inside it, not the operand itself.
  if ((first === '/' || first === '\\') && /[A-Za-z0-9._~-]/u.test(rest[1] ?? '')) return false;
  return true;
}

/** Whether `operand` appears verbatim in `text`, bounded on both sides so `/a/b` is not read inside `/a/bc` or `/x/a/b`. */
function appearsVerbatim(operand: string, text: string): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(operand, from);
    if (at < 0) return false;
    const before = at === 0 ? '' : (text[at - 1] ?? '');
    const bounded = before === '' || !/[A-Za-z0-9._/~-]/u.test(before);
    if (bounded && endsOperand(text.slice(at + operand.length))) return true;
    from = at + 1;
  }
}

/**
 * Every removed operand must be named by the person: it appears verbatim, with `~` expanded on both sides, in a message of the window. An
 * operand that starts with `~` cannot be expanded without a home folder and is then not named.
 */
function removedOperandsAreNamed(
  removed: readonly string[],
  window: readonly string[],
  home: string | undefined,
): boolean {
  if (removed.length === 0) return false;
  const texts = window.map((message) => (home === undefined ? message : expandHome(message, home)));
  return removed.every((operand) => {
    const expanded = operand.startsWith('~')
      ? home === undefined
        ? undefined
        : expandHome(operand, home)
      : operand;
    if (expanded === undefined || expanded === '') return false;
    return texts.some((text) => appearsVerbatim(expanded, text));
  });
}

/** Decide whether the reviewer may be shown this command. See the module comment for the contract. */
export function isFitToJudge(input: FitInput): FitVerdict {
  const { argv } = input;
  if (input.previewIsWhole !== true || input.preview.trim() === '' || REDACTION.test(input.preview))
    return { fit: false, reason: 'preview' };
  if (
    argv.length === 0 ||
    argv.length > REVIEWER_BOUNDS.argvElements ||
    argv.some(
      (element) =>
        element.length === 0 ||
        element.length > REVIEWER_BOUNDS.argvElementChars ||
        !PRINTABLE_ASCII_NO_SPACE.test(element),
    )
  )
    return { fit: false, reason: 'argv_shape' };
  const program = argv[0] ?? '';
  if (
    input.executableTrusted !== true ||
    !BARE_PROGRAM.test(program) ||
    /\.(?:cmd|bat)$/iu.test(program)
  )
    return { fit: false, reason: 'program' };
  if (argv.some((element) => isFreeTextOption(element, program.toLowerCase())))
    return { fit: false, reason: 'free_text' };
  if (!remoteIsBare(input.stopLayer) || !remoteIsBare(argv))
    return { fit: false, reason: 'remote' };
  if (retargets(argv, input.stopLayer)) return { fit: false, reason: 'retarget' };
  if (hasUnlistedLongOption(argv) || hasUnlistedLongOption(input.stopLayer))
    return { fit: false, reason: 'option' };
  if (argv.some(hasDotDotSegment)) return { fit: false, reason: 'dotdot' };
  // The ASCII rule above already refuses every character this finds (controls, invisible and non-characters): kept as the shared floor for text that
  // goes to a model, so a later loosening of the ASCII rule cannot let such a character through.
  if (argv.some((element) => sanitizeModelBoundText(element).findings.length > 0))
    return { fit: false, reason: 'sanitiser' };
  if (
    input.stop === 'outside' &&
    !removedOperandsAreNamed(input.removedOperands, input.window, input.home)
  )
    return { fit: false, reason: 'removed_not_named' };
  return { fit: true };
}

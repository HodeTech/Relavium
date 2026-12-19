import { incident } from '../diagnostics/source.js';
import { homedir } from 'node:os';

import { assertProjectArtifactPath } from '../config/project-directory.js';

import {
  assertSlugAvailable,
  buildAuthored,
  catalogPath,
  confineCatalogTarget,
  resolveProjectConfigDir,
  serializeAuthored,
  writeAuthoredFile,
  type CreatePrompter,
} from '../authoring/authoring.js';
import { createClackPrompter, createOwnedClackPrompter } from '../authoring/create-prompter.js';
import type { CommandLifetime } from '../process/command-lifetime.js';
import { advisoryLines, prepareAuthoredDocument } from '../authoring/preflight.js';
import { warnSnapshotLiterals } from '../authoring/snapshot-notice.js';
import { CliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { sanitizeInline } from '../render/sanitize.js';

export interface CreateCommandArgs {
  /** `--force`: overwrite an existing project entry with the same id; without it a collision is a clean exit-2 fault. */
  readonly force: boolean;
}

export interface CreateCommandDeps {
  readonly commandLifetime?: CommandLifetime;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** Injectable wizard (tests inject canned answers); default is the `@clack/prompts` wizard. */
  readonly prompter?: CreatePrompter;
  /** The operator home the path rules read. The program passes none (the process's own, read in {@link createCommand}); a test hands it a temporary one. */
  readonly homeDir?: string | undefined;
}

/**
 * `relavium create` (2.J) — an interactive wizard that scaffolds a new agent or a minimal single-agent workflow
 * as plain, git-ready YAML, **validated against the `@relavium/shared` schema before write** (a bad
 * model/provider/name is a clean exit-2 {@link CliError}). It writes `.relavium/<workflows|agents>/<id>.<suffix>`;
 * a name colliding with an existing entry is exit 2 unless `--force`. **Surface-agnostic** — pure YAML I/O, no
 * keychain/run state. The wizard needs an interactive terminal, so it fails loud under `--json` / a non-TTY.
 */
export async function createCommand(
  args: CreateCommandArgs,
  deps: CreateCommandDeps,
): Promise<ExitCode> {
  // The clack wizard needs an interactive TTY on BOTH ends: stdout to render the prompt and stdin to read
  // keystrokes (a non-TTY stdin makes clack's raw-mode setup throw, not hang). Under --json or either stream
  // piped there is no way to prompt, so fail loud. (An injected prompter — a test, or a future non-interactive
  // flag path — bypasses this gate.)
  //
  // Via the shared predicate, which adds the fourth signal this check was missing: a CI runner that allocates
  // a pseudo-TTY satisfies all three of the conditions written here and would hang the pipeline on a question
  // nobody is there to answer.
  if (
    deps.prompter === undefined &&
    !isInteractiveTerminal({
      stdoutIsTty: deps.io.stdoutIsTty,
      stdinIsTty: deps.io.stdinIsTty,
      json: deps.global.json,
      env: deps.io.env,
    })
  ) {
    throw new CliError(
      'invalid_invocation',
      '`relavium create` needs an interactive terminal — it is not available under --json, a non-TTY pipe, or CI.',
    );
  }

  const owner = deps.commandLifetime?.work;
  owner?.assertAdmitting();
  const cwd = deps.global.cwd;
  // The one place the command reads the process's own home; every rule below is handed it.
  const home = deps.homeDir ?? homedir();
  // Refuse an invalid launch destination before asking the user for wizard input.
  resolveProjectConfigDir(cwd, home);
  const spec = await (
    deps.prompter ??
    (owner === undefined
      ? createClackPrompter()
      : createOwnedClackPrompter(deps.commandLifetime?.terminalIo ?? deps.io, owner))
  ).gather();
  owner?.assertAdmitting();
  if (spec === null) {
    // The user cancelled the wizard (Ctrl-C / ESC) — nothing was written; a clean, non-fault exit.
    deps.io.writeErr('create cancelled.\n');
    return EXIT_CODES.success;
  }

  const draft = buildAuthored(spec); // build + validate (a bad combination is a typed exit-2 CliError)
  // The asynchronous wizard may outlive a project-marker change. Resolve again
  // at publication instead of retaining a now-global alias from before the prompt.
  const projectConfigDir = resolveProjectConfigDir(cwd, home);
  // Project-global id uniqueness (across both catalogs) — a cross-kind collision is rejected even with --force.
  assertSlugAvailable({
    projectConfigDir,
    cwd,
    kind: draft.kind,
    slug: draft.slug,
    force: args.force,
    homeDir: home,
  });

  const catalogTarget = catalogPath(projectConfigDir, draft.kind, draft.slug);
  assertProjectArtifactPath(catalogTarget, home);
  // A catalog directory that is a link out of the project would take the file with it: the write goes where the link leads, shown as such.
  const { writeTarget, targetDisplay } = confineCatalogTarget({
    projectConfigDir,
    cwd,
    target: catalogTarget,
  });
  // Written through the canonical directory the confinement computed, which must still resolve to itself at the write.
  const prepared = prepareAuthoredDocument(draft, writeTarget, home);
  const parsed = prepared.parsed;
  writeAuthoredFile(writeTarget, targetDisplay, serializeAuthored(parsed), args.force, {
    pinDirectory: true,
  });
  warnSnapshotLiterals(parsed.definition, deps.io);
  if (prepared.advisories.length) incident('authoring_advisory');
  for (const line of advisoryLines(prepared.advisories)) deps.io.writeErr(line);
  // The destination is spelled from the directory names under the project, which a link inside it can make anything: one row, no controls.
  deps.io.writeOut(`Created ${parsed.kind} '${parsed.slug}' at ${sanitizeInline(targetDisplay)}\n`);
  return EXIT_CODES.success;
}

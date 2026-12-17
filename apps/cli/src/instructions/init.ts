import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import { resolveWorkRoot, workRootChain, type WorkRoot } from '../config/work-root.js';
import { inspectProjectJail } from '../permissions/instruction-file-state.js';
import {
  DIRECTORY_CHANGED,
  WRITTEN_ELSEWHERE,
  createReviewedExclusive,
  verifyPlaced,
  type FileIdentity,
} from '../process/forced-write.js';
import { discoverInstructions, PROJECT_INSTRUCTION_FILE } from './discover.js';
import { InstructionLedger } from './ledger.js';
import { projectFacts, type ProjectFacts } from './project-facts.js';

const MAX_COMMANDS = 8;
const LABELS = {
  test: 'Test',
  lint: 'Lint',
  typecheck: 'Typecheck',
  'type-check': 'Typecheck',
  check: 'Check',
  build: 'Build',
  dev: 'Dev',
  format: 'Format',
  fmt: 'Format',
} as const;
const JS_SCRIPTS = [
  'test',
  'lint',
  'typecheck',
  'type-check',
  'check',
  'build',
  'dev',
  'format',
] as const;
const MAKE_TARGETS = ['test', 'lint', 'check', 'build', 'format', 'fmt', 'typecheck'] as const;

interface TemplateCommand {
  readonly label: string;
  readonly command: string;
  readonly from: readonly string[];
}

function templateCommands(facts: ProjectFacts): readonly TemplateCommand[] {
  const commands: TemplateCommand[] = [];
  const manager = facts.manager;
  if (manager !== undefined) {
    const from = [
      ...(facts.pkg ? ['package.json'] : []),
      ...(facts.marker === undefined ? [] : [facts.marker]),
    ];
    commands.push({ label: 'Install', command: `${manager} install`, from });
    for (const script of JS_SCRIPTS) {
      if (!facts.scripts.has(script)) continue;
      const exec =
        manager === 'npm' && script !== 'test'
          ? 'npm run'
          : manager === 'bun'
            ? 'bun run'
            : manager;
      commands.push({ label: LABELS[script], command: `${exec} ${script}`, from });
    }
  }
  for (const target of MAKE_TARGETS) {
    if (facts.makeTargets.has(target))
      commands.push({ label: LABELS[target], command: `make ${target}`, from: ['Makefile'] });
  }
  const python = [
    ['test', 'Test', 'pytest'],
    ['lint', 'Lint', 'ruff check'],
    ['typecheck', 'Typecheck', 'mypy'],
  ] as const;
  for (const [key, label, command] of python) {
    if (facts.python[key]) commands.push({ label, command, from: ['pyproject.toml'] });
  }
  if (facts.cargo)
    commands.push(
      { label: 'Test', command: 'cargo test', from: ['Cargo.toml'] },
      { label: 'Lint', command: 'cargo clippy', from: ['Cargo.toml'] },
      { label: 'Build', command: 'cargo build', from: ['Cargo.toml'] },
    );
  if (facts.go)
    commands.push(
      { label: 'Test', command: 'go test ./...', from: ['go.mod'] },
      { label: 'Lint', command: 'go vet ./...', from: ['go.mod'] },
      { label: 'Build', command: 'go build ./...', from: ['go.mod'] },
    );
  return commands.slice(0, MAX_COMMANDS);
}

/** Every byte is a constant or a choice from the closed marker and command tables above. */
export function instructionSkeleton(facts: ProjectFacts): string {
  const lines = [
    '# AGENTS.md',
    '',
    'Guidance for AI agents working in this repository. Keep it short and true:',
    'delete what does not apply.',
    '',
  ];
  const commands = templateCommands(facts);
  if (commands.length !== 0) {
    lines.push('## Commands', '');
    for (const { label, command } of commands) lines.push(`- ${label}: \`${command}\``);
    const sources = [...new Set(commands.flatMap(({ from }) => from))];
    lines.push(
      '',
      `Detected from ${new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(sources)}. Check them before relying on them.`,
      '',
    );
  }
  lines.push(
    '## Conventions',
    '',
    '- (Add the conventions an agent must follow: naming, layout, style.)',
    '',
    '## Do not',
    '',
    '- (Add what an agent must never do here.)',
    '',
  );
  return lines.join('\n');
}

function hasProjectInstructions(root: WorkRoot): boolean {
  return workRootChain(root).directories.some(
    (directory) =>
      lstatSync(join(directory, PROJECT_INSTRUCTION_FILE), { throwIfNoEntry: false }) !== undefined,
  );
}

export type PublishInstructionInit =
  | 'saved'
  | 'full'
  | 'unconfirmed'
  | 'exists'
  | 'changed'
  | 'failed';

export interface PreparedInstructionInit {
  readonly content: string;
  readonly publish: (admit: () => void) => PublishInstructionInit;
}

function errno(cause: unknown): string | undefined {
  if (typeof cause !== 'object' || cause === null) return undefined;
  if ('code' in cause && typeof cause.code === 'string' && cause.code.startsWith('E'))
    return cause.code;
  return 'cause' in cause && cause.cause !== cause ? errno(cause.cause) : undefined;
}

/** The Home's second review step, prepared before any project files are written. */
export function prepareInstructionInit(
  cwd: string,
  home: string,
  now: () => number = Date.now,
): PreparedInstructionInit | undefined {
  const root = resolveWorkRoot(cwd, home);
  if (root.via === 'none' || hasProjectInstructions(root)) return undefined;
  const pinned = inspectProjectJail(root.cwd, home);
  if (pinned === undefined) return undefined;
  const content = instructionSkeleton(projectFacts(root.cwd, home));
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const path = join(root.cwd, PROJECT_INSTRUCTION_FILE);
  const guard = () => {
    const current = inspectProjectJail(root.cwd, home);
    if (
      current === undefined ||
      current.directory.dev !== pinned.directory.dev ||
      current.directory.ino !== pinned.directory.ino
    )
      throw new Error(DIRECTORY_CHANGED);
  };

  return {
    content,
    publish: (admit) => {
      admit();
      let created: FileIdentity;
      try {
        const checked = resolveWorkRoot(cwd, home);
        if (checked.key !== root.key || checked.cwd !== root.cwd) return 'changed';
        guard();
        if (hasProjectInstructions(checked)) return 'exists';
        created = createReviewedExclusive(path, content, guard);
      } catch (cause) {
        if (
          cause instanceof Error &&
          (cause.message === DIRECTORY_CHANGED || cause.message === WRITTEN_ELSEWHERE)
        )
          return 'changed';
        return errno(cause) === 'EEXIST' ? 'exists' : 'failed';
      }
      const captured = discoverInstructions(root, home, {
        loadGlobal: false,
        extraFiles: [],
      }).files.find(
        (source) =>
          source.kind === 'source' &&
          source.layer === 'project' &&
          join(root.root, source.path) === path &&
          source.linkTarget === undefined &&
          source.sha256 === sha256,
      );
      if (captured?.kind !== 'source') return 'changed';
      try {
        verifyPlaced(path, created, guard);
      } catch {
        return 'changed';
      }
      const approval = new InstructionLedger(home, now).approve([captured], 'init');
      // Only capacity refusal is known to precede appending this record.
      return approval === 'saved' || approval === 'full' ? approval : 'unconfirmed';
    },
  };
}

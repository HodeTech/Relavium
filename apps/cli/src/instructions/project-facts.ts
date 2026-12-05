import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import {
  inspectInstructionPath,
  inspectProjectJail,
  MAX_INSTRUCTION_BYTES,
  readCheckedInstruction,
} from '../permissions/instruction-file-state.js';
import { decodeInstructionText } from './text.js';

export function regularProjectFile(directory: string, name: string): boolean {
  try {
    const stat = lstatSync(join(directory, name), { throwIfNoEntry: false });
    return stat?.isFile() === true && stat.size <= MAX_INSTRUCTION_BYTES;
  } catch {
    return false;
  }
}

/** Bounded, regular, same-directory facts. This never runs a project program or reads a linked file. */
export function readProjectFact(directory: string, home: string, name: string): string | undefined {
  const jail = inspectProjectJail(directory, home);
  if (jail === undefined) return undefined;
  const route = inspectInstructionPath(join(directory, name), jail);
  if (route.kind !== 'checked' || route.linked) return undefined;
  const read = readCheckedInstruction(route, jail);
  return read.kind === 'bytes' ? decodeInstructionText(read.bytes) : undefined;
}

function property(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  const child: unknown = descriptor?.value;
  return child;
}

type PackageManager = 'pnpm' | 'yarn' | 'npm' | 'bun';
const LOCKS = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
] as const;

export interface ProjectFacts {
  readonly scripts: ReadonlySet<string>;
  readonly makeTargets: ReadonlySet<string>;
  readonly manager: PackageManager | undefined;
  readonly marker: string | undefined;
  readonly pkg: boolean;
  readonly python: { readonly test: boolean; readonly lint: boolean; readonly typecheck: boolean };
  readonly cargo: boolean;
  readonly go: boolean;
}

export function projectFacts(directory: string, home: string): ProjectFacts {
  const manifest = readProjectFact(directory, home, 'package.json');
  let pkg: unknown;
  if (manifest !== undefined) {
    try {
      pkg = JSON.parse(manifest);
    } catch {
      pkg = undefined;
    }
  }
  const scripts = new Set<string>();
  const table = property(pkg, 'scripts');
  if (typeof table === 'object' && table !== null && !Array.isArray(table)) {
    for (const name of Object.keys(table)) {
      if (/^[a-z0-9:_-]{1,32}$/u.test(name) && typeof property(table, name) === 'string')
        scripts.add(name);
    }
  }
  const lock = LOCKS.find(([name]) => regularProjectFile(directory, name));
  const declaration = property(pkg, 'packageManager');
  const parsed = typeof declaration === 'string' ? declaration.split('@', 1)[0] : undefined;
  const fallback =
    parsed === 'pnpm' || parsed === 'npm' || parsed === 'yarn' || parsed === 'bun'
      ? parsed
      : undefined;
  const makeTargets = new Set<string>();
  const make = readProjectFact(directory, home, 'Makefile');
  if (make !== undefined) {
    for (const match of make.matchAll(/^([a-z0-9_-]{1,32}):(?:[^=]|$)/gmu)) {
      if (match[1] !== undefined) makeTargets.add(match[1]);
    }
  }
  const py = readProjectFact(directory, home, 'pyproject.toml') ?? '';
  return {
    scripts,
    makeTargets,
    manager: lock?.[1] ?? fallback,
    marker: lock?.[0],
    pkg: manifest !== undefined,
    python: {
      test: /^\[tool\.pytest[.\]]/mu.test(py),
      lint: /^\[tool\.ruff[.\]]/mu.test(py),
      typecheck: /^\[tool\.mypy[.\]]/mu.test(py),
    },
    cargo: regularProjectFile(directory, 'Cargo.toml'),
    go: regularProjectFile(directory, 'go.mod'),
  };
}

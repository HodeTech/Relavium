import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import { checkInstructions } from './doctor.js';
import { prepareInstructionInit } from './init.js';
import { InstructionLoader } from './loader.js';
import { instructionsOptionFor } from './options.js';

const writeFault = vi.hoisted(() => ({ flush: false }));

vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  return {
    ...fs,
    fsyncSync: (fd: number) => {
      if (writeFault.flush) throw new Error('Fixture flush failure');
      fs.fsyncSync(fd);
    },
  };
});

const TEMPLATE = [
  '# AGENTS.md',
  '',
  'Guidance for AI agents working in this repository. Keep it short and true:',
  'delete what does not apply.',
  '',
  '## Commands',
  '',
  '- Install: `pnpm install`',
  '- Test: `pnpm test`',
  '- Lint: `pnpm lint`',
  '- Typecheck: `pnpm typecheck`',
  '- Build: `pnpm build`',
  '',
  'Detected from package.json and pnpm-lock.yaml. Check them before relying on them.',
  '',
  '## Conventions',
  '',
  '- (Add the conventions an agent must follow: naming, layout, style.)',
  '',
  '## Do not',
  '',
  '- (Add what an agent must never do here.)',
  '',
].join('\n');

describe('the Home instruction template and quick doctor', () => {
  let sandbox: string;
  let home: string;
  let project: string;
  let child: string;

  beforeEach(() => {
    sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-instruction-init-')));
    home = join(sandbox, 'home');
    project = join(home, 'project');
    child = join(project, 'package');
    mkdirSync(join(project, '.git'), { recursive: true });
    mkdirSync(child);
    writeFileSync(join(child, 'pnpm-lock.yaml'), 'lockfileVersion: 9');
    writeFileSync(
      join(child, 'package.json'),
      JSON.stringify({
        scripts: {
          test: 'fixture-only text',
          lint: 'fixture-only text',
          typecheck: 'fixture-only text',
          build: 'fixture-only text',
          arbitrary: 'fixture-only text',
        },
      }),
    );
  });
  afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

  it('holds the exact reviewed template, creates only at cwd and approves the new bytes', async () => {
    const offer = prepareInstructionInit(child, home);
    expect(offer?.content).toBe(TEMPLATE);
    expect(offer?.content.split('\n').slice(0, -1)).toHaveLength(22);
    expect(offer?.content).not.toContain('fixture-only text');
    expect(existsSync(join(child, 'AGENTS.md'))).toBe(false);
    expect(offer?.publish(() => {})).toBe('saved');
    expect(readFileSync(join(child, 'AGENTS.md'), 'utf8')).toBe(TEMPLATE);
    expect(existsSync(join(project, 'AGENTS.md'))).toBe(false);
    const loader = new InstructionLoader(child, home, Date.now);
    const headless = instructionsOptionFor(resolveConfig({}).instructions, {}, undefined);
    expect((await loader.load(headless, new AbortController().signal)).entries).toMatchObject([
      { status: 'loaded', verdict: { kind: 'approved' } },
    ]);
  });

  it('makes no write when an instruction file appears after the initial offer', () => {
    const offer = prepareInstructionInit(child, home);
    const path = join(child, 'AGENTS.md');
    writeFileSync(path, 'The existing instructions.\n');
    expect(offer?.publish(() => {})).toBe('exists');
    expect(readFileSync(path, 'utf8')).toBe('The existing instructions.\n');
    expect(prepareInstructionInit(child, home)).toBeUndefined();
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('makes no instruction offer for the operator home or an existing parent instruction', () => {
    writeFileSync(join(project, 'AGENTS.md'), 'Use the repository guide.\n');
    expect(prepareInstructionInit(child, home)).toBeUndefined();
    expect(prepareInstructionInit(home, home)).toBeUndefined();
  });

  it('refuses approval when the reviewed directory has changed identity', () => {
    const offer = prepareInstructionInit(child, home);
    if (offer === undefined) throw new Error('Expected an instruction offer');
    const moved = join(project, 'original');
    expect(
      offer.publish(() => {
        renameSync(child, moved);
        mkdirSync(child);
      }),
    ).toBe('changed');
    expect(existsSync(join(child, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(moved, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('leaves the final name available for retry when the staged file cannot flush', () => {
    const offer = prepareInstructionInit(child, home);
    if (offer === undefined) throw new Error('Expected an instruction offer');
    writeFault.flush = true;
    try {
      expect(offer.publish(() => {})).toBe('failed');
    } finally {
      writeFault.flush = false;
    }
    expect(existsSync(join(child, 'AGENTS.md'))).toBe(false);
    expect(readdirSync(child).some((name) => name.endsWith('.tmp'))).toBe(false);
    expect(offer.publish(() => {})).toBe('saved');
  });

  it('runs ten local checks without writing approvals or executing a project command', () => {
    const text = '`pnpm absent` may no longer be defined. A\u200BB\n';
    writeFileSync(join(child, 'AGENTS.md'), text);
    writeFileSync(join(child, 'AGENTS.local.md'), text);
    const checks = checkInstructions({ cwd: child, home, config: resolveConfig({}).instructions });
    expect(checks).toHaveLength(10);
    for (const id of ['references', 'hidden', 'duplicates', 'local-ignored']) {
      expect(checks.find((check) => check.id === `instructions-${id}`)).toMatchObject({
        status: 'warn',
      });
    }
    expect(checks.find((check) => check.id === 'instructions-consent-log')).toMatchObject({
      detail: '0% full',
    });
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('checks file references in the project and recognizes an ignore glob with an exception', () => {
    mkdirSync(join(child, 'docs'));
    writeFileSync(join(child, 'docs', 'present.md'), 'Fixture documentation.');
    writeFileSync(
      join(child, 'AGENTS.md'),
      'Read \x60docs/present.md\x60 and \x60docs/missing.md\x60. Ignore \x60../../../outside.md\x60.\n',
    );
    writeFileSync(join(child, 'AGENTS.local.md'), 'Local fixture instructions.');
    const ignore = join(project, '.gitignore');
    const check = () =>
      checkInstructions({ cwd: child, home, config: resolveConfig({}).instructions });
    writeFileSync(ignore, '*.local.md\n');
    expect(check().find(({ id }) => id === 'instructions-references')).toMatchObject({
      status: 'warn',
      detail: 'not found: docs/missing.md',
    });
    expect(check().find(({ id }) => id === 'instructions-local-ignored')).toMatchObject({
      status: 'ok',
    });
    writeFileSync(ignore, '*.local.md\n!**/AGENTS.local.md\n');
    expect(check().find(({ id }) => id === 'instructions-local-ignored')).toMatchObject({
      status: 'warn',
    });
  });

  it('keeps credentials out of the doctor reference report before extracting paths', () => {
    const token = 'fixture-only.opaque-value';
    const instructions = `Read \`docs/missing.md\`.\nBearer \`${token}\`\n`;
    writeFileSync(join(child, 'AGENTS.md'), instructions);
    const checks = checkInstructions({ cwd: child, home, config: resolveConfig({}).instructions });
    expect(checks.find(({ id }) => id === 'instructions-references')).toMatchObject({
      status: 'warn',
      detail: 'not found: docs/missing.md',
    });
    expect(JSON.stringify(checks)).not.toContain(token);
  });
});

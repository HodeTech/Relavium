import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseWorkflow } from '@relavium/core';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isCliError } from '../process/errors.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import type { GlobalOptions } from '../process/options.js';
import { captureIo } from '../test-support.js';
import { exportCommand, type ExportCommandDeps } from './export.js';
import { importCommand } from './import.js';

const WORKFLOW = `schema_version: '1.0'
workflow:
  id: code-review
  name: Code Review
  nodes:
    - { id: s, type: input }
    - { id: o, type: output }
  edges:
    - { from: s, to: o }
`;

const AGENT = `# my reviewer (this comment must be dropped on export)
id: reviewer
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Review the code.
mcp_servers:
  - id: gh
    transport: stdio
    command: gh-mcp
    env: { TOKEN: '{{secrets.gh}}' }
`;

describe('exportCommand (2.J)', () => {
  let cwd: string;
  /** A temporary operator home: the path rules read it, so no test can reach the real one. */
  let homeDir: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'relavium-export-'));
    homeDir = mkdtempSync(join(tmpdir(), 'relavium-export-home-'));
    mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
    mkdirSync(join(cwd, '.relavium', 'agents'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'workflows', 'code-review.relavium.yaml'), WORKFLOW);
    writeFileSync(join(cwd, '.relavium', 'agents', 'reviewer.agent.yaml'), AGENT);
  });
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  function deps(json = false): { d: ExportCommandDeps; out: () => string } {
    const { io, out } = captureIo();
    const global: GlobalOptions = {
      json,
      color: false,
      cwd,
      configPath: undefined,
      verbosity: 'normal',
    };
    return { d: { io, global, homeDir }, out };
  }

  it('exports a workflow by id to <id>.relavium.yaml in cwd, re-importable + comment-free', () => {
    const { d, out } = deps();
    expect(exportCommand({ id: 'code-review', force: false }, d)).toBe(EXIT_CODES.success);
    const written = readFileSync(join(cwd, 'code-review.relavium.yaml'), 'utf8');
    expect(written).toContain('id: code-review');
    expect(written).toContain('schema_version'); // a valid, re-importable workflow
    expect(out()).toContain("Exported workflow 'code-review'");
  });

  it('exports a portable workflow with its admitted agent definition embedded', () => {
    const ref = join(cwd, '.relavium', 'agents', 'writer.agent.yaml');
    writeFileSync(
      ref,
      'id: writer\nprovider: anthropic\nmodel: fixture-model\nsystem_prompt: Summarize this.\n',
    );
    writeFileSync(
      join(cwd, '.relavium', 'workflows', 'portable.relavium.yaml'),
      `schema_version: '1.0'
workflow:
  id: portable
  agents:
    - $ref: ../agents/writer.agent.yaml
  nodes:
    - { id: main, type: agent, agent_ref: writer }
  edges: []
`,
    );
    const { d } = deps();
    expect(exportCommand({ id: 'portable', force: false }, d)).toBe(EXIT_CODES.success);
    rmSync(ref);
    const def = parseWorkflow(readFileSync(join(cwd, 'portable.relavium.yaml'), 'utf8'));
    expect(def.workflow.agents).toEqual([
      expect.objectContaining({ id: 'writer', system_prompt: 'Summarize this.' }),
    ]);
    // Relocate to a fresh project; the original agent is no longer needed.
    const relocated = join(cwd, 'relocated');
    mkdirSync(join(relocated, '.relavium'), { recursive: true });
    expect(
      importCommand(
        { path: join(cwd, 'portable.relavium.yaml'), force: false },
        { ...d, global: { ...d.global, cwd: relocated } },
      ),
    ).toBe(EXIT_CODES.success);
    expect(
      parseWorkflow(
        readFileSync(join(relocated, '.relavium', 'workflows', 'portable.relavium.yaml'), 'utf8'),
      ),
    ).toEqual(def);
  });

  it('exports an agent by id, dropping authored comments and KEEPING the {{secrets.*}} placeholder', () => {
    const { d } = deps();
    expect(exportCommand({ id: 'reviewer', force: false }, d)).toBe(EXIT_CODES.success);
    const written = readFileSync(join(cwd, 'reviewer.agent.yaml'), 'utf8');
    expect(written).not.toContain('this comment must be dropped'); // comments stripped (share-safety)
    expect(written).toContain('{{secrets.gh}}'); // the placeholder survives — never a resolved value
    expect(written).toContain('id: reviewer');
  });

  it('honors --out and emits a machine record under --json', () => {
    const { d, out } = deps(true);
    expect(exportCommand({ id: 'reviewer', out: 'shared/copy.agent.yaml', force: false }, d)).toBe(
      EXIT_CODES.success,
    );
    expect(readFileSync(join(cwd, 'shared', 'copy.agent.yaml'), 'utf8')).toContain('id: reviewer');
    const record: unknown = JSON.parse(out().trim());
    // The cwd-relative path is folded into the shape check — no unsafe cast, no property access on `unknown`.
    expect(record).toMatchObject({
      id: 'reviewer',
      kind: 'agent',
      path: join('shared', 'copy.agent.yaml'),
    });
  });

  it('round-trips: an exported agent re-imports cleanly into a fresh project', () => {
    // Export the agent to a shareable copy (re-serialized, comment-free, placeholder-preserving)…
    const { d } = deps();
    expect(exportCommand({ id: 'reviewer', out: 'share.agent.yaml', force: false }, d)).toBe(
      EXIT_CODES.success,
    );
    const exported = readFileSync(join(cwd, 'share.agent.yaml'), 'utf8');

    // …then import that exact copy into a brand-new project — it must parse + land canonically (the 2.J
    // "export re-imports cleanly" acceptance, asserted as a true round-trip, not just a `schema_version` check).
    const fresh = mkdtempSync(join(tmpdir(), 'relavium-roundtrip-'));
    try {
      mkdirSync(join(fresh, '.relavium'), { recursive: true });
      writeFileSync(join(fresh, 'incoming.agent.yaml'), exported);
      const { io } = captureIo();
      const global: GlobalOptions = {
        json: false,
        color: false,
        cwd: fresh,
        configPath: undefined,
        verbosity: 'normal',
      };
      expect(importCommand({ path: 'incoming.agent.yaml', force: false }, { io, global })).toBe(
        EXIT_CODES.success,
      );
      expect(existsSync(join(fresh, '.relavium', 'agents', 'reviewer.agent.yaml'))).toBe(true);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it('rejects an unknown id with a clean exit-2 CliError', () => {
    const { d } = deps();
    try {
      exportCommand({ id: 'ghost', force: false }, d);
      expect.unreachable('an unknown id must throw');
    } catch (err) {
      if (!isCliError(err)) throw err;
      expect(err.code).toBe('invalid_invocation');
      expect(err.message).toContain("no workflow or agent with id 'ghost'");
    }
  });

  it('rejects an id that names BOTH a workflow and an agent (ambiguous) with exit 2', () => {
    writeFileSync(
      join(cwd, '.relavium', 'agents', 'code-review.agent.yaml'),
      AGENT.replace('id: reviewer', 'id: code-review'),
    );
    const { d } = deps();
    try {
      exportCommand({ id: 'code-review', force: false }, d);
      expect.unreachable('an ambiguous id must throw');
    } catch (err) {
      if (!isCliError(err)) throw err;
      expect(err.message).toContain('names both a workflow and an agent');
    }
  });

  it('rejects an id that two valid workflow files declare, naming both paths, and exports neither', () => {
    writeFileSync(join(cwd, '.relavium', 'workflows', 'code-review-copy.relavium.yaml'), WORKFLOW);
    const { d } = deps();
    try {
      exportCommand({ id: 'code-review', force: false }, d);
      expect.unreachable('an ambiguous id must throw');
    } catch (err) {
      if (!isCliError(err)) throw err;
      expect(err.code).toBe('invalid_invocation');
      expect(err.message).toContain('declared by two workflow files');
      expect(err.message).toContain('code-review.relavium.yaml');
      expect(err.message).toContain('code-review-copy.relavium.yaml');
    }
    expect(existsSync(join(cwd, 'code-review.relavium.yaml'))).toBe(false);
  });

  it('refuses to overwrite an existing target without --force, then overwrites WITH it', () => {
    const target = join(cwd, 'reviewer.agent.yaml');
    writeFileSync(target, 'pre-existing\n');
    const { d } = deps();
    try {
      exportCommand({ id: 'reviewer', force: false }, d);
      expect.unreachable('an existing target without --force must throw');
    } catch (err) {
      if (!isCliError(err)) throw err;
      expect(err.message).toContain('already exists — pass --force');
      expect(err.message).not.toContain(cwd); // the message names a cwd-relative path, never the absolute one
    }
    // With --force it overwrites cleanly.
    expect(exportCommand({ id: 'reviewer', force: true }, d)).toBe(EXIT_CODES.success);
    expect(readFileSync(target, 'utf8')).toContain('id: reviewer');
  });

  it('reports a clean exit-2 (cwd-relative, no absolute path) when the target is a directory (EISDIR)', () => {
    // A directory sitting where the file should go fails the write `EISDIR` even under --force — exercising
    // writeAuthoredFile's non-EEXIST error arm and its displayPath (the absolute path must NOT leak).
    mkdirSync(join(cwd, 'blocked.agent.yaml'), { recursive: true });
    const { d } = deps();
    try {
      exportCommand({ id: 'reviewer', out: 'blocked.agent.yaml', force: true }, d);
      expect.unreachable('a directory target must throw');
    } catch (err) {
      if (!isCliError(err)) throw err;
      expect(err.message).toContain('cannot write');
      expect(err.message).toContain('the target path is not a file');
      expect(err.message).not.toContain(cwd); // displayPath is cwd-relative — no absolute leak in the EISDIR arm
    }
  });
});

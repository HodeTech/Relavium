/** ADR-0293. This observer belongs to the controlled temporary project.
 * Only the test-owned assertion code records selection. Arbitrary
 * project output never establishes which checks passed. */
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, afterEach } from 'vitest';
import { IntegrationReview, type IntegrationObservation } from '@relavium/core';
import { integrationReport } from '../../render/tui/integration-report.js';
import { ChatUndo } from '../../undo/session.js';
import { planUndo } from '../../undo/plan.js';
import { createNodeFsEnvironment } from './fs.js';
import { createNodeProcessCapability } from './process.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const old =
  'export const ceiling=(preference,project,workspace)=>preference ?? project ?? workspace ?? 20;\n';
const corrected = [
  'export function ceiling(preference,project,workspace){',
  ' const top=preference ?? 20;',
  ' const local=project ?? workspace ?? 0;',
  ' return top===0 ? local : local===0 ? top : Math.min(top,local);',
  '}',
  '',
].join('\n');
// Independent expectations. A project zero suppresses a workspace
// value. Operator zero leaves all other budgets in force.
const samples = [
  [null, null, null, 20],
  [null, 100, null, 20],
  [null, 0, null, 20],
  [20, 100, null, 20],
  [0, 4, null, 4],
  [null, null, 4, 4],
  [null, 0, 4, 20],
  [20, 0, 4, 20],
  [0, 0, 4, 0],
  [0, 100, null, 100],
  [0, null, null, 0],
  [4, null, 0, 4],
  [12, 4, 100, 4],
  [12, 100, 4, 12],
  [null, null, 100, 20],
  [0, null, 4, 4],
];
const check = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import {appendFileSync} from 'node:fs';",
  "import {ceiling} from './limit.mjs';",
  "const witness=id=>appendFileSync('observation',id+'\\n');",
  "test('unchanged',()=>{assert.equal(ceiling(20,100),20);witness('unchanged');});",
  "test('default',()=>{assert.equal(ceiling(undefined,100),20);witness('default');});",
  "test('matrix',()=>{for(const [o,p,w,result] of " +
    JSON.stringify(samples) +
    ")assert.equal(ceiling(o,p,w),result);witness('matrix');});",
].join('\n');
const roots: string[] = [];
afterEach(() => {
  for (const home of roots.splice(0)) rmSync(home, { recursive: true, force: true });
});
function fixture() {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'review-change-')));
  roots.push(home);
  const workspace = join(home, 'project');
  mkdirSync(workspace);
  const path = (name: string) => join(workspace, name);
  const read = (name: string) => readFileSync(path(name), 'utf8');
  const metadata = (name: string) => hash(String(lstatSync(path(name)).mode));
  writeFileSync(path('limit.mjs'), old, { mode: 0o640 });
  writeFileSync(path('check.mjs'), check);
  writeFileSync(path('untracked'), 'existing work');
  const candidate = () =>
    hash(
      JSON.stringify(
        readdirSync(workspace)
          .filter((p) => p !== 'observation')
          .sort()
          .map((p) => [p, read(p), metadata(p)]),
      ),
    );
  const operatorEdits = () => hash(read('untracked'));
  const proc = createNodeProcessCapability({ workspaceDir: workspace });
  const argv = (pattern: string) => ['--test', '--test-name-pattern=' + pattern, 'check.mjs'];
  const invoke = async (pattern: string) => {
    // The explicit local fixture includes the separate observation file.
    rmSync(path('observation'), { force: true });
    const program = await proc.prepareCommand?.(process.execPath, argv(pattern), {}, {});
    if (!program) throw Error('No prepared test candidate');
    const result = await program.dispatch();
    const observed: IntegrationObservation['observed'] = existsSync(path('observation'))
      ? read('observation')
          .trim()
          .split('\n')
          .map((id) => ({ id, result: 'passed' }))
      : [];
    return { exit: result.exitCode, observed };
  };
  const owner = new ChatUndo({
    workspace,
    home,
    sessionId: randomUUID(),
    config: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
  });
  const { capability, undoWorkspace } = createNodeFsEnvironment({
    tier: 'project',
    workspaceDir: workspace,
    operatorHomeDir: home,
    structuralOperations: true,
    readOnly: false,
    undo: owner.journal,
  });
  const target = {
    file: 'limit.mjs',
    before: hash(old),
    after: hash(corrected),
    rule: 'default-20',
    metadata: metadata('limit.mjs'),
    consumers: ['check.mjs'],
  };
  const command = {
    executable: hash(realpathSync.native(process.execPath)),
    arguments: hash(JSON.stringify(argv('default|matrix'))),
    environment: 'minimal',
    permission: 'test-only',
    directory: hash(workspace),
    isolation: 'local',
    output: 'fixture',
  };
  const scope = hash(workspace);
  const record = new IntegrationReview(owner, {
    scope,
    baseline: candidate(),
    operatorEdits: operatorEdits(),
    failures: ['default'],
    changes: [target],
    command,
    checks: ['default', 'matrix'],
    heldOut: ['matrix'],
  });
  record.observe({
    file: target.file,
    version: target.before,
    evidence: 'resolver',
    rule: target.rule,
    reader: 'policy',
    proposal: target.after,
    severity: 'high',
  });
  expect(record.seal(owner, record.preview())).toBe(true);
  return {
    workspace,
    owner,
    capability,
    undoWorkspace,
    read,
    path,
    metadata,
    candidate,
    operatorEdits,
    record,
    target,
    scope,
    command,
    invoke,
  };
}
it.each(['normal', 'intervening edit', 'interrupted'] as const)(
  'binds the native edit, check and undo to one candidate · %s',
  async (mode) => {
    const {
      workspace,
      owner,
      capability,
      undoWorkspace,
      read,
      path,
      metadata,
      candidate,
      operatorEdits,
      record,
      target,
      scope,
      command,
      invoke,
    } = fixture();
    try {
      if (mode === 'normal') {
        expect((await invoke('default|matrix')).exit).not.toBe(0);
        expect(await invoke('unchanged')).toEqual({
          exit: 0,
          observed: [{ id: 'unchanged', result: 'passed' }],
        });
        expect(await invoke('nonexistent')).toEqual({ exit: 0, observed: [] });
      }
      const prepared = await capability.prepareWrite?.({
        kind: 'write',
        path: target.file,
        content: corrected,
      });
      if (!prepared || !undoWorkspace) throw Error('Missing editor');
      try {
        const ticket = record.begin(owner, scope, candidate(), 'edit', {
          ...target,
          before: hash(prepared.before ?? ''),
          after: hash(prepared.after),
        });
        if (!ticket) throw Error('Missing review');
        if (mode !== 'normal') {
          const control = new AbortController();
          if (mode === 'interrupted') control.abort();
          else writeFileSync(path(target.file), 'manual');
          await expect(prepared.execute(control.signal)).rejects.toThrow();
          record.settle(owner, ticket, mode === 'interrupted' ? 'uncertain' : 'conflict');
          expect(read(target.file)).toBe(mode === 'interrupted' ? old : 'manual');
          expect(record.startCheck(owner, scope, candidate(), 'check', command)).toBeUndefined();
          const summary = integrationReport(record, scope, candidate()).join(' ');
          expect(summary).toContain(
            mode === 'interrupted' ? 'Reconcile the original' : 'Review the changed inputs',
          );
          expect(summary).not.toContain('Selected checks verified');
          return;
        }
        await prepared.execute();
        expect(metadata(target.file)).toBe(target.metadata);
        expect(read(target.file)).toBe(corrected);
        record.settle(owner, ticket, 'applied', {
          candidate: candidate(),
          content: hash(read(target.file)),
          operatorEdits: operatorEdits(),
        });
      } finally {
        await prepared.release();
      }
      const before = candidate();
      const checkTicket = record.startCheck(owner, scope, before, 'check', command);
      if (!checkTicket) throw Error('Missing command');
      const result = await invoke('default|matrix');
      expect(candidate()).toBe(before);
      expect(result.exit).toBe(0);
      if (result.exit === null) throw Error();
      record.finishCheck(owner, checkTicket, {
        ...result,
        exit: result.exit,
        operation: 'check',
        candidate: before,
        command,
        complete: true,
      });
      expect(record.inspect(scope, candidate()).check).toBe('verified');
      const summary = integrationReport(record, scope, candidate()).join(' ');
      expect(summary).toContain('matrix');
      expect(summary).toContain('Selected checks verified');
      expect(summary).toContain('Publication requires a separate decision');
      expect(summary).not.toContain(workspace);
      expect((await planUndo(owner.journal.readOnlyIndex, 1, undoWorkspace)).rows).toHaveLength(1);
      const fault = fixture();
      try {
        expect((await fault.invoke('default|matrix')).exit).not.toBe(0);
      } finally {
        await fault.owner.journal.close();
      }
      writeFileSync(path('late-input'), 'new contributor');
      expect(record.inspect(scope, candidate()).check).toBe('stale');
      expect(integrationReport(record, scope, candidate()).join(' ')).not.toContain('passed');
    } finally {
      expect(read('untracked')).toBe('existing work');
      await owner.journal.close();
    }
  },
  20000,
);

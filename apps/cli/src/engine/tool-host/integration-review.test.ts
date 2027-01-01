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
import {
  createClient,
  createEffectJournalStore,
  createEffectJournalPort,
  runMigrations,
} from '@relavium/db';
import { integrationHost } from '../../chat/integration-host.js';
import { executableIdentity, type IntegrationObserver } from '../../chat/integration-editor.js';
import { ApprovalCache, buildTurnPolicy } from '../../chat/chat-mode.js';
import {
  IntegrationReview,
  ToolPreparationError,
  type ToolDispatchContext,
  BUILTIN_TOOLS,
  createToolRegistry,
  type IntegrationObservation,
} from '@relavium/core';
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
function fixture(failedExit = false) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'review-change-')));
  roots.push(home);
  const workspace = join(home, 'project');
  mkdirSync(workspace);
  const path = (name: string) => join(workspace, name);
  const read = (name: string) => readFileSync(path(name), 'utf8');
  const metadata = (name: string) => hash(String(lstatSync(path(name)).mode));
  writeFileSync(path('limit.mjs'), old, { mode: 0o640 });
  writeFileSync(path('check.mjs'), failedExit ? check + '\nprocess.exitCode = 1;' : check);
  writeFileSync(path('untracked'), 'existing work');
  const candidate = (replacement?: string) =>
    hash(
      JSON.stringify(
        readdirSync(workspace)
          .filter((p) => p !== 'observation')
          .sort()
          .map((p) => [p, p === 'limit.mjs' ? (replacement ?? read(p)) : read(p), metadata(p)]),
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
    expectedCandidate: candidate(corrected),
    before: hash(old),
    after: hash(corrected),
    rule: 'default-20',
    metadata: metadata('limit.mjs'),
    consumers: ['check.mjs'],
  };
  const executable = executableIdentity(process.execPath);
  if (!executable) throw Error('Expected local test runner');
  const command = {
    executable,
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
    argv,
    proc,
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

it.each([
  'accepted',
  'denied',
  'missing receipt',
  'edited',
  'withdrawn',
  'different selection',
  'different file',
  'different content',
  'environment',
  'restored',
  'latched',
  'in flight',
  'restored during receipt',
  'restored before inspection',
  'session grant',
  'managed release guard',
  'declined release',
  'unresolved decline',
  'wrong exit',
  'another observation',
  'another claim',
  'changed receipt',
  'other slot',
  'other session',
  'other turn',
  'duplicate',
  'invalid',
  'later edit',
  'changed context',
] as const)(
  'binds the root tool registry and journal to Activity · %s',
  async (mode) => {
    const client = createClient(':memory:');
    const f = fixture(mode === 'wrong exit');
    const checkSource = f.read('check.mjs');
    try {
      runMigrations(client.db);
      const journal = createEffectJournalStore(client.db, { uuid: randomUUID, now: Date.now });
      const sessionId = randomUUID();
      const turn = 1;
      const correlation = { kind: 'session', sessionId, turn } as const;
      const effects = createEffectJournalPort(journal, correlation, {
        providerAttempt: 1,
        toolCallId: 'root',
      });
      const registry = createToolRegistry({
        tools: BUILTIN_TOOLS,
        host: { fs: f.capability, process: f.proc },
      });
      let observer: IntegrationObserver | undefined;
      const revision = {};
      let stamp = 0;
      let context = f.command;
      const { plan, findings } = f.record.preview();
      const repeat = findings.map((row) => ({
        ...row,
        reader: 'another',
        ...(mode === 'invalid' ? { file: 'foreign' } : {}),
      }));
      let current = true;
      const host = integrationHost(
        () => ({
          sessionId,
          directory: f.workspace,
          plan,
          findings:
            mode === 'invalid' || mode === 'duplicate' ? [...findings, ...repeat] : findings,
          generation: () => stamp,
          context: () => context,
          fileFor: (path: string) => path,
          read: (file) => ({
            scope: f.scope,
            candidate: f.candidate(),
            operatorEdits: f.operatorEdits(),
            ...(file ? { content: hash(f.read(file)) } : {}),
          }),
          attach: (sink) => {
            observer = sink;
          },
          revision: () => revision,
        }),
        sessionId,
        f.workspace,
        () => current,
        journal,
      );
      if (mode === 'invalid') {
        expect(host).toBeUndefined();
        return;
      }
      if (!host || !observer) throw Error('Root unavailable');
      const slot = { turn, slot: 0 };
      expect(observer.write(slot, f.target)).toBeUndefined();
      const view = host.open();
      expect(view?.accept()).toBe(true);
      expect(view?.visible()).toBe(false);
      const approved: string[] = [];
      const cache = new ApprovalCache();
      if (mode === 'session grant')
        cache.rememberAlwaysCommand([process.execPath, ...f.argv('default|matrix')]);
      const approval = buildTurnPolicy('ask', {
        governed: new Set(['write_file', 'run_command']),
        cache,
        autoAccepted: () => false,
        commandProject: {
          workRoot: f.workspace,
          authorisedRoots: [f.workspace],
          tempDir: undefined,
        },
        commandPaths: undefined,
        decisionLog: undefined,
        reviewer: undefined,
        instructionFloor: undefined,
        prompt: (request, _canCache, _signal, live, facts, presentation) => {
          presentation?.onShown();
          approved.push(request.toolId);
          if (request.toolId === 'write_file') {
            if (mode === 'different file' || mode === 'different content')
              return Promise.resolve({ outcome: 'approve', scope: 'once' });
            expect(live?.preview.diff?.before).toBe(old);
            expect(live?.preview.diff?.after).toBe(corrected);
            if (mode === 'edited') writeFileSync(f.path('untracked'), 'edited');
            if (mode === 'withdrawn') current = false;
            if (mode === 'latched') {
              writeFileSync(f.path('untracked'), 'transient');
              expect(host.open()?.state.current).toBe(false);
              writeFileSync(f.path('untracked'), 'existing work');
            }
          } else {
            expect(facts?.access).toBe('local');
            if (mode === 'denied') return Promise.resolve({ outcome: 'reject' });
          }
          return Promise.resolve({ outcome: 'approve', scope: 'once' });
        },
      });
      const base = {
        nodeId: 'chat',
        grantedToolIds: new Set(['run_command', 'write_file']),
        config: {},
        toolPolicy: { allowedCommands: [] },
        fsScope: 'sandboxed' as const,
        gateApproved: false,
        effects,
        approval,
      };
      const edit = observer.write(slot, f.target);
      if (!edit) throw Error('Missing edit');
      if (mode === 'missing receipt') {
        expect(edit.settle('applied')).toBe(true);
        expect(host.open()?.state.files).toEqual([{ file: 'limit.mjs', effect: 'uncertain' }]);
        expect(observer.check({ turn, slot: 1 }, f.command)).toBeUndefined();
        return;
      }
      const write = registry.dispatch(
        {
          type: 'tool_call',
          id: 'write',
          name: 'write_file',
          args: {
            path: mode === 'different file' ? 'check.mjs' : 'limit.mjs',
            content: mode === 'different content' ? old + '\n' : corrected,
          },
        },
        {
          ...base,
          effectSlot: 0,
          beforeLocalDispatch: edit.beforeLocalDispatch,
        },
      );
      if (
        ['edited', 'withdrawn', 'different file', 'different content', 'latched'].includes(mode)
      ) {
        await expect(write).rejects.toThrow();
        expect(edit.settle('conflict')).toBe(true);
        expect(f.read('limit.mjs')).toBe(old);
        expect(f.read('check.mjs')).toBe(checkSource);
        expect(observer.check({ turn, slot: 1 }, f.command)).toBeUndefined();
        return;
      }
      await write;
      stamp++;
      if (mode === 'in flight' || mode === 'restored during receipt') {
        expect(host.open()?.state).toMatchObject({ current: true, files: [{ effect: 'pending' }] });
        expect(observer.check({ turn, slot: 1 }, f.command)).toBeUndefined();
        expect(host.open()?.state.current).toBe(true);
      }
      if (mode === 'restored during receipt' || mode === 'restored before inspection') {
        writeFileSync(f.path('untracked'), 'temporary');
        stamp++;
        writeFileSync(f.path('untracked'), 'existing work');
        stamp++;
        expect(edit.settle('applied')).toBe(true);
        expect(host.open()?.state.current).toBe(false);
        expect(observer.check({ turn, slot: 1 }, f.command)).toBeUndefined();
        return;
      }
      expect(edit.settle('applied')).toBe(true);
      expect(edit.settle('applied')).toBe(false);
      expect(host.open()?.state.files).toEqual([{ file: 'limit.mjs', effect: 'applied' }]);
      expect(observer.check(slot, f.command)).toBeUndefined();
      const check = observer.check({ turn, slot: 1 }, f.command);
      if (!check) throw Error('Missing check');
      if (mode.startsWith('other ')) {
        const call = (id: string, pattern: string) => ({
          type: 'tool_call' as const,
          id,
          name: 'run_command',
          args: { command: process.execPath, args: f.argv(pattern) },
        });
        const other =
          mode === 'other slot'
            ? effects
            : createEffectJournalPort(
                journal,
                {
                  ...correlation,
                  ...(mode === 'other session' ? { sessionId: randomUUID() } : { turn: turn + 1 }),
                },
                { providerAttempt: 1, toolCallId: 'other' },
              );
        let rejected = false;
        await registry.dispatch(call('unrelated', 'nonexistent'), {
          ...base,
          effectSlot: 1,
          effects: {
            ...effects,
            prepare: async (...args: Parameters<typeof effects.prepare>) => {
              const prepared = await effects.prepare(...args);
              await registry
                .dispatch(call('planned', 'default|matrix'), {
                  ...base,
                  effects: other,
                  effectSlot: mode === 'other slot' ? 2 : 1,
                  beforeLocalDispatch: check.beforeLocalDispatch,
                })
                .then(
                  () => {},
                  () => {
                    rejected = true;
                  },
                );
              return prepared;
            },
          },
        });
        expect(rejected).toBe(true);
        expect(check.settle('uncertain')).toBe(true);
        expect(host.open()?.state.check).not.toBe('verified');
        return;
      }
      if (mode === 'declined release' || mode === 'unresolved decline') {
        const confined = createToolRegistry({
          tools: BUILTIN_TOOLS,
          host: {
            process: {
              spawn: () => Promise.reject(Error('Unexpected execution')),
              prepareCommand: () =>
                Promise.resolve({
                  facts: { cwd: f.workspace, executableTrusted: true, operands: 'admitted' },
                  dispatch: async (_signal, disposition) => {
                    if (
                      disposition?.kind === 'require' &&
                      (await disposition.offerToolchainRelease?.()) === 'reject'
                    )
                      throw new ToolPreparationError('confinement_release_declined');
                    throw Error('Expected a toolchain release decision');
                  },
                }),
            },
          },
        });
        await expect(
          confined.dispatch(
            {
              type: 'tool_call',
              id: 'decline',
              name: 'run_command',
              args: { command: process.execPath, args: f.argv('default|matrix') },
            },
            {
              ...base,
              effectSlot: 1,
              ...(mode === 'unresolved decline'
                ? { effects: { ...effects, discard: () => Promise.reject(Error('Busy')) } }
                : {}),
              approval: {
                confirm: () =>
                  Promise.resolve({
                    outcome: 'approve',
                    commandDisposition: {
                      kind: 'require',
                      offerToolchainRelease: () => Promise.resolve('reject' as const),
                    },
                  }),
              },
              beforeLocalDispatch: check.beforeLocalDispatch,
            },
          ),
        ).rejects.toMatchObject({ code: 'tool_denied', reason: 'user_rejected' });
        expect(check.settle('denied')).toBe(true);
        expect(host.open()?.state.check).toBe(mode === 'declined release' ? 'denied' : 'uncertain');
        expect(existsSync(f.path('observation'))).toBe(false);
        return;
      }
      let prepared:
        | Parameters<NonNullable<ToolDispatchContext['beforeLocalDispatch']>>[2]
        | undefined;
      const run = registry.dispatch(
        {
          type: 'tool_call',
          id: 'check',
          name: 'run_command',
          args: {
            command: process.execPath,
            args: f.argv(mode === 'different selection' ? 'unchanged' : 'default|matrix'),
          },
        },
        {
          ...base,
          ...(mode === 'environment'
            ? { config: { parameters: { env: { TEST_CONTEXT: 'changed' } } } }
            : {}),
          effectSlot: 1,
          beforeLocalDispatch: (id, target, claim) => {
            check.beforeLocalDispatch(id, target, claim);
            prepared = claim;
            if (mode === 'managed release guard') {
              // The registry checks the same preparation again just
              // before an approved release of a confined command.
              expect(() => check.beforeLocalDispatch(id, target, { ...claim })).toThrow();
              check.beforeLocalDispatch(id, target, claim);
            }
          },
        },
      );
      if (mode === 'different selection' || mode === 'environment') {
        await expect(run).rejects.toThrow();
        expect(check.settle('uncertain')).toBe(true);
        expect(existsSync(f.path('observation'))).toBe(false);
        expect(host.open()?.state.check).not.toBe('verified');
      } else if (mode === 'denied') {
        await expect(run).rejects.toMatchObject({ code: 'tool_denied' });
        expect(check.settle('denied')).toBe(true);
        expect(existsSync(f.path('observation'))).toBe(false);
        writeFileSync(f.path('untracked'), 'later');
        expect(host.open()?.lines.join(' ')).toContain('Command denied');
        expect(observer.check({ turn, slot: 2 }, f.command)).toBeUndefined();
      } else {
        const result = await run;
        expect(result.output).toMatchObject({ exitCode: mode === 'wrong exit' ? 1 : 0 });
        if (!prepared) throw Error('Missing dispatch receipt');
        const observed = f
          .read('observation')
          .trim()
          .split('\n')
          .map((id) => ({ id, result: 'passed' as const }));
        const restore = () => {
          writeFileSync(f.path('untracked'), 'transient');
          stamp++;
          writeFileSync(f.path('untracked'), 'existing work');
          stamp++;
        };
        if (mode === 'another claim' || mode === 'another observation' || mode === 'wrong exit') {
          const foreign = {
            claim: mode === 'another claim' ? { ...prepared } : prepared,
            exit: 0,
            complete: true,
            observed,
            ...(mode === 'another observation'
              ? { candidate: 'old', operation: 'turn.0.slot.1', command: f.command }
              : {}),
          };
          expect(check.settle(foreign)).toBe(true);
          expect(host.open()?.state.check).toBe('uncertain');
          expect(host.open()?.state.evidence).toBeUndefined();
          return;
        }
        if (mode === 'changed receipt') {
          const row = journal.recordsFor(correlation).find((row) => row.identity.slot === 1);
          if (!row?.recordId) throw Error('Missing check receipt');
          expect(
            client.sqlite
              .prepare('UPDATE run_effects SET id = ? WHERE id = ?')
              .run(randomUUID(), row.recordId).changes,
          ).toBe(1);
          expect(check.settle({ claim: prepared, exit: 0, complete: true, observed })).toBe(true);
          expect(host.open()?.state.check).toBe('uncertain');
          expect(host.open()?.state.evidence).toBeUndefined();
          return;
        }
        if (mode === 'restored') restore();
        if (mode === 'changed context') context = { ...context, isolation: 'changed' };
        expect(check.settle({ claim: prepared, exit: 0, complete: true, observed })).toBe(true);
        if (mode === 'later edit') restore();
        if (['restored', 'later edit', 'changed context'].includes(mode)) {
          expect(host.open()?.state.check).toBe('stale');
          expect(host.open()?.state.evidence).toBeUndefined();
        } else expect(host.open()?.state.check).toBe('verified');
        expect(journal.recordsFor(correlation).map((row) => row.state)).toEqual([
          'committed',
          'committed',
        ]);
      }
      expect(approved).toEqual(
        mode === 'session grant' ? ['write_file'] : ['write_file', 'run_command'],
      );
    } finally {
      client.sqlite.close();
      await f.owner.journal.close();
    }
  },
  15000,
);

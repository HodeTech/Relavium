import {
  symlinkSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createChatNameStore,
  createClient,
  createSessionStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import { captureChatTitle, chatName, type AgentSessionRecord } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findProjectConfigDir } from '../config/paths.js';
import { chatExportCommand } from '../commands/chat-export.js';
import { captureIo } from '../test-support.js';
import { claimSessionWriter } from '../history/session-writer.js';
import { toUserFacing } from '../process/errors.js';
import { reportRig, settleWork } from '../popups/report.test-support.js';
import { CTRL, ESC } from '../popups/doctor.test-support.js';
import {
  savedChatExportPort,
  exportSession,
  exportSessionToProject,
  prepareSessionExport,
} from './export.js';

const createdAt = '2026-12-17T00:00:00.000Z';
const id = 's1';
let client: DbClient;
let root: string;
let cwd: string;
let homeDir: string;
const project = (s: string) => s;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-export-identity-')));
  cwd = join(root, 'work');
  homeDir = join(root, 'home');
  mkdirSync(cwd);
  mkdirSync(homeDir);
  vi.stubEnv('HOME', homeDir);
  vi.stubEnv('USERPROFILE', homeDir);
  client = createClient(':memory:');
  runMigrations(client.db);
});
afterEach(() => {
  vi.unstubAllEnvs();
  client.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});
function fixture(
  title?: string,
  legacy = false,
  agentSnapshot?: AgentSessionRecord['agentSnapshot'],
) {
  const store = createSessionStore(client.db);
  const session: AgentSessionRecord = {
    id,
    agentSlug: 'coder',
    ...(agentSnapshot ? { agentSnapshot } : {}),
    context: { workingDir: cwd, fsScopeTier: 'project' },
    status: 'active',
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostMicrocents: 0,
    totalConservativeMicrocents: 0,
    createdAt,
    updatedAt: createdAt,
    ...(title === undefined ? {} : { title }),
  };
  store.createSession(session);
  if (legacy) client.sqlite.exec("UPDATE session_names SET seed='legacy'");
  const names = createChatNameStore(client.db);
  const read = () => names.read(id, cwd);
  const rename = () => {
    const name = chatName('Manual choice', project);
    if (!name) throw new Error('Invalid fixture');
    names.rename({
      id,
      workingDir: cwd,
      verify: () => true,
      expectedRevision: read()?.revision ?? -1,
      name,
    });
  };
  const turn = (text: string, seq = 0) => {
    const localName = captureChatTitle([{ origin: 'authored', text }], project, project);
    store.writeTurn({
      session,
      ...(localName ? { localName } : {}),
      messages: (['user', 'assistant'] as const).map((role, i) => ({
        message: {
          id: 'm' + String(seq + i),
          role,
          sessionId: id,
          timestamp: createdAt,
          sequenceNumber: seq + i,
          content: [{ type: 'text', text: i === 0 ? text : 'done' }],
        },
      })),
    });
  };
  const projectConfigDir = join(cwd, '.relavium');
  const options = { store, sessionId: id, cwd, homeDir, projectConfigDir, ownsWriter: () => true };
  const path = join(projectConfigDir, 'workflows');
  const shell = (claim?: (sessionId: string) => () => void) => {
    const captured = captureIo();
    chatExportCommand(
      { sessionId: id, force: false },
      {
        global: { json: true, cwd, color: false, configPath: undefined, verbosity: 'normal' },
        io: captured.io,
        openSessionStore: () => ({
          db: client.db,
          store,
          close: () => undefined,
          ...(claim ? { claimSessionWriter: claim } : {}),
        }),
      },
    );
    return captured;
  };
  return { store, options, session, path, read, rename, turn, shell };
}
describe('ADR-0243 · publication, review and provenance', () => {
  it('does not lock on preview. First publication fixes the ID even after a later turn and rename', () => {
    const { options, turn, read, rename } = fixture();
    const preview = prepareSessionExport(options);
    expect(read()?.seed).toBe('pending');
    const first = exportSessionToProject(options, preview);
    expect(read()?.seed).toBe('fixed');
    turn('New task');
    rename();
    const second = exportSessionToProject(options);
    expect(second.path).toBe(first.path);
    expect(second.workflowId).toBe('exported-session-s1');
    expect(readFileSync(second.path, 'utf8')).not.toContain('Manual choice');
  });
  it('invalidates a reviewed snapshot even if the path is identical', () => {
    const { options, turn, path } = fixture();
    turn('New task');
    const preview = prepareSessionExport(options);
    turn('Another task', 2);
    expect(() => exportSessionToProject(options, preview)).toThrow(/changed/);
    expect(existsSync(path)).toBe(false);
  });
  it.each(['password=', 'token=', 'ｓｅｃｒｅｔ＝'])(
    'keeps a hidden fixed seed out of every project target after a rename (%s)',
    (prefix) => {
      const title = 'Review ' + prefix + 'synthetic-fixture';
      const { options, read, path, rename, shell } = fixture(title);
      // Simulate a 0062 writer that accepted an assignment as a visible local name.
      client.sqlite
        .prepare(
          "UPDATE session_names SET seed='fixed', source='local', value=?, comparison=?, revision=1 WHERE session_id=?",
        )
        .run(title, title.normalize('NFKC'), id);
      expect(read()?.seed).toBe('fixed');
      for (const act of [() => undefined, rename]) {
        act();
        for (const publish of [
          () => prepareSessionExport(options),
          () => exportSessionToProject(options),
        ]) {
          expect(publish).toThrow(
            /^The workflow destination cannot be shown safely\. Project export is unavailable\.$/u,
          );
        }
        expect(existsSync(path)).toBe(false);
      }
      const captured = shell();
      expect(captured.out() + captured.err()).not.toMatch(/synthetic|fixture/iu);
      expect(readFileSync(join(cwd, 's1.relavium.yaml'), 'utf8')).toContain(title);
    },
  );
  it('never offers a hidden legacy slug to either preview or the unreviewed scripted path', () => {
    const { options, rename, path, shell } = fixture('Hidden fragment');
    for (const act of [() => undefined, rename]) {
      act();
      expect(() => prepareSessionExport(options)).toThrow(/legacy|historical/i);
      expect(() => exportSessionToProject(options)).toThrow(/legacy|historical/i);
    }
    expect(existsSync(path)).toBe(false);
    const captured = shell();
    expect(captured.err() + captured.out()).not.toMatch(/hidden/i);
    expect(readFileSync(join(cwd, 's1.relavium.yaml'), 'utf8')).toContain('Hidden fragment');
  });
  it('refuses a stale null title snapshot with an existing text-named legacy file', () => {
    const { options, path } = fixture(undefined, true);
    mkdirSync(path, { recursive: true });
    const snapshot = exportSession({ ...options, outPath: 'source.yaml', force: false });
    const text = readFileSync(snapshot.path, 'utf8').replaceAll('exported-session-s1', 'earlier');
    writeFileSync(join(path, 'earlier.relavium.yaml'), text);
    expect(() => prepareSessionExport(options)).toThrow();
    expect(() => exportSessionToProject(options)).toThrow();
    expect(readdirSync(path)).toEqual(['earlier.relavium.yaml']);
  });
  it('locks shell publication before any file, keeping the decision even after a failed write', () => {
    const { options, read } = fixture();
    writeFileSync(join(cwd, 'blocked'), 'file');
    expect(() =>
      exportSession({ ...options, force: false, outPath: 'blocked/out.yaml' }),
    ).toThrow();
    expect(read()?.seed).toBe('fixed');
  });
  it('does not launch a shell publication without the session writer', () => {
    const { shell, read } = fixture();
    const claim = vi.fn(() => {
      throw new Error('busy');
    });
    expect(() => shell(claim)).toThrow();
    expect(claim).toHaveBeenCalledWith(id);
    expect(read()?.seed).toBe('pending');
    expect(readdirSync(cwd)).toEqual([]);
  });
});

describe('Q31 · saved, scripted and historical exports', () => {
  it('refuses a legacy project scaffold its next ownership scan could not parse, keeping shell repair possible', () => {
    const { options, path, read } = fixture(undefined, true, {
      id: 'coder',
      model: 'claude-opus-4-8',
      provider: 'anthropic',
      system_prompt: 'You are concise.',
      fallback_chain: [
        { model: 'alternate', provider: 'openai', max_attempts: 1 },
        { model: 'alternate', provider: 'openai', max_attempts: 2 },
      ],
    });
    expect(() => prepareSessionExport(options)).toThrow(/separate file outside the catalog/);
    expect(() => exportSessionToProject(options)).toThrow(/separate file outside the catalog/);
    expect(existsSync(path) ? readdirSync(path) : []).toEqual([]);
    expect(read()?.seed).toBe('legacy');
    const saved = exportSession({ ...options, outPath: 'repair.yaml', force: false });
    const contents = readFileSync(saved.path, 'utf8');
    expect(contents).toContain('max_attempts: 1');
    expect(contents).toContain('max_attempts: 2');
  });
  it('recognizes its own legacy project scaffold after a rename', () => {
    const { options, rename } = fixture(undefined, true);
    const saved = exportSessionToProject(options, prepareSessionExport(options));
    rename();
    expect(exportSessionToProject(options, prepareSessionExport(options)).path).toBe(saved.path);
  });
  it('preserves the first task and ignores a manual rename between review and write', () => {
    const { turn, rename, options } = fixture();
    turn('New task');
    const first = exportSessionToProject(options);
    const bytes = readFileSync(first.path);
    const shown = prepareSessionExport(options);
    rename();
    expect(prepareSessionExport(options)).toEqual(shown);
    expect(exportSessionToProject(options, shown).workflowId).toBe('new-task');
    expect(readFileSync(first.path)).toEqual(bytes);
  });
  it('keeps the ID on a first shell export, even if a late provenance check fails', () => {
    const { shell, read, turn, store, options } = fixture();
    const mark = store.markExported;
    const spy = vi.spyOn(store, 'markExported').mockImplementationOnce((input) => {
      turn('New task');
      mark(input);
    });
    const captured = shell();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(captured.err()).toContain('could not mark the session exported');
    expect(captured.out().trim().split('\n')).toHaveLength(1);
    expect(store.loadSession(id)?.status).toBe('active');
    expect(read()?.seed).toBe('fixed');
    expect(read()?.title).toBe('New task');
    expect(readFileSync(join(cwd, 's1.relavium.yaml'), 'utf8')).not.toContain('New task');
    expect(exportSessionToProject(options).workflowId).toBe('exported-session-s1');
  });
  it('refuses to mark or write after a between-read source change even on the shell path', () => {
    const { store, shell, turn } = fixture();
    const read = store.loadFull;
    vi.spyOn(store, 'loadFull').mockImplementationOnce((sessionId) => {
      const old = read(sessionId);
      turn('Turn took the writer');
      return old;
    });
    expect(() => shell()).toThrow(/changed/);
    expect(store.loadSession(id)?.status).toBe('active');
    expect(readdirSync(cwd)).toEqual([]);
  });
  it('invalidates a saved review at writer acquisition and consumes the original view', () => {
    const { turn, options, path } = fixture();
    turn('New task');
    const release = vi.fn();
    const claim = vi.fn(() => {
      turn('Follow-up', 2);
      return release;
    });
    const port = savedChatExportPort(
      () => ({ ...options, claimSessionWriter: claim }),
      (cause) => toUserFacing(cause).message,
    );
    const shown = port.prepare();
    expect(claim).not.toHaveBeenCalled();
    expect(() => port.commit(shown)).toThrow(/changed/);
    expect(() => port.commit(shown)).toThrow(/changed/);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(existsSync(path)).toBe(false);
  });
  it('blocks a second real writer and permits a new review after release', () => {
    const { options, path, read } = fixture();
    const claim = () => claimSessionWriter(homeDir, id);
    const port = savedChatExportPort(
      () => ({ ...options, claimSessionWriter: claim }),
      (cause) => toUserFacing(cause).message,
    );
    const shown = port.prepare();
    const release = claim();
    try {
      expect(() => port.commit(shown)).toThrow(/another/);
      expect(existsSync(path)).toBe(false);
      expect(read()?.seed).toBe('pending');
    } finally {
      release();
    }
    expect(() => port.commit(shown)).toThrow(/changed/);
    expect(port.commit(port.prepare()).target).toBe(shown.target);
    expect(read()?.seed).toBe('fixed');
  });
  it('checks workspace and active live ownership before publishing', () => {
    const { options, path, read } = fixture();
    const other = join(root, 'other');
    mkdirSync(other);
    expect(() => prepareSessionExport({ ...options, cwd: other })).toThrow(/changed/);
    expect(() =>
      prepareSessionExport({ ...options, projectConfigDir: join(other, '.relavium') }),
    ).toThrow(/changed/);
    const shown = prepareSessionExport(options);
    expect(() => exportSessionToProject({ ...options, ownsWriter: () => false }, shown)).toThrow(
      /changed/,
    );
    expect(read()?.seed).toBe('pending');
    expect(existsSync(path)).toBe(false);
  });
  it('consumes a cancelled saved popup without a writer or lock, and requires a fresh confirmation', async () => {
    const { options, path, read } = fixture();
    const claim = vi.fn(() => () => undefined);
    const port = savedChatExportPort(
      () => ({ ...options, claimSessionWriter: claim }),
      (cause) => toUserFacing(cause).message,
    );
    const open = async () => {
      const rig = reportRig();
      rig.open({ export: port }, { kind: 'export' });
      rig.show();
      await settleWork();
      rig.show();
      rig.clock.advance(2100);
      return rig;
    };
    const cancelled = await open();
    expect(cancelled.words()).toContain('exported-session-s1');
    cancelled.press('', ESC);
    expect(read()?.seed).toBe('pending');
    expect(claim).not.toHaveBeenCalled();
    expect(existsSync(path)).toBe(false);
    const approved = await open();
    approved.press('y', CTRL);
    expect(approved.words()).toContain('Exported this chat');
    expect(claim).toHaveBeenCalledTimes(1);
    expect(read()?.seed).toBe('fixed');
  });
  it('recognizes a migrated ID-based export and rejects multiple owners on the next review', () => {
    const { options, path } = fixture(undefined, true);
    const first = exportSessionToProject(options);
    const shown = prepareSessionExport(options);
    expect(shown.overwrites).toBe(true);
    expect(exportSessionToProject(options, shown).path).toBe(first.path);
    const second = first.workflowId + '-2';
    writeFileSync(
      join(path, second + '.relavium.yaml'),
      readFileSync(first.path, 'utf8').replaceAll(first.workflowId, second),
    );
    expect(() => prepareSessionExport(options)).toThrow(/verify/);
    expect(() => exportSessionToProject(options)).toThrow(/verify/);
    expect(readdirSync(path)).toHaveLength(2);
  });
  it('refuses an ID file predating a hidden text title without revealing either path', () => {
    const { options, path, rename } = fixture('Hidden fragment');
    mkdirSync(path, { recursive: true });
    const snapshot = exportSession({ ...options, outPath: 'source.yaml', force: false });
    const text = readFileSync(snapshot.path, 'utf8').replaceAll(
      'hidden-fragment',
      'exported-session-s1',
    );
    writeFileSync(join(path, 'exported-session-s1.relavium.yaml'), text);
    rename();
    const port = savedChatExportPort(
      () => options,
      (cause) => toUserFacing(cause).message,
    );
    const failure = () => {
      try {
        port.prepare();
      } catch (cause) {
        return port.failure(cause);
      }
      throw new Error('unexpected preview');
    };
    expect(failure()).not.toMatch(/hidden|fragment|\.yaml/iu);
    expect(() => exportSessionToProject(options)).toThrow(/historical/);
    expect(readdirSync(path)).toEqual(['exported-session-s1.relavium.yaml']);
  });
  it('ignores unrelated files and directories during a strict legacy ownership scan', () => {
    const { options, path } = fixture(undefined, true);
    mkdirSync(join(path, 'notes'), { recursive: true });
    writeFileSync(join(path, 'README.md'), '# Help');
    expect(() => prepareSessionExport(options)).not.toThrow();
    expect(() => exportSessionToProject(options)).not.toThrow();
  });
  it.each(['invalid', 'oversized', 'budget', 'nonregular'])(
    'stops incomplete legacy discovery for %s catalog input',
    (mode) => {
      const { options, path } = fixture(undefined, true);
      mkdirSync(path, { recursive: true });
      const file = join(path, 'private-marker.yaml');
      if (mode === 'nonregular') mkdirSync(file);
      else if (mode === 'oversized') writeFileSync(file, Buffer.alloc(9 * 1024 * 1024));
      else if (mode === 'budget')
        for (let i = 0; i < 501; i++) writeFileSync(join(path, String(i) + '.yaml'), '');
      else writeFileSync(file, Buffer.from([0xff]));
      expect(() => prepareSessionExport(options)).toThrow(/verify/);
      expect(() => exportSessionToProject(options)).toThrow(/verify/);
      expect(existsSync(join(path, 'exported-session-s1.relavium.yaml'))).toBe(false);
    },
  );
  it.skipIf(process.platform === 'win32')(
    'never follows a legacy catalog alias outside the project',
    () => {
      const { options, path } = fixture(undefined, true);
      mkdirSync(path, { recursive: true });
      const other = join(root, 'elsewhere');
      writeFileSync(other, 'original');
      symlinkSync(other, join(path, 'elsewhere.yaml'));
      expect(() => prepareSessionExport(options)).toThrow(/verify/);
      expect(readFileSync(other, 'utf8')).toBe('original');
    },
  );
  it('does not replace a case-only alias of its owned export', () => {
    const { options, path, turn } = fixture();
    turn('New task');
    const first = exportSessionToProject(options);
    const alias = join(path, first.workflowId.toUpperCase() + '.relavium.yaml');
    renameSync(first.path, alias);
    if (existsSync(first.path)) {
      expect(() => prepareSessionExport(options)).toThrow(/lowercase/);
    } else {
      expect(prepareSessionExport(options).workflowId).not.toBe(first.workflowId);
    }
    expect(readdirSync(path)).toHaveLength(1);
    renameSync(alias, first.path);
    expect(exportSessionToProject(options).path).toBe(first.path);
  });

  it('rejects duplicate ownership on a fixed project export from review or a script', () => {
    const { options, path, turn } = fixture();
    turn('New task');
    const first = exportSessionToProject(options);
    const second = first.workflowId + '-2';
    writeFileSync(
      join(path, second + '.relavium.yaml'),
      readFileSync(first.path, 'utf8').replaceAll(first.workflowId, second),
    );
    expect(() => prepareSessionExport(options)).toThrow(/changed/);
    expect(() => exportSessionToProject(options)).toThrow(/changed/);
    expect(readdirSync(path)).toHaveLength(2);
  });
  it('requires a new review after a configuration read failed before writer acquisition', () => {
    const { options, read } = fixture();
    let available = true;
    const port = savedChatExportPort(
      () => {
        if (!available) throw new Error('unavailable');
        return options;
      },
      (cause) => toUserFacing(cause).message,
    );
    const shown = port.prepare();
    available = false;
    expect(() => port.commit(shown)).toThrow(/unavailable/);
    available = true;
    expect(() => port.commit(shown)).toThrow(/changed/);
    expect(read()?.seed).toBe('pending');
  });
  it('rejects a stale legacy ownership scan when another matching file arrives before publication', () => {
    const { options, path, store } = fixture(undefined, true);
    const first = exportSessionToProject(options);
    const shown = prepareSessionExport(options);
    const before = readFileSync(first.path, 'utf8');
    const authorize = store.authorizeExport;
    vi.spyOn(store, 'authorizeExport').mockImplementationOnce((input) => {
      const locked = authorize(input);
      writeFileSync(
        join(path, 'new-file.relavium.yaml'),
        before.replaceAll(first.workflowId, 'new-file'),
      );
      return locked;
    });
    expect(() => exportSessionToProject(options, shown)).toThrow(/verify/);
    expect(readFileSync(first.path, 'utf8')).toBe(before);
  });
  it.skipIf(process.platform === 'win32')(
    'rejects a workspace alias that selects a different ancestor project',
    () => {
      const { options, read } = fixture();
      const other = join(root, 'other');
      const alias = join(other, 'alias');
      mkdirSync(join(other, '.relavium'), { recursive: true });
      mkdirSync(join(root, '.relavium'));
      symlinkSync(cwd, alias);
      const live = {
        ...options,
        cwd: alias,
        projectConfigDir: findProjectConfigDir(alias, homeDir),
      };
      const saved = { ...options, projectConfigDir: findProjectConfigDir(cwd, homeDir) };
      expect(() => prepareSessionExport(live)).toThrow(/changed/);
      expect(() => exportSessionToProject(live)).toThrow(/changed/);
      expect(read()?.seed).toBe('pending');
      const preview = prepareSessionExport(saved);
      expect(exportSessionToProject(saved, preview).path).toBe(join(root, preview.target));
      expect(existsSync(join(other, preview.target))).toBe(false);
    },
  );
  it('does not reveal a legacy prefix after an inconsistent fixed-seed transition', () => {
    const { options, rename, path } = fixture('Hidden fragment');
    client.sqlite.exec("UPDATE session_names SET seed='fixed'");
    expect(() => prepareSessionExport(options)).toThrow(/changed/);
    expect(() => exportSessionToProject(options)).toThrow(/changed/);
    expect(() => rename()).toThrow();
    expect(existsSync(path)).toBe(false);
  });
  it.each(['pending', 'fixed', 'replace'] as const)(
    'refuses a second candidate arriving during authorization (%s)',
    (state) => {
      const { options, store, path, turn, read } = fixture();
      if (state !== 'pending') turn('First task');
      mkdirSync(path, { recursive: true });
      const first = state === 'replace' ? exportSessionToProject(options) : undefined;
      if (first) turn('Update workflow', 2);
      const shown = prepareSessionExport(options);
      const before = first ? readFileSync(first.path, 'utf8') : undefined;
      const id2 = shown.workflowId + '-2';
      const duplicate = join(path, id2 + '.relavium.yaml');
      const authorize = store.authorizeExport;
      vi.spyOn(store, 'authorizeExport').mockImplementationOnce((input) => {
        const locked = authorize(input);
        writeFileSync(
          duplicate,
          JSON.stringify({
            schema_version: '1.0',
            workflow: {
              id: id2,
              metadata: { relaviumExport: { source: 'session', sessionId: id } },
              nodes: [
                { id: 'input', type: 'input' },
                { id: 'out', type: 'output' },
              ],
              edges: [{ from: 'input', to: 'out' }],
            },
          }),
        );
        return locked;
      });
      expect(() => exportSessionToProject(options, shown)).toThrow(/changed/);
      expect(read()?.seed).toBe('fixed');
      if (first) expect(readFileSync(first.path, 'utf8')).toBe(before);
      else expect(existsSync(join(cwd, shown.target))).toBe(false);
    },
  );
  it('rechecks catalog claims when an existing agent file changes in place during authorization', () => {
    const { options, store, turn } = fixture();
    turn('New task');
    const agents = join(options.projectConfigDir, 'agents');
    mkdirSync(agents, { recursive: true });
    const agent = join(agents, 'other.agent.yaml');
    const yaml = (slug: string) =>
      'id: ' + slug + '\nmodel: gpt-5\nprovider: openai\nsystem_prompt: x\n';
    writeFileSync(agent, yaml('old-task'));
    const shown = prepareSessionExport(options);
    expect(shown.workflowId).toBe('new-task');
    const authorize = store.authorizeExport;
    vi.spyOn(store, 'authorizeExport').mockImplementationOnce((input) => {
      const locked = authorize(input);
      writeFileSync(agent, yaml(shown.workflowId));
      return locked;
    });
    expect(() => exportSessionToProject(options, shown)).toThrow(/changed/);
    expect(existsSync(join(cwd, shown.target))).toBe(false);
    expect(prepareSessionExport(options).workflowId).toBe('new-task-2');
  });
  it.each(['slug', 'stem', 'agent'] as const)(
    'refuses another catalog claim against an existing target (%s)',
    (claim) => {
      const { options, path } = fixture();
      const first = exportSessionToProject(options);
      const before = readFileSync(first.path, 'utf8');
      if (claim === 'agent') {
        const agents = join(options.projectConfigDir, 'agents');
        mkdirSync(agents);
        writeFileSync(
          join(agents, 'other.agent.yaml'),
          'id: ' + first.workflowId + '\nmodel: gpt-5\nprovider: openai\nsystem_prompt: x\n',
        );
      } else {
        const name = claim === 'stem' ? first.workflowId : 'other';
        const slug = claim === 'slug' ? first.workflowId : 'other';
        writeFileSync(
          join(path, name + '.yaml'),
          before.replaceAll(first.workflowId, slug).replace('sessionId: s1', 'sessionId: other'),
        );
      }
      expect(() => prepareSessionExport(options)).toThrow(/changed/);
      expect(() => exportSessionToProject(options)).toThrow(/changed/);
      expect(readFileSync(first.path, 'utf8')).toBe(before);
    },
  );
  it('refuses an unsafe shell filename before creating anything', () => {
    const { options, read } = fixture();
    expect(() => exportSession({ ...options, sessionId: '../escape', force: false })).toThrow(
      /safe/,
    );
    expect(read()?.seed).toBe('pending');
    expect(existsSync(join(root, 'escape.relavium.yaml'))).toBe(false);
  });
});

describe('Q31 · the published project remains discoverable', () => {
  it.each(['characters', 'tokens'])(
    'refuses a generated scaffold past the marker reader’s %s limit',
    (limit) => {
      const { options, path, turn } = fixture();
      turn('Large export');
      if (limit === 'characters') {
        for (let i = 1; i <= 20; i++) turn('x'.repeat(55000), i * 2);
      } else turn(','.repeat(65000), 2);
      const original = exportSession({ ...options, outPath: 'private.yaml', force: false });
      expect(existsSync(original.path)).toBe(true);
      expect(() => prepareSessionExport(options)).toThrow(/scaffold/i);
      expect(() => exportSessionToProject(options)).toThrow(/scaffold/i);
      expect(existsSync(path)).toBe(false);
    },
  );
  it('keeps the previous file when a larger rewrite exceeds the marker reader budget', () => {
    const { options, turn } = fixture();
    turn('First task');
    const first = exportSessionToProject(options);
    const before = readFileSync(first.path);
    turn(','.repeat(65000), 2);
    expect(() => exportSessionToProject(options)).toThrow(/scaffold/i);
    expect(readFileSync(first.path)).toEqual(before);
  });
  const document = (slug: string) =>
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: slug,
        nodes: [
          { id: 'start', type: 'input' },
          { id: 'end', type: 'output' },
        ],
        edges: [{ from: 'start', to: 'end' }],
      },
    });
  it.each(['workflows', 'agents'])('never treats a skipped %s file as a free slug', (kind) => {
    const { options, turn } = fixture();
    turn('Trial');
    const dir = join(options.projectConfigDir, kind);
    mkdirSync(dir, { recursive: true });
    for (const prefix of ['a', 'b']) {
      const padding = '#' + ','.repeat(100000) + '\n';
      writeFileSync(join(dir, prefix + '.yaml'), padding + document(prefix));
    }
    writeFileSync(
      join(dir, 'last.yaml'),
      kind === 'agents'
        ? 'id: trial\nmodel: gpt-5\nprovider: openai\nsystem_prompt: x\n'
        : document('trial'),
    );
    expect(() => prepareSessionExport(options)).toThrow(/catalog/i);
    expect(() => exportSessionToProject(options)).toThrow(/catalog/i);
    expect(existsSync(join(options.projectConfigDir, 'workflows', 'trial.relavium.yaml'))).toBe(
      false,
    );
  });
  it.each([true, false])(
    'allows a rewrite at 500 files but refuses file 501 before locking (legacy=%s)',
    (legacy) => {
      const { options, path, read } = fixture(undefined, legacy);
      mkdirSync(path, { recursive: true });
      for (let i = 1; i <= 500; i++)
        writeFileSync(join(path, 'w' + String(i) + '.yaml'), document('w' + String(i)));
      expect(() => prepareSessionExport(options)).toThrow(/catalog/i);
      expect(() => exportSessionToProject(options)).toThrow(/catalog/i);
      expect(read()?.seed).toBe(legacy ? 'legacy' : 'pending');
      expect(readdirSync(path)).toHaveLength(500);
      rmSync(join(path, 'w500.yaml'));
      const first = exportSessionToProject(options);
      const shown = prepareSessionExport(options);
      expect(shown.overwrites).toBe(true);
      expect(exportSessionToProject(options, shown).path).toBe(first.path);
    },
  );
  it('budgets the new YAML and credits the previous version only for a rewrite', () => {
    const { options, turn, path } = fixture();
    turn('Trial');
    const first = exportSessionToProject(options);
    const before = readFileSync(first.path);
    for (const prefix of ['a', 'b'])
      writeFileSync(
        join(path, prefix + '.yaml'),
        '#' + ','.repeat(99500) + '\n' + document(prefix),
      );
    expect(prepareSessionExport(options).overwrites).toBe(true);
    turn(','.repeat(2000), 2);
    expect(() => exportSessionToProject(options)).toThrow(/catalog/i);
    expect(readFileSync(first.path)).toEqual(before);
  });
});

describe('Q31 · catalog admission around project placement', () => {
  it('reserves directory entries for both the staged file and its exclusive link', () => {
    const { options, path, read } = fixture();
    mkdirSync(path, { recursive: true });
    for (let i = 0; i < 3999; i++) writeFileSync(join(path, String(i)), '');
    expect(() => prepareSessionExport(options)).toThrow(/catalog/i);
    expect(() => exportSessionToProject(options)).toThrow(/catalog/i);
    expect(read()?.seed).toBe('pending');
    expect(readdirSync(path)).toHaveLength(3999);
  });
  it('keeps the next scan within the byte ceiling even for a multibyte scaffold', () => {
    const { options, path, turn } = fixture();
    turn('Large task');
    turn('界'.repeat(10000), 2);
    mkdirSync(path, { recursive: true });
    for (const prefix of ['a', 'b'])
      writeFileSync(join(path, prefix + '.yaml'), '#' + 'x'.repeat(8 * 1024 * 1024 - 20000));
    expect(() => prepareSessionExport(options)).toThrow(/catalog/i);
    expect(() => exportSessionToProject(options)).toThrow(/catalog/i);
    expect(readdirSync(path)).toHaveLength(2);
  });
});

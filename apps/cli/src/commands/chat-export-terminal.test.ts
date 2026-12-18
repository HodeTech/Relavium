import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scriptedResolver, textTurn } from '../chat/test-support.js';
import type { GlobalOptions } from '../process/options.js';
import { captureIo } from '../test-support.js';
import { chatResumeCommand, chatCommand, driveJson, drivePlain } from './chat.js';

/**
 * A REPL command's output on the plain and `--json` drivers goes straight to the terminal's stderr, so it gets the
 * control floor the full-screen view's notice applies. `/export` reads the project configuration, and a refusal
 * names what it could not read: a project file's keys are text this process did not author.
 */

const HOME_ENV_VARS = ['HOME', 'USERPROFILE'] as const;

function globalOptions(cwd: string, json: boolean): GlobalOptions {
  return { json, color: false, cwd, configPath: undefined, verbosity: 'normal' };
}

describe('/export output on the plain and --json drivers', () => {
  let client: DbClient;
  let cwd: string;
  let home: string;
  const savedHome = new Map<string, string | undefined>();

  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-export-terminal-cwd-')));
    home = mkdtempSync(join(tmpdir(), 'relavium-export-terminal-home-'));
    for (const v of HOME_ENV_VARS) {
      savedHome.set(v, process.env[v]);
      process.env[v] = home;
    }
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
    for (const v of HOME_ENV_VARS) {
      const prev = savedHome.get(v);
      if (prev === undefined) delete process.env[v];
      else process.env[v] = prev;
    }
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it.each([true, false])(
    'refuses a local rename without echo or a user turn, and keeps print literal (json=%s)',
    async (json) => {
      const store = createSessionStore(client.db);
      let t = Date.parse('2026-11-05T00:00:00.000Z');
      let id = 0;
      const { io, out, err } = captureIo();
      const raw = '/rename PRIVATE_DRAFT  @literal';
      const deps = {
        io: { ...io, stdin: Readable.from([raw + '\n/exit\n']) },
        global: globalOptions(cwd, json),
        providers: scriptedResolver([]),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        drive: json ? driveJson : drivePlain,
        now: () => t++,
        uuid: () => `test-${id++}`,
      };
      await chatCommand({ agent: undefined }, deps);
      expect(err() + out()).not.toContain('PRIVATE_DRAFT');
      expect(err() + out()).toContain('interactive terminal');
      const saved = store.listSessions()[0];
      if (!saved) throw new Error('Missing saved conversation');
      expect(saved.title).toBeUndefined();
      expect(store.loadFull(saved.id)?.messages).toHaveLength(0);
      const print = captureIo();
      await chatCommand(
        { agent: undefined, print: raw, noInstructions: true },
        { ...deps, io: print.io, providers: scriptedResolver([textTurn('printed')]) },
      );
      const literal = store.listSessions().find((row) => row.id !== saved.id);
      if (!literal) throw new Error('Missing printed conversation');
      expect(store.loadFull(literal.id)?.messages[0]?.content[0]).toEqual({
        type: 'text',
        text: raw,
      });
    },
  );
  it.each([
    { mode: 'plain', json: false },
    { mode: 'json', json: true },
  ])(
    'strips terminal controls from a refusal that names a project file key ($mode)',
    async ({ json }) => {
      const projectToml = join(cwd, '.relavium', 'project.toml');
      mkdirSync(join(cwd, '.relavium'), { recursive: true });
      writeFileSync(projectToml, '[defaults]\nmax_tokens_estimate = 17\n');
      // Valid when the chat starts (an invalid one is refused there); replaced before `/export`, as a checkout of
      // another branch would, with a quoted key holding a title change, a bell and a screen clear.
      function* lines(): Generator<string> {
        yield 'hello\n';
        writeFileSync(projectToml, '[defaults]\n"\\u001b]0;PWNED\\u0007\\u001b[2J" = 1\n');
        yield '/export\n';
      }
      const { io, err } = captureIo();
      let tick = Date.parse('2026-11-05T00:00:00.000Z');
      let id = 0;
      const store = createSessionStore(client.db);
      await chatCommand(
        { agent: undefined },
        {
          io: { ...io, stdin: Readable.from(lines()) },
          global: globalOptions(cwd, json),
          providers: scriptedResolver([textTurn('hi there')]),
          openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
          drive: json ? driveJson : drivePlain,
          now: () => tick++,
          uuid: () => `id-${id++}`,
        },
      );
      const refusal = err()
        .split('\n')
        .find((line) => line.startsWith('export failed:'));
      expect(refusal).toContain('unknown key(s)');
      expect(err().replaceAll('\n', '')).not.toMatch(/\p{Cc}/u);
    },
  );

  it.each([false, true])(
    'refuses the unverified legacy seed on a resumed /export without a path or event (json=%s)',
    async (json) => {
      const store = createSessionStore(client.db);
      const { io, err, out } = captureIo();
      let tick = Date.parse('2026-11-05T00:00:00.000Z');
      let next = 0;
      const deps = {
        io: { ...io, stdin: Readable.from(['/exit\n']) },
        global: globalOptions(cwd, json),
        providers: scriptedResolver([]),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        drive: json ? driveJson : drivePlain,
        now: () => tick++,
        uuid: () => `id-${next++}`,
      };
      await chatCommand({ agent: undefined }, deps);
      const saved = store.listSessions()[0];
      if (!saved) throw new Error('Missing session');
      // Represent an older clipped label without putting its content in any turn.
      client.sqlite.exec(
        "UPDATE agent_sessions SET title='Clipped Fixture Marker';UPDATE session_names SET seed='legacy'",
      );
      await chatResumeCommand(
        { sessionId: saved.id },
        { ...deps, io: { ...io, stdin: Readable.from(['/export\n/exit\n']) } },
      );
      expect(err()).toContain('unverified export name');
      expect(err() + out()).not.toMatch(/clipped|fixture.marker|session:exported/i);
      expect(existsSync(join(cwd, '.relavium', 'workflows'))).toBe(false);
    },
  );
});

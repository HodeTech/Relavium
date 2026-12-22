import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { finished } from 'node:stream/promises';
import { join } from 'node:path';
import { exitWithin } from '../cli-package/child-exit.mjs';
import { spawnBounded } from './process.mjs';

const route = '--internal-diagnostic-writer-v1';

// Wait for both pipes as well as exit. An IPC disconnect can leave
// ChildProcess.close pending even after the process and pipes are done.
function drainedExit(child, timeoutMs) {
  const options = { cleanup: true, signal: AbortSignal.timeout(timeoutMs) };
  const drained = Promise.all([
    exitWithin(child, timeoutMs),
    finished(child.stdout, options),
    finished(child.stderr, options),
  ]).then(([exit]) => exit);
  // A synchronous send failure must not abandon a pending rejection.
  void drained.catch(() => undefined);
  return drained;
}

function writer(home, entry) {
  const channel = randomBytes(16).toString('hex');
  const child = fork(entry, [route], {
    cwd: home,
    execArgv: [],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { RELAVIUM_DIAGNOSTIC_PARENT: String(process.pid), RELAVIUM_DIAGNOSTIC_CHANNEL: channel },
  });
  let noise = false;
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', () => {
      noise = true;
    });
  let sequence = 0;
  return {
    async request(payload, kind) {
      const message = JSON.stringify({ version: 1, channel, sequence: ++sequence, payload });
      const reply = once(child, 'message', { signal: AbortSignal.timeout(10000) });
      // A synchronous IPC refusal must not abandon the pending reply.
      void reply.catch(() => undefined);
      child.send(message);
      const [data] = await reply;
      assert.equal(typeof data, 'string');
      const result = JSON.parse(data);
      assert.ok(result.sequence === sequence && result.version === 1 && result.channel === channel);
      assert.equal(result.payload.kind, kind);
      return result.payload;
    },
    async end() {
      if (child.exitCode !== null || child.signalCode !== null)
        assert.fail('Premature diagnostic child termination');
      const exited = drainedExit(child, 5000);
      try {
        if (child.connected) child.disconnect();
        assert.deepEqual(await exited, [0, null]);
        assert.equal(noise, false);
      } finally {
        await killAndJoin(child);
      }
    },
  };
}

// This requires the compiled CLI and matching native component. Run it
// with the compiled smoke suite. CI also runs the tooling unit tests
// in several clean checkouts prior to building.
async function killAndJoin(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const ended = exitWithin(child, 5000);
  child.kill('SIGKILL');
  await ended;
}

// The compiled private writer must reject a validly framed recording request
// before the open handshake, including on hosts without the native adapter.
async function verifyUnopenedWriter(entry, home) {
  const channel = randomBytes(16).toString('hex');
  const child = fork(entry, [route], {
    cwd: home,
    execArgv: [],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { RELAVIUM_DIAGNOSTIC_PARENT: String(process.pid), RELAVIUM_DIAGNOSTIC_CHANNEL: channel },
  });
  let noise = false;
  const observed = () => {
    noise = true;
  };
  child.on('message', observed);
  child.stdout.on('data', observed);
  child.stderr.on('data', observed);
  try {
    const ended = drainedExit(child, 10000);
    child.send(
      JSON.stringify({ version: 1, channel, sequence: 1, payload: { kind: 'state' } }),
      () => {},
    );
    assert.deepEqual(await ended, [2, null]);
    assert.equal(noise, false);
    assert.ok(!existsSync(join(home, '.relavium', 'diagnose-control')));
  } finally {
    await killAndJoin(child);
  }
}

async function verifyTitleGuard(entry, home) {
  for (const [channel, code] of [
    ['-'.repeat(36), 2],
    [randomUUID(), 1],
  ]) {
    const child = fork(entry, ['--internal-title-accountant-v1'], {
      cwd: home,
      execArgv: [],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { RELAVIUM_TITLE_PARENT: String(process.pid), RELAVIUM_TITLE_CHANNEL: channel },
    });
    let noise = false;
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', () => {
        noise = true;
      });
    try {
      // Invalid frames end an admitted worker before opening any store.
      const ended = drainedExit(child, 10000);
      child.send({}, () => {});
      assert.deepEqual(await ended, [code, null]);
      assert.equal(noise, false);
    } finally {
      await killAndJoin(child);
    }
  }
}

export async function verifyDiagnostics(entry) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'relavium-incident-'));
  const cwd = join(home, 'work');
  mkdirSync(cwd);
  const options = {
    cwd,
    env: {
      HOME: home,
      USERPROFILE: home,
      TMPDIR: home,
      TMP: home,
      TEMP: home,
      PATH: '/usr/bin:/bin',
      TERM: 'dumb',
    },
  };
  const cli = (args) => spawnBounded([entry, ...args], options, { timeoutMs: 12000 });
  let support;
  let failed = false;
  const cleanup = [];
  function checkCleanup() {
    if (cleanup.length && !failed)
      throw new AggregateError(cleanup, 'Diagnostic smoke cleanup failed');
    if (cleanup.length) console.error('Diagnostic smoke cleanup also failed.');
  }
  try {
    await verifyTitleGuard(entry, home);
    await verifyUnopenedWriter(entry, home);
    support = writer(home, entry);
    const invalid = await cli([route]);
    assert.equal(invalid.code, 2);
    assert.equal(invalid.stdout + invalid.stderr, '');
    const canary = 'PRIVATE_WORKFLOW_FIXTURE';
    const args = ['--json', 'run', canary + '.yaml'];
    const before = await cli(args);
    assert.equal(before.code, 2);
    const refusal = JSON.parse(before.stderr);
    assert.ok(
      refusal.code === 'invalid_invocation' &&
        refusal.message.includes(canary) &&
        refusal.message.includes('not found'),
      'the command must reach workflow lookup',
    );
    if (process.platform !== 'darwin' || process.arch !== 'arm64') {
      const unavailable = await support.request({ kind: 'open', home }, 'failed');
      assert.equal(unavailable.reason, 'unsupported');
      assert.deepEqual(await cli(args), before);
      assert.ok(!existsSync(join(home, '.relavium', 'diagnose-control')));
      return;
    }
    await support.request({ kind: 'open', home }, 'ready');
    const { state } = await support.request({ kind: 'state' }, 'view');
    assert.equal(state.active, null);
    const review = await support.request(
      { kind: 'prepare', revision: state.revision, change: 'start', settings: state.settings },
      'review',
    );
    const { state: on } = await support.request({ kind: 'confirm', ticket: review.ticket }, 'view');
    assert.ok(on.active, 'recording must be active after confirmation');
    const scope = { revision: on.revision, place: 0 };
    assert.equal((await cli(['--version'])).code, 0);
    assert.equal(
      (await support.request({ kind: 'collection', ...scope }, 'collection')).logs.length,
      0,
    );
    // Check the operator's exact activation against the native writer before
    // testing enrolment through the CLI. Never print the identity or its path.
    const info = lstatSync(join(home, '.relavium', 'diagnose-control', 'consent.json'), {
      bigint: true,
    });
    assert.ok(info.isFile() && info.nlink === 1n && (info.mode & 0o777n) === 0o600n);
    assert.ok(info.size > 256n && info.size <= 16384n);
    const candidate = [info.dev, info.ino, info.birthtimeNs].map((n) => n.toString(16)).join('.');
    const joined = await support.request({ kind: 'join', candidate }, 'active');
    assert.ok(joined.active.generation === on.active.generation);
    assert.deepEqual(await cli(args), before);
    const serial = await support.request({ kind: 'collection', ...scope }, 'collection');
    assert.equal(serial.logs.length, 1, 'one command must record before concurrent admission');
    const homes = [home, home + '/', home + '//', home];
    const expected = homes.length + 1;
    const results = await Promise.all(
      homes.map((HOME) =>
        spawnBounded(
          [entry, ...args],
          { ...options, env: { ...options.env, HOME } },
          { timeoutMs: 12000 },
        ),
      ),
    );
    for (const result of results) assert.deepEqual(result, before);
    const { logs } = await support.request({ kind: 'collection', ...scope }, 'collection');
    assert.equal(logs.length, expected);
    assert.equal(new Set(logs.map((log) => log.id)).size, expected);
    assert.ok(logs.some((log) => log.id === serial.logs[0].id));
    for (const log of logs) {
      assert.ok(log.closed && !log.unconfirmed);
      const items = await support.request(
        { kind: 'incidents', ...scope, recording: log.id, offset: 0 },
        'incidents',
      );
      assert.deepEqual(
        items.lines.map((text) => JSON.parse(text).site),
        ['invocation_refused'],
      );
      assert.equal(JSON.stringify(items).includes(canary), false);
    }
    const folder = state.settings.folder;
    const files = readdirSync(folder);
    assert.equal(files.filter((name) => name.endsWith('.jsonl')).length, expected);
    for (const name of files) {
      assert.equal(name.includes(canary) || name.endsWith('.tmp'), false);
      assert.equal(readFileSync(join(folder, name)).includes(canary), false);
    }
    renameSync(folder, folder + '-moved');
    assert.deepEqual(await cli(args), before);
    const withdrawn = await support.request(
      { kind: 'stop', generation: on.active.generation, revision: on.active.revision },
      'stopped',
    );
    assert.equal(withdrawn.kind, 'stopped');
    renameSync(folder + '-moved', folder);
    assert.deepEqual(await cli(args), before);
    assert.deepEqual(readdirSync(folder), files);

    // A returned failure never reaches the generic thrown-error path.
    // Use only this temporary operator home and no working connection.
    const database = join(home, '.relavium', 'history.db');
    if (existsSync(database)) renameSync(database, database + '.fixture');
    mkdirSync(database);
    const authority = join(home, '.relavium', 'mcp-authority.db');
    writeFileSync(authority, 'not a database'.repeat(45), {
      mode: 0o600,
    });
    writeFileSync(join(cwd, 'rates.json'), '{broken', { mode: 0o600, flag: 'wx' });
    assert.equal((await cli(['provider', 'init', 'fake-ai', '--output', 'fake.toml'])).code, 0);
    const invalidFile = 'invalid.relavium.yaml';
    writeFileSync(
      join(cwd, invalidFile),
      "schema_version: '1.0'\nworkflow: {id: bad, nodes: []}\n",
    );
    const unwired = 'unwired.relavium.yaml';
    writeFileSync(
      join(cwd, unwired),
      `schema_version: '1.0'
workflow:
  id: test-workflow
  agents:
    - { id: reviewer, provider: anthropic, model: fixture-model, system_prompt: Check, tools: [notify] }
  nodes:
    - { id: start, type: input }
    - { id: review, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
`,
    );
    writeFileSync(
      join(cwd, 'invalid.agent.yaml'),
      'id: invalid_agent\nprovider: anthropic\nmodel: fixture-model\nsystem_prompt: Check\n',
    );
    // No agent node will run. The declared program still requires a decision.
    const gated = 'local-program.relavium.yaml';
    writeFileSync(
      join(cwd, gated),
      `schema_version: '1.0'
workflow:
  id: local-program
  inputs:
    - { name: n, type: number }
  agents:
    - id: worker
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: synthetic
      tools: []
      mcp_servers:
        - { id: local, transport: stdio, command: ${JSON.stringify(process.execPath)} }
  nodes:
    - { id: start, type: input }
    - { id: out, type: output }
  edges:
    - { from: start, to: out }
`,
    );
    const cases = [
      ...[false, true].map((brokenConsent) => ({
        args: ['--json', 'run', gated, '--input', 'n=3'],
        code: 2,
        checks: true,
        healthyHistory: true,
        stdio: process.execPath,
        brokenConsent,
        site: brokenConsent ? 'mcp_consent_unreadable' : null,
      })),
      {
        args: [
          '--json',
          'agent',
          'run',
          'invalid.agent.yaml',
          '--input',
          'topic=sample',
          '--fixture',
          'fixture.json',
        ],
        code: 2,
        checks: true,
        site: 'validation_failed',
      },
      ...['operator', 'project'].map((scope) => ({
        args: ['--json', 'mcp', 'attach', 'sample', '--scope', scope],
        code: 2,
        reason: 'stdio_unavailable',
        stdio: './missing-fixture-program',
        site: 'mcp_failed',
      })),
      ...['./missing-fixture-program', process.execPath].map((stdio) => ({
        args: ['--json', '--config', 'alternate.toml', 'mcp', 'test', 'sample'],
        code: 2,
        reason: 'stdio_consent_required',
        stdio,
        alternate: true,
        site: stdio === process.execPath ? null : 'mcp_failed',
      })),
      ...[invalidFile, unwired].flatMap((file) =>
        ['run', 'import'].map((command) => ({
          args: ['--json', command, file],
          code: 2,
          checks: true,
          site: 'validation_failed',
        })),
      ),
      {
        args: ['--json', 'mcp', 'test', 'sample'],
        code: 2,
        reason: 'stdio_unavailable',
        stdio: './missing-fixture-program',
        site: 'mcp_failed',
      },
      {
        args: ['--json', 'mcp', 'test', 'sample'],
        code: 2,
        reason: 'stdio_consent_required',
        stdio: process.execPath,
        site: null,
      },
      {
        args: ['--json', 'mcp', 'test', 'sample'],
        code: 2,
        reason: 'stdio_consent_required',
        stdio: process.execPath,
        brokenConsent: true,
        site: 'mcp_consent_unreadable',
      },
      {
        args: ['--json', 'mcp', 'test', 'sample', '--allow-mcp-stdio', 'bad'],
        code: 2,
        reason: 'invalid_stdio_digest',
        site: 'invocation_refused',
      },
      {
        args: ['--json', 'provider', 'rebind', 'Bad Name'],
        code: 2,
        reason: 'invalid_definition',
        site: 'validation_failed',
      },
      {
        args: [
          '--json',
          'models',
          'pricing',
          'x',
          '--provider',
          'bad name',
          '--clear',
          '--dry-run',
        ],
        code: 2,
        reason: 'invalid_route_pricing',
        site: 'invocation_refused',
      },
      {
        args: ['--json', 'mcp', 'list', '--offset', 'bad'],
        code: 2,
        reason: 'invalid_offset',
        site: 'invocation_refused',
      },
      {
        args: ['--json', 'provider', 'validate', 'fake.toml'],
        code: 9,
        closedPipe: true,
        site: 'output_failed',
      },
      {
        args: ['--json', 'provider', 'import', 'fake.toml'],
        code: 1,
        reason: 'commit_failed',
        malformed: true,
      },
      { args: ['--json', 'provider', 'checks'], code: 2, malformed: true, checks: true },
      {
        args: ['--json', 'provider', 'checks', '--page', '0'],
        code: 2,
        site: 'invocation_refused',
        checks: true,
      },
      {
        args: [
          '--json',
          'models',
          'pricing',
          'example/chat-v1',
          '--provider',
          'example-ai',
          '--rate-file',
          'rates.json',
          '--dry-run',
        ],
        code: 2,
        reason: 'invalid_rate_file',
        site: 'validation_failed',
      },
      {
        args: [
          '--json',
          'models',
          'add',
          'example-ai/demo',
          '--context-tokens',
          '4096',
          '--max-output-tokens',
          '256',
        ],
        code: 1,
        reason: 'storage_unavailable',
      },
      ...['enable', 'disable'].map((action) => ({
        args: [
          '--json',
          'provider',
          action,
          'example-ai',
          ...(action === 'disable' ? ['--force'] : []),
        ],
        code: 1,
        reason: 'unavailable',
      })),
      ...['attach', 'detach'].map((action) => ({
        args: ['--json', 'mcp', action, 'example-ai', '--scope', 'operator'],
        code: 1,
        reason: 'authority_unavailable',
      })),
      {
        args: ['--json', 'models', 'favorite', 'example-ai/demo'],
        code: 2,
        reason: 'config_error',
        config: true,
      },
      {
        args: [
          '--json',
          'models',
          'pricing',
          'example/chat-v1',
          '--provider',
          'example-ai',
          '--clear',
          '--dry-run',
        ],
        code: 2,
      },
      ...[['list'], ['disable', 'example-ai', '--dry-run']].map((args) => ({
        args: ['--json', 'mcp', ...args],
        code: 2,
        reason: 'invalid_registration',
        config: true,
      })),
      {
        args: ['--json', 'mcp', 'test', 'sample'],
        code: 1,
        reason: 'custody_unavailable',
        networkRegistration: true,
      },
      { args: ['--json', 'models', 'explain', 'example-ai/demo'], code: 1 },
      { args: ['--json', 'provider', 'probe', 'example-ai', '--model', 'demo'], code: 2 },
    ];
    const variants = cases.flatMap((sample) => [sample, { ...sample, args: sample.args.slice(1) }]);
    const runCase = async (sample) => {
      if (sample.closedPipe)
        return spawnBounded([entry, ...sample.args], options, {
          timeoutMs: 12000,
          closeStdout: true,
        });
      if (sample.malformed) {
        const saved = database + '.directory';
        renameSync(database, saved);
        try {
          writeFileSync(database, 'not a database'.repeat(64), { mode: 0o600, flag: 'wx' });
          return await cli(sample.args);
        } finally {
          rmSync(database, { force: true });
          renameSync(saved, database);
        }
      }
      if (!sample.config && !sample.networkRegistration && !sample.stdio) return cli(sample.args);
      const config = sample.alternate
        ? join(cwd, 'alternate.toml')
        : join(home, '.relavium', 'config.toml');
      // Test resolution with a healthy authority store. No executable is approved.
      // Keep the unusable database for the network case, before any connection.
      if (sample.stdio) renameSync(authority, authority + '.broken');
      if (sample.healthyHistory) renameSync(database, database + '.directory');
      const resolveInput = () => {
        if (sample.stdio)
          return (
            `[[mcp_servers]]\nname="sample"\ntransport="stdio"\ncommand=` +
            JSON.stringify(sample.stdio) +
            '\n'
          );
        if (sample.networkRegistration)
          return '[[mcp_servers]]\nname="sample"\ntransport="http"\nurl="https://docs.example/mcp"\nauth={mode="bearer",secret="fake"}\n';
        return '[unterminated\n';
      };
      const input = resolveInput();
      const consent = join(home, '.relavium', 'mcp-consent.ndjson');
      if (sample.brokenConsent)
        writeFileSync(consent, '{PRIVATE_INCOMPLETE\n', { mode: 0o600, flag: 'wx' });
      writeFileSync(config, input, { mode: 0o600, flag: 'wx' });
      try {
        return await cli(sample.args);
      } finally {
        rmSync(config);
        if (sample.brokenConsent) rmSync(consent);
        if (sample.healthyHistory) {
          for (const suffix of ['', '-wal', '-shm', '-journal'])
            rmSync(database + suffix, { force: true });
          renameSync(database + '.directory', database);
        }
        if (sample.stdio) {
          for (const suffix of ['', '-wal', '-shm', '-journal'])
            rmSync(authority + suffix, { force: true });
          renameSync(authority + '.broken', authority);
        }
      }
    };
    assert.ok(
      logs.length + variants.length <= 128,
      'diagnostic fixtures exceed the recording bound',
    );
    const runControls = async () => {
      const controls = [];
      for (const sample of variants) {
        const result = await runCase(sample);
        assert.equal(result.code, sample.code, sample.args.join(' '));
        if (sample.brokenConsent) assert.match(result.stderr, /could not be read/u);
        if (sample.closedPipe)
          assert.match(result.stderr, /output_unavailable|CLI output could not be delivered/u);
        else if (!sample.checks && sample.args[0] === '--json')
          assert.equal(JSON.parse(result.stdout).reason, sample.reason ?? 'registry_unavailable');
        controls.push(result);
      }

      return controls;
    };
    const controls = await runControls();
    const { state: off } = await support.request({ kind: 'state' }, 'view');
    const prepared = await support.request(
      { kind: 'prepare', revision: off.revision, change: 'start', settings: off.settings },
      'review',
    );
    const { state: again } = await support.request(
      { kind: 'confirm', ticket: prepared.ticket },
      'view',
    );
    const selection = { revision: again.revision, place: 0 };
    const checkRecordings = async () => {
      for (const [i, sample] of variants.entries()) {
        assert.deepEqual(await runCase(sample), controls[i]);
        const inventory = await support.request({ kind: 'collection', ...selection }, 'collection');
        const created = inventory.logs.filter((item) => !logs.some((old) => old.id === item.id));
        if (sample.site === null) {
          assert.equal(created.length, 0, sample.reason);
          continue;
        }
        assert.equal(created.length, 1, sample.args.join(' '));
        const item = created[0];
        assert.ok(item.closed && !item.unconfirmed);
        const details = await support.request(
          { kind: 'incidents', ...selection, recording: item.id, offset: 0 },
          'incidents',
        );
        assert.deepEqual(
          details.lines.map((text) => JSON.parse(text).site),
          [sample.site ?? (sample.config ? 'configuration_invalid' : 'storage_failed')],
        );
        logs.push(item);
      }
    };
    await checkRecordings();
    await support.request(
      { kind: 'stop', generation: again.active.generation, revision: again.active.revision },
      'stopped',
    );
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await support?.end();
    } catch (error) {
      cleanup.push(error);
    }
    try {
      rmSync(home, { recursive: true, force: true });
    } catch (error) {
      cleanup.push(error);
    }
    checkCleanup();
  }
}

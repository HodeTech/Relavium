import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentParseError, MAX_SOURCE_CHARS } from '@relavium/core';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { KNOWN_PROVIDERS } from '../engine/providers.js';
import { isCliError } from '../process/errors.js';
import { DEFAULT_CHAT_AGENT_ID, DEFAULT_CHAT_MODEL } from './default-agent.js';
import { BARE_ID_WITHOUT_HOME } from '../workflows/resolve.js';
import { resolveChatAgent } from './agent-source.js';

const AGENT_YAML = [
  'id: coder',
  'provider: anthropic',
  'model: claude-sonnet-4-6',
  'system_prompt: You are a focused coding assistant.',
].join('\n');

describe('resolveChatAgent', () => {
  let dir: string;
  // The operator home a bare id is admitted against: a fresh directory, never the real one (the key is required).
  let home: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'relavium-chat-agent-'));
    home = mkdtempSync(join(tmpdir(), 'relavium-chat-agent-home-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it('binds the built-in default agent over [chat].default_model when no --agent is given', () => {
    const agent = resolveChatAgent(undefined, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: 'gpt-4o',
    });
    expect(agent.id).toBe(DEFAULT_CHAT_AGENT_ID);
    expect(agent.model).toBe('gpt-4o');
    expect(agent.provider).toBe('openai');
  });

  it('passes opts.defaultProvider VERBATIM to the default agent — an unplaceable id starts (ADR-0059, Bug-3 wiring)', () => {
    // The decisive Bug-3 hop: a persisted provider carried into the default agent so a live-discovered id the prefix
    // map cannot place (`chat-latest`) still resolves. Without this passthrough it throws "cannot infer a provider".
    const agent = resolveChatAgent(undefined, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: 'chat-latest',
      defaultProvider: 'openai',
    });
    expect(agent.model).toBe('chat-latest');
    expect(agent.provider).toBe('openai');
  });

  it('still throws a clean CliError for an unplaceable id when NO defaultProvider is persisted', () => {
    let caught: unknown;
    try {
      resolveChatAgent(undefined, {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: 'chat-latest',
      });
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
  });

  it('asks for an explicit provider when the saved default overlaps a retained provider', () => {
    const config = join(home, '.relavium');
    mkdirSync(config);
    const client = createClient(join(config, 'history.db'));
    const model = 'gpt-4o';
    try {
      runMigrations(client.db);
      const deps = { uuid: randomUUID, now: Date.now };
      const alternate = createProviderStore(client.db, deps).upsert({
        name: 'anthropic',
        displayName: 'Anthropic',
        baseUrl: 'https://api.anthropic.com',
      });
      const catalog = createModelCatalogStore(client.db, deps);
      catalog.replaceProviderModels(alternate.id, [{ modelId: model, displayName: 'Same ID' }], 0);
      catalog.replaceProviderModels(alternate.id, [], 1);
      const options = { cwd: dir, homeDir: home, projectConfigDir: undefined, defaultModel: model };
      expect(() => resolveChatAgent(undefined, options)).toThrow(
        /saved default identifies more than one provider/u,
      );
      expect(resolveChatAgent(undefined, { ...options, defaultProvider: 'openai' })).toMatchObject({
        provider: 'openai',
        model,
      });
    } finally {
      client.sqlite.close();
    }
  });

  it('preserves a paired default for a provider outside the built-ins', () => {
    const selected = resolveChatAgent(undefined, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: 'vendor/Exact-Model',
      defaultProvider: 'example-relay',
      hasKey: () => {
        throw new Error('a saved pair does not inspect the starter keys');
      },
    });
    expect(selected).toMatchObject({ provider: 'example-relay', model: 'vendor/Exact-Model' });
  });

  it('falls back to DEFAULT_CHAT_MODEL when neither --agent nor [chat].default_model is set', () => {
    const agent = resolveChatAgent(undefined, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: undefined,
    });
    expect(agent.model).toBe(DEFAULT_CHAT_MODEL);
  });

  it('MVP-A4: with no configured default, the model comes from the first provider that has a key', () => {
    const resolve = (keyed: readonly string[]) =>
      resolveChatAgent(undefined, {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: undefined,
        hasKey: (id) => keyed.includes(id),
      });
    // Anthropic keeps the long-standing default; every other provider gets the wizard's starter model.
    expect(resolve(['anthropic', 'openai'])).toMatchObject({
      model: DEFAULT_CHAT_MODEL,
      provider: 'anthropic',
    });
    for (const id of ['openai', 'gemini', 'deepseek'] as const) {
      expect(resolve([id])).toMatchObject({
        model: KNOWN_PROVIDERS[id].starterModel,
        provider: id,
      });
    }
    // In KNOWN_PROVIDER_IDS order when several are keyed.
    expect(resolve(['deepseek', 'gemini'])).toMatchObject({ provider: 'gemini' });
    // No key anywhere: the built-in default, so the session pre-flight names the remedy for it.
    expect(resolve([])).toMatchObject({ model: DEFAULT_CHAT_MODEL, provider: 'anthropic' });
  });

  it('MVP-A4: a configured model, or a provider a caller supplies, wins over the keys', () => {
    const keyedOpenAi = (id: string) => id === 'openai';
    expect(
      resolveChatAgent(undefined, {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: 'claude-haiku-4-5',
        defaultProvider: 'anthropic',
        hasKey: keyedOpenAi,
      }),
    ).toMatchObject({ model: 'claude-haiku-4-5', provider: 'anthropic' });
    // A provider passed without a model gets that provider's starter, never the Anthropic default. Only a direct
    // caller reaches this: config resolution drops a persisted provider that has no model.
    expect(
      resolveChatAgent(undefined, {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: undefined,
        defaultProvider: 'gemini',
        hasKey: keyedOpenAi,
      }),
    ).toMatchObject({ model: KNOWN_PROVIDERS.gemini.starterModel, provider: 'gemini' });
  });

  it('bakes opts.reasoningEffort onto the DEFAULT agent (ADR-0066)', () => {
    const agent = resolveChatAgent(undefined, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: 'claude-opus-4-8',
      reasoningEffort: 'high',
    });
    expect(agent.id).toBe(DEFAULT_CHAT_AGENT_ID);
    expect(agent.reasoning_effort).toBe('high');
  });

  it('does NOT leak [chat].reasoning_effort into an explicit --agent — the authored tier wins (ADR-0066 §5)', () => {
    const path = join(dir, 'coder.agent.yaml');
    writeFileSync(path, `${AGENT_YAML}\nreasoning_effort: off`); // the authored agent pins 'off'
    const agent = resolveChatAgent(path, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: undefined,
      reasoningEffort: 'high', // a config default MUST NOT override the authored agent's own tier
    });
    expect(agent.id).toBe('coder');
    expect(agent.reasoning_effort).toBe('off'); // the authored 'off' survives — config did not leak in
  });

  it('resolves an explicit --agent path through the strict core parseAgent', () => {
    const path = join(dir, 'coder.agent.yaml');
    writeFileSync(path, AGENT_YAML);
    const agent = resolveChatAgent(path, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: undefined,
    });
    expect(agent.id).toBe('coder');
    expect(agent.provider).toBe('anthropic');
  });

  // A bare `--agent id` is discovered under `<projectConfigDir>/agents/` by trying the idSuffix chain in order:
  // `.agent.yaml` → `.relavium.yaml` → `.yaml`. One case per suffix, each proving that suffix ALONE resolves.
  it.each([
    { label: '.agent.yaml', filename: 'coder.agent.yaml' },
    { label: 'the .relavium.yaml fallback (no .agent.yaml)', filename: 'coder.relavium.yaml' },
    { label: 'the bare .yaml fallback (last in the chain)', filename: 'coder.yaml' },
  ])('discovers a bare --agent id under agents/ via the $label suffix', ({ filename }) => {
    const projectConfigDir = join(dir, '.relavium');
    mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
    writeFileSync(join(projectConfigDir, 'agents', filename), AGENT_YAML);
    const agent = resolveChatAgent('coder', {
      cwd: dir,
      homeDir: home,
      projectConfigDir,
      defaultModel: undefined,
    });
    expect(agent.id).toBe('coder');
  });

  it('refuses a bare --agent id when the surface supplied no operator home, and reads nothing', () => {
    // The admission is judged against the operator home; with none there is no read, never a fall back to the process's own home.
    const projectConfigDir = join(dir, '.relavium');
    mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
    writeFileSync(join(projectConfigDir, 'agents', 'coder.agent.yaml'), AGENT_YAML);
    let caught: unknown;
    try {
      resolveChatAgent('coder', {
        cwd: dir,
        homeDir: undefined,
        projectConfigDir,
        defaultModel: undefined,
      });
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('internal');
      expect(caught.message).toBe(BARE_ID_WITHOUT_HOME);
      expect(caught.message).not.toContain(dir);
    }
  });

  it('still reads an explicit agent file path with no operator home: a path is not admitted against it', () => {
    const path = join(dir, 'coder.agent.yaml');
    writeFileSync(path, AGENT_YAML);
    const agent = resolveChatAgent(path, {
      cwd: dir,
      homeDir: undefined,
      projectConfigDir: undefined,
      defaultModel: undefined,
    });
    expect(agent.id).toBe('coder');
  });

  it('binds the built-in default agent with no operator home: it reads no file, so it needs none', () => {
    const agent = resolveChatAgent(undefined, {
      cwd: dir,
      homeDir: undefined,
      projectConfigDir: undefined,
      defaultModel: 'gpt-4o',
    });
    expect(agent.id).toBe(DEFAULT_CHAT_AGENT_ID);
  });

  it('is a clean exit-2 CliError when the --agent ref is not found', () => {
    let caught: unknown;
    try {
      resolveChatAgent('nope', {
        cwd: dir,
        homeDir: home,
        projectConfigDir: join(dir, '.relavium'),
        defaultModel: undefined,
      });
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation');
      expect(caught.message).toContain('agent');
    }
  });

  it('reports a clean "no project" miss for a bare id when there is no .relavium/ project dir', () => {
    let caught: unknown;
    try {
      resolveChatAgent('some-agent', {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: undefined,
      });
    } catch (err) {
      caught = err;
    }
    // A bare id with no project dir has no candidate paths — a clean exit-2, not a crash.
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation');
      expect(caught.message).toContain('no project');
    }
  });

  it('accepts dense multibyte source through the actual chat-agent resolver', () => {
    const path = join(dir, 'dense.agent.yaml');
    const yaml = `${AGENT_YAML}\n#${'文'.repeat(Math.floor(MAX_SOURCE_CHARS / 2))}\n`;
    expect(Buffer.byteLength(yaml)).toBeGreaterThan(MAX_SOURCE_CHARS);
    expect(yaml.length).toBeLessThan(MAX_SOURCE_CHARS);
    writeFileSync(path, yaml);
    const agent = resolveChatAgent(path, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: undefined,
    });
    expect(agent.id).toBe('coder');
    expect(agent.system_prompt).toBe('You are a focused coding assistant.');
  });

  it('rejects an oversized .agent.yaml before reading it (the agent kind of the shared size cap)', () => {
    const path = join(dir, 'huge.agent.yaml');
    writeFileSync(path, 'a'.repeat(MAX_SOURCE_CHARS * 4 + 1)); // one byte over the UTF-8 precheck
    let caught: unknown;
    try {
      resolveChatAgent(path, {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: undefined,
      });
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation');
      expect(caught.message).toContain('agent'); // the `kind` is substituted into the diagnostic
      expect(caught.message).toContain('size limit');
    }
  });

  it('surfaces an invalid .agent.yaml as a field-named AgentParseError (not a silent default or CliError)', () => {
    const path = join(dir, 'bad.agent.yaml');
    writeFileSync(path, 'id: bad\nprovider: Not/A-Provider\nmodel: m\nsystem_prompt: x');
    let caught: unknown;
    try {
      resolveChatAgent(path, {
        cwd: dir,
        homeDir: home,
        projectConfigDir: undefined,
        defaultModel: undefined,
      });
    } catch (err) {
      caught = err;
    }
    // A schema failure is a typed parse error naming the offending field — NOT an invocation CliError.
    expect(caught).toBeInstanceOf(AgentParseError);
    expect(isCliError(caught)).toBe(false);
    if (caught instanceof AgentParseError) {
      expect(caught.message).toMatch(/provider/i); // names the offending field, secret-free
    }
  });
});

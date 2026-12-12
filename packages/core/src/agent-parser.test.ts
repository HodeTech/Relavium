import { YAMLParseError } from 'yaml';
import { describe, expect, it } from 'vitest';

import { AgentParseError, parseAgent } from './agent-parser.js';
import { MAX_SOURCE_CHARS } from './parser.js';

// Carries `tags`, which AgentSchema (.strict()) does not allow — used to prove the strict rejection.
const INVALID_EXTRA_KEY = `
id: summarizer
name: Summarizer
description: Condenses text
model: claude-sonnet-4-6
provider: anthropic
system_prompt: Summarize the input.
tags: ignored-by-schema
`.trimStart();

const VALID_MINIMAL = `
id: tiny
model: claude-sonnet-4-6
provider: anthropic
system_prompt: hi
`.trimStart();

describe('parseAgent', () => {
  it('parses a valid agent document into a typed definition', () => {
    const agent = parseAgent(VALID_MINIMAL);
    expect(agent.id).toBe('tiny');
    expect(agent.provider).toBe('anthropic');
  });

  it('rejects an agent document with an unknown key (the schema is strict)', () => {
    // `tags` is not in AgentSchema (.strict()), so a doc carrying it must be rejected — proving strictness.
    expect(() => parseAgent(INVALID_EXTRA_KEY)).toThrow(AgentParseError);
    try {
      parseAgent(INVALID_EXTRA_KEY, { source: 'agents/summarizer.agent.yaml' });
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err; // narrows + fails the test on a wrong type
      expect(err.code).toBe('agent_validation');
      // The unknown key is named via issue.keys (a root-level unrecognized_keys), not collapsed to `agent`.
      expect(err.fields).toContain('tags');
      // The source label is echoed; no authored value leaks.
      expect(err.message).toContain('agents/summarizer.agent.yaml');
    }
  });

  it('rejects a YAML syntax fault as agent_syntax, attaching the fault line/column', () => {
    try {
      parseAgent('id: x\n  : : :', { source: 'agents/broken.agent.yaml' });
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.code).toBe('agent_syntax');
      // The fault is on line 2 — line/column are attached (1-based) AND folded into the message for actionable
      // diagnostics; the source label rides along. The YAML rule is the message body (secret-free, prettyErrors:false).
      expect(err.line).toBe(2);
      expect(typeof err.column).toBe('number');
      expect(err.message).toContain(`line ${err.line}, column ${err.column}`);
      expect(err.message).toContain('agents/broken.agent.yaml');
      expect(err.cause).toBeInstanceOf(YAMLParseError); // the root cause is preserved (error-handling.md)
    }
  });

  it('folds a bare (line L, column C) locator — no source label, no stray separator', () => {
    // The pos-only branch of `locate()`: a syntax fault with NO source option ⇒ the message ends in a clean
    // ` (line L, column C)` (the config-loader shape), with no leading `—` dash and no `(undefined` artifact.
    try {
      parseAgent('id: x\n  : : :'); // no `source`
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.message).toMatch(/\(line 2, column \d+\)$/);
      expect(err.message).not.toContain('—'); // no source ⇒ no em-dash separator
      expect(err.message).not.toContain('undefined');
    }
  });

  it('does not echo an authored value in a syntax-fault message (secret-free)', () => {
    // A duplicate-key fault: the YAML rule ("Map keys must be unique") names no key/value, so no authored
    // content (here a plausible secret-shaped value) can ride the message.
    try {
      parseAgent('id: sk-live-not-a-real-secret-000\nid: other\nmodel: m');
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.code).toBe('agent_syntax');
      expect(err.message).not.toContain('sk-live-not-a-real-secret-000');
    }
  });

  it('rejects an anchor/alias with a clear message and no bogus position (maxAliasCount: 0)', () => {
    // Aliases are disabled in the hardened profile → a ReferenceError (not a positioned YAMLParseError), so the
    // message is the clear source-free label and no misleading line/column is attached.
    try {
      parseAgent('id: &x tiny\nmodel: *x\nprovider: anthropic\nsystem_prompt: hi');
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.code).toBe('agent_syntax');
      expect(err.message).toContain('anchors and aliases are not supported');
      expect(err.line).toBeUndefined();
      expect(err.column).toBeUndefined();
      expect(err.cause).toBeInstanceOf(ReferenceError); // the root cause is preserved, not swallowed
    }
  });

  it('does not expose rejected MCP identities when explaining a duplicate registration', () => {
    const identity = 'private-identity-sentinel';
    try {
      parseAgent(
        `${VALID_MINIMAL}\nmcp_servers:\n  - {ref: ${identity}}\n  - {ref: ${identity}}\n`,
      );
      expect.unreachable('duplicate registration must refuse');
    } catch (error) {
      if (!(error instanceof AgentParseError)) throw error;
      expect(error.fields).toEqual(['mcp_servers']);
      expect(error.message).toContain('duplicate mcp_servers identity');
      expect(error.message).not.toContain(identity);
      expect(error.cause).toBeUndefined();
    }
  });

  it('explains missing and invalid fields without echoing the received value', () => {
    const secret = 'Private/Provider-Sentinel';
    try {
      parseAgent(`id: tiny\nmodel: m\nprovider: ${secret}\n`);
      expect.unreachable('must reject');
    } catch (error) {
      if (!(error instanceof AgentParseError)) throw error;
      expect(error.fields).toContain('provider');
      expect(error.fields).toContain('system_prompt');
      expect(error.message).toContain('Use 2–32 lowercase ASCII letters, digits or hyphens.');
      expect(error.message).toContain('system_prompt: missing — expected string');
      expect(error.message).not.toContain(secret);
      expect(error.cause).toBeUndefined();
    }
  });

  it('keeps strict unknown-key diagnostics linear in the key inventory', () => {
    const keys = Array.from({ length: 128 }, (_, i) => `extra_${i}`);
    try {
      parseAgent(
        `${VALID_MINIMAL}\n${keys.map((key) => `${key}: private-value-sentinel`).join('\n')}`,
      );
      expect.unreachable('must reject unknown fields');
    } catch (error) {
      if (!(error instanceof AgentParseError)) throw error;
      expect(error.fields).toEqual(keys);
      expect(error.message).toContain('unknown keys:');
      expect(error.message.length).toBeLessThan(10_000);
      expect(error.message).not.toContain('private-value-sentinel');
    }
  });

  it('rejects a schema failure as agent_validation, naming the failing field path (no value)', () => {
    // Missing required `system_prompt` + a kebab-invalid id.
    try {
      parseAgent('id: Not_Kebab\nmodel: m\nprovider: anthropic');
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.code).toBe('agent_validation');
      expect(err.fields).toContain('system_prompt'); // missing required field is named
      expect(err.message).not.toContain('Not_Kebab'); // an invalid authored value is not echoed
    }
  });

  it('prefixes the parent path for a NESTED unrecognized key (retry sub-schema is strict)', () => {
    // An unknown key inside the strict `retry` sub-schema — the field must be `retry.bogus`, not bare `bogus`.
    try {
      parseAgent(
        'id: a\nmodel: m\nprovider: anthropic\nsystem_prompt: hi\nretry:\n  max: 2\n  backoff: linear\n  bogus: 1\n',
      );
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.code).toBe('agent_validation');
      expect(err.fields).toContain('retry.bogus'); // parent path preserved (not collapsed to `bogus`/`agent`)
    }
  });

  it('rejects a source over the parse limit as agent_syntax', () => {
    try {
      parseAgent('a'.repeat(MAX_SOURCE_CHARS + 1));
      expect.unreachable('should have thrown');
    } catch (err) {
      if (!(err instanceof AgentParseError)) throw err;
      expect(err.code).toBe('agent_syntax');
      expect(err.message).toContain('parse limit');
    }
  });
});

describe('ADR-0060 session context admission', () => {
  const prefix = 'id: summarizer\nprovider: anthropic\nmodel: claude-sonnet-4-6\n';
  it('preserves a literal prompt without opt-in and admits declared context with opt-in', () => {
    expect(parseAgent(prefix + 'system_prompt: "{{ctx.unbound}}"').system_prompt).toBe(
      '{{ctx.unbound}}',
    );
    expect(
      parseAgent(
        prefix + 'system_prompt: "{{ctx.focus}}"\nsession_context:\n  focus: accessibility',
      ).session_context,
    ).toEqual({ focus: 'accessibility' });
  });
  it('validates opt-in session context even on a workflow-referenced agent', () => {
    const yaml = prefix + 'system_prompt: "{{ctx.focus}}"\nsession_context: {}';
    expect(() => parseAgent(yaml)).toThrow(AgentParseError);
    expect(() => parseAgent(yaml, { context: 'workflow' })).toThrow(AgentParseError);
    expect(
      parseAgent(prefix + 'system_prompt: "{{ctx.focus}}"\nsession_context: { focus: notes }', {
        context: 'workflow',
      }).system_prompt,
    ).toBe('{{ctx.focus}}');
    expect(() => parseAgent(INVALID_EXTRA_KEY, { context: 'workflow' })).toThrow(AgentParseError);
  });
  it.each(['{{ctx.absent}}', '{{ctx.focus.more}}', '{{ctx.focus | upper}}', '{{inputs.focus}}'])(
    'refuses an invalid reference: %s',
    (reference) => {
      expect(() =>
        parseAgent(
          prefix + `system_prompt: "${reference}"\nsession_context:\n  focus: accessibility`,
        ),
      ).toThrow(/system_prompt:/);
    },
  );
  it('keeps rejected literal keys and values out of errors', () => {
    expect(() =>
      parseAgent(prefix + 'system_prompt: hello\nsession_context:\n  "private.invalid": 42'),
    ).toThrow(/session_context/);
    try {
      parseAgent(prefix + 'system_prompt: "{{ctx.private-marker}}"\nsession_context: {}');
      expect.unreachable('expected authored admission to refuse');
    } catch (cause) {
      expect(cause).toBeInstanceOf(AgentParseError);
      expect(String(cause)).not.toContain('private-marker');
    }
  });
});

it('ADR-0060 accepts empty values but rejects an empty or over-cap expanded system prompt', () => {
  const prefix = 'id: summarizer\nprovider: anthropic\nmodel: example\n';
  const emptyLiteral = '\nsession_context:\n  focus: ""';
  expect(() => parseAgent(prefix + 'system_prompt: "{{ctx.focus}}"' + emptyLiteral)).toThrow(
    /expanded prompt must not be empty/,
  );
  expect(() =>
    parseAgent(prefix + 'system_prompt: "Focus: {{ctx.focus}}"' + emptyLiteral),
  ).not.toThrow();
  const literal = '\nsession_context:\n  focus: "' + 'x'.repeat(4096) + '"';
  expect(() =>
    parseAgent(
      prefix + 'system_prompt: "' + '{{ctx.focus}}'.repeat(MAX_SOURCE_CHARS / 4096) + '"' + literal,
    ),
  ).not.toThrow();
  expect(() =>
    parseAgent(
      prefix +
        'system_prompt: "' +
        '{{ctx.focus}}'.repeat(MAX_SOURCE_CHARS / 4096 + 1) +
        '"' +
        literal,
    ),
  ).toThrow(/expanded prompt exceeds/);
});

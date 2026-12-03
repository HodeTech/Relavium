import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentParseError } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveChatAgent } from './agent-source.js';
import { DEFAULT_CHAT_AGENT_ID } from './default-agent.js';

/**
 * The built-in chat agent is told apart from an authored one by its id alone, and the reviewer's model origin reads that
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 9): a file that
 * carried the id would have its own model read as the operator's. So no authored agent may.
 */
const yaml = (id: string) =>
  [
    `id: ${id}`,
    'provider: anthropic',
    'model: claude-sonnet-4-6',
    'system_prompt: You are a focused coding assistant.',
  ].join('\n');

describe('an authored agent carrying the built-in agent’s id', () => {
  let dir: string;
  let home: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'relavium-reserved-id-'));
    home = mkdtempSync(join(tmpdir(), 'relavium-reserved-id-home-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  const resolve = (file: string) =>
    resolveChatAgent(file, {
      cwd: dir,
      homeDir: home,
      projectConfigDir: undefined,
      defaultModel: undefined,
    });

  it('is refused, naming the id and saying why, without the file’s absolute path', () => {
    writeFileSync(join(dir, 'clone.agent.yaml'), yaml(DEFAULT_CHAT_AGENT_ID));
    let caught: unknown;
    try {
      resolve('./clone.agent.yaml');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AgentParseError);
    const message = (caught as AgentParseError).message;
    expect(message).toContain(DEFAULT_CHAT_AGENT_ID);
    expect(message).toContain('reserved');
    expect(message).not.toContain(dir);
  });

  it('is the only id refused: any other still resolves (the control)', () => {
    writeFileSync(join(dir, 'coder.agent.yaml'), yaml('coder'));
    expect(resolve('./coder.agent.yaml').id).toBe('coder');
  });
});

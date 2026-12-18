import { BUILTIN_TOOLS, type ToolApprovalRequest, type ToolDef } from '@relavium/core';
import { describe, expect, it, vi } from 'vitest';

import {
  ApprovalCache,
  buildTurnPolicy,
  CHAT_MODES,
  DEFAULT_CHAT_MODE,
  governedToolIds,
  isGovernedTool,
  MODE_DESCRIPTION,
  nextMode,
  nonInteractiveApprovalPrompt,
  parseMode,
  type ApprovalAnswer,
  type ApprovalPrompt,
} from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

function builtin(id: string): ToolDef {
  const def = BUILTIN_TOOLS.find((d) => d.id === id);
  if (def === undefined) throw new Error(`missing builtin ${id}`);
  return def;
}

const req = (over: Partial<ToolApprovalRequest> = {}): ToolApprovalRequest => ({
  toolId: 'write_file',
  action: 'fs_write',
  preview: { path: 'notes.md' },
  // The unredacted classification copy (#91) — the classifier's input, distinct from the display preview.
  unredactedPreview: { path: 'notes.md' },
  ...over,
});

describe('mode cycle + parsing', () => {
  it('cycles ask → plan → accept-edits → auto → ask (Shift+Tab order)', () => {
    expect(DEFAULT_CHAT_MODE).toBe('ask');
    expect(CHAT_MODES).toEqual(['ask', 'plan', 'accept-edits', 'auto']);
    expect(nextMode('ask')).toBe('plan');
    expect(nextMode('plan')).toBe('accept-edits');
    expect(nextMode('accept-edits')).toBe('auto');
    expect(nextMode('auto')).toBe('ask'); // wraps
  });

  it('parses a mode name, tolerating the spaced label, and rejects the unknown', () => {
    expect(parseMode('plan')).toBe('plan');
    expect(parseMode('  AUTO ')).toBe('auto');
    expect(parseMode('accept edits')).toBe('accept-edits'); // spaced label → kebab
    expect(parseMode('accept-edits')).toBe('accept-edits');
    expect(parseMode('yolo')).toBeUndefined();
  });
});

describe('isGovernedTool — mirrors the registry governedAction (advertise-filter hide set)', () => {
  it('governs write_file (fsWrite), egress, run_command (model command), and os (read_clipboard/notify)', () => {
    expect(isGovernedTool(builtin('write_file'))).toBe(true);
    expect(isGovernedTool(builtin('http_request'))).toBe(true);
    expect(isGovernedTool(builtin('web_search'))).toBe(true);
    expect(isGovernedTool(builtin('mcp_call'))).toBe(true);
    expect(isGovernedTool(builtin('run_command'))).toBe(true);
    expect(isGovernedTool(builtin('git_commit'))).toBe(true);
    expect(isGovernedTool(builtin('read_clipboard'))).toBe(true); // os — an un-jailed exfiltration sink (ADR-0057)
    expect(isGovernedTool(builtin('notify'))).toBe(true); // os — a native-notification side effect
  });

  it('does NOT govern the read-only tools (read_file, list_directory, git_status without a policyTarget)', () => {
    expect(isGovernedTool(builtin('read_file'))).toBe(false);
    expect(isGovernedTool(builtin('list_directory'))).toBe(false);
    expect(isGovernedTool(builtin('git_status'))).toBe(false); // spawnsProcess but NO policyTarget ⇒ read-only
  });

  it('governs a discovered MCP tool (egress: mcp)', () => {
    const mcpTool: ToolDef = { ...builtin('mcp_call'), id: 'mcp__srv__do', source: 'mcp' };
    expect(governedToolIds([mcpTool, builtin('read_file')])).toEqual(new Set(['mcp__srv__do']));
  });

  it('locks governedToolIds(BUILTIN_TOOLS) to the EXACT governed set — a drift guard on the hide-set', () => {
    // Any new builtin with a mutating policy, or a dropped policy flag, forces a deliberate update here — the
    // advertise hide-set must never silently drift (a mutating tool advertised in ask, or a read-only one hidden).
    expect(governedToolIds(BUILTIN_TOOLS)).toEqual(
      new Set([
        'write_file',
        'edit_file',
        'make_directory',
        'move_file',
        'delete_file',
        'run_command',
        'git_commit',
        'http_request',
        'web_search',
        'mcp_call',
        'read_clipboard',
        'notify',
        'save_agent',
        'author_workflow',
      ]),
    );
    // Explicit negatives for the read-only tools the positive cases above don't name.
    for (const id of [
      'read_media',
      'list_agents',
      'list_workflows',
      'invoke_agent',
      'delegate_task',
      'delegation_status',
      'delegation_control',
    ]) {
      expect(isGovernedTool(builtin(id))).toBe(false);
    }
  });
});

describe('nonInteractiveApprovalPrompt — the fail-closed no-TTY policy (Step 14)', () => {
  it('DENIES every request (any tool / mode) — never a hang, never an auto-approve', async () => {
    const prompt = nonInteractiveApprovalPrompt('in a one-shot agent run');
    // A governed write and a process action both reject — the outcome does not depend on the request.
    await expect(prompt(req(), true)).resolves.toEqual({
      outcome: 'reject',
      reason: 'interactive approval is unavailable in a one-shot agent run',
      denialClass: 'unavailable', // ADR-0117: no one can answer → a fixed "unavailable" text returns to the model
    });
    const proc = await prompt(
      req({ toolId: 'run_command', action: 'process', preview: {} }),
      false,
    );
    expect(proc.outcome).toBe('reject'); // still a reject — no tool is ever auto-approved off a TTY
  });

  it('names the surface in the (secret-free) reason so the two call sites stay distinguishable', async () => {
    const driver = await nonInteractiveApprovalPrompt('on this non-interactive driver')(
      req(),
      true,
    );
    expect(driver).toEqual({
      outcome: 'reject',
      reason: 'interactive approval is unavailable on this non-interactive driver',
      denialClass: 'unavailable',
    });
  });
});

describe('ApprovalCache — session once/always memory', () => {
  it('remembers an always-approval by tool id; once caches nothing', () => {
    const cache = new ApprovalCache();
    expect(cache.isAlways('write_file')).toBe(false);
    cache.rememberAlways('write_file');
    expect(cache.isAlways('write_file')).toBe(true);
    expect(cache.isAlways('http_request')).toBe(false); // scoped per tool id
  });
});

describe('buildTurnPolicy — the mode → { advertise, confirm } mapping', () => {
  const deps = (over: Partial<Parameters<typeof buildTurnPolicy>[1]> = {}) => ({
    governed: governedToolIds(BUILTIN_TOOLS),
    prompt: vi.fn<ApprovalPrompt>(() => Promise.resolve({ outcome: 'approve', scope: 'once' })),
    cache: new ApprovalCache(),
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
    ...over,
  });

  it.each(['ask', 'auto', 'accept-edits', 'plan'] as const)(
    '%s never grants a generated workflow from standing permissions',
    async (mode) => {
      const d = deps({ isProtectedTarget: () => false });
      d.cache.rememberAlways('author_workflow');
      const policy = buildTurnPolicy(mode, d);
      const request = req({ toolId: 'author_workflow' });
      expect((await policy.confirm!(request)).outcome).toBe('reject');
      const preview = { kind: 'operation' as const, target: 'review', fields: [] };
      const decision = await policy.confirm!(request, undefined, {
        callId: 'save',
        preview,
        privateReview: preview,
      });
      expect(decision.outcome).toBe(mode === 'plan' ? 'reject' : 'approve');
      expect(d.prompt).toHaveBeenCalledTimes(mode === 'plan' ? 0 : 1);
      if (mode !== 'plan')
        expect(d.prompt).toHaveBeenCalledWith(
          request,
          false,
          undefined,
          expect.any(Object),
          undefined,
          expect.objectContaining({ why: 'protected_path' }),
        );
    },
  );

  it('ask: advertises every granted tool and PROMPTS for every governed class — nothing is auto-approved (ADR-0130)', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'once' }),
    );
    const d = deps({ prompt });
    const policy = buildTurnPolicy('ask', d);
    expect(policy.advertise).toBeUndefined(); // the person decides each call, so the model sees the whole toolbelt
    for (const r of [
      req(),
      req({ toolId: 'run_command', action: 'process', preview: { command: 'ls' } }),
      req({ toolId: 'http_request', action: 'egress', preview: { host: 'x.com' } }),
      req({ toolId: 'read_clipboard', action: 'os', preview: {} }),
    ]) {
      expect((await successful(policy.confirm!(r))).outcome).toBe('approve');
    }
    expect(d.prompt).toHaveBeenCalledTimes(4); // one card per governed action
  });

  it('ask with no one to answer (canAsk:false): hides governed tools as plan does, and still refuses a named one as unavailable', async () => {
    const d = deps({ canAsk: false, prompt: nonInteractiveApprovalPrompt('on this driver') });
    const policy = buildTurnPolicy('ask', d);
    expect(policy.advertise?.('read_file')).toBe(true);
    expect(policy.advertise?.('write_file')).toBe(false);
    expect(await policy.confirm!(req())).toEqual({
      outcome: 'reject',
      reason: 'interactive approval is unavailable on this driver',
      denialClass: 'unavailable',
    });
  });

  // The fail-closed guarantee lives in buildTurnPolicy itself, not only in the callers that coerce a no-approver
  // surface to `ask`: with nobody to answer, accept-edits and auto must not approve a governed action unseen.
  const GOVERNED_REQUESTS = [
    req(),
    req({ toolId: 'run_command', action: 'process', preview: { command: 'ls' } }),
    req({ toolId: 'http_request', action: 'egress', preview: { host: 'x.com' } }),
    req({ toolId: 'notify', action: 'os', preview: {} }),
  ];

  it.each(['accept-edits', 'auto'] as const)(
    '%s with no one to answer (canAsk:false) decides exactly as ask does: no governed action is approved without a card',
    async (mode) => {
      const decide = async (asked: 'ask' | typeof mode) => {
        const prompt = vi.fn<ApprovalPrompt>(() =>
          Promise.resolve({
            outcome: 'reject',
            reason: 'unavailable here',
            denialClass: 'unavailable',
          }),
        );
        const policy = buildTurnPolicy(asked, { ...deps({ prompt }), canAsk: false });
        const decisions = [];
        for (const request of GOVERNED_REQUESTS) decisions.push(await policy.confirm!(request));
        return {
          decisions,
          prompts: prompt.mock.calls.length,
          advertised: ['read_file', 'write_file', 'run_command', 'http_request', 'notify'].map(
            (id) => policy.advertise?.(id),
          ),
        };
      };
      const coerced = await decide(mode);
      const reference = await decide('ask');
      expect(coerced).toEqual(reference);
      // The reference itself is the refusing behaviour (not an accidental shared approval).
      expect(reference.prompts).toBe(GOVERNED_REQUESTS.length);
      expect(reference.decisions.every((decision) => decision.outcome === 'reject')).toBe(true);
      expect(reference.advertised).toEqual([true, false, false, false, false]);
    },
  );

  it('plan keeps refusing with its fixed mode refusal when canAsk is false', async () => {
    const policy = buildTurnPolicy('plan', { ...deps(), canAsk: false });
    expect(await policy.confirm!(req())).toMatchObject({ outcome: 'reject', denialClass: 'mode' });
  });

  it.each([undefined, true])(
    'accept-edits and auto behave as before when canAsk is %s: a normal edit is applied without a card',
    async (canAsk) => {
      for (const mode of ['accept-edits', 'auto'] as const) {
        const d = deps({ ...(canAsk === undefined ? {} : { canAsk }) });
        const policy = buildTurnPolicy(mode, d);
        expect(policy.advertise?.('write_file') ?? true).toBe(true);
        expect(policy.advertise?.('http_request') ?? true).toBe(mode !== 'auto');
        expect(await policy.confirm!(req())).toEqual({ outcome: 'approve' });
        expect(d.prompt).not.toHaveBeenCalled();
      }
    },
  );

  it('plan: hides governed tools (incl. git_commit) AND refuses every governed class with a FIXED mode refusal that returns to the model', async () => {
    const d = deps();
    const policy = buildTurnPolicy('plan', d);
    expect(policy.advertise?.('read_file')).toBe(true);
    expect(policy.advertise?.('git_status')).toBe(true); // read-only process tool stays advertised
    expect(policy.advertise?.('write_file')).toBe(false);
    expect(policy.advertise?.('http_request')).toBe(false);
    // git_commit is the requiresGateApproval superset element — hidden here is its ONLY mode-level containment
    // on the chat path (the confirm hook is never invoked for it, since governedAction returns undefined).
    expect(policy.advertise?.('git_commit')).toBe(false);
    // The authoritative floor: confirm refuses fs_write AND process AND egress AND os dispatches, not just writes.
    for (const r of [
      req(),
      req({ toolId: 'run_command', action: 'process', preview: { command: 'ls' } }),
      req({ toolId: 'http_request', action: 'egress', preview: { host: 'x.com' } }),
      req({ toolId: 'read_clipboard', action: 'os', preview: {} }),
    ]) {
      expect(await policy.confirm!(r)).toEqual({
        outcome: 'reject',
        denialClass: 'mode', // ADR-0117: a mode refusal is decided from the policy alone → it returns to the model
        reason: 'plan mode is read-only',
      });
    }
    expect(d.prompt).not.toHaveBeenCalled(); // plan never prompts
  });

  it('ask: advertises all + prompts; an "always" answer is cached so the next call skips the prompt', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const d = deps({ prompt });
    const policy = buildTurnPolicy('ask', d);
    expect(policy.advertise).toBeUndefined(); // every granted tool advertised
    expect(await successful(policy.confirm!(req()))).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(1);
    // Second call to the SAME tool id is short-circuited by the always cache — no second prompt.
    expect(await successful(policy.confirm!(req()))).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('ask: an HTTP request always requires a separate review, even for the same host', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    const egressReq = req({
      toolId: 'http_request',
      action: 'egress',
      preview: { host: 'api.example.com' },
    });
    expect(await successful(policy.confirm!(egressReq))).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenNthCalledWith(
      1,
      egressReq,
      false,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ why: 'mode_ask' }),
    );
    expect(
      await policy.confirm!(
        req({ toolId: 'http_request', action: 'egress', preview: { host: 'api.example.com' } }),
      ),
    ).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('ask: a FULLY REDACTED preview does NOT earn a blanket grant (#W15-12)', async () => {
    // PRESENT is not INFORMATIVE, and #91's fix made the difference reachable: `previewFor` scrubs secret-shaped
    // text, so a path can arrive as literally `[redacted]`. Treating that as concrete let a user be shown
    // `Approve write to [redacted]?`, press "always", and silently authorise EVERY later governed tool call for
    // the session — having seen nothing at all.
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    for (const preview of [
      { path: '[redacted]' },
      { command: '[redacted]' },
      { host: '[REDACTED]' },
      { path: '[redacted]/[redacted]' }, // framing punctuation is not information either
    ]) {
      const request = req({ toolId: 'write_file', action: 'fs_write', preview });
      expect(await successful(policy.confirm!(request))).toEqual({ outcome: 'approve' });
      // cacheable=false: the card offers no `[Ctrl+G]`, and the "always" is downgraded to a once.
      expect(prompt).toHaveBeenLastCalledWith(
        request,
        false,
        undefined,
        undefined,
        undefined,
        expect.objectContaining({ why: 'mode_ask' }),
      );
    }
    // …so a LATER call still prompts rather than short-circuiting on a cached grant.
    const later = req({ toolId: 'write_file', action: 'fs_write', preview: { path: '/tmp/x' } });
    await policy.confirm!(later);
    expect(prompt).toHaveBeenLastCalledWith(
      later,
      true,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ why: 'mode_ask' }),
    );
  });

  it('ask: a PARTLY redacted preview still counts — real content survived', async () => {
    // The guard must not over-reach: `/etc/[redacted]/config` tells the approver where the write lands.
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    const request = req({
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: '/etc/[redacted]/config' },
    });
    expect(await successful(policy.confirm!(request))).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenLastCalledWith(
      request,
      true,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ why: 'mode_ask' }),
    );
  });

  it('ask: a COMMAND is remembered for the session by its exact argv, never by tool id (ADR-0118 §2); a hand-built command request with no argv is not remembered', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const cache = new ApprovalCache();
    const policy = buildTurnPolicy('ask', deps({ prompt, cache, commandSessionGrants: true }));
    const argv = ['ls', '-la'];
    const withArgv = req({
      toolId: 'run_command',
      action: 'process',
      preview: { command: 'ls -la' },
      argv,
    });
    const decision = await policy.confirm!(withArgv);
    expect(prompt).toHaveBeenNthCalledWith(
      1,
      withArgv,
      true,
      undefined,
      undefined,
      expect.objectContaining({
        standing: 'not-pre-approved',
        offers: { session: true },
      }),
      expect.objectContaining({ why: 'mode_ask' }),
    ); // cacheable: the exact-argv session answer
    if (decision.outcome !== 'approve') throw new Error('expected an approval');
    decision.onDispatchSucceeded?.(); // the engine calls this after a real successful call
    expect(cache.isAlways('run_command'), 'the tool id is never what is remembered').toBe(false);
    expect(await policy.confirm!(withArgv)).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(1); // the second identical call is cached
    // Another argv asks again.
    await policy.confirm!(
      req({ toolId: 'run_command', action: 'process', preview: { command: 'ls' }, argv: ['ls'] }),
    );
    expect(prompt).toHaveBeenCalledTimes(2);
    // A hand-built request with NO argv is asked every time and remembers nothing.
    const bare = req({ toolId: 'run_command', action: 'process', preview: { command: 'ls -la' } });
    const first = await policy.confirm!(bare);
    if (first.outcome === 'approve') first.onDispatchSucceeded?.();
    expect(cache.isAlways('run_command')).toBe(false);
  });

  it('a delivery-guarded turn ignores a standing tool grant and offers only Once', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const cache = new ApprovalCache();
    cache.rememberAlways('write_file');
    const policy = buildTurnPolicy('ask', deps({ prompt, cache, ignoreStandingGrants: true }));
    const request = req();
    expect(await successful(policy.confirm!(request))).toEqual({ outcome: 'approve' });
    // The standing grant did not short-circuit the card, and the card cannot mint a new session grant from a
    // turn whose user message carries the worker's untrusted text.
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenNthCalledWith(
      1,
      request,
      false,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ why: 'mode_ask' }),
    );
    expect(cache.isAlways('write_file')).toBe(true); // the operator's earlier grant stays for ordinary turns
  });

  it('a delivery-guarded card does not remember an "always" answer', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const cache = new ApprovalCache();
    const policy = buildTurnPolicy('ask', deps({ prompt, cache, ignoreStandingGrants: true }));
    const egress = req({
      toolId: 'http_request',
      action: 'egress',
      preview: { host: 'api.example.com' },
    });
    expect(await successful(policy.confirm!(egress))).toEqual({ outcome: 'approve' });
    expect(cache.isAlways('http_request')).toBe(false);
  });

  it('a delivery-guarded command ignores an exact-argv grant and offers no session or kind answer', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const cache = new ApprovalCache();
    const argv = ['ls', '-la'];
    cache.rememberAlwaysCommand(argv);
    const policy = buildTurnPolicy(
      'ask',
      deps({ prompt, cache, commandSessionGrants: true, ignoreStandingGrants: true }),
    );
    const request = req({
      toolId: 'run_command',
      action: 'process',
      preview: { command: 'ls -la' },
      argv,
    });
    expect(await successful(policy.confirm!(request))).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenNthCalledWith(
      1,
      request,
      false,
      undefined,
      undefined,
      expect.objectContaining({ offers: { session: false } }),
      expect.objectContaining({ why: 'mode_ask' }),
    );
    // Nothing from this card was written into the shared session cache.
    expect(cache.commandApprovals()).toEqual([{ argv }]);
  });

  it('ask: a BLANK-preview tool (mcp_call/web_search) NEVER caches "always" — no session-long blank check', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    const blank = req({ toolId: 'mcp_call', action: 'egress', preview: {} }); // no path/command/host to review
    expect(await policy.confirm!(blank)).toEqual({ outcome: 'approve' });
    // The prompt is told cacheable=false (the card offers no `[Ctrl+G]`), and the "always" is downgraded to once…
    expect(prompt).toHaveBeenNthCalledWith(
      1,
      blank,
      false,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ why: 'mode_ask' }),
    );
    // …so the SECOND identical call re-prompts (not blanket-approved for the whole session).
    expect(await policy.confirm!(blank)).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('ask: forwards the exact request + AbortSignal to the prompt (the preview the user approves)', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'once' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    const signal = new AbortController().signal;
    const request = req({
      toolId: 'run_command',
      action: 'process',
      preview: { command: 'ls -la' },
    });
    await policy.confirm!(request, signal);
    // The request and cancel signal reach the host. A command without argv cannot get a standing grant.
    expect(prompt).toHaveBeenCalledWith(
      request,
      false,
      signal,
      undefined,
      undefined,
      expect.objectContaining({ why: 'mode_ask' }),
    );
  });

  it('ask: an "always" grant is scoped to its tool id — a DIFFERENT governed tool still prompts', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    await successful(policy.confirm!(req())); // successful actual dispatch remembers write_file
    // The cache is keyed by tool id ONLY (not tool+args), so a write_file to a DIFFERENT path still short-circuits.
    await policy.confirm!(req({ preview: { path: 'other.md' } }));
    expect(prompt).toHaveBeenCalledTimes(1);
    // A different tool id is NOT covered by the write_file grant — it prompts.
    await policy.confirm!(
      req({ toolId: 'run_command', action: 'process', preview: { command: 'ls' } }),
    );
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('ask: a "once" approval does NOT cache — the next call re-prompts', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'once' }),
    );
    const policy = buildTurnPolicy('ask', deps({ prompt }));
    await policy.confirm!(req());
    await policy.confirm!(req());
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('ask: a rejection is passed through with its reason and NEVER touches the cache', async () => {
    const cache = new ApprovalCache();
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'reject', reason: 'nope' }),
    );
    const decision = await buildTurnPolicy('ask', deps({ prompt, cache })).confirm!(req());
    expect(decision).toEqual({ outcome: 'reject', reason: 'nope' });
    expect(cache.isAlways('write_file')).toBe(false); // a reject never remembers
  });

  it('auto: hides authored HTTP and still auto-approves a normal target', async () => {
    const d = deps();
    const policy = buildTurnPolicy('auto', d);
    expect(policy.advertise?.('http_request')).toBe(false);
    expect(policy.advertise?.('write_file')).toBe(true);
    expect(await successful(policy.confirm!(req()))).toEqual({ outcome: 'approve' });
    expect(d.prompt).not.toHaveBeenCalled();
  });

  it('auto: a PROTECTED-path target falls back to an explicit prompt', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'reject' }),
    );
    const policy = buildTurnPolicy('auto', {
      ...deps({ prompt }),
      isProtectedTarget: (request) => request.unredactedPreview?.path === '.git/config',
    });
    // A normal write auto-approves…
    expect(await policy.confirm!(req({ unredactedPreview: { path: 'ok.md' } }))).toEqual({
      outcome: 'approve',
    });
    expect(prompt).not.toHaveBeenCalled();
    // …but a protected-path write prompts, forwarding the request + cacheable:false (the REPL greys out
    // "always" here) + the cancel signal.
    const signal = new AbortController().signal;
    const protectedReq = req({
      preview: { path: '.git/config' },
      unredactedPreview: { path: '.git/config' }, // the classifier reads THIS copy (#91), not the display one
    });
    const decision = await policy.confirm!(protectedReq, signal);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith(
      protectedReq,
      false,
      signal,
      undefined,
      undefined,
      expect.objectContaining({ why: 'protected_path' }),
    );
    expect(decision.outcome).toBe('reject');
  });

  it('auto: an "always" answer at the protected-path fallback is NOT cached (no cross-mode escalation)', async () => {
    // The session cache is shared across modes; an "always" at an auto protected-path prompt must not blanket-
    // approve that tool id in a later ask turn (a consent-scope violation). So the auto fallback never
    // remembers — the protected prompt re-asks, and ask still prompts for the same tool.
    const cache = new ApprovalCache();
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'always' }),
    );
    const autoPolicy = buildTurnPolicy('auto', {
      ...deps({ prompt, cache }),
      isProtectedTarget: () => true,
    });
    await autoPolicy.confirm!(req());
    expect(cache.isAlways('write_file')).toBe(false); // the always grant was dropped
    // A subsequent ask turn (same shared cache) still prompts for write_file — no leaked blanket grant.
    const acceptPolicy = buildTurnPolicy('ask', deps({ prompt, cache }));
    await acceptPolicy.confirm!(req());
    expect(prompt).toHaveBeenCalledTimes(2); // auto's prompt + ask's prompt (no short-circuit)
  });

  it('auto without the operator’s acceptance decides exactly as ask does: every governed action raises a card (ADR-0174 §3 backstop)', async () => {
    const decide = async (mode: 'ask' | 'auto', autoAccepted: boolean) => {
      const prompt = vi.fn<ApprovalPrompt>(() =>
        Promise.resolve<ApprovalAnswer>({ outcome: 'reject', reason: 'asked' }),
      );
      const policy = buildTurnPolicy(mode, deps({ prompt, autoAccepted: () => autoAccepted }));
      const outcomes: string[] = [];
      for (const request of GOVERNED_REQUESTS)
        outcomes.push((await successful(policy.confirm!(request))).outcome);
      return { outcomes, asked: prompt.mock.calls.length };
    };
    const asked = await decide('ask', true);
    const unaccepted = await decide('auto', false);
    expect(unaccepted).toEqual(asked);
    expect(unaccepted.asked, 'a card for each of the four').toBe(GOVERNED_REQUESTS.length);
    // The control: the same four with the acceptance do not all raise a card, so the check above measures the gate and not the fixture.
    expect((await decide('auto', true)).asked).toBeLessThan(GOVERNED_REQUESTS.length);
  });

  it('a withdrawal after the policy was built narrows the VERY NEXT decision of the same policy (the flag is read per call, not at build)', async () => {
    let accepted = true;
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'approve', scope: 'once' }),
    );
    const policy = buildTurnPolicy('auto', deps({ prompt, autoAccepted: () => accepted }));
    expect(await successful(policy.confirm!(req()))).toEqual({ outcome: 'approve' });
    expect(prompt).not.toHaveBeenCalled();
    accepted = false;
    expect(await successful(policy.confirm!(req()))).toEqual({ outcome: 'approve' });
    expect(prompt, 'the second write raised a card').toHaveBeenCalledTimes(1);
  });
});

async function successful(decision: Promise<import('@relavium/core').ToolApprovalDecision>) {
  const result = await decision;
  if (result.outcome === 'approve') result.onDispatchSucceeded?.();
  return result.outcome === 'approve' ? { outcome: 'approve' } : result;
}

describe('the /mode descriptions', () => {
  // a protected path is refused by the filesystem layer before any card exists, so no description may
  // promise that a mode will ASK about one; accept-edits says what really happens.
  it('says accept-edits refuses a protected path, and never that it asks or prompts for one', () => {
    const clauses = MODE_DESCRIPTION['accept-edits'].split(/[.;,]/u).map((clause) => clause.trim());
    const protectedClauses = clauses.filter((clause) => /protected/iu.test(clause));
    expect(protectedClauses.length).toBeGreaterThan(0);
    for (const clause of protectedClauses) {
      expect(clause).toMatch(/refus/iu);
      expect(clause).not.toMatch(/\bask|prompt/iu);
    }
    // The rest of the sentence is unchanged: edits are applied, commands and network still ask.
    expect(MODE_DESCRIPTION['accept-edits']).toMatch(/Edits apply without asking/u);
    expect(MODE_DESCRIPTION['accept-edits']).toMatch(/Commands, network and OS ask/u);
  });

  it('says what each mode does and nothing it does not: no plan is drafted in `plan`, and `auto` asks only at a hard stop', () => {
    expect(MODE_DESCRIPTION.plan).toMatch(/No writes or commands. Built-in Web research asks/u);
    expect(MODE_DESCRIPTION.plan).not.toMatch(/draft/iu);
    expect(MODE_DESCRIPTION.auto).toMatch(/It asks only before admin rights/u);
  });
});

describe('accept-edits — file edits are applied without a card, everything else still asks (ADR-0130)', () => {
  const deps = (over: Partial<Parameters<typeof buildTurnPolicy>[1]> = {}) => ({
    governed: governedToolIds(BUILTIN_TOOLS),
    cache: new ApprovalCache(),
    prompt: vi.fn<ApprovalPrompt>(() => Promise.resolve({ outcome: 'reject', reason: 'asked' })),
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
    ...over,
  });

  it('advertises every tool and approves an fs_write without prompting', async () => {
    const d = deps();
    const policy = buildTurnPolicy('accept-edits', d);
    expect(policy.advertise).toBeUndefined();
    expect(await policy.confirm!(req())).toEqual({ outcome: 'approve' });
    expect(await policy.confirm!(req({ toolId: 'edit_file' }))).toEqual({ outcome: 'approve' });
    expect(d.prompt).not.toHaveBeenCalled();
  });

  it.each([
    ['process', { toolId: 'run_command', action: 'process', preview: { command: 'ls' } }],
    ['egress', { toolId: 'http_request', action: 'egress', preview: { host: 'x.com' } }],
    ['os', { toolId: 'read_clipboard', action: 'os', preview: {} }],
  ] as const)('still prompts for a %s action', async (_name, over) => {
    const d = deps();
    const decision = await buildTurnPolicy('accept-edits', d).confirm!(req(over));
    expect(d.prompt).toHaveBeenCalledTimes(1);
    expect(decision).toEqual({ outcome: 'reject', reason: 'asked' });
  });

  it('prompts — without offering "always" — for a protected target', async () => {
    const d = deps();
    const policy = buildTurnPolicy('accept-edits', {
      ...d,
      isProtectedTarget: (request) => request.unredactedPreview?.path === '.git/config',
    });
    expect(await policy.confirm!(req({ unredactedPreview: { path: 'ok.md' } }))).toEqual({
      outcome: 'approve',
    });
    const protectedReq = req({
      preview: { path: '.git/config' },
      unredactedPreview: { path: '.git/config' },
    });
    await policy.confirm!(protectedReq);
    expect(d.prompt).toHaveBeenCalledTimes(1);
    expect(d.prompt).toHaveBeenCalledWith(
      protectedReq,
      false,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ why: 'protected_path' }),
    );
  });

  it('never waves a delivered saved result through — it asks, as in ask mode', async () => {
    const d = deps();
    const live = {
      callId: 'saved',
      preview: { kind: 'saved-result', fields: [] },
    } satisfies import('@relavium/core').ToolApprovalLiveContext;
    await buildTurnPolicy('accept-edits', d).confirm!(req(), undefined, live);
    expect(d.prompt).toHaveBeenCalledTimes(1);
  });

  it('does not let an "always" granted in ask mode change what accept-edits asks', async () => {
    const cache = new ApprovalCache();
    cache.rememberAlways('run_command');
    const d = deps({ cache });
    // A process approval requires exact argv or an admitted kind.
    expect(
      await buildTurnPolicy('accept-edits', d).confirm!(
        req({ toolId: 'run_command', action: 'process', preview: { command: 'ls' } }),
      ),
    ).toEqual({ outcome: 'reject', reason: 'asked' });
    expect(d.prompt).toHaveBeenCalledOnce();
  });
});

describe('provisional always decisions', () => {
  const deps = (over: Partial<Parameters<typeof buildTurnPolicy>[1]> = {}) => ({
    governed: governedToolIds(BUILTIN_TOOLS),
    cache: new ApprovalCache(),
    prompt: vi.fn<ApprovalPrompt>(() => Promise.resolve({ outcome: 'approve', scope: 'once' })),
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
    ...over,
  });
  it('never remembers the first file card when atomic prepare subsequently finds a saved result', async () => {
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'always' }),
    );
    const d = deps({ prompt });
    const policy = buildTurnPolicy('ask', d);
    const original = await policy.confirm!(req(), undefined, {
      callId: 'call-1',
      preview: { kind: 'operation', fields: [] },
    });
    expect(original.outcome).toBe('approve');
    expect(d.cache.isAlways('write_file')).toBe(false);
    // Registry discards the provisional receipt on replay, replacing the ordinary card.
    const live = {
      callId: 'call-1',
      preview: { kind: 'saved-result', fields: [] },
    } satisfies import('@relavium/core').ToolApprovalLiveContext;
    const replay = await policy.confirm!(req(), undefined, live);
    expect(prompt).toHaveBeenLastCalledWith(
      req(),
      false,
      undefined,
      live,
      undefined,
      expect.objectContaining({ why: 'saved_result' }),
    );
    expect(replay).toEqual({ outcome: 'approve' });
    expect(d.cache.isAlways('write_file')).toBe(false);
    await policy.confirm!(req());
    expect(prompt).toHaveBeenCalledTimes(3);
  });
  it('commits authority only after successful real dispatch and preserves read-only denial', async () => {
    const d = deps({
      prompt: vi.fn<ApprovalPrompt>(() => Promise.resolve({ outcome: 'approve', scope: 'always' })),
    });
    const policy = buildTurnPolicy('ask', d);
    const decision = await policy.confirm!(req());
    expect(d.cache.isAlways('write_file')).toBe(false);
    if (decision.outcome === 'approve') decision.onDispatchSucceeded?.();
    expect(d.cache.isAlways('write_file')).toBe(true);
    expect(
      await buildTurnPolicy('plan', d).confirm!(req(), undefined, {
        callId: 'saved',
        preview: { kind: 'saved-result', fields: [] },
      }),
    ).toEqual({ outcome: 'reject', denialClass: 'mode', reason: 'plan mode is read-only' });
  });
});

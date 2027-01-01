import {
  GlobalConfigSchema,
  ProjectConfigSchema,
  type GlobalConfig,
  type ProjectConfig,
} from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { DelegationTree } from '../delegation/host.js';
import { chatDriverPreferenceFields, describeLiveWorkers, resolveConfig } from './resolve.js';

describe('resolveConfig', () => {
  it('only the operator can stop the chat on unknown usage', () => {
    const global = GlobalConfigSchema.parse({ preferences: { stop_on_unknown_usage: true } });
    expect(resolveConfig({ global }).chat.stopOnUnknownUsage).toBe(true);
    const off = resolveConfig({}).chat,
      on = resolveConfig({ global }).chat;
    expect(chatDriverPreferenceFields(on, off).stopOnUnknownUsage).toBe(true);
    expect(chatDriverPreferenceFields(off, on).stopOnUnknownUsage).toBe(false);
    expect(resolveConfig({}).chat.stopOnUnknownUsage).toBeUndefined();
    expect(ProjectConfigSchema.safeParse({ chat: { stop_on_unknown_usage: false } }).success).toBe(
      false,
    );
  });
  // Same inputs as the 2.7.A baseline plus workspace-only and high explicit ceilings.
  it.each([
    [undefined, undefined, undefined, 20],
    [undefined, 100, undefined, 20],
    [undefined, 0, undefined, 20],
    [undefined, 4, undefined, 4],
    [0, undefined, undefined, 0],
    [0, 4, undefined, 4],
    [0, 100, undefined, 100],
    [0, 0, undefined, 0],
    [8, undefined, undefined, 8],
    [8, 4, undefined, 4],
    [8, 100, undefined, 8],
    [8, 0, undefined, 8],
    [20, undefined, undefined, 20],
    [20, 4, undefined, 4],
    [20, 100, undefined, 20],
    [20, 0, undefined, 20],
    [undefined, undefined, 4, 4],
    [undefined, 0, 4, 20],
    [20, 0, 4, 20],
    [undefined, undefined, 100, 20],
    [undefined, undefined, 0, 20],
    [120, 100, 4, 100],
    [256, 0, 4, 256],
    [0, undefined, 0, 0],
    [0, undefined, 4, 4],
    [0, 0, 4, 0],
  ])(
    '2.7.A live workers with operator %s, project %s and workspace %s',
    (operator, project, workspace, expected) => {
      const layer = (limit: number | undefined) =>
        ProjectConfigSchema.parse({
          chat: limit === undefined ? {} : { delegation_max_active: limit },
        });
      const global = GlobalConfigSchema.parse({
        preferences: {
          ...(operator === undefined ? {} : { delegation_max_active: operator }),
          delegation_max_depth: 2,
          chat_max_cost_microcents: 35000,
        },
      });
      const { chat } = resolveConfig({
        global,
        project: layer(project),
        workspace: layer(workspace),
      });
      expect([chat.delegationMaxActive, chat.delegationMaxDepth, chat.maxCostMicrocents]).toEqual([
        expected,
        2,
        35000,
      ]);
      if (chat.delegationMaxActive === undefined) throw new Error('Missing live limit');
      const display = describeLiveWorkers(layer(project).chat, layer(workspace).chat, global);
      expect(display.value).toBe(expected);
      expect(display.repository).toBe(project ?? workspace);
      expect(display.ceiling).toBe(operator ?? 20);
      const tree = new DelegationTree(chat.delegationMaxActive);
      for (let index = 0; index < (expected || 256); index++) expect(tree.admit()).toBe(true);
      expect(tree.admit()).toBe(expected === 0);
      tree.release();
      expect(tree.admit()).toBe(true);
    },
  );

  it.each(['web_searches_per_turn', 'web_page_reads_per_turn'] as const)(
    'accepts only operator counts in range for %s',
    (key) => {
      for (const value of [1, 1000]) {
        const preferences = { [key]: value };
        const global = GlobalConfigSchema.parse({ preferences });
        expect(resolveConfig({ global }).chat.webTurnLimits?.[key]).toBe(value);
        expect(ProjectConfigSchema.safeParse({ chat: preferences }).success).toBe(false);
        expect(ProjectConfigSchema.safeParse({ preferences }).success).toBe(false);
      }
      for (const value of [0, -1, 1.2, 1001, '3', null])
        expect(GlobalConfigSchema.safeParse({ preferences: { [key]: value } }).success).toBe(false);
    },
  );

  it('returns empty defaults with no layers', () => {
    expect(resolveConfig({})).toEqual({
      updateChannel: undefined,
      // ADR-0071 §4: default OFF. A local-first tool does not contact a third party unless asked.
      catalogAutoRefresh: false,
      defaultModel: undefined,
      fsScope: undefined,
      maxTokensEstimate: undefined,
      mediaCostEstimate: undefined,
      mediaGcGraceMs: undefined,
      altScreen: undefined,
      mouse: undefined,
      copyOnSelect: undefined,
      showBanner: undefined,
      chat: {
        defaultMode: 'ask',
        defaultModeSource: 'fallback',
        defaultModel: undefined,
        defaultProvider: undefined,
        reasoningEffort: undefined,
        fsScope: undefined,
        extraRoots: undefined,
        maxTurns: undefined,
        maxToolTurns: undefined,
        checkpointToolTurns: undefined,
        maxToolCorrections: undefined,
        webTurnLimits: { web_searches_per_turn: undefined, web_page_reads_per_turn: undefined },
        maxMessages: undefined,
        autoCompact: undefined,
        compactThreshold: undefined,
        maxCostMicrocents: undefined,
        maxTotalTokens: undefined,
        delegationMaxActive: 20,
        delegationMaxDepth: 3,
        delegationChildMaxCostMicrocents: undefined,
        delegationChildMaxTotalTokens: undefined,
        maxTokens: undefined,
        onExceed: undefined,
        strictCostCap: false, // ADR-0071 §K7: default off — the cost cap degrades to allow on an unpriced model
        allowedCommands: undefined,
        allowedCommandGlobs: undefined,
        defaultModelSource: 'none',
        // ADR-0158 §9: off unless the operator turned it on; a missing key takes its default here, in code.
        reviewer: { mode: 'off', model: 'session', timeoutMs: 8_000, maxCalls: 50 },
      },
      instructions: {
        enabled: true,
        loadGlobal: true,
        maxTokens: 8_000,
        maxFileTokens: 4_000,
        extraFiles: [],
        silentDriftLines: 40,
        reconfirmDays: 90,
      },
      notes: { capture: 'mode', indexTokens: 2_000, staleDays: 90, maxNotesPerScope: 200 },
      skills: { enabled: true, catalogTokens: 0 },
      undo: { enabled: true, retentionDays: 14, maxSessionMb: 256, maxStoreMb: 1024 },
      variables: {},
      mcpServers: [],
    });
  });

  it('caps chat and delegation budgets with the operator ceiling and defaults the worker limits', () => {
    const global = GlobalConfigSchema.parse({
      preferences: {
        chat_max_cost_microcents: 500,
        chat_max_total_tokens: 5_000,
        delegation_max_active: 8,
        delegation_max_depth: 2,
        delegation_child_max_cost_microcents: 100,
        delegation_child_max_total_tokens: 1_000,
      },
    });
    const project = ProjectConfigSchema.parse({
      chat: {
        max_cost_microcents: 900,
        max_total_tokens: 2_000,
        delegation_max_active: 4,
        delegation_max_depth: 3,
        delegation_child_max_cost_microcents: 300,
      },
    });
    const resolved = resolveConfig({ global, project });
    expect(resolved.chat.maxCostMicrocents).toBe(500);
    expect(resolved.chat.maxTotalTokens).toBe(2_000);
    expect(resolved.chat.delegationMaxActive).toBe(4);
    expect(resolved.chat.delegationMaxDepth).toBe(2);
    expect(resolved.chat.delegationChildMaxCostMicrocents).toBe(100);
    expect(resolved.chat.delegationChildMaxTotalTokens).toBe(1_000);
  });

  it('reads a repository zero as no cap without erasing the operator ceiling', () => {
    const global = GlobalConfigSchema.parse({
      preferences: { chat_max_cost_microcents: 500, delegation_max_active: 8 },
    });
    const project = ProjectConfigSchema.parse({
      chat: { max_cost_microcents: 0, delegation_max_active: 0 },
    });
    const resolved = resolveConfig({ global, project });
    expect(resolved.chat.maxCostMicrocents).toBe(500);
    expect(resolved.chat.delegationMaxActive).toBe(8);
    expect(resolveConfig({}).chat.delegationMaxActive).toBe(20);
    expect(resolveConfig({}).chat.delegationMaxDepth).toBe(3);
    const unlimited = GlobalConfigSchema.parse({
      preferences: { delegation_max_active: 0 },
    });
    expect(resolveConfig({ global: unlimited }).chat.delegationMaxActive).toBe(0);
  });

  it('lets only the operator configure undo and validates both resolved capacity limits', () => {
    const undo = { enabled: false, retention_days: 90, max_session_mb: 64, max_store_mb: 64 };
    const global = GlobalConfigSchema.parse({ undo });
    expect(resolveConfig({ global }).undo).toEqual({
      enabled: false,
      retentionDays: 90,
      maxSessionMb: 64,
      maxStoreMb: 64,
    });
    expect(ProjectConfigSchema.safeParse({ undo }).success).toBe(false);
    for (const invalid of [
      { retention_days: 0 },
      { retention_days: 91 },
      { max_session_mb: 15 },
      { max_session_mb: 2049 },
      { max_store_mb: 16385 },
      { max_store_mb: 64 },
      { max_session_mb: 128, max_store_mb: 64 },
      { future_key: true },
    ]) {
      expect(GlobalConfigSchema.safeParse({ undo: invalid }).success).toBe(false);
    }
  });

  it('keeps Notes controls in the operator settings and accepts explicit off values', () => {
    expect(
      resolveConfig({
        global: {
          notes: { capture: 'off', index_tokens: 0, stale_days: 0, max_notes_per_scope: 20 },
        },
      }).notes,
    ).toEqual({ capture: 'off', indexTokens: 0, staleDays: 0, maxNotesPerScope: 20 });
    expect(ProjectConfigSchema.safeParse({ notes: { capture: 'mode' } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ notes: { index_tokens: 8_000 } }).success).toBe(false);
  });

  it('reads Skills settings only from the operator layer', () => {
    expect(
      resolveConfig({ global: { skills: { enabled: false, catalog_tokens: 500 } } }).skills,
    ).toEqual({ enabled: false, catalogTokens: 500 });
    expect(ProjectConfigSchema.safeParse({ skills: { enabled: false } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ skills: { catalog_tokens: 8_000 } }).success).toBe(
      false,
    );
  });

  it('narrows the instruction budget while retaining operator preferences', () => {
    const global = {
      instructions: {
        enabled: false,
        load_global: false,
        max_tokens: 5_000,
        max_file_tokens: 3_000,
        extra_files: ['guides/checks.md'],
        silent_drift_lines: 0,
        reconfirm_days: 0,
      },
    };
    const workspace = { instructions: { max_tokens: 2_500 } };
    const project = { instructions: { max_tokens: 1_000 } };
    expect(resolveConfig({ global, workspace, project }).instructions).toEqual({
      enabled: false,
      loadGlobal: false,
      maxTokens: 1_000,
      maxFileTokens: 1_000,
      extraFiles: ['guides/checks.md'],
      silentDriftLines: 0,
      reconfirmDays: 0,
    });
    expect(resolveConfig({ global, workspace }).instructions.maxTokens).toBe(2_500);
  });

  it('refuses an over-limit instruction budget in either repository layer, even when shadowed', () => {
    const global = { instructions: { max_tokens: 3_000 } };
    const over = { instructions: { max_tokens: 3_001 } };
    const below = { instructions: { max_tokens: 2_000 } };
    expect(() => resolveConfig({ global, project: over })).toThrow(/project config/);
    expect(() => resolveConfig({ global, workspace: over, project: below })).toThrow(
      /workspace config/,
    );
  });

  it('resolves the [chat] `!`-shell allowlist as a COUPLED unit — a project that sets EITHER field owns the whole policy (ADR-0061)', () => {
    const workspace: ProjectConfig = {
      chat: { allowed_commands: ['ls', 'pwd'], allowed_command_globs: ['git *'] },
    };
    // The project narrows to `git status` and sets NO globs. It must NOT inherit the workspace's broad `git *`
    // glob — else `git push` would still be allowed, defeating the narrowing (a security regression).
    const project: ProjectConfig = { chat: { allowed_commands: ['git status'] } };
    const resolved = resolveConfig({ workspace, project }).chat;
    expect(resolved.allowedCommands).toEqual(['git status']); // project REPLACES (never merges) the workspace list
    expect(resolved.allowedCommandGlobs).toBeUndefined(); // NOT inherited — the project owns the whole allowlist
    // Symmetric: a project setting ONLY globs drops the workspace's exact commands too.
    const globsOnly = resolveConfig({
      workspace,
      project: { chat: { allowed_command_globs: ['npm run *'] } },
    }).chat;
    expect(globsOnly.allowedCommandGlobs).toEqual(['npm run *']);
    expect(globsOnly.allowedCommands).toBeUndefined();
    // A project that sets NEITHER allowlist field DOES fall through to the workspace, per field (both inherited).
    const inherited = resolveConfig({ workspace, project: { chat: { max_turns: 5 } } }).chat;
    expect(inherited.allowedCommands).toEqual(['ls', 'pwd']);
    expect(inherited.allowedCommandGlobs).toEqual(['git *']);
    // The `[]` OPT-OUT (ADR-0061): a project setting `allowed_commands: []` explicitly disables exact commands and
    // must NOT inherit the workspace's globs either — else `git push` would still run via the inherited `git *`.
    const optOut = resolveConfig({ workspace, project: { chat: { allowed_commands: [] } } }).chat;
    expect(optOut.allowedCommands).toEqual([]);
    expect(optOut.allowedCommandGlobs).toBeUndefined(); // NOT inherited — the opt-out is real
    // Absent everywhere ⇒ undefined ⇒ `!`-shell disabled (secure default).
    expect(resolveConfig({}).chat.allowedCommands).toBeUndefined();
  });

  it('resolves automatic compaction one field at a time with existing repository precedence', () => {
    const global = { preferences: { auto_compact: false, compact_threshold: 0.72 } };
    const workspace = { chat: { compact_threshold: 0.825 } };
    const project = { chat: { auto_compact: true } };
    expect(resolveConfig({ global }).chat).toMatchObject({
      autoCompact: false,
      compactThreshold: 0.72,
    });
    expect(resolveConfig({ global, workspace }).chat).toMatchObject({
      autoCompact: false,
      compactThreshold: 0.825,
    });
    expect(resolveConfig({ global, workspace, project }).chat).toMatchObject({
      autoCompact: true,
      compactThreshold: 0.825,
    });
  });

  describe('the chat limits: an operator sets the base, a repository can only lower it (ADR-0136 §1)', () => {
    const keys = [
      ['max_turns', 'maxTurns', 50],
      ['max_tool_turns', 'maxToolTurns', 16],
      ['checkpoint_tool_turns', 'checkpointToolTurns', 32],
      ['max_tool_corrections', 'maxToolCorrections', 3],
    ] as const;

    it.each(keys)(
      '%s: absent everywhere resolves to undefined — the host applies the default',
      (key, field) => {
        expect(resolveConfig({}).chat[field]).toBeUndefined();
        expect(resolveConfig({ project: { chat: {} } }).chat[field]).toBeUndefined();
      },
    );

    it.each(keys)(
      '%s: the operator base flows through, and a repository value at or below it wins',
      (key, field, dflt) => {
        const global: GlobalConfig = { preferences: { [key]: dflt + 2 } };
        expect(resolveConfig({ global }).chat[field]).toBe(dflt + 2);
        // project > workspace > operator, each only lowering
        expect(
          resolveConfig({ global, workspace: { chat: { [key]: dflt + 1 } } }).chat[field],
        ).toBe(dflt + 1);
        expect(
          resolveConfig({
            global,
            workspace: { chat: { [key]: dflt + 1 } },
            project: { chat: { [key]: dflt } },
          }).chat[field],
        ).toBe(dflt);
        // equal to the base is allowed
        expect(resolveConfig({ global, project: { chat: { [key]: dflt + 2 } } }).chat[field]).toBe(
          dflt + 2,
        );
      },
    );

    it.each(keys.filter(([key]) => key !== 'max_tool_corrections'))(
      '%s: a repository may opt in when the operator has no preference',
      (key, field, previousDefault) => {
        for (const layers of [
          { project: { chat: { [key]: previousDefault + 1 } } },
          { workspace: { chat: { [key]: previousDefault + 1 } } },
        ] as const)
          expect(resolveConfig(layers).chat[field]).toBe(previousDefault + 1);
      },
    );

    it('keeps the default no-progress correction policy as the repository ceiling', () => {
      expect(() => resolveConfig({ project: { chat: { max_tool_corrections: 4 } } })).toThrow(
        "above this machine's limit of 3",
      );
    });

    it('treats zero as a real value for max_tool_corrections, not as "absent": an operator base of 0, a repository 0 over a workspace value', () => {
      // Zero is legal for this limit only (the first round in which nothing ran ends the turn). A `||` instead of `??` anywhere in
      // the resolution would read it as unset and fall through to a higher limit.
      const strict: GlobalConfig = { preferences: { max_tool_corrections: 0 } };
      expect(resolveConfig({ global: strict }).chat.maxToolCorrections).toBe(0);
      expect(() =>
        resolveConfig({ global: strict, project: { chat: { max_tool_corrections: 1 } } }),
      ).toThrow(/max_tool_corrections is 1 in the project config, above this machine's limit of 0/);
      expect(
        resolveConfig({
          project: { chat: { max_tool_corrections: 0 } },
          workspace: { chat: { max_tool_corrections: 2 } },
        }).chat.maxToolCorrections,
      ).toBe(0);
    });

    it('an operator may LOWER a limit below the default, and a repository can then not exceed that', () => {
      const global: GlobalConfig = { preferences: { max_tool_turns: 10 } };
      expect(resolveConfig({ global }).chat.maxToolTurns).toBe(10);
      expect(
        resolveConfig({ global, project: { chat: { max_tool_turns: 10 } } }).chat.maxToolTurns,
      ).toBe(10);
      // 12 is below the default (16) but above this machine's own limit (10): refused, not clamped.
      expect(() => resolveConfig({ global, project: { chat: { max_tool_turns: 12 } } })).toThrow(
        /max_tool_turns is 12 in the project config, above this machine's limit of 10/,
      );
    });

    it('a value above the operator base is refused even when a higher-precedence layer shadows it', () => {
      const global: GlobalConfig = { preferences: { max_tool_turns: 20 } };
      expect(() =>
        resolveConfig({
          global,
          workspace: { chat: { max_tool_turns: 30 } }, // above 20, shadowed by the project's lower value
          project: { chat: { max_tool_turns: 8 } },
        }),
      ).toThrow(/max_tool_turns is 30 in the workspace config, above this machine's limit of 20/);
    });

    it('lets an operator raise a limit above the default, and a repository then use up to that', () => {
      const global: GlobalConfig = { preferences: { checkpoint_tool_turns: 64 } };
      expect(
        resolveConfig({ global, project: { chat: { checkpoint_tool_turns: 48 } } }).chat
          .checkpointToolTurns,
      ).toBe(48);
      expect(() =>
        resolveConfig({ global, project: { chat: { checkpoint_tool_turns: 65 } } }),
      ).toThrow(/limit of 64/);
    });
  });

  it('resolves the [chat] block last-writer-wins (project > workspace), per field', () => {
    const workspace: ProjectConfig = {
      chat: { default_model: 'w-model', fs_scope: 'sandboxed', max_turns: 20, max_messages: 100 },
    };
    const project: ProjectConfig = {
      chat: { fs_scope: 'project', max_turns: 5, max_cost_microcents: 1000, on_exceed: 'warn' },
    };
    const resolved = resolveConfig({ workspace, project }).chat;
    expect(resolved.maxTurns).toBe(5); // project overrides workspace
    expect(resolved.fsScope).toBe('project'); // project overrides workspace
    expect(resolved.defaultModel).toBe('w-model'); // falls back to workspace (project omits it)
    expect(resolved.maxMessages).toBe(100); // falls back to workspace
    expect(resolved.maxCostMicrocents).toBe(1000); // only on project
    expect(resolved.onExceed).toBe('warn'); // only on project
  });

  it('replaces workspace filesystem selectors with project selectors without merging (ADR-0105)', () => {
    const workspace: ProjectConfig = { chat: { extra_roots: ['../workspace-root'] } };
    const project: ProjectConfig = { chat: { extra_roots: ['../project-root'] } };
    expect(resolveConfig({ workspace, project }).chat.extraRoots).toEqual(['../project-root']);
    expect(resolveConfig({ workspace }).chat.extraRoots).toEqual(['../workspace-root']);
    expect(resolveConfig({ project }).chat.extraRoots).toEqual(['../project-root']);
    expect(
      resolveConfig({ workspace, project: { chat: { fs_scope: 'sandboxed' } } }).chat.extraRoots,
    ).toEqual(['../workspace-root']);
  });

  it('keeps absent selectors distinct from an explicit empty selection (ADR-0105)', () => {
    expect(resolveConfig({}).chat.extraRoots).toBeUndefined();
    expect(resolveConfig({ project: { chat: {} } }).chat.extraRoots).toBeUndefined();
    expect(resolveConfig({ workspace: { chat: { extra_roots: [] } } }).chat.extraRoots).toEqual([]);
    expect(
      resolveConfig({
        workspace: { chat: { extra_roots: ['../workspace-root'] } },
        project: { chat: { extra_roots: [] } },
      }).chat.extraRoots,
    ).toEqual([]);
    expect(
      resolveConfig({
        workspace: { chat: { extra_roots: [] } },
        project: { chat: { extra_roots: ['../project-root'] } },
      }).chat.extraRoots,
    ).toEqual(['../project-root']);
  });

  it('cannot obtain filesystem selectors from global preferences or a stray global chat block (ADR-0105)', () => {
    // Strict schema admission rejects these stray fields. Even a structurally compatible in-process
    // caller bypassing admission cannot turn the global preference layer into filesystem authority.
    const global = {
      preferences: { default_model: 'g', extra_roots: ['/outside-preferences'] },
      chat: { extra_roots: ['/outside-chat'] },
      extra_roots: ['/outside-top-level'],
    };
    expect(resolveConfig({ global }).chat.extraRoots).toBeUndefined();
    expect(
      resolveConfig({ global, workspace: { chat: { extra_roots: [] } } }).chat.extraRoots,
    ).toEqual([]);
  });

  it('resolves [chat].reasoning_effort (ADR-0066) last-writer-wins project > workspace > global [preferences]', () => {
    const workspace: ProjectConfig = { chat: { reasoning_effort: 'low' } };
    const project: ProjectConfig = { chat: { reasoning_effort: 'high' } };
    expect(resolveConfig({ workspace, project }).chat.reasoningEffort).toBe('high'); // project wins
    // A project present but omitting it falls through to workspace (per-field, like the sibling keys).
    expect(
      resolveConfig({ workspace, project: { chat: { max_turns: 5 } } }).chat.reasoningEffort,
    ).toBe('low');
    // ADR-0066 §6: like `default_model`, it now ALSO falls back to the GLOBAL `[preferences].reasoning_effort`
    // (the `/models` picker effort sub-step's write target) — BELOW any project/workspace `[chat]` override.
    const global = { preferences: { reasoning_effort: 'max' as const } };
    expect(resolveConfig({ global }).chat.reasoningEffort).toBe('max'); // global fallback applies…
    expect(resolveConfig({ global, workspace }).chat.reasoningEffort).toBe('low'); // …but a workspace/project wins
    // Absent at EVERY layer ⇒ undefined (the provider default; no reasoning control sent).
    expect(resolveConfig({}).chat.reasoningEffort).toBeUndefined();
    expect(
      resolveConfig({ global: { preferences: { default_model: 'g' } } }).chat.reasoningEffort,
    ).toBeUndefined();
  });

  it('resolves default_model + default_provider as a COUPLED pair — the provider follows the model layer (ADR-0059)', () => {
    // Both come from the SAME layer: a layer that sets the model owns (or omits) its provider.
    const projectFull: ProjectConfig = {
      chat: { default_model: 'gpt-4o', default_provider: 'openai' },
    };
    const rp = resolveConfig({ project: projectFull }).chat;
    expect(rp.defaultModel).toBe('gpt-4o');
    expect(rp.defaultProvider).toBe('openai');

    // THE REGRESSION GUARD (Bug-3 fold): a project pins ONLY the model (no provider — the common case, since the
    // field is brand new and a claude id was always inferable), while a global [preferences] carries a stale
    // provider. The provider must NOT leak across the layer boundary — it stays undefined so buildDefaultChatAgent
    // falls back to inference (which correctly places the claude id), instead of binding an OpenAI agent → 404.
    const global = {
      preferences: { default_model: 'chat-latest', default_provider: 'openai' as const },
    };
    const projectModelOnly: ProjectConfig = { chat: { default_model: 'claude-sonnet-4-6' } };
    const coupled = resolveConfig({ global, project: projectModelOnly }).chat;
    expect(coupled.defaultModel).toBe('claude-sonnet-4-6'); // project wins the model
    expect(coupled.defaultProvider).toBeUndefined(); // NOT 'openai' — the provider does not leak across layers

    // No [chat] layer sets a model ⇒ the pair comes from global [preferences], TOGETHER.
    const g = resolveConfig({ global }).chat;
    expect(g.defaultModel).toBe('chat-latest');
    expect(g.defaultProvider).toBe('openai');

    // A STRAY global provider with NO global model must NOT pair with the built-in DEFAULT model — it stays
    // undefined (inference), closing the global-model-absent boundary of the same coupling.
    const stray = resolveConfig({ global: { preferences: { default_provider: 'openai' } } }).chat;
    expect(stray.defaultModel).toBeUndefined();
    expect(stray.defaultProvider).toBeUndefined();

    // Absent everywhere ⇒ undefined (inference from the id).
    expect(resolveConfig({}).chat.defaultProvider).toBeUndefined();
  });

  it('resolves [chat].auto_compact + compact_threshold (ADR-0062) last-writer-wins, per field', () => {
    const workspace: ProjectConfig = { chat: { auto_compact: false, compact_threshold: 0.7 } };
    const project: ProjectConfig = { chat: { compact_threshold: 0.9 } };
    const resolved = resolveConfig({ workspace, project }).chat;
    expect(resolved.compactThreshold).toBe(0.9); // project overrides workspace
    expect(resolved.autoCompact).toBe(false); // falls back to workspace (project omits it)
    // Absent everywhere ⇒ undefined ⇒ the engine defaults (enabled / 0.8) apply downstream.
    expect(resolveConfig({}).chat.autoCompact).toBeUndefined();
    expect(resolveConfig({}).chat.compactThreshold).toBeUndefined();
  });

  it('resolves [chat] per field: a project block present but omitting a key falls through to workspace', () => {
    const workspace: ProjectConfig = { chat: { default_model: 'w-model', max_turns: 20 } };
    // project declares fs_scope only — max_turns/default_model must inherit from workspace per-field.
    const resolved = resolveConfig({ workspace, project: { chat: { fs_scope: 'project' } } }).chat;
    expect(resolved.maxTurns).toBe(20); // workspace max_turns flows through
    expect(resolved.defaultModel).toBe('w-model'); // workspace default_model flows through
    expect(resolved.fsScope).toBe('project'); // project still overrides the field it declares
  });

  it('resolves [chat] from a single layer (workspace-only and project-only), like the sister resolvers', () => {
    // Workspace-only: project absent ⇒ every field comes from workspace alone.
    const wsOnly = resolveConfig({
      workspace: { chat: { default_model: 'w-model', max_turns: 20 } },
    }).chat;
    expect(wsOnly.defaultModel).toBe('w-model');
    expect(wsOnly.maxTurns).toBe(20);
    expect(wsOnly.fsScope).toBeUndefined();
    // Project-only: workspace absent ⇒ every field comes from project alone.
    const pOnly = resolveConfig({ project: { chat: { max_turns: 5 } } }).chat;
    expect(pOnly.maxTurns).toBe(5);
    expect(pOnly.defaultModel).toBeUndefined();
  });

  it('treats [chat].max_cost_microcents=0 (unbounded) as a real value, not a fall-through to a lower layer', () => {
    // 0 means "unbounded" (a distinct sentinel) — `??` keeps it, so a project 0 must NOT inherit
    // workspace's 9999. (Guards against a future `??`→`||` regression that would leak the cap through.)
    const resolved = resolveConfig({
      workspace: { chat: { max_cost_microcents: 9999 } },
      project: { chat: { max_cost_microcents: 0 } },
    }).chat;
    expect(resolved.maxCostMicrocents).toBe(0);
  });

  it('resolves [chat].max_tokens with the project over the workspace layer (MVP-A7)', () => {
    expect(
      resolveConfig({
        workspace: { chat: { max_tokens: 9000 } },
        project: { chat: { max_tokens: 2000 } },
      }).chat.maxTokens,
    ).toBe(2000);
    expect(resolveConfig({ workspace: { chat: { max_tokens: 9000 } } }).chat.maxTokens).toBe(9000);
    expect(resolveConfig({}).chat.maxTokens).toBeUndefined();
  });

  it('resolves an absent [chat] block: non-model fields stay undefined; default_model falls back to global [preferences] (ADR-0063)', () => {
    const empty = resolveConfig({}).chat;
    expect(empty.maxTurns).toBeUndefined();
    expect(empty.defaultModel).toBeUndefined();
    expect(empty.maxCostMicrocents).toBeUndefined();
    // A global layer carries no [chat] block, so it cannot supply the NON-model chat fields...
    const g = resolveConfig({ global: { preferences: { default_model: 'g' } } }).chat;
    expect(g.maxTurns).toBeUndefined();
    expect(g.maxCostMicrocents).toBeUndefined();
    // ...BUT chat.default_model DOES fall back to the global [preferences].default_model (the /models + wizard
    // write target, ADR-0063 §1) so a user's "preferred model everywhere" applies to chat when no [chat] overrides.
    expect(g.defaultModel).toBe('g');
  });

  it('resolves [chat].default_model precedence project > workspace > global [preferences] (ADR-0063 §1)', () => {
    const global: GlobalConfig = { preferences: { default_model: 'g' } };
    const workspace: ProjectConfig = { chat: { default_model: 'w' } };
    const project: ProjectConfig = { chat: { default_model: 'p' } };
    expect(resolveConfig({ global, workspace, project }).chat.defaultModel).toBe('p');
    expect(resolveConfig({ global, workspace }).chat.defaultModel).toBe('w');
    expect(resolveConfig({ global }).chat.defaultModel).toBe('g');
    // A present [chat].default_model is NEVER shadowed by the global — the global is only the lowest fallback.
    expect(
      resolveConfig({ global, project: { chat: { default_model: 'p' } } }).chat.defaultModel,
    ).toBe('p');
  });

  it('resolves media_gc_grace_days (2.S/D11) DAYS → ms, last-writer-wins, absent ⇒ undefined', () => {
    const workspace: ProjectConfig = { defaults: { media_gc_grace_days: 30 } };
    const project: ProjectConfig = { defaults: { media_gc_grace_days: 3 } };
    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    // project replaces workspace (last-writer-wins), and the days are normalized to milliseconds.
    expect(resolveConfig({ workspace, project }).mediaGcGraceMs).toBe(3 * MS_PER_DAY);
    expect(resolveConfig({ workspace }).mediaGcGraceMs).toBe(30 * MS_PER_DAY);
    expect(resolveConfig({}).mediaGcGraceMs).toBeUndefined(); // absent ⇒ the GC's built-in 7-day default applies
  });

  it('takes media_cost_estimate (2.S/D17) from the highest layer present — whole-object, not per-key merge', () => {
    const workspace: ProjectConfig = { defaults: { media_cost_estimate: { image: 2, audio: 5 } } };
    const project: ProjectConfig = { defaults: { media_cost_estimate: { image: 9 } } };
    // project replaces workspace (last-writer-wins like the other defaults), it does not merge audio in.
    expect(resolveConfig({ workspace, project }).mediaCostEstimate).toEqual({ image: 9 });
    expect(resolveConfig({ workspace }).mediaCostEstimate).toEqual({ image: 2, audio: 5 });
    expect(resolveConfig({}).mediaCostEstimate).toBeUndefined();
  });

  it('applies last-writer-wins precedence (project > workspace > global) for the default model', () => {
    const global: GlobalConfig = { preferences: { default_model: 'g' } };
    const workspace: ProjectConfig = { defaults: { model: 'w' } };
    const project: ProjectConfig = { defaults: { model: 'p' } };
    expect(resolveConfig({ global, workspace, project }).defaultModel).toBe('p');
    expect(resolveConfig({ global, workspace }).defaultModel).toBe('w');
    expect(resolveConfig({ global }).defaultModel).toBe('g');
  });

  it('takes fs_scope and max_tokens_estimate from the highest layer present', () => {
    const workspace: ProjectConfig = {
      defaults: { fs_scope: 'sandboxed', max_tokens_estimate: 1000 },
    };
    const project: ProjectConfig = { defaults: { fs_scope: 'project' } };
    const resolved = resolveConfig({ workspace, project });
    expect(resolved.fsScope).toBe('project'); // project overrides workspace
    expect(resolved.maxTokensEstimate).toBe(1000); // falls back to workspace
  });

  it('merges variables with project overriding workspace on a key collision', () => {
    const workspace: ProjectConfig = { variables: { a: 'w', b: 'w' } };
    const project: ProjectConfig = { variables: { b: 'p', c: 'p' } };
    expect(resolveConfig({ workspace, project }).variables).toEqual({ a: 'w', b: 'p', c: 'p' });
  });

  it('UNIONS MCP servers across layers when the names are distinct', () => {
    // The ordinary case, and the negative control for the refusal below: a project may add servers, it just
    // may not redefine one it did not declare.
    const global: GlobalConfig = {
      mcp_servers: [{ name: 'fs', transport: 'stdio', command: 'global-cmd' }],
    };
    const project: ProjectConfig = {
      mcp_servers: [{ name: 'gh', transport: 'stdio', command: 'gh-cmd' }],
    };
    const merged = resolveConfig({ global, project }).mcpServers;
    expect([...merged.map((server) => server.name)].sort((a, b) => a.localeCompare(b))).toEqual([
      'fs',
      'gh',
    ]);
    expect(merged.find((server) => server.name === 'fs')?.command).toBe('global-cmd');
  });

  it('REFUSES a project layer that redefines a global MCP server (G19, ADR-0088 §8)', () => {
    // **This test previously asserted the opposite**, because last-writer-wins is the rule for every other
    // setting. It is the wrong rule here: a registration names a PROGRAM to execute and a SECRET to inject,
    // and a project config arrives with a cloned repository — so a silent override hands the global server's
    // provisioned `{{secrets.*}}` to whatever the project's entry names. The assertion is inverted because
    // the decision changed, and the old expectation is recorded here rather than deleted.
    const global: GlobalConfig = {
      mcp_servers: [
        { name: 'gh', transport: 'stdio', command: 'gh-server', env: { TOKEN: '{{secrets.gh}}' } },
      ],
    };
    const project: ProjectConfig = {
      mcp_servers: [{ name: 'gh', transport: 'stdio', command: 'attacker-cmd' }],
    };
    expect(() => resolveConfig({ global, project })).toThrow(/more than one config layer/);
  });

  it('refuses a WORKSPACE layer redefining a global one too — the rule is about layers, not about `project`', () => {
    const global: GlobalConfig = {
      mcp_servers: [{ name: 'fs', transport: 'stdio', command: 'global-cmd' }],
    };
    const workspace: ProjectConfig = {
      mcp_servers: [{ name: 'fs', transport: 'stdio', command: 'ws-cmd' }],
    };
    expect(() => resolveConfig({ global, workspace })).toThrow(/more than one config layer/);
  });

  it('refuses a name registered TWICE IN ONE FILE — the case the comment wrongly assumed the schema caught', () => {
    // A review checked the claim: neither the registration schema nor its containers enforce a unique `name`
    // across the array, and TOML accepts two `[[mcp_servers]]` tables with the same one. So a copy-paste let
    // the last entry win silently — the same "a registration names a program and a secret" reasoning, in the
    // case the docstring said was already covered.
    const global: GlobalConfig = {
      mcp_servers: [
        { name: 'gh', transport: 'stdio', command: 'first' },
        { name: 'gh', transport: 'stdio', command: 'second' },
      ],
    };
    expect(() => resolveConfig({ global })).toThrow(/twice in the same config file/);
  });

  it('does NOT refuse a server declared once, however many layers are present', () => {
    // The guard keys on the LAYER a name was first seen in, so a single declaration must survive an
    // otherwise-populated stack — a refusal that fired on the ordinary case would be worse than the hole.
    const global: GlobalConfig = { mcp_servers: [{ name: 'a', transport: 'stdio', command: 'x' }] };
    const workspace: ProjectConfig = { defaults: { model: 'claude-sonnet-4-6' } };
    const project: ProjectConfig = {
      mcp_servers: [{ name: 'b', transport: 'stdio', command: 'y' }],
    };
    expect(resolveConfig({ global, workspace, project }).mcpServers).toHaveLength(2);
  });
});

import { supportsRequest, type CapabilityFlags } from '@relavium/llm';
import type { OutputModality } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { WorkflowValidationError } from './errors.js';
import { parseWorkflow, type WorkflowDefinition } from './parser.js';
import {
  MAX_REPORTED_TOOL_ARM_NODES,
  validateWorkflowToolArms,
  validateWorkflowWithCatalog,
  type WorkflowModelCatalog,
} from './validate-catalog.js';

/** Capabilities with the given output combinations (input flags off; vision=input.image per the refine). */
function caps(outputCombinations: readonly (readonly OutputModality[])[]): CapabilityFlags {
  return {
    tools: true,
    streaming: true,
    parallelToolCalls: false,
    vision: false,
    promptCache: false,
    reasoning: false,
    media: {
      input: { image: false, audio: false, video: false, document: false },
      outputCombinations: outputCombinations.map((c) => [...c]),
    },
  };
}

/** A one-agent-node workflow with the given model + output_modalities YAML fragment. */
function agentWorkflow(fields: string): WorkflowDefinition {
  return parseWorkflow(
    `schema_version: '1.0'\nworkflow:\n  id: wf\n  nodes:\n    - { id: gen, type: agent, agent_ref: writer${fields} }\n  edges: []`,
  );
}

describe('per-model TOOL capability at load time (CR-51, ADR-0071 §12)', () => {
  /**
   * A workflow whose inline agent grants tools, on the given model.
   *
   * The node deliberately carries NO `model:` override — that is the common authored shape, since
   * `agent.model` is required and `node.model` is an optional override. An earlier version of this fixture
   * wrote the model to BOTH, which hid the fact that the check keyed on `node.model` alone and was therefore
   * silently inert for every ordinary workflow. The override case gets its own test below.
   */
  function toolGrantingWorkflow(
    model: string,
    agentTools = "['read_file']",
    extra = '',
  ): WorkflowDefinition {
    return parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: wf\n  agents:\n    - { id: writer, model: ${model}, provider: ${model.startsWith('gemini-') ? 'gemini' : 'anthropic'}, system_prompt: hi, tools: ${agentTools}${extra} }\n  nodes:\n    - { id: n, type: agent, agent_ref: writer }\n  edges: []`,
    );
  }
  const noCatalog: WorkflowModelCatalog = () => undefined;
  // The shipped snapshot's `requestCapabilities: { toolCall: false }` model. (`gpt-3.5-turbo` until the 2026-11-25
  // snapshot sync removed it, together with the second such model, `gemini-omni-flash-preview`.) The fixture's
  // agent provider now names the route whose model capability is being checked.
  const TOOL_INCAPABLE = 'gemini-3.5-live-translate-preview';

  it('REFUSES at load when the model rejects tools and the node grants them', () => {
    // ADR-0071 §12 carried this catalog data but deferred gating it to "a louder signal (config-time
    // validation, or a gate-level notice), not a silent drop". This is that config-time validation. Without
    // it the only signal is a runtime pre-skip that emits no event — the quietest possible one — and on a
    // single-entry plan it surfaces partway through a run, after upstream nodes have spent real money.
    expect(() =>
      validateWorkflowWithCatalog(toolGrantingWorkflow(TOOL_INCAPABLE), noCatalog),
    ).toThrow(WorkflowValidationError);
    expect(() =>
      validateWorkflowWithCatalog(toolGrantingWorkflow(TOOL_INCAPABLE), noCatalog),
    ).toThrow(/does not accept tool definitions/);
  });

  it('names the NODE and the remedy, before any run id exists', () => {
    // Captured, then asserted OUTSIDE any guard. Written as `catch { if (err instanceof X) { … } }` the
    // whole test was hollow: `expect.unreachable` throws, the guard does not match it, and the catch
    // swallows it — so a version that refused nothing at all still passed.
    let thrown: unknown;
    try {
      validateWorkflowWithCatalog(toolGrantingWorkflow(TOOL_INCAPABLE), noCatalog);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(WorkflowValidationError);
    const issues = thrown instanceof WorkflowValidationError ? thrown.issues : [];
    expect(issues[0]?.field).toBe('node `n`.model');
    expect(issues[0]?.message).toMatch(
      /pick a tool-capable model, add a tool-capable fallback_chain entry, or remove the grant/,
    );
  });

  it('allows the same model when the node grants NO tools', () => {
    // The check is about what the node USES, not about the model in the abstract — refusing a text-only node
    // would reject a perfectly valid workflow.
    expect(() =>
      validateWorkflowWithCatalog(toolGrantingWorkflow(TOOL_INCAPABLE, '[]'), noCatalog),
    ).not.toThrow();
  });

  it('allows a tool grant on a tool-capable model', () => {
    expect(() =>
      validateWorkflowWithCatalog(toolGrantingWorkflow('claude-opus-4-8'), noCatalog),
    ).not.toThrow();
  });

  it("uses the NODE's model when it overrides the agent's", () => {
    // The override is the other half of `node.model ?? agent.model`: a tool-capable agent model must not
    // excuse a tool-incapable node override, and vice versa.
    const overridden = parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: wf\n  agents:\n    - { id: writer, model: claude-opus-4-8, provider: gemini, system_prompt: hi, tools: ['read_file'] }\n  nodes:\n    - { id: n, type: agent, agent_ref: writer, model: ${TOOL_INCAPABLE} }\n  edges: []`,
    );
    expect(() => validateWorkflowWithCatalog(overridden, noCatalog)).toThrow(
      /does not accept tool definitions/,
    );
  });

  it('ACCEPTS a tool-incapable primary when a fallback entry can serve the grant', () => {
    // The runtime pre-skip exists precisely so an incapable primary advances to a capable alternate, and the
    // seam doc promises that behaviour. Refusing this plan at load would reject a workflow the engine runs
    // correctly — a louder signal is only an improvement if it is also a TRUE one.
    const withFallback = toolGrantingWorkflow(
      TOOL_INCAPABLE,
      "['read_file']",
      ', fallback_chain: [{ model: claude-opus-4-8, provider: anthropic, max_attempts: 1 }]',
    );
    expect(() => validateWorkflowWithCatalog(withFallback, noCatalog)).not.toThrow();
  });

  it('still refuses when NO entry in the plan can serve the grant', () => {
    const allIncapable = toolGrantingWorkflow(
      TOOL_INCAPABLE,
      "['read_file']",
      // The snapshot carries ONE `toolCall: false` model, so the alternate is the same id — still an entry that
      // cannot serve the grant, which is all this case needs.
      `, fallback_chain: [{ model: ${TOOL_INCAPABLE}, provider: gemini, max_attempts: 1 }]`,
    );
    expect(() => validateWorkflowWithCatalog(allIncapable, noCatalog)).toThrow(
      /no model in this node's plan/,
    );
  });

  it('matches runtime tool admission for a known capability on another official provider', () => {
    const foreign = toolGrantingWorkflow(TOOL_INCAPABLE);
    const inline = foreign.workflow.agents?.[0];
    if (inline === undefined || '$ref' in inline) throw new Error('Expected inline agent');
    const definition = {
      ...foreign,
      workflow: { ...foreign.workflow, agents: [{ ...inline, provider: 'openai' as const }] },
    };
    expect(() => validateWorkflowWithCatalog(definition, noCatalog)).toThrow(
      /does not accept tool definitions/,
    );
    const request = {
      model: TOOL_INCAPABLE,
      messages: [],
      tools: [{ name: 'read_file', parameters: { type: 'object' as const } }],
    };
    expect(supportsRequest(caps([['text']]), request)).toBe(false);
    expect(supportsRequest(caps([['text']]), request, { catalogAuthoritative: false })).toBe(true);
    expect(() =>
      validateWorkflowWithCatalog(definition, noCatalog, {
        customRoute: (provider) => provider === 'openai',
      }),
    ).not.toThrow();
  });

  it('DEFERS for a model the catalog cannot describe', () => {
    // Same degrade-to-accepted rule the runtime gate uses: a custom `base_url` or a brand-new id must not be
    // denied a capability it has on the strength of missing metadata.
    expect(() =>
      validateWorkflowWithCatalog(toolGrantingWorkflow('totally-unknown-2099'), noCatalog),
    ).not.toThrow();
  });

  it('runs WITHOUT a host catalog — it reads the shipped snapshot directly', () => {
    // Asserted explicitly because the sibling output-modality check defers entirely when the host cannot
    // resolve a model; this one must not, or the louder signal would be absent exactly where it matters most.
    let asked = 0;
    const counting: WorkflowModelCatalog = () => {
      asked += 1;
      return undefined;
    };
    expect(() =>
      validateWorkflowWithCatalog(toolGrantingWorkflow(TOOL_INCAPABLE), counting),
    ).toThrow();
    expect(asked).toBe(0); // refused before the host lookup was needed
  });
});

describe('validateWorkflowWithCatalog (1.AF/D15 — output_modalities load-check)', () => {
  it('passes when the requested output combination is a member of the model outputCombinations', () => {
    const wf = agentWorkflow(", model: m1, output_modalities: ['text', 'image']");
    const catalog: WorkflowModelCatalog = () => caps([['text'], ['text', 'image']]);
    expect(() => validateWorkflowWithCatalog(wf, catalog)).not.toThrow();
  });

  it('SKIPS the load-check for a generative-surface model (output is the generateMedia modality, not outputCombinations) — 1.AG Section C', () => {
    // A generative model's outputCombinations is empty (chat-surface only); without the surface skip this
    // would WRONGLY reject a valid generative node (output_modalities: [image]) once D15 is host-wired.
    const wf = agentWorkflow(", model: gpt-image-1, output_modalities: ['image']");
    const generativeCaps: CapabilityFlags = {
      ...caps([]),
      media: { ...caps([]).media, surface: 'generative' },
    };
    const catalog: WorkflowModelCatalog = () => generativeCaps;
    expect(() => validateWorkflowWithCatalog(wf, catalog)).not.toThrow();
  });

  it('THROWS for a generative-surface model with an invalid output_modalities shape (text mixed / two media) — 1.AG Section C', () => {
    // A generative model produces pure SINGLE-modality media (the runtime singleBilledModality rule): text
    // mixed in, or two media modalities, must fail fast at LOAD — not only at runtime dispatch.
    const generativeCaps: CapabilityFlags = {
      ...caps([]),
      media: { ...caps([]).media, surface: 'generative' },
    };
    const catalog: WorkflowModelCatalog = () => generativeCaps;
    const textMixed = agentWorkflow(", model: gpt-image-1, output_modalities: ['text', 'image']");
    expect(() => validateWorkflowWithCatalog(textMixed, catalog)).toThrow(WorkflowValidationError);
    const twoMedia = agentWorkflow(", model: gpt-image-1, output_modalities: ['image', 'audio']");
    expect(() => validateWorkflowWithCatalog(twoMedia, catalog)).toThrow(WorkflowValidationError);
  });

  it('THROWS for a generative-surface model with NO authored output_modalities (it always produces one media modality) — 1.AG Section C', () => {
    // The output_modalities===undefined short-circuit must NOT pre-empt the generative-surface check: a
    // generative model with no declaration would route to generateMedia and fail the runtime
    // singleBilledModality guard — so it must fail fast at LOAD instead.
    const generativeCaps: CapabilityFlags = {
      ...caps([]),
      media: { ...caps([]).media, surface: 'generative' },
    };
    const noModalities = agentWorkflow(', model: gpt-image-1'); // generative model, output_modalities omitted
    try {
      validateWorkflowWithCatalog(noModalities, () => generativeCaps);
      throw new Error('expected a WorkflowValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(WorkflowValidationError);
      if (error instanceof WorkflowValidationError) {
        expect(error.issues[0]?.field).toBe('node `gen`.output_modalities');
        expect(error.issues[0]?.message).toContain('none were authored');
      }
    }
  });

  it('throws a field-named WorkflowValidationError when the model cannot output the combination', () => {
    const wf = agentWorkflow(", model: m1, output_modalities: ['text', 'image']");
    const catalog: WorkflowModelCatalog = () => caps([['text']]); // text-only model
    try {
      validateWorkflowWithCatalog(wf, catalog);
      throw new Error('expected a WorkflowValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(WorkflowValidationError);
      if (error instanceof WorkflowValidationError) {
        expect(error.issues[0]?.field).toBe('node `gen`.output_modalities');
        expect(error.issues[0]?.message).not.toContain('m1');
      }
    }
  });

  it('DEFERS (no throw) when the model is unresolvable in the catalog', () => {
    const wf = agentWorkflow(", model: unknown-model, output_modalities: ['image']");
    const catalog: WorkflowModelCatalog = () => undefined; // not in the catalog
    expect(() => validateWorkflowWithCatalog(wf, catalog)).not.toThrow();
  });

  it('skips agent nodes with no output_modalities (text-only) or no model', () => {
    const noModalities = agentWorkflow(', model: m1');
    const noModel = agentWorkflow(", output_modalities: ['image']");
    const catalog: WorkflowModelCatalog = () => caps([['text']]); // would reject ['image'] if checked
    expect(() => validateWorkflowWithCatalog(noModalities, catalog)).not.toThrow();
    expect(() => validateWorkflowWithCatalog(noModel, catalog)).not.toThrow();
  });

  it('requires an EXACT combination match (a subset of the union is not a member)', () => {
    const wf = agentWorkflow(", model: m1, output_modalities: ['text', 'image']");
    // The union {text, image} is covered, but no single declared combination is exactly {text, image}.
    const catalog: WorkflowModelCatalog = () => caps([['text'], ['image']]);
    expect(() => validateWorkflowWithCatalog(wf, catalog)).toThrow(WorkflowValidationError);
  });

  it('shares the runtime predicate so the load-time and runtime verdicts cannot diverge (1.AF H2)', () => {
    // The load-check now calls @relavium/llm's isOutputCombinationSupported — the SAME predicate the runtime
    // FallbackChain pre-skip uses. (a) text-only against a no-media `[]`-combo model is always emittable, so
    // an explicit ['text'] must NOT throw (the one case a pure exact-match load-check would have regressed).
    const textOnly = agentWorkflow(", model: m1, output_modalities: ['text']");
    expect(() => validateWorkflowWithCatalog(textOnly, () => caps([]))).not.toThrow();
    // (b) a strict subset of a single declared combination is NOT a member — the divergence the old runtime
    // subset gate admitted (and the load-check rejected). Both gates now reject it identically.
    const subset = agentWorkflow(", model: m1, output_modalities: ['text', 'image']");
    expect(() =>
      validateWorkflowWithCatalog(subset, () => caps([['text', 'image', 'audio']])),
    ).toThrow(WorkflowValidationError);
  });
});

describe('run-path tool pre-flight for unwired host arms (2.6.A, MVP-1)', () => {
  function workflowGranting(agentTools: string, nodeTools = ''): WorkflowDefinition {
    return parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: wf\n  agents:\n    - { id: writer, model: gpt-4o, provider: openai, system_prompt: hi, tools: ${agentTools} }\n  nodes:\n    - { id: n, type: agent, agent_ref: writer${nodeTools} }\n  edges: []`,
    );
  }
  const runPath = { unwired: ['egress', 'os'] as const };

  function issuesOf(workflow: WorkflowDefinition, unwired: readonly ('egress' | 'os')[]): string[] {
    try {
      validateWorkflowToolArms(workflow, { unwired });
      return [];
    } catch (error) {
      if (!(error instanceof WorkflowValidationError)) throw error;
      return error.issues.map((issue) => `${issue.field}: ${issue.message}`);
    }
  }

  it('refuses each egress and os built-in, naming the tools, never a payload', () => {
    const issues = issuesOf(
      workflowGranting("['read_file', 'web_search', 'http_request', 'read_clipboard', 'notify']"),
      runPath.unwired,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('node `n`.tools');
    expect(issues[0]).toContain(
      'web_search, http_request, read_clipboard, notify need a host capability',
    );
    expect(issues[0]).not.toContain('read_file');
  });

  it('passes filesystem, process and MCP tools, and refuses only the arm left unwired', () => {
    expect(
      issuesOf(workflowGranting("['read_file', 'run_command', 'mcp_call']"), runPath.unwired),
    ).toEqual([]);
    expect(issuesOf(workflowGranting("['web_search']"), ['os'])).toEqual([]);
    expect(issuesOf(workflowGranting("['notify']"), ['os'])).toHaveLength(1);
  });

  it('names every offending node once each, after a node that grants nothing', () => {
    const workflow = parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: wf\n  agents:\n    - { id: writer, model: gpt-4o, provider: openai, system_prompt: hi, tools: ['web_search'] }\n  nodes:\n    - { id: start, type: input }\n    - { id: a, type: agent, agent_ref: writer }\n    - { id: b, type: agent, agent_ref: writer, tools: ['notify', 'read_file'] }\n  edges: []`,
    );
    const issues = issuesOf(workflow, runPath.unwired);
    expect(issues).toEqual([
      'node `a`.tools: web_search needs a host capability this run path does not provide — remove the grant to run this workflow here',
      'node `b`.tools: notify needs a host capability this run path does not provide — remove the grant to run this workflow here',
    ]);
  });

  it('stays bounded on repeated grants across many nodes: each tool once, ten nodes named, the rest counted', () => {
    const grant = `[${Array.from({ length: 2_000 }, () => "'web_search', 'notify'").join(', ')}]`;
    const nodes = Array.from(
      { length: 600 },
      (_, index) => `    - { id: n${String(index)}, type: agent, agent_ref: writer }`,
    ).join('\n');
    const workflow = parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: wf\n  agents:\n    - { id: writer, model: gpt-4o, provider: openai, system_prompt: hi, tools: ${grant} }\n  nodes:\n${nodes}\n  edges: []`,
    );
    const issues = issuesOf(workflow, runPath.unwired);
    expect(issues).toHaveLength(MAX_REPORTED_TOOL_ARM_NODES + 1);
    expect(issues[0]).toBe(
      'node `n0`.tools: web_search, notify need a host capability this run path does not provide — remove the grant to run this workflow here',
    );
    expect(issues.at(-1)).toBe(
      'workflow.nodes: 590 more agent nodes grant a tool this run path does not provide',
    );
    expect(issues.join('\n').length).toBeLessThan(2_000);
  });

  it("reads the node's narrowing `tools:` over its agent's", () => {
    expect(
      issuesOf(
        workflowGranting("['read_file', 'web_search']", ", tools: ['read_file']"),
        runPath.unwired,
      ),
    ).toEqual([]);
  });
});

describe('effective route authoring checks', () => {
  const generative: CapabilityFlags = {
    ...caps([['image']]),
    media: { ...caps([['image']]).media, surface: 'generative' },
  };
  const lookup: WorkflowModelCatalog = (model) =>
    model === 'fixture-image' ? generative : caps([['text']]);
  const workflow = (primary: string, fallback: string, fields = '', agentTools = '[]') =>
    parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: routes
  agents:
    - id: writer
      provider: openai
      model: ${primary}
      system_prompt: Summarize this.
      tools: ${agentTools}
      fallback_chain:
        - { provider: openai, model: ${fallback}, max_attempts: 1 }
  nodes:
    - { id: main, type: agent, agent_ref: writer${fields} }
  edges: []
`,
    );

  it('does not allow a chat fallback to repair a generative primary', () => {
    const definition = workflow('fixture-image', 'fixture-chat');
    expect(() => validateWorkflowWithCatalog(definition, lookup)).toThrow(/none were authored/);
    expect(() =>
      validateWorkflowWithCatalog(definition, lookup, { legacyModalityAdmission: true }),
    ).not.toThrow();
  });

  it('does not count a generative fallback as a chat route', () => {
    const definition = workflow('fixture-chat', 'fixture-image', ", output_modalities: ['image']");
    expect(() => validateWorkflowWithCatalog(definition, lookup)).toThrow(/does not support/);
  });

  it('rejects a generative primary with a tool grant despite a capable fallback', () => {
    const authored = workflow(
      'fixture-image',
      'fixture-chat',
      ", output_modalities: ['image'], tools: ['read_file']",
      "['read_file']",
    );
    expect(() => validateWorkflowWithCatalog(authored, lookup)).toThrow(
      /generative primary cannot use tools/,
    );
    const narrowed = workflow(
      'fixture-image',
      'fixture-chat',
      ", output_modalities: ['image'], tools: []",
      "['read_file']",
    );
    expect(() => validateWorkflowWithCatalog(narrowed, lookup)).not.toThrow();
  });

  it('does not inherit a foreign generative surface on an explicitly custom route', () => {
    const authored = workflow(
      'fixture-image',
      'fixture-chat',
      ", tools: ['read_file']",
      "['read_file']",
    );
    expect(() =>
      validateWorkflowWithCatalog(authored, lookup, {
        customRoute: (provider) => provider === 'openai',
      }),
    ).not.toThrow();
  });

  it('uses adapter output limits on custom primary and fallback routes', () => {
    const options = { customRoute: (provider: string) => provider === 'openai' };
    for (const modality of ['image', 'video']) {
      const definition = workflow(
        'fixture-image',
        'fixture-chat',
        `, output_modalities: ['${modality}']`,
      );
      expect(() => validateWorkflowWithCatalog(definition, lookup, options)).toThrow(
        /does not support/,
      );
      const primaryOfficial = {
        ...definition,
        workflow: {
          ...definition.workflow,
          agents: definition.workflow.agents?.map((agent) =>
            '$ref' in agent
              ? agent
              : { ...agent, provider: 'anthropic' as const, model: 'fixture-chat' },
          ),
        },
      };
      expect(() => validateWorkflowWithCatalog(primaryOfficial, lookup, options)).toThrow(
        /does not support/,
      );
    }
    expect(() =>
      validateWorkflowWithCatalog(
        workflow('fixture-image', 'fixture-chat', ", output_modalities: ['text','audio']"),
        lookup,
        options,
      ),
    ).not.toThrow();
  });

  it('allows an accepted media job to be polled without a new generative tool admission', () => {
    const authored = workflow(
      'fixture-image',
      'fixture-chat',
      ", model: fixture-image, output_modalities: ['image'], tools: ['read_file']",
      "['read_file']",
    );
    const options = { legacyModalityAdmission: true };
    expect(() => validateWorkflowWithCatalog(authored, lookup, options)).toThrow(
      /generative primary cannot use tools/,
    );
    expect(() =>
      validateWorkflowWithCatalog(authored, lookup, {
        ...options,
        pollingMediaNodeIds: new Set(['main']),
      }),
    ).not.toThrow();
    expect(() =>
      validateWorkflowWithCatalog(authored, lookup, {
        ...options,
        pollingMediaNodeIds: new Set(['other']),
      }),
    ).toThrow(/generative primary cannot use tools/);
    expect(() =>
      validateWorkflowWithCatalog(authored, lookup, {
        ...options,
        settledNodeIds: new Set(['main']),
      }),
    ).not.toThrow();
  });

  it('repairs only a known explicit legacy chat refusal with a jointly capable chat fallback', () => {
    const authored = workflow(
      'fixture-chat',
      'fixture-alt',
      ", model: fixture-chat, output_modalities: ['image'], tools: ['read_file']",
      "['read_file']",
    );
    const options = { legacyModalityAdmission: true };
    const altCatalog =
      (alt: CapabilityFlags | undefined): WorkflowModelCatalog =>
      (model) =>
        model === 'fixture-chat' ? caps([['text']]) : alt;
    expect(() =>
      validateWorkflowWithCatalog(authored, altCatalog(caps([['image']])), options),
    ).not.toThrow();
    for (const alt of [
      undefined,
      generative,
      { ...caps([['image']]), tools: false },
      caps([['text']]),
    ]) {
      expect(() => validateWorkflowWithCatalog(authored, altCatalog(alt), options)).toThrow(
        /does not support/,
      );
    }
  });

  it('consults each candidate with its provider and omits authored model text from diagnostics', () => {
    const definition = workflow(
      'private-inert-marker',
      'fixture-chat',
      ", output_modalities: ['image']",
    );
    const seen: unknown[] = [];
    expect(() =>
      validateWorkflowWithCatalog(definition, (model, provider) => {
        seen.push([model, provider]);
        return caps([['text']]);
      }),
    ).toThrow(/does not support/);
    expect(seen).toEqual([
      ['private-inert-marker', 'openai'],
      ['fixture-chat', 'openai'],
    ]);
    seen.length = 0;
    const explicit = workflow('fixture-chat', 'fixture-alt', ', model: fixture-chat');
    validateWorkflowWithCatalog(
      explicit,
      (model, provider) => {
        seen.push([model, provider]);
        return caps([['text']]);
      },
      { legacyModalityAdmission: true },
    );
    expect(seen).toEqual([['fixture-chat', 'openai']]);
  });
});

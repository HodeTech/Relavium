/**
 * Session **export-to-workflow** (1.Z) — the inverse of the parser (1.L is parse-only). Two pure functions:
 *
 * - {@link serializeWorkflow} emits a {@link WorkflowDefinition} as **deterministic** YAML
 *   (map keys sorted alphabetically, array order preserved). Currently admitted definitions round-trip;
 *   frozen historical agents may require deliberate author repair before current parsing.
 * - {@link sessionToWorkflow} maps a persisted session (`AgentSessionRecord` + its ordered
 *   `SessionMessage[]`, 1.X) into a **linear-chain scaffold** `WorkflowDefinition`
 *   ([ADR-0026](../../../../docs/decisions/0026-session-export-to-workflow.md); the mapping contract lives
 *   in [agent-session-spec.md](../../../../docs/reference/contracts/agent-session-spec.md) §"Export to
 *   workflow" §"Precise mapping"): one `agent` node per assistant turn, `input → turn-1 → … → output`
 *   edges, the bound agent inline, and the **full transcript** under `metadata.relaviumExport` (its record rows and question
 *   records excepted: they stay in `history.db`).
 *
 * Both are deterministic (no wall-clock / randomness) and platform-free — the host (CLI `relavium
 * chat-export`, the desktop "Export to Canvas") loads the session via the `@relavium/db` `SessionStore`
 * and writes the file; this module never touches the DB or the filesystem. Structural tool values and
 * reasoning signatures are excluded by `SessionContentPart`. User-authored text can still be sensitive.
 */

import { exportOrigins } from './session-origin.js';
import { isPrivateContextTool } from '../skills/tools.js';

import {
  SCHEMA_VERSION,
  type AgentSessionRecord,
  type SessionContentPart,
  type SessionMessage,
} from '@relavium/shared';
import { stringify as stringifyYaml } from 'yaml';

import { materializeSessionPrompt } from '../engine/session-context.js';
import { completedSessionTurns } from '../engine/session-resume.js';

import type { AgentDefinition } from '../agent-parser.js';
import type { WorkflowDefinition } from '../parser.js';

type WorkflowSpec = WorkflowDefinition['workflow'];
type WorkflowNode = WorkflowSpec['nodes'][number];
type WorkflowEdge = WorkflowSpec['edges'][number];
type AgentNode = Extract<WorkflowNode, { type: 'agent' }>;

/**
 * Emit a {@link WorkflowDefinition} as YAML. Map keys are sorted alphabetically and array element order is
 * preserved. For a currently admitted definition, `parse(serialize(def))` followed by another serialize
 * is byte-stable; a frozen historical snapshot may require deliberate author repair before parsing. Faithful: it serializes exactly what it is given. Durable session types exclude structural
 * tool values/signatures (see {@link sessionToWorkflow}); authored text/config may still be sensitive.
 */
export function serializeWorkflow(workflow: WorkflowDefinition): string {
  return stringifyYaml(workflow, { sortMapEntries: true });
}

/**
 * Emit an {@link AgentDefinition} as deterministic YAML (map keys sorted alphabetically, array order preserved),
 * so currently admitted agents have byte-stable `parse(serialize(agent))` — the `.agent.yaml` counterpart of {@link serializeWorkflow}.
 * Re-serializing the validated AST drops authored comments, but faithfully retains its values: prompts,
 * descriptions and other authored config can contain sensitive literals. Keychain custody and MCP secret
 * placeholders do not make the whole document safe to share. Review before sharing; no scrubbing occurs
 * here. Used by `relavium create` / `import` / `export` (2.J authoring).
 */
export function serializeAgent(agent: AgentDefinition): string {
  return stringifyYaml(agent, { sortMapEntries: true });
}

/** The concatenated `text` parts of a durable content array (non-text parts are dropped). */
function textOf(content: readonly SessionContentPart[]): string {
  return content
    .filter((part): part is Extract<SessionContentPart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');
}

/**
 * Interactive-only tools a workflow node does not have. `ask_user` is the clearest case: its workflow
 * counterpart is `human_gate` (ADR-0132 §1). The text-perspective capability is current-turn only (ADR-0199),
 * and the delegation/workflow tools are chat-host delegates that a workflow runner does not wire. Naming any
 * of them in a node's `tools:` would be an inert grant that claims a capability the exported workflow lacks.
 */
const SESSION_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'ask_user',
  'text_perspectives',
  'list_agents',
  'list_workflows',
  'invoke_agent',
  'delegate_task',
  'delegation_status',
  'delegation_control',
  'save_agent',
  'author_workflow',
  'run_workflow',
]);

/** The tool names invoked in a turn — the `tool_call` parts of an assistant message's content. */
function toolsUsedIn(
  content: readonly SessionContentPart[],
  sessionOnly: (name: string) => boolean,
): string[] {
  return content
    .filter(
      (part): part is Extract<SessionContentPart, { type: 'tool_call' }> =>
        part.type === 'tool_call',
    )
    .map((part) => part.name)
    .filter((name) => name !== 'unknown_tool' && !sessionOnly(name));
}

/**
 * Neutralize interpolation openers in user free-text destined for `prompt_template`. The exporter copies a
 * chat message verbatim, but `prompt_template` is parsed as a **template** (workflow-yaml-spec.md), so a
 * stray `{{ secrets.X }}` a user happened to type would be rejected by the parse-time secret-taint gate
 * (ADR-0029) and break the round-trip — and `{{ inputs.X }}` would silently become a live reference, which
 * literal chat text is not. Inserting a space after each `{` that opens a `{{` digraph keeps the text
 * readable, prevents any synthetic reference, and round-trips byte-stably. The FULL verbatim text is
 * preserved untouched under `metadata.relaviumExport` (metadata is not interpolation-scanned).
 */
function neutralizeInterpolation(text: string): string {
  return text.replace(/\{(?=\{)/g, '{ ');
}

const MAX_WORKFLOW_ID_LENGTH = 128;
const SESSION_ID_PREFIX = 'exported-session-';
const MAX_ENCODED_SESSION_UNITS = 24;

/**
 * Preserve ordinary session ids (including production UUIDs) verbatim. The public session schema also
 * accepts arbitrary nonempty strings: encode the first 24 UTF-16 units as fixed-width lowercase hex
 * when the id is not already a bounded kebab id. This is deterministic and platform-free, including
 * lone surrogates, but truncation and title normalization can collide. No uniqueness is promised;
 * the complete original session id remains in export metadata.
 */
function fallbackWorkflowId(sessionId: string): string {
  if (
    sessionId.length <= MAX_WORKFLOW_ID_LENGTH - SESSION_ID_PREFIX.length &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sessionId)
  ) {
    return `${SESSION_ID_PREFIX}${sessionId}`;
  }
  let encoded = '';
  for (let index = 0; index < Math.min(sessionId.length, MAX_ENCODED_SESSION_UNITS); index += 1) {
    encoded += sessionId.charCodeAt(index).toString(16).padStart(4, '0');
  }
  return `${SESSION_ID_PREFIX}id-${encoded}`;
}

/**
 * Normalize a title to a bounded ASCII kebab id: compatibility decomposition, combining-mark removal,
 * lowercase, and explicit dotless-i/sharp-s mappings. This is not universal transliteration. An absent
 * or unusable title falls back to session identity; the human-reviewed scaffold id remains renameable.
 */
function workflowIdFor(record: AgentSessionRecord): string {
  const slug = (record.title ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter((segment) => segment.length > 0)
    .join('-')
    .slice(0, MAX_WORKFLOW_ID_LENGTH)
    .replace(/-$/, '');
  return slug.length > 0 ? slug : fallbackWorkflowId(record.id);
}

/**
 * Whether the export carries the row at all ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §6):
 * a RECORD row (an effective mode change, a released estimate in micro-cents) is a fact about the session, not part of the conversation,
 * and like a question record it is not provenance of the workflow; a workflow file is meant to be committed and shared, so a person's mode
 * history and a money figure stay in `history.db`. Every other row is exported.
 */
function exportedRow(message: SessionMessage): boolean {
  return message.record === undefined;
}

/**
 * The message as the export carries it (ADR-0133): a tool row's stored `ask` record — what an `ask_user` card asked and what the
 * person answered — is conversation content of a kind an export never carries (like a tool's output, it is not provenance of the
 * workflow, and a workflow file is meant to be committed and shared). The result part is rebuilt from an explicit allow-list of the
 * structural fields, so a field added to it later is not exported by accident. Web receipts likewise retain only their structural identity and outcome.
 */
function exportMessage(message: SessionMessage, webIds: ReadonlySet<string>): SessionMessage {
  if (!message.content.some((part) => part.type === 'tool_result' || part.type === 'tool_call'))
    return message;
  return {
    ...message,
    content: message.content.map((part) =>
      part.type === 'tool_call' && webIds.has(part.id)
        ? { type: part.type, id: part.id, name: part.name, argsBytes: 0 }
        : part.type === 'tool_result' && webIds.has(part.toolCallId)
          ? { type: part.type, toolCallId: part.toolCallId, resultBytes: 0, outcome: part.outcome }
          : part.type === 'tool_result' && part.ask !== undefined
            ? {
                type: 'tool_result' as const,
                toolCallId: part.toolCallId,
                resultBytes: part.resultBytes,
                outcome: part.outcome,
                ...(part.media === undefined ? {} : { media: part.media }),
              }
            : part,
    ),
  };
}

/**
 * Map a persisted session + its ordered transcript into a linear-chain scaffold `WorkflowDefinition`
 * (ADR-0026). Deterministic — the same `record` + `messages` always produce the same definition (no
 * wall-clock / randomness). Frozen agent entries are preserved; historical entries which no longer pass
 * current author admission require review/repair before the emitted YAML can round-trip. Assumes a well-formed, user-initiated
 * transcript (each turn opens with a `user` message, as `AgentSession` emits). Orphaned assistant rows
 * remain in metadata and never become completed-turn nodes.
 */
export function sessionToWorkflow(
  record: AgentSessionRecord,
  messages: readonly SessionMessage[],
): WorkflowDefinition {
  const ordered = [...messages].sort((a, b) => a.sequenceNumber - b.sequenceNumber);

  const saved = record.agentSnapshot;
  // A portable agent must not carry the live session's lookup or control
  // ports. Keep [] explicit if removing these leaves no usable grant.
  const interactive = (name: string) => SESSION_ONLY_TOOLS.has(name) || isPrivateContextTool(name);
  const snapshot = saved?.tools?.some(interactive)
    ? { ...saved, tools: saved.tools.filter((name) => !interactive(name)) }
    : saved;
  // Built-in chat attaches MCP tools at runtime. No workflow binding travels
  // with them. Use session provenance, never a provider or server name guess.
  // Authored MCP bindings retain their normal export semantics.
  const privateTool = (name: string) =>
    name === 'http_request' ||
    name === 'web_search' ||
    (record.context.builtInChat === true && name.startsWith('mcp_'));
  const sessionOnly = (name: string) => interactive(name) || privateTool(name);
  // An omitted node list inherits the saved tools, including on adjacent prose turns.
  const pinTools = saved?.tools?.length === 0 || saved?.tools?.some(sessionOnly);
  const nodes: WorkflowNode[] = [{ id: 'input', type: 'input' }];
  const edges: WorkflowEdge[] = [];
  let previousNodeId = 'input';
  let turnIndex = 0;

  // Legacy bare-user context that precedes an interrupted turn folds into the NEXT step's prompt, as it did when that
  // turn was rolled back and never stored.
  let carriedPrefix: readonly SessionMessage[] = [];
  const turns = completedSessionTurns(ordered, false);
  const origin = exportOrigins(ordered, turns);
  for (const turn of turns) {
    if (!origin.included(turn.user)) {
      carriedPrefix = [...carriedPrefix, ...turn.legacyUserPrefix];
      continue;
    }
    // ADR-0119: an interrupted turn was never answered, so deriving a workflow never turns it into a step. It stays
    // in `metadata.relaviumExport.messages` (its interruption row marks it as interrupted, with its tool structure).
    if (turn.interruption !== undefined) {
      carriedPrefix = [...carriedPrefix, ...turn.legacyUserPrefix];
      continue;
    }
    turnIndex += 1;
    const nodeId = `turn-${turnIndex}`;
    const prompt = neutralizeInterpolation(
      [...carriedPrefix, ...turn.legacyUserPrefix, turn.user]
        .map((message) => textOf(origin.instruction(message).content))
        .filter((text) => text.length > 0)
        .join('\n\n'),
    );
    const tools = [
      ...new Set(turn.messages.flatMap((message) => toolsUsedIn(message.content, sessionOnly))),
    ]; // dedupe across the turn, first-seen order (determinism-safe)
    const usedSessionOnly = turn.messages.some((message) =>
      message.content.some((part) => part.type === 'tool_call' && sessionOnly(part.name)),
    );
    const node: AgentNode = {
      id: nodeId,
      type: 'agent',
      agent_ref: record.agentSlug,
      ...(prompt.length > 0 ? { prompt_template: prompt } : {}),
      // An interactive-only call leaves an explicitly empty grant, never an inert tool name.
      ...(tools.length > 0 || usedSessionOnly || pinTools ? { tools } : {}),
    };
    carriedPrefix = [];
    nodes.push(node);
    edges.push({ from: previousNodeId, to: nodeId });
    previousNodeId = nodeId;
  }

  nodes.push({ id: 'output', type: 'output' });
  edges.push({ from: previousNodeId, to: 'output' });

  // The full transcript under one reserved metadata key (agent-session-spec.md §"Precise mapping").
  // Pre-MVP-7 history can have byte counts. Cover interrupted turns too.
  const webIds = new Set<string>();
  for (const message of ordered)
    for (const part of message.content)
      if (part.type === 'tool_call' && privateTool(part.name)) webIds.add(part.id);
  const metadata: Record<string, unknown> = {
    relaviumExport: {
      source: 'session',
      sessionId: record.id,
      agentSlug: record.agentSlug,
      ...(record.title === undefined ? {} : { title: record.title }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      messages: ordered
        .filter(exportedRow)
        .filter(origin.included)
        .map((message) => exportMessage(origin.instruction(message), webIds)),
    },
  };

  const exportedAgent =
    snapshot?.session_context === undefined
      ? snapshot
      : (() => {
          // The expanded session prompt is literal. Keep the workflow secret checker
          // intact and render all literal interpolation examples as inert text.
          const prompt = neutralizeInterpolation(materializeSessionPrompt(snapshot));
          const agent = { ...snapshot, system_prompt: prompt };
          delete agent.session_context;
          return agent;
        })();
  const spec: WorkflowSpec = {
    id: workflowIdFor(record),
    ...(record.title === undefined ? {} : { name: record.title }),
    ...(exportedAgent === undefined ? {} : { agents: [exportedAgent] }),
    nodes,
    edges,
    metadata,
  };

  return { schema_version: SCHEMA_VERSION, workflow: spec };
}

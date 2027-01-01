import {
  AgentParseError,
  WorkflowParseError,
  parseAgent,
  parseWorkflow,
  serializeAgent,
  serializeWorkflow,
  type AgentDefinition,
  type WorkflowDefinition,
} from '@relavium/core';
import { RelaviumError, SCHEMA_VERSION } from '@relavium/shared';

export class AuthoringError extends RelaviumError {
  readonly code = 'authoring_validation';
  /** Bounded correction hints. Never render the exception or the input as advice. */
  readonly procedureIssue:
    | 'profile'
    | 'options'
    | 'join'
    | 'external'
    | 'examples'
    | 'expectation'
    | undefined;
  constructor(
    message: string,
    options?: { cause?: unknown; procedureIssue?: NonNullable<AuthoringError['procedureIssue']> },
  ) {
    super(message, options);
    this.procedureIssue = options?.procedureIssue;
    this.name = 'AuthoringError';
  }
}

export type AuthoredKind = 'workflow' | 'agent';

/** A parsed, validated authored document + its identity (`slug` = the in-file `id`). */
export type ParsedAuthored =
  | { readonly kind: 'workflow'; readonly slug: string; readonly definition: WorkflowDefinition }
  | { readonly kind: 'agent'; readonly slug: string; readonly definition: AgentDefinition };

/** Re-serialize canonical YAML, preserving authored literals and placeholders; this is not secret redaction. */
export function serializeAuthored(doc: ParsedAuthored): string {
  return doc.kind === 'workflow'
    ? serializeWorkflow(doc.definition)
    : serializeAgent(doc.definition);
}

/**
 * Detect a YAML document's kind and parse-validate it into a {@link ParsedAuthored}. A malformed/invalid doc is
 * a typed {@link AuthoringError} (the parser's message is field-named + secret-free by contract). The
 * `fileName` extension is a HINT that picks the parser, so a clearly-`.agent.yaml` / `.relavium.yaml` file
 * reports the right kind's error; a bare `.yaml`/`.yml` is SNIFFED — workflow first (its schema requires a
 * top-level `workflow:`), then agent — and a doc that is neither surfaces both typed reasons.
 */
export function detectAndParse(yaml: string, source: string, fileName: string): ParsedAuthored {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.agent.yaml') || lower.endsWith('.agent.yml')) {
    return parseAsAgent(yaml, source);
  }
  if (lower.endsWith('.relavium.yaml') || lower.endsWith('.relavium.yml')) {
    return parseAsWorkflow(yaml, source);
  }
  // Bare .yaml/.yml — sniff. A workflow has a top-level `workflow:`; an agent does not, so try workflow first.
  let workflowError: WorkflowParseError;
  try {
    return asWorkflow(parseWorkflow(yaml, { source }));
  } catch (err) {
    if (!(err instanceof WorkflowParseError)) throw err;
    workflowError = err;
  }
  try {
    return asAgent(parseAgent(yaml, { source }));
  } catch (err) {
    if (!(err instanceof AgentParseError)) throw err;
    throw new AuthoringError(
      `${source} is not a valid workflow (${workflowError.message}) or agent (${err.message}).`,
    );
  }
}

function parseAsWorkflow(yaml: string, source: string): ParsedAuthored {
  try {
    return asWorkflow(parseWorkflow(yaml, { source }));
  } catch (err) {
    if (err instanceof WorkflowParseError) {
      throw new AuthoringError(err.message, { cause: err });
    }
    throw err;
  }
}

function parseAsAgent(yaml: string, source: string): ParsedAuthored {
  try {
    return asAgent(parseAgent(yaml, { source }));
  } catch (err) {
    if (err instanceof AgentParseError) {
      throw new AuthoringError(err.message, { cause: err });
    }
    throw err;
  }
}

function asWorkflow(definition: WorkflowDefinition): ParsedAuthored {
  return { kind: 'workflow', slug: definition.workflow.id, definition };
}
function asAgent(definition: AgentDefinition): ParsedAuthored {
  return { kind: 'agent', slug: definition.id, definition };
}

/** The answers a `create` wizard gathers (the surface-agnostic core; the clack TTY layer is a separate module). */
export interface CreateSpec {
  readonly kind: AuthoredKind;
  readonly name: string;
  readonly provider: AgentDefinition['provider'];
  readonly model: string;
  readonly systemPrompt: string;
  readonly tools: readonly string[];
}

/**
 * Derive a kebab-case id from a human name — lowercase, ASCII-alphanumeric runs joined by single dashes (the
 * `kebabIdSchema` charset). A name with no usable `[a-z0-9]` (e.g. only punctuation / non-ASCII) yields an empty
 * slug, which is a typed {@link AuthoringError} (the name is NOT echoed — it is arbitrary user input).
 */
export function toSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((segment) => segment.length > 0)
    .join('-');
  if (slug.length === 0) {
    throw new AuthoringError('the name needs at least one ASCII letter or digit to form an id.');
  }
  return slug;
}

/**
 * Build a new authored document from a {@link CreateSpec} and VALIDATE it by round-tripping through the strict
 * parser — a bad model/provider/system_prompt (or a slug the schema rejects) surfaces as the SAME typed
 * {@link AuthoringError} a `run` would raise. A `workflow` wraps the agent in a minimal `input → agent → output`
 * scaffold (the inline agent, a single agent node, the two edges). Returns the validated {@link ParsedAuthored}.
 */
export function buildAuthored(spec: CreateSpec): ParsedAuthored {
  const name = spec.name.trim();
  const model = spec.model.trim();
  const systemPrompt = spec.systemPrompt.trim();
  if (model === '' || /\s/u.test(model))
    throw new AuthoringError('Model id must be one non-empty token.');
  if (systemPrompt === '') throw new AuthoringError('System prompt is required.');
  const tools = [...new Set(spec.tools.map((tool) => tool.trim()).filter(Boolean))];
  const id = toSlug(name);
  const agent: AgentDefinition = {
    id,
    ...(name === id ? {} : { name }),
    provider: spec.provider,
    model,
    system_prompt: systemPrompt,
    ...(tools.length === 0 ? {} : { tools }),
  };
  if (spec.kind === 'agent') {
    return detectAndParse(serializeAgent(agent), `<new agent>`, '.agent.yaml');
  }
  const definition: WorkflowDefinition = {
    schema_version: SCHEMA_VERSION,
    workflow: {
      id,
      ...(agent.name === undefined ? {} : { name: agent.name }),
      agents: [agent],
      nodes: [
        { id: 'input', type: 'input' },
        { id: 'main', type: 'agent', agent_ref: id },
        { id: 'output', type: 'output' },
      ],
      edges: [
        { from: 'input', to: 'main' },
        { from: 'main', to: 'output' },
      ],
    },
  };
  return detectAndParse(serializeWorkflow(definition), `<new workflow>`, '.relavium.yaml');
}

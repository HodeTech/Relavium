# Workflow YAML Specification (v1.0 / v1.1)

- **Status**: Stable
- **File extension**: `.relavium.yaml` (or any `*.yaml` inside a project's `.relavium/` directory)
- **Schema version field**: `schema_version: '1.0'` (default for new files) or `'1.1'`
- **Validated by**: the `WorkflowSchema` Zod definition in `@relavium/shared`
- **Related**: [agent-yaml-spec.md](agent-yaml-spec.md), [config-spec.md](config-spec.md), [../shared-core/node-types.md](../shared-core/node-types.md), [../shared-core/built-in-tools.md](../shared-core/built-in-tools.md), [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md)

A Relavium workflow is a **git-committable YAML file** describing a directed graph of nodes that agents and tools execute. It is the single most important user-facing artifact in Relavium and is treated as a **public API**: breaking changes to this schema would invalidate users' committed workflow files, so the format is versioned (`schema_version`) and any breaking change must ship with a migration path.

The same file parses and runs **identically** on every surface — desktop canvas, CLI, VS Code extension, and (Phase 2) cloud — because all surfaces load it through the one shared engine, `@relavium/core`. See [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md).

> **Strict validation.** `WorkflowSchema` rejects unknown/mistyped keys rather than silently dropping them — a typo in a committed workflow fails at parse time with the offending path ([ADR-0023](../../decisions/0023-strict-authored-yaml-validation.md)). Forward-compatible additions ride the `schema_version` + a migration path.

## Why YAML

- Multiline strings (system prompts, message templates) are readable without escape sequences.
- Comments are legal (`#`) for inline version-history and rationale notes.
- It diffs cleanly in git and reviews well in a pull request.
- Each file is standalone and self-describing — no database lookup is required to understand it.

## Top-level structure

```yaml
schema_version: '1.0'        # required — validated for forward-compat parsing
workflow:
  id: string                 # required, unique, kebab-case
  version: string            # optional; Semver recommended, e.g. '1.2.0'
  name: string
  description: string
  tags: string[]
  metadata: map              # optional free-form provenance (e.g. an exported session's transcript) — a schema field, preserved across save/round-trip (unlike YAML comments)

  trigger: Trigger           # what initiates this workflow (default: manual)
  inputs: Input[]            # typed input declarations
  context: ContextEntry[]    # shared variables exposed as {{ctx.*}}

  agents: AgentRef[]         # inline agents, or $ref to .agent.yaml files
  tools: ToolPolicy          # workflow-wide tool guardrails (command/domain allowlists)
  budget: Budget             # optional cost/time/concurrency guardrails (see Resource governance)
  timeout_ms: number         # optional whole-run wall-clock cap
  max_parallel: number       # concurrent in-flight LLM calls; OMITTED ⇒ 8, absolute ceiling 64 (ADR-0086)
  nodes: Node[]              # execution-graph nodes
  edges: Edge[]              # directed connections between nodes
```

| Field | Required | Notes |
| --- | --- | --- |
| `schema_version` | yes | Top-level, outside `workflow:`. Use `'1.0'` or opt into [1.1](#calling-another-workflow). |
| `workflow.id` | yes | Unique, kebab-case. |
| `workflow.version` | no | Optional string for human change tracking; Semver is recommended, not format-validated. |
| `workflow.name` / `description` / `tags` | no | Display + filtering metadata. |
| `workflow.metadata` | no | Free-form provenance map — a real schema field, so it **survives parse → serialize round-trips** (unlike comments). Used by session export to carry the source transcript ([ADR-0026](../../decisions/0026-session-export-to-workflow.md)). |
| `trigger` | no | Defaults to `manual`. |
| `inputs` | no | Typed declarations validated before a run starts. |
| `context` | no | Named values (possibly interpolated) available as `{{ctx.key}}`. |
| `agents` | yes (if any agent node) | Inline definitions or refs to agent files. |
| `tools` | required to use `run_command` / `http_request` | Workflow-wide tool guardrails — exact-match `allowedCommands` and exact-FQDN `allowedDomains` (each empty/absent ⇒ that tool is disabled). See [Tool policy](#tool-policy-spectools). |
| `budget` / `timeout_ms` / `max_parallel` | no | Resource guardrails — a pre-egress cost cap, a whole-run timeout, and a concurrency cap. An omitted `max_parallel` is **8**; an authored one may not exceed **64** ([ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md)). See [Resource governance](#resource-governance-specbudget) and [ADR-0028](../../decisions/0028-workflow-resource-governance.md). |
| `nodes` | yes | The graph. |
| `edges` | yes | The connections. |

## Triggers

`trigger.type` is one of:

| Type | Purpose | Extra fields |
| --- | --- | --- |
| `manual` | Run on explicit request from a surface (default). | — |
| `webhook` | Run on an inbound HTTP call. | `webhook: { path: string, secret_env: string }` |
| `schedule` | Run on a cron schedule. | `schedule: <cron_expression>` |
| `file_change` | Run when matching files change. | `file_change: { glob: string, debounce_ms: number }` |
| `mcp_call` | Reserved syntax for [outbound MCP](../shared-core/mcp-integration.md#agents-as-mcp-servers-outbound). No server or trigger dispatch is implemented. | — |

> **Phase note.** `webhook` and `schedule` triggers are declarable in the file but require an always-on listener to fire automatically. In Phase 1 (local-first) they are honored when the workflow is invoked manually or by a watcher the user runs; cloud-hosted automatic firing is a **Phase 2** capability. See [../../ideas/scheduled-and-webhook-triggers.md](../../ideas/scheduled-and-webhook-triggers.md).

## Inputs

```yaml
inputs:
  - name: file_path
    type: file_path          # string | number | boolean | file_path | code_diff | secret
    required: true
    description: Path to the TypeScript file to review
  - name: reviewer_email
    type: string
    required: false
    default: 'team@example.com'
```

An input `name` must be a **referenceable identifier** — `[A-Za-z0-9_-]+` (letters, digits, `_` or `-`),
the same charset the `{{inputs.<name>}}` head accepts — so a name like `my name` or `a.b` that could never
be referenced is rejected at parse (ADR-0023).

A `secret`-typed input is **caller-supplied at run time** — it is not resolved from a secret store,
and it may not declare a `default` (see below). Its raw value is excluded from the authored workflow
and recorded input slots: `run:started.inputs` and the input node's output carry a **masked** marker,
not the supplied value. Parse-time taint rules also refuse secret interpolation into agent/tool text
([ADR-0029](../../decisions/0029-tool-policy-hardening.md)). These protections do not establish
universal redaction of arbitrary user, model or tool content. Such content can be sensitive and
persist in run history; see [the event security boundary](sse-event-schema.md#security-credential-boundaries-and-sensitive-content),
[the at-rest posture](../../decisions/0050-cli-history-db-at-rest-posture.md) and
[the keychain/secret contract](../desktop/keychain-and-secrets.md).

On the CLI, first-run `secret` values come from the bounded, non-TTY
[`run --secret-inputs-stdin` transport](../cli/commands.md#relavium-run); explicitly passing one
through ordinary `--input` is refused even when its value is empty. A paused run needs fresh
stdin resupply through [`gate --secret-stdin`](../cli/commands.md#relavium-gate), because the
durable masked slot identifies the input name, not the credential or its previous value. The
CLI checks its fully merged input map with the pure core admission function before creating
credential/provider/MCP/history services; the engine retains its own start-time admission.
The workflow snapshot remains the faithful admitted definition, so an authored literal in
another field is outside this input-slot masking guarantee.

An input may carry an optional **`validation`** object the engine checks before a run starts; a violating input fails fast and the run never begins:

```yaml
inputs:
  - name: reviewer_email
    type: string
    validation: { format: email, max_length: 100 } # string keys: format, pattern, enum, min_length, max_length
  - name: severity
    type: number
    validation: { min: 0, max: 10 } # number keys: min, max, enum
```

**Validation keys are type-scoped** — the parser rejects a key that doesn't apply to the input's
`type` (e.g. `min` on a `string`, or `max_length` on a `number`):

| `type` | allowed `validation` keys |
|--------|---------------------------|
| `number` | `min`, `max`, `enum` |
| `string` / `file_path` / `code_diff` | `format`, `pattern`, `enum`, `min_length`, `max_length` |
| `secret` | `format`, `pattern`, `min_length`, `max_length` — **no `enum`** |
| `boolean` | _(none)_ |

A `secret` loses `enum` for the same reason it may not declare a `default`: an `enum` of allowed secret
values writes the credential verbatim into the unmasked `workflow_definition_snapshot` through a
neighbouring key. `pattern` survives because a *shape* is not a value. Decided by
[ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §6.

(Bound-ordering — `min ≤ max`, `min_length ≤ max_length` — is also enforced at parse.)

**What each key MEANS**, decided by
[ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §4 because a
contract every surface shares cannot leave them to interpretation.

> **Where each rule is enforced TODAY.** Every half is wired, by one pure `violatesInputContract` shared
> between them. An authored `default`, an `enum` member and a `pattern` are checked when the workflow is
> **read**. A caller-supplied value is checked by ADR-0083 §1's **admission gate**, which runs before the run
> id exists — so a refused run leaves no `runId`, no `run:started` and no row. And a **resume** is checked by
> §5: `resumeFromCheckpoint` verifies a caller's `inputs` and `executionMode` against the record the run was
> admitted with, and the supplied workflow's content against the frozen definition, rather than taking either
> on trust. Resume enforces a value's declared **type** but not its `validation` block — §8's legacy rule, so
> a run admitted before those rules existed still resumes; value-versus-workflow drift is the content check's
> to catch. Stated because this file is the canonical contract, and a reader must not take a decided rule for
> a shipped one — nor a shipped one for a pending one.


| key | semantics |
|-----|-----------|
| `format` | A **closed** vocabulary: `email`, `uri`, `uuid`, `date-time`. An unrecognised format is an authoring error at parse. |
| `pattern` | Compiled at **parse**, so an invalid regex fails loudly rather than at run. **Anchored** (a full match, not a search) and **flagless**. Its source is length-capped, and must be a complete regex on its own: a source that leaves a parenthesis unmatched would close the anchoring group early (`x)|(?:.*` anchors to a pattern matching *every* string) and is rejected at parse. |
| `enum` | Every member must satisfy the declared `type` at parse. A supplied value matches by `Object.is` — so `NaN` matches `NaN`, and `0` does not match `-0`. |
| `min` / `max` | Finite numeric bounds, inclusive. An infinite bound would serialize to `null` in the frozen workflow. A `number` must additionally be **finite**: `NaN` and `±Infinity` are rejected, because no bound can express them. |
| `min_length` / `max_length` | Inclusive string-length bounds, applied **before** `pattern` for explicit run inputs. A length bound alone does not guarantee fast matching. |

**Absent means absent.** A missing key and an own property whose value is `undefined` are both *omitted* and
take the declared `default`. **`null` is a value**, not an omission, and fails type validation for every
declared type. A `required` input with a `default` is satisfied by that default.

**A `default` is validated against its own `validation` block at parse** — an authored default that violates
its own rules fails when the workflow is read, not the first time someone omits that input.

**A default and a pattern cannot appear on the same input**, even with `max_length`. Catalog discovery must never run a project-supplied pattern on a project-supplied default. Remove `default` before supplying the value at run time, or replace the pattern with a suitable `format` or `enum`. A historical snapshot keeps both fields without executing that match. Resume uses recorded inputs ([ADR-0236](../../decisions/0236-keep-authored-defaults-out-of-pattern-matching.md)).

**A `secret` input may not declare a `default`.** Such a value is written verbatim into the durable workflow
snapshot, which nothing masks.

**Where each is enforced.** A surface may **coerce** its transport's representation into the declared type —
a CLI has only strings, so `--input count=3` becomes the number `3` before the engine sees it. The **engine
is strict**: it applies defaults, rejects unknown keys, and enforces every rule above against the value it
receives, rejecting `"3"` for a `number`. That split is what makes two surfaces behave identically.

> **Declared secrets are unavailable to public text and expressions.** The parser rejects a
> `secret` input interpolated into `prompt_template` or other agent/tool text, transitively through
> `context` entries ([ADR-0029](../../decisions/0029-tool-policy-hardening.md)). Runtime public
> template resolution also refuses denied context/direct secret-input references before filters
> or defaults, including hand-constructed workflows. Expressions receive denied accessors for
> secret-derived context and supplied secret inputs, rather than raw values or direct-input display
> markers; omitted optional secrets remain absent. Run-start/input-node/display markers remain
> unchanged. The exact provenance and finite observed-access contract is in
> [the expression specification](../shared-core/expression-sandbox-spec.md#secret-context-boundary).
> The separate [tool provenance boundary](../shared-core/tool-registry.md#secret-argument-provenance)
> does not claim a live authored tool-input mapping producer.

## Authored workflow pre-flight

The CLI uses the pure `@relavium/authoring` validator in artifact creation,
import, export and fresh run preparation under
[ADR-0058](../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md).
It checks the effective DAG, known model capabilities and wired tool grants.
An authored maximum above a known route ceiling is an advisory; runtime
clamping remains per route. Unknown catalog data is deferred to runtime.
The current local catalog is read without creating a database or resolving credentials.
A legacy catalog missing capability fields defers those checks without migration.
Capabilities and media routing use the same provider-qualified model row.
Generative primaries use their own modality contract without fallbacks; chat nodes
consider chat routes. Reusable standalone agents do not declare node-only fields.
A resumed workflow retains the explicit-node modality admission of its durable
snapshot rather than imposing the fresh-run pre-flight retroactively.

An explicit `agents: [{ $ref: ../agents/summary.agent.yaml }]` entry resolves relative
to the declaring workflow's directory within its admitted project root. Both
`.agent.yaml` and `.agent.yml` are accepted. Only regular files are admitted,
using the project catalog's identity, confidentiality and cumulative byte/token
checks and the 64-reference ceiling. The project's agent catalog is the
narrow host-owned exception to the protected `.relavium` path. External
absolute paths and remote references are refused. A reference-bearing workflow
must name its own declaring file (not a final-component file alias). Duplicate resolved ids are
invalid. The effective inline definitions undergo the same static and graph
checks, including for referenced agent prompts and grants. Import and artifact
export embed those definitions. A fresh run stores its effective definition;
resume retains the snapshot rather than rereading the referenced files.

## Context and interpolation

`system_prompt_append` is literal authored system text, appended after the agent system prompt with a blank line. Braces remain literal; the session-only ADR-0060 design leaves this behavior intact. Existing reference/dependency and secret-taint scans remain in force.

`context` declares named values available throughout the workflow as `{{ctx.key}}`. `{{ ... }}` interpolation is for **template fields only** — `context` values, agent `prompt_template`, and human-gate `assignee` / `message_template`. An **`inputs` default is NOT a template field** ([ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §3): it is resolved at admission, before a run exists, so `inputs`, `ctx` and `secrets` are all unavailable to it — a `{{ }}` there is an authoring error. It never resolved before either; the engine applied no defaults at all, so what changes is that the mistake is now loud. The **expression fields** are **bare sandboxed JavaScript** ([ADR-0027](../../decisions/0027-expression-sandbox.md)), *not* interpolation: they read the same run scope directly as `run.outputs["x"]` / `inputs.y` / `ctx.z` with no `{{ }}` wrapper. The three sandboxed kinds (the 1.AB `ExpressionKind`) are a `condition` node's `expression`, a `transform`, and a `merge_fn` — each `js` (a `condition`/`transform` carries `expression_type: js`; `jmespath`/`jsonlogic` are reserved and rejected at parse; a `merge_fn` is always `js`). An **edge `condition` is REJECTED at parse in v1.0** ([ADR-0093](../../decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md)): the field was accepted by the schema, described as gating its edge here (twice) and in [node-types.md](../shared-core/node-types.md#edges), and **read by nothing** — so an author could write it and it silently did nothing. Branch on a `condition` NODE instead. *(This sentence described the field as "evaluated by the run loop (1.N)" until 2026-09-02; it never was.)* A context `key`, like an input `name`, must be a referenceable identifier (`[A-Za-z0-9_-]+`).

```yaml
context:
  - key: focus_area
    value: 'security vulnerabilities and type safety'
  - key: code_content
    value: '{{inputs.file_path | read_file}}'   # pipe filters are supported
```

A direct `{{secrets.<name>}}` reference in a workflow `context` value is refused at parse time, even when no later field reads it: that namespace has no workflow-context resolver. The session-only design in [ADR-0060](../../decisions/0060-session-ctx-prompt-interpolation.md) leaves this refusal intact. A declared caller-supplied `secret` input may still propagate during trusted raw context resolution;
the engine qualifies that result before execution or budget preparation. Only clean strings and
denied-key metadata enter the public context projection. Parser and runtime public-template
consumers refuse model/human text reads, while bare expressions use the
[VM denial contract](../shared-core/expression-sandbox-spec.md#secret-context-boundary). MCP-server `env` named-secret resolution remains its separate credential boundary.

Common interpolation namespaces:

- `{{inputs.<name>}}` — declared workflow inputs.
- `{{ctx.<key>}}` — context entries.
- `{{run.outputs["<node-id>"]}}` — a completed node's output, in a template field; the same data is read as bare `run.outputs["<node-id>"]` (no `{{ }}`) inside a `condition` / `transform` / `merge_fn` expression.
- `{{run.id}}` — the run's id (1.AF) — for an output node's `save_to` path template (e.g. `out/{{ run.id }}/image.png`). The interpolation engine (1.L2) recognizes the `run.id` namespace alongside `run.outputs`; it resolves only where the run id is in scope (today: `save_to`), so a `{{ run.id }}` elsewhere surfaces a typed `unresolved_reference` rather than an empty string.
- Pipe filters: `| read_file`, `| json`, `| length`, `| default("…")`. Quoted filter arguments decode only an escaped matching quote or backslash, after structural splitting. Other escapes remain literal, including Windows path segments; they do not become control characters.

> **Evaluation timing.** `context` entries are evaluated **eagerly, exactly once, before any node runs**, and the resolved values are immutable and cached for the whole run. A pipe-filter failure (e.g. `read_file` on a missing path) is a **validation error** that fails the run before it starts (CLI exit code 2), never a mid-run surprise. A `context` value may reference `{{inputs.*}}` but **not** `{{run.outputs[...]}}` (no node has run yet) — doing so is a parse error.

## Agents

Agents are declared inline under `agents:` or referenced from a separate `.agent.yaml` file. An inline `AgentRef` carries the model, provider, prompt, and resilience config. The full agent schema (including `fallback_chain`) is documented in [agent-yaml-spec.md](agent-yaml-spec.md).

```yaml
agents:
  - id: security-scanner
    name: Security Scanner
    model: claude-sonnet-4-6
    provider: anthropic
    system_prompt: |
      You are a security-focused code reviewer. Analyze the code for
      vulnerabilities, injection risks, and unsafe patterns. Return JSON:
      {issues: [{severity, line, description, fix}], score: 0-10}
    temperature: 0.1
    max_tokens: 1024
    retry: { max: 3, backoff: exponential }
    fallback_chain:
      - model: gpt-4o
        provider: openai
        max_attempts: 2
```

A node binds to an agent with `agent_ref: <agent-id>`.

## Nodes

Each node has an `id` (kebab-case, unique within the workflow) and a `type`. The v1.0 file format exposes these node types:

| `type` | Purpose | Key fields |
| --- | --- | --- |
| `input` | Workflow entry point; emits the resolved inputs. | — |
| `agent` | Invoke an agent (LLM call with tools). | `agent_ref`, `prompt_template`, `tools`, `model`, `temperature`, `max_tokens`, `require_answer`, `require_read`, `output_schema`, `output_modalities`, `timeout_ms` (absolute across attempts and re-dispatches — a `retry` budget does not multiply it; exceeding it fails the node `run_timeout`, non-retryable), `retry` |
| `human_gate` | Pause for human approval / input / review. | `gate_type`, `assignee`, `message_template`, `timeout_ms`, `timeout_action` |
| `condition` | Branch on a JS expression over run outputs. | `expression`, `branches[]` (`when`, `target_node`), `default`, `retry` |
| `transform` | Reshape state without an LLM (JS expression). | `transform`, `retry` |
| `parallel` | Fan out to several nodes concurrently. | `parallel_of[]` |
| `merge` | Fan in / combine parallel results. | `merge_strategy`, `merge_fn`, `retry` |
| `output` | Terminal node capturing the final result. | `output_format`, `save_to` |

The [node catalog](../shared-core/node-types.md) maps each version to its engine and canvas types.

### Calling another workflow

Version 1.1 adds `subworkflow`. To migrate a caller, change the quoted
`schema_version` to `'1.1'` and add the call with its ordinary graph edges.
Existing 1.0 graphs, including eligible child definitions, need no edit.
New exports still default to 1.0. Older readers cannot run a 1.1 graph.
Keep a copy of the 1.0 definition for those readers. Removing the version
bump alone leaves an invalid call. Both versions reserve `loop`.

In this example the calling workflow declares a numeric input named
`quantity`. The child declares a numeric input named `count` and an
output node named `report`. A downstream node receives a record with
one key, `summary`.

```yaml
- id: summarize
  type: subworkflow
  workflow_id: { file: reports/daily.relavium.yaml }
  input_mapping:
    - input: count
      from: { input: quantity }
  output_mapping:
    - output: report
      as: summary
```

- Choose exactly one `workflow_id` form. `file` is a literal relative
  `.relavium.yaml` path with slash separators, resolved from the calling
  file within the approved project. `catalog` names one unambiguous
  workflow id in that project's catalog, for example `{ catalog: daily }`.
- Supply `input_mapping` even when empty. Map up to 256 distinct child
  inputs. Each `from` takes one declared parent input or one completed
  visible ancestor output, for example `{ node: compute-quantity }`.
  The whole value must satisfy the child's input contract. Child defaults
  apply to omitted inputs. Neither map accepts interpolation or expressions.
- List 1–256 named child output nodes in `output_mapping`. Each output and
  each alias appears once. Use kebab-case ids. A skipped or missing mapped
  result fails the call. The caller sees only the explicit aliases.
- The [first profile](../../decisions/0283-compose-authored-workflows-under-the-root-run.md)
  covers operator-authored manual project graphs with ordinary data,
  human gates and tool-free text routes. Review every dependency before
  launch. No dynamic target selection, secret or file inputs, project
  context, MCP, media or output file writes. See the
  [execution limits](../shared-core/run-plan.md#nested-workflow-calls).
  A parser accepting the file does not establish launch eligibility.

> **`retry` on non-agent nodes.** `condition`, `transform`, and `merge` accept the same optional `retry`
> budget as `agent` — the engine's above-chain node-retry ([ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md)): on a retryable failure the whole node is re-dispatched up to `max` total attempts with `backoff`/`backoff_ms`, optionally filtered by `retry_on`. The field shape is owned by [agent-yaml-spec.md](agent-yaml-spec.md#retry-vs-fallback). `input`, `output`, `parallel`, and `human_gate` carry no `retry` (they cannot produce a transient failure; a gate timeout is fatal).

> **`save_to` on an `output` node (1.AF, [ADR-0031](../../decisions/0031-llm-seam-shape-amendment-multimodal-io.md) A9 / [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md)).** An optional **relative** path template the surface writes generated media bytes to (e.g. `save_to: 'out/{{ run.id }}/image.png'`). It interpolates **only `{{ run.id }}`** — a filesystem-path template deliberately does not draw arbitrary `inputs`/`ctx`/`run.outputs` data into the path (narrowing the injection surface; the host jail below is the binding control). **Authoring fail-fast:** an absolute path (`/…`), a Windows drive (`C:\` / `C:/`), a UNC path (`\\…`), or a `..` traversal segment is rejected at parse. The DAG edge and every run event carry the media **handle**, never bytes — `save_to` materializes bytes only at the **surface** boundary, through a host write port that additionally enforces `realpath`+`commonpath` fail-closed against a scope root, symlinks off (security-review.md §Media byte delivery). The engine resolves the single produced media handle to bytes (`MediaStore.get`) and hands `(relativePath, bytes)` to the host `MediaWritePort`; a `save_to` whose captured output has no handle — or more than one — fails the run (it is a real deliverable, not best-effort). Exported YAML therefore carries a handle or a relative `save_to` path, never bytes ([ADR-0009](../../decisions/0009-git-native-workflow-yaml.md)).

### `agent` node

```yaml
- id: security-scan-node
  type: agent
  agent_ref: security-scanner       # references agents[] by id
  system_prompt_append: |            # optional: appended to the agent's system_prompt for THIS node
    For this task, focus only on authentication and injection issues.
  prompt_template: |
    Review this TypeScript file for security issues:
    ```typescript
    {{ctx.code_content}}
    ```
  model: claude-sonnet-4-6           # optional per-node override (resolved against the catalog at parse)
  temperature: 0.1                   # optional override
  max_tokens: 1024                   # optional override
  tools: [read_file]                 # NARROWS the agent's tools for this node (never widens — see note)
  require_answer: true               # optional: stop before consuming incomplete text
  output_schema:                     # optional: validate the node's output (JSON-Schema subset)
    type: object
    required: [score]
    properties: { score: { type: number } }
  timeout_ms: 60000
  retry: { max: 3, backoff: linear } # linear | exponential
```

For a media node, omit `require_answer` and the text schema.
Request non-text output with `output_modalities` on a compatible
route. Generative models can accept `count` for images or
`duration_seconds` for audio or video. Keep these settings off
a required text node.

> **Node overrides narrow, they never escalate.** A node may override `model` / `temperature` /
> `max_tokens` / `system_prompt_append`, and its `tools:` list may only **narrow** the agent's granted
> tools — it can never add a tool the agent lacks (validator-enforced; [ADR-0029](../../decisions/0029-tool-policy-hardening.md)).
> A granted tool must also be one the running surface wires: `relavium run` refuses an egress or os tool before
> the run starts ([where each tool runs](../shared-core/built-in-tools.md#the-built-in-tools)).
> A `model` override is **resolved against the model catalog at parse time**; an unknown model id fails
> parse with the list of valid options — never a silent fallback. The optional `output_schema` (also on
> `transform`) validates the node's output and powers type-safe downstream interpolation
> and VS Code completion ([ADR-0023](../../decisions/0023-strict-authored-yaml-validation.md)). A
> `condition` node selects a branch rather than producing shaped data, so it carries no `output_schema`.

**Required answer.** Under [ADR-0301](../../decisions/0301-require-a-usable-text-answer-before-workflow-consumption.md)
set `require_answer: true` on a text agent node to require a confirmed
normal stop and a nonblank answer before committing the node. Missing
terminal evidence, a length stop even with valid JSON, filtered content,
null and whitespace fail without retry. Recorded usage remains chargeable.
For a required answer, an explicit provider policy block keeps its
fatal `content_filter` code even if the remaining text is invalid JSON.
Structured false and zero are values. For collections set minimum sizes in
the effective schema if needed. Omit the flag for intentionally empty
answers. Older strict readers reject a file containing the flag. Keep the
original and use a compatible reader for launch and recovery.

This checks delivery. To check coverage, bind every reader's output to
its producing node. In a validating `transform` require a one-to-one
match on the assigned IDs, versions and decisions, including exclusions.
Only then start synthesis. Check the reported count and ordered list
against the independent source again before a consumer. Keep a review
gate if the chosen authoring profile cannot enforce the check.

**Required inspection.** [ADR-0309](../../decisions/0309-require-an-observed-read-before-workflow-handoff.md)
adds an optional check on the producing attempt. For example, declare
`expected` as a required public string input and grant the inline
agent `inspector` only `list_directory`.

```yaml
- id: inspect
  type: agent
  agent_ref: inspector
  require_answer: true
  require_read: { tool: list_directory, path: ".", snapshot_input: expected }
  prompt_template: 'Call list_directory once at "." without filters. Report the entries.'
```

- Require a text answer and exactly one effective tool, the built-in
  `list_directory` or `read_file`. Give its literal relative path in
  the prompt too. The declaration grants nothing and does not insert
  instructions or the expected value into the prompt. The root
  `.` is available only for directories.
- Send exactly one closed call with that path. Omit other arguments
  except an optional explicit `recursive: false` on a listing or
  `glob: false` on a file. A filtered, ranged, failed, incomplete,
  truncated, repeated or unobserved operation cannot pass. Each
  attempt needs its own result.
- Omit `snapshot_input` to attest only the view at read time. When
  present it names a required public string. For a text file compare
  the entire decoded UTF-8 string, preserving whitespace. Require
  a matching UTF-8 byte count even without a snapshot. For a directory
  compare the compact JSON encoding of unique `[name,type]` pairs
  sorted by name in UTF-16 code-unit order, for example
  `[["docs","directory"],["report.txt","file"]]`. Types are `file`,
  `directory` and `symlink`. The receipt covers the listing visible
  under host policy. It says nothing about file contents or hidden
  entries. A supplied snapshot is only as trustworthy as its source.
  The optional [visible counts](../shared-core/built-in-tools.md)
  derive from that view. They never supply the expected snapshot.
- [Attempt evidence](sse-event-schema.md#workflow-attempt-evidence)
  must still match on resume. An older strict reader rejects this
  field. Keep the original file for recovery. Existing workflows
  without a required read keep their previous semantics. Use a local
  check for the answer even after the read succeeds.

Fresh execution checks static references in resolved agent prompt
templates and human gates before dispatch. Use `{{inputs.name}}` and
`{{run.outputs["step"]}}`. A leading `default` filter can handle
an absent value. Malformed paths and unsupported filters still fail.
A required property or an array index covered by `minItems` is
present when the containing value is guaranteed. Ordinary nullable
values can still use a fallback. Fixed merge inputs retain their
declared order and types. Conditional survivors, optional data and
custom expressions still need runtime checks. System
text and its appended text remain literal. Output destinations have
their own run ID grammar.

> **`output_modalities` (1.AF, [ADR-0031](../../decisions/0031-llm-seam-shape-amendment-multimodal-io.md)/[ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md)).** An optional **non-empty** array of the non-text output a turn requests, lowered to `LlmRequest.outputModalities`. The member vocabulary is `OUTPUT_MODALITIES` = `text` | `image` | `audio` | `video`; `document` is **rejected** (PDF is input-only, never a chat-turn output), and an **empty array is rejected** (omit the field for the default, text-only). Beyond the vocabulary check at parse, the requested set is validated at **load time** against the resolved model's `media.outputCombinations` **membership** — an incapable model or a wire-invalid combination is a load-time error, never a silent runtime drop (the catalog-aware engine-loader pass, since the YAML schema has no model catalog). Generated bytes ride the seam as a **handle**; the surface writes them only via an output node's `save_to` (below). **Inline delivery (1.AG Section B, [ADR-0046](../../decisions/0046-inline-media-out-via-generate-streaming-triad-deferred.md) §1).** When `output_modalities` requests media for a `media_surface: 'chat'` model, the turn is a single-shot `generate()` with **no tool access** — see [ADR-0046 §1](../../decisions/0046-inline-media-out-via-generate-streaming-triad-deferred.md) for the de-inlining of the in-turn media to handles. `output_schema` is **not applied** (the media is the artifact, not JSON-validated text), and a turn that requests media but **produces none** fails `validation` (never a silent text completion). **Generative routing (1.AG Section C, [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §1).** The inline path above is for a `media_surface: 'chat'` model. A model the catalog marks **`media_surface: 'generative'`** (gpt-image-1, Imagen, OpenAI TTS) routes the agent node to the separate-endpoint **`generateMedia`** instead — `output_modalities` must then declare **exactly one** media modality (no text), and the optional **`count`** (images per call) / **`duration_seconds`** (audio/video length) knobs (inline on the agent node) set the requested volume → priced pre-egress + folded once at the realized cost. The node output is pure media (`{ media: [...] }`, no chat text); the engine de-inlines it to a handle exactly as the inline path.

A known adapter default for video duration is resolved before the budget quote.
For example, omitting `duration_seconds` on the Sora adapter sends a four-second
clip. The gate and job receipt use the same four seconds. An explicit duration
takes precedence. The current audio and video adapters request one item, so
`count` never multiplies a clip’s duration.

### `human_gate` node

```yaml
- id: human-approval
  type: human_gate
  gate_type: approval                # approval | input | review
  assignee: '{{inputs.reviewer_email}}'
  message_template: |
    Security scan flagged issues in {{inputs.file_path}}.
    Score: {{run.outputs["security-scan-node"].score}}/10.
  timeout_ms: 86400000               # 24h
  timeout_action: reject             # reject | approve  (escalate is reserved — see note)
```

**Decisions by `gate_type`** (ruled 2026-11-05): an `approval` or `review` gate takes `approved` or `rejected`; an
`input` gate takes `input_provided` (its payload) or `rejected`. Any other decision is refused before anything is
written — by `relavium gate` as an invocation error and by the engine as `invalid_decision` — so a gate never
records a decision kind its type does not define. (The check reads the decision kind only; a payload sent with
`approved` or `rejected` by a direct engine caller is not refused.) There is nothing for a deadline to approve on an `input` gate, so
`timeout_action: approve` on one is refused at admission; a run parked before that rule fails with `run_timeout`
at its deadline, as a refused auto-approval does.

`timeout_action` requires `timeout_ms` at both standalone node and complete workflow admission. A timeout without an action keeps the safe default `reject`; omitting both sets no timeout.

`timeout_action: approve` auto-approves an `approval` or `review` gate on timeout — dangerous; use sparingly. An `input` gate refuses it (above). **`escalate` is reserved in v1.0**: real escalation needs a Phase-2 notification system, so the validator rejects it for now (use `reject` or `approve`); a timeout then resolves with `decidedBy: 'timeout'`. Because parallel branches may each reach a gate, **multiple gates can be pending at once** — each carries an independent timeout and the surfaces show a pending-gate queue (`relavium gate list`). The gate lifecycle (suspend → notify → resume) is described in [sse-event-schema.md](sse-event-schema.md) and [../../architecture/execution-model.md](../../architecture/execution-model.md).

### `condition` node

```yaml
- id: severity-gate
  type: condition
  expression: 'run.outputs["security-scan-node"].score < 7'
  branches:
    - when: true             # taken when the expression evaluates to this value
      target_node: human-approval
    - when: false
      target_node: synthesize-report
  default: synthesize-report  # taken when no `when` matches the evaluated result
```

A condition node evaluates `expression` **once** and selects the branch whose `when` value **strictly equals** (`===`, no type coercion) the result; `when` values must be a boolean, string, or number and unique within the branch list under that typed equality. For example, `true` and `"true"` differ, while numeric `0` and `-0` are duplicates. If no `when` matches and no `default` is set, the run fails with a typed "no branch matched" error rather than stalling. The `when` values are also the named output handles, referenceable from edges as `nodeId:when` (see [Edges](#edges)).

The `expression:` string is a **sandboxed JavaScript expression** — in v1.0 the only `expression_type` is **`js`**, evaluated in a deterministic, resource-capped sandbox (no I/O, no ambient globals, no wall-clock/RNG; [ADR-0027](../../decisions/0027-expression-sandbox.md)). `jmespath` and `jsonlogic` are **reserved** (each would add an undeclared dependency) and deferred to a future ADR. **There is no Python evaluator** — the engine is pure TypeScript ([ADR-0003](../../decisions/0003-pure-ts-engine-not-langgraph-python.md)). The `expression_type` set is owned by [node-types.md](../shared-core/node-types.md#per-type-engine-config); the full sandbox contract — scope, allow-list, caps, determinism, and the `sandbox_error` taxonomy — is owned by [expression-sandbox-spec.md](../shared-core/expression-sandbox-spec.md). Note an expression's **JS syntax is checked at evaluation, not at parse** — a typo'd `expression` parses fine and fails the first time its node runs, so test workflows before production. (An `expression_type` other than `js`, by contrast, **is** rejected at parse.)

### `transform` node

```yaml
- id: shape-result
  type: transform
  transform: '{ files: run.outputs["scan"].issues.map(i => i.line) }'
```

A sandboxed JavaScript expression (`expression_type: js`) whose result becomes the node's output. No LLM call. As with `condition`, v1.0 ships **`js` only** (jmespath/jsonlogic reserved; [ADR-0027](../../decisions/0027-expression-sandbox.md)), evaluated in the deterministic sandbox, and there is no Python evaluator — see [node-types.md](../shared-core/node-types.md#per-type-engine-config). A `transform` may carry an optional `output_schema` to validate its reshaped result.

### `parallel` and `merge` nodes

```yaml
- id: fan-out
  type: parallel
  parallel_of: [security-scan-node, style-review-node]  # declares branch membership; see note

- id: merge
  type: merge
  merge_strategy: object_merge       # concat | object_merge | first | custom
  merge_fn: |                        # required only when strategy = custom (a `js` expression)
    { ...branches[0], ...branches[1] }   # `branches` = SURVIVING branch outputs in branchNodeIds order
```

`merge_strategy` is the **authoritative** name for the aggregation behavior; the canvas (`AggregatorNode`) and engine (`fan_in_config`) carry the same value — see the [merge-strategy reconciliation table](../shared-core/node-types.md#merge-strategy-reconciliation). `best_of_n` (a secondary-LLM picker) is **reserved, not v1.0**, and is not a valid `merge_strategy` value in `'1.0'`. A custom `merge_fn` is a **bare `js` expression** (not a function) evaluated in the [expression sandbox](../shared-core/expression-sandbox-spec.md); it receives `branches` — the branch outputs in the engine's **stable `branchNodeIds` order** (never arrival order, so the merge is deterministic) — plus `run.outputs`. That order is defined by [run-plan.md §fan-in branch order](../shared-core/run-plan.md) — its one canonical home, and deliberately not restated here: three documents carried their own copy of the pairing rule and all three drifted from the code at once.

> **Indices into `branches` are relative, not absolute.** A branch a `condition` routed away from is **omitted** from the array (the survivors keep their relative order), so `branches[1]` is not pinned to any particular authored node. Write a `merge_fn` that tolerates a shorter array — or reach for `object_merge`, which is keyed rather than positional — whenever a branch can be skipped.

`parallel_of` members must be unique at standalone node and complete workflow admission; a duplicate cannot represent a second execution of the same branch.

> **`parallel_of` is authoritative for branch membership.** On a `parallel` node, `parallel_of: [...]` alone defines which nodes are the concurrent branches; the parser materializes a fan-out edge to each listed node, so explicit `from: fan-out` edges are **not required**. The complete example below writes them out for readability, but they are redundant with `parallel_of` and must not contradict it — if both are present they must agree (the validator rejects an explicit fan-out edge to a node not in `parallel_of`).

## Tool policy (`spec.tools`)

Workflow-wide tool guardrails live under a top-level `tools:` block. This is the **canonical home** for the command allowlist that [built-in-tools.md](../shared-core/built-in-tools.md) references — `run_command` never executes a command that is not on this list.

```yaml
workflow:
  # …
  tools:
    allowedCommands:            # EXACT-match allowlist for `run_command` (each entry a command line, compared with the argv element by element)
      - 'npm test'              # matched exactly — 'npm test --coverage' would NOT match
      - 'echo "a b"'            # quotes group: this admits the argv ["echo", "a b"], not ["echo", "a", "b"]
      - 'npm run lint'
      - 'git diff'
    allowedCommandGlobs:        # optional, opt-in pattern matching (riskier — use sparingly)
      - 'npm run *'
    allowedDomains:             # exact-FQDN allowlist for `http_request` (HTTPS only, SSRF-guarded)
      - 'api.github.com'
```

| Field | Required | Notes |
| --- | --- | --- |
| `tools.requireIsolation` | no | Only `true`. Require a verified isolated process for all command steps. |
| `tools.isolatedSteps` | no | One to 256 distinct IDs of agent nodes requiring isolated commands. Every named node must exist. |
| `tools.allowedCommands` | required to use `run_command` | **Exact-match** allowlist of permitted shell commands — each entry is a command line split into tokens (whitespace separates; single and double quotes group; no escapes, no expansion — [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3) and the call's argv must equal those tokens **element by element** (`'git'` does **not** permit `git push`, and `'cat a b'` permits `["cat","a","b"]` but not `["cat","a b"]`). An entry with an open quote, with no token, or with an empty program token (`''`) fails validation. **Empty or absent ⇒ `run_command` is disabled.** Engine-enforced ([ADR-0029](../../decisions/0029-tool-policy-hardening.md)). |
| `tools.allowedCommandGlobs` | no | Opt-in glob patterns for `run_command` (e.g. `'npm run *'`), matched against the space-joined argv — so a glob cannot tell one argument containing a space from two. Riskier than exact match; off by default. |
| `tools.allowedDomains` | required to use `http_request` | Exact-FQDN allowlist for `http_request`. **HTTPS only**, and private/loopback/link-local/metadata ranges are blocked (the same SSRF guard as a provider base URL and MCP server URLs — [security-review.md](../../standards/security-review.md), [ADR-0029](../../decisions/0029-tool-policy-hardening.md)). **Empty or absent ⇒ `http_request` is disabled** (deny-all, symmetric with `allowedCommands`). |

#### Require isolated commands

Use the following policy in a workflow with a `test` agent node. The same
agent can appear in more than one step. The command requirement follows
the node ID. Use `requireIsolation: true` instead to cover the whole workflow.

```yaml
tools:
  allowedCommands: ['pnpm test']
  isolatedSteps: [test]
```

Both settings narrow existing authority. They grant no tools, program access,
network, or project enrollment. A host without an isolated process capability
refuses the operation. The [CLI profile](../cli/offline-tools.md) requires
separate local enrollment, including when the operator uses Standard.
Resume retains the frozen definition and applies the current host's limits.
An agent with any isolated node cannot require local MCP startup. See
[service connections](../shared-core/mcp-integration.md#isolated-command-hosts).
File tools, remote services and model requests have independent grants.

The command allowlist is **independent of the filesystem scope tier** (a workflow can be FS-sandboxed *and* still carry an empty command allowlist). The FS tier itself is set in project config (`fs_scope`), not here — see [config-spec.md](config-spec.md) and [built-in-tools.md](../shared-core/built-in-tools.md#filesystem-permission-tiers).

> **Public workflow-API tightening ([ADR-0029](../../decisions/0029-tool-policy-hardening.md)).** Exact-match `allowedCommands`, deny-all-when-empty `allowedDomains`, the SSRF range-block on `http_request` (and MCP server URLs), and node-`tools:` narrow-only are deliberate **behavior changes**, not additive options — cheap to land now because no authored workflow exists yet. The binding security rules live in [security-review.md](../../standards/security-review.md).

## Resource governance (`spec.budget`)

Optional, author-declared guardrails that bound a run's **cost**, **time**, and **concurrency**, enforced by the engine ([ADR-0028](../../decisions/0028-workflow-resource-governance.md)).

```yaml
workflow:
  # …
  budget:
    max_cost_microcents: 5000000     # ~$0.05 cap (integer micro-cents)
    on_exceed: pause_for_approval    # fail | pause_for_approval | warn
    strict_cost_cap: false           # ADR-0071 §K7 + ADR-0089 §4: refuse a turn we cannot price (default false)
  timeout_ms: 300000                 # whole-run wall-clock cap
  max_parallel: 4                    # max concurrent in-flight LLM calls (omitted ⇒ 8; ceiling 64)
```

The cost cap is **pre-egress**: before every provider attempt the engine checks `realized cost + retained conservative commitments + live reservations + current request estimate` against `max_cost_microcents` and applies `on_exceed` — `fail` stops the run, `pause_for_approval` suspends it like a human gate (resumed through the engine gate decision and [the budget CLI](../cli/commands.md#relavium-budget-resume)), `warn` proceeds after a `budget:warning` event. The current request estimate prices current-round pre-strip input plus the bound effective output reservation at the highest non-cached input/output rates, rounding each token class separately, then adds disjoint media-unit estimates. Cap lowering and estimate-only fallback rules live in the [LLM seam](../shared-core/llm-provider-seam.md#current-request-estimates-and-bound-output-caps); the required hook lives in the [agent-runner contract](../shared-core/agent-runner.md#pre-egress-injection-contract). An approved `pause_for_approval` dispatch retains pre-egress checks on every attempt, tool round, retry and fallback under the shown, durable bounded allowance ([ADR-0097](../../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md)). Approval does not remove the workflow governor or restore an allowance after process restart; current validation and activation are owned by [the runner contract](../shared-core/agent-runner.md#preparing-and-resuming-a-budget-dispatch). An **unpriced model** (an id neither the catalog nor a user pricing overlay prices) is a hole in the cap: the governor cannot estimate a turn's cost, so it **degrades to `allow` with a one-time notice** (ADR-0071 §K7) rather than hard-failing an otherwise-valid run. `strict_cost_cap: true` inverts that — an unpriced model is refused pre-egress, for a run that must not proceed on a model it cannot bound. Since [ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §4 the same rule covers an unpriced **modality**: a model the catalog prices for tokens but for which it carries no image / audio / video rate is refused for a turn that requests that media output, on the identical rationale — the cap cannot bound a charge it cannot estimate. Without it the token path refused and the media path could not, so a paid generation passed a cap that read as enforced. The refusal names the modality and the `relavium models pricing … --image / --audio / --video` flag that adds the rate; with strict **off**, the call is allowed with the same one-time notice an unpriced model gets, and `cost:updated` carries `priced: false` so the missing charge is visible rather than reported as zero. This is a **BYOK-local** safety rail, distinct from Phase-2 managed-mode billing ([ADR-0014](../../decisions/0014-managed-metering-quota-and-billing.md)). The `budget:warning` / `budget:paused` / `run:timeout` events are defined in [sse-event-schema.md](sse-event-schema.md).

An agent's or node's `output_schema` contributes to the prospective input estimate through the
structured response format. This prices the requested schema as well as checking the returned
output; the [LLM seam](../shared-core/llm-provider-seam.md#current-request-estimates-and-bound-output-caps)
owns the estimation rule.

### MVP-9 provider routing and credit caps

Inline and referenced agents retain the same
[provider and model fields](agent-yaml-spec.md#mvp-9-provider-identity).
A node's model override uses the same exact upstream identifier and retains
the bound agent's provider. Authoring shows when a draft contains that model
on multiple routes. A project supplies authored selections within locally
approved routing.
Workflow import and session export preserve the exact models and fallbacks
in those fields. Portable YAML carries no approved connection, credential,
local route fingerprint or exception to spending policy.

An authored `budget` requires a positive `max_cost_microcents`, at least
one native credit cap, or both. Each `credit_caps` entry has `provider`,
`unit`, `scale` and positive safe integer `max_minor_units`. The unit is
a qualified credit id for the provider, and its scale must agree with the
authorized native meter. The host resolves the account from the admitted
binding. Reject duplicate caps for the same resolved provider/account/unit
or an ambiguous account selection. An authored cap narrows an authorized
account cap. Amounts from distinct units have independent ledgers.

```yaml
budget:
  max_cost_microcents: 5000000
  credit_caps:
    - provider: example-ai
      unit: example-ai:request-credit
      scale: 2
      max_minor_units: 500
  on_exceed: pause_for_approval
  strict_cost_cap: true
```

Existing USD fields and `on_exceed` syntax remain valid. The adopted MVP-9
[spending rules](../shared-core/provider-and-model-resolution.md#spending-state)
govern unpriced capped requests and mixed-unit admission.

### Admission ceilings

Beyond the guardrails above, the engine refuses a workflow whose shape exceeds an absolute ceiling
([ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md)). These are **engine
limits, not schema fields** — they are checked when the file is admitted, not by `WorkflowSchema` — and a
breach is a loud `WorkflowGraphError` naming the field, the authored value and the ceiling. Nothing is
clamped: a file over a ceiling does not run at all.

| What | Ceiling | Counted on |
|---|---|---|
| Nodes | 500 | the authored file |
| Edges | 2000 | `edges[]` **plus** every `parallel_of` member, every `condition` branch target and its `default`, and every `{{ run.outputs["…"] }}` reference — the builder materialises all four as real edges |
| Fan-out width (a node's out-degree) | 50 | plain edges, `parallel_of` members and data references. A `condition`'s branches count toward the EDGE total above but **not** toward width: exactly one is taken, so they are alternatives rather than concurrent work |
| `max_parallel` | 64 | the authored value (omitted ⇒ **8**) |

### Runtime limits

The engine also limits a run to **500 node dispatches**, counted from
`node:started` in the durable log. Fan-out and `max_parallel` are checked before
execution under the admission ceilings above.

The three **size bounds** below apply as values are produced during execution
([ADR-0087](../../decisions/0087-consumed-streams-size-bounds-and-run-retention.md) §2).
A breach fails the node or run mid-flight.

| What | Bound | Measured on |
|---|---|---|
| One node's output | 256 KiB | serialised, at the durable boundary |
| Total workflow state | 4 MiB | every node output, summed |
| One durable event | 1 MiB | serialised — **a terminal event is exempt**, see below |

An output or state breach fails the NODE with a typed `validation` error naming the field, the size and the
limit — never a truncation, because half an output silently flowing into the next node's template is a wrong
answer that looks like a right one. The durable-EVENT breach is different in shape and worth stating rather
than glossing: it is raised at the emit choke point, where no node is in scope, so it fails the RUN through
the engine's internal backstop and surfaces as `run:failed` with `internal` rather than as a per-node
`validation`. All three sizes are measured on the value that reaches the boundary — an inline media part
counts as the `media://` handle it becomes, not as its base64. **A terminal event is exempt — not measured, and
never refused**: a run that cannot publish its terminal is worse in every way than one that wrote an oversized
final event, and exactly-one-terminal
([ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)) outranks every size
rule here. So a terminal event has no size bound in either direction, which is a deliberate hole and not an
oversight.

**One documented deviation: a human-gate decision payload is COUNTED, not refused.** A gate payload is a node
output and is added to the workflow-state total like any other, but its own 256 KiB breach is not raised — by
the time it is measured the gate is already resolved and its vertex already marked completed, so refusing there
would strand a resumed run with no terminal. An oversized payload is therefore caught by the run-level total at
the next node that adds to it; a gate that is the run's LAST node is not caught at all. Recorded in
[ADR-0087](../../decisions/0087-consumed-streams-size-bounds-and-run-retention.md) Correction 5 and open in the
`W3` residuals.

Agent-scoped ceilings — `retry.max`, `fallback_chain` length and per-entry `max_attempts` — live with the
agent that declares them; see [agent-yaml-spec.md](agent-yaml-spec.md). A workflow is checked against them for
every agent it resolves, so an agent file rejected by `relavium chat` is rejected by a workflow too.

## Edges

Edges are explicit directed connections. An edge from a `condition`/branching node uses the `nodeId:handleName` form to reference a named output handle/branch. **A plain (handle-less) edge whose `from` is a `condition` node is rejected at parse** — a `condition` routes only via its `branches[].target_node` (and the optional `nodeId:when` handle edge), so a handle-less edge from it is either redundant with a dependency already materialized from a branch target, or it names a downstream the branch selection never activates (a silently dead node). Use the `nodeId:when` form, or rely on `branches[].target_node` alone (the routing edge is materialized either way).

```yaml
edges:
  - from: input
    to: fan-out
  - from: fan-out
    to: security-scan-node
  - from: severity-gate:true        # branch handle (the `when` value) on the condition node
    to: human-approval
  - from: severity-gate:false
    to: synthesize-report
```

| Field | Required | Notes |
| --- | --- | --- |
| `from` | yes | Source node id, optionally `nodeId:handle`. |
| `to` | yes | Target node id. |
| `label` | no | Display label. |
| `condition` | — | **REJECTED at parse in v1.0** — the field was accepted by the schema and read by nothing, so it silently did nothing; use a `condition` NODE ([ADR-0093](../../decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md)). |
| `data_mapping` | — | **Reserved / engine-internal in v1.0** — not an authored field; reshape state via a `transform` node or a custom `merge_fn` instead. |
| `on_error` | — | **Reserved (forward-compat; not authorable in v1.0)** — see the reservation note below. |

> **Reserved: `on_error` error-routing edges.** A per-node error port — an edge kind that routes a
> node's *failure* (rather than its output) to a designated handler branch — is **reserved** for a
> post-v1.0 schema revision: the slot is named in this contract so adding it later is additive, but
> there is no v1.0 authored field and no Phase-1 engine handler. Authoring `on_error` today is
> rejected at parse like any unknown key
> ([ADR-0023](../../decisions/0023-strict-authored-yaml-validation.md)). *Considered for v1.0 and
> deliberately deferred:* v1.0 failure semantics stay the simple, predictable pair — per-node
> `retry` plus run failure (a required node is never silently skipped) — and graph-level error
> routing interacts with fan-in strategies, gate timeouts, and checkpoint/resume in ways that
> deserve their own design pass, recorded in a future ADR before the engine grows a third failure
> path.

## Complete example

A three-stage code review: a parallel security scan and style review, a merge, a severity-driven condition, a human approval gate, and a synthesized markdown report.

```yaml
# .relavium/code-review-pipeline.relavium.yaml
schema_version: '1.0'
workflow:
  id: code-review-pipeline
  version: '1.2.0'
  name: Code Review Pipeline
  description: |
    Three-stage code review: security scan, style review, and human approval gate.
  tags: [engineering, review, security]

  trigger:
    type: file_change
    file_change:
      glob: 'src/**/*.ts'
      debounce_ms: 2000

  inputs:
    - name: file_path
      type: file_path
      required: true
      description: Path to the TypeScript file to review
    - name: reviewer_email
      type: string
      required: false
      default: 'team@example.com'
      description: Email to notify when human gate is reached

  context:
    - key: focus_area
      value: 'security vulnerabilities and type safety'
    - key: code_content
      value: '{{inputs.file_path | read_file}}'

  agents:
    - id: security-scanner
      name: Security Scanner
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: |
        You are a security-focused code reviewer. Analyze the following TypeScript
        code for security vulnerabilities, injection risks, and unsafe patterns.
        Return a JSON object: {issues: [{severity, line, description, fix}], score: 0-10}
      temperature: 0.1
      max_tokens: 1024
      retry:
        max: 3
        backoff: exponential
      fallback_chain:
        - model: gpt-4o
          provider: openai
          max_attempts: 2

    - id: style-reviewer
      name: Style Reviewer
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: |
        You are a TypeScript style and architecture reviewer. Return JSON:
        {suggestions: [{type, line, message}], overall_grade: A|B|C|D|F}
      temperature: 0.2
      max_tokens: 1024

    - id: report-synthesizer
      name: Report Synthesizer
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: |
        Combine the security scan and style review results into a single,
        readable markdown report suitable for a pull request comment.
      temperature: 0.3
      max_tokens: 2048

  nodes:
    - id: input
      type: input

    - id: fan-out
      type: parallel
      parallel_of: [security-scan-node, style-review-node]

    - id: security-scan-node
      type: agent
      agent_ref: security-scanner
      prompt_template: |
        Review this TypeScript file for security issues:
        ```typescript
        {{ctx.code_content}}
        ```
      timeout_ms: 60000

    - id: style-review-node
      type: agent
      agent_ref: style-reviewer
      prompt_template: |
        Review this TypeScript file for style and architecture:
        ```typescript
        {{ctx.code_content}}
        ```
      timeout_ms: 60000

    - id: merge
      type: merge
      merge_strategy: object_merge

    - id: severity-gate
      type: condition
      expression: 'run.outputs["security-scan-node"].score < 7'
      branches:
        - when: true
          target_node: human-approval
        - when: false
          target_node: synthesize-report
      default: synthesize-report

    - id: human-approval
      type: human_gate
      gate_type: approval
      assignee: '{{inputs.reviewer_email}}'
      message_template: |
        Security scan flagged issues in {{inputs.file_path}}.
        Score: {{run.outputs["security-scan-node"].score}}/10.
        Issues found: {{run.outputs["security-scan-node"].issues | length}}.
        Approve to continue to report generation, or reject to halt.
      timeout_ms: 86400000
      timeout_action: reject

    - id: synthesize-report
      type: agent
      agent_ref: report-synthesizer
      prompt_template: |
        Security results: {{run.outputs["security-scan-node"] | json}}
        Style results: {{run.outputs["style-review-node"] | json}}
        Human gate decision: {{run.outputs["human-approval"].decision | default("not required")}}
      timeout_ms: 45000

    - id: output
      type: output
      output_format: markdown

  edges:
    - { from: input, to: fan-out }
    - { from: fan-out, to: security-scan-node }
    - { from: fan-out, to: style-review-node }
    - { from: security-scan-node, to: merge }
    - { from: style-review-node, to: merge }
    - { from: merge, to: severity-gate }
    - { from: 'severity-gate:true', to: human-approval }
    - { from: 'severity-gate:false', to: synthesize-report }
    - { from: human-approval, to: synthesize-report }
    - { from: synthesize-report, to: output }
```

## Validation and versioning rules

- The file is parsed and validated against `WorkflowSchema` (Zod, in `@relavium/shared`) at load time; invalid files throw a `WorkflowValidationError` and never start a run.
- The YAML text is decoded before any schema check by the one hardened profile of [ADR-0035](../../decisions/0035-yaml-parser-dependency.md), shared by the workflow and the agent parser (YAML 1.2 core; no anchors, aliases or merge keys; a duplicate key is refused), and a fault there is a syntax error (`WorkflowSyntaxError`, or `agent_syntax` for an agent), never a validation issue. The decode is bounded by structure, not only by size: before the library composes anything, one linear pass counts the source's structural characters (every line break, `,`, `:`, `-`, `[` and `{`; a count that over-counts, so it is a sound upper bound on the nodes the library will build), and a source with more than 120,000 of them is refused with the fixed message `the document is too large to read safely` (the YAML library's error code `RESOURCE_EXHAUSTION`, no line and column, nothing authored in it). A document's character cap does not bound its decode cost, because that cost follows the number of nodes; the count does. A legitimate file is hundreds of times below the bound (the repo's own workflows and agents are 66 to 223 tokens; a workflow at every admission ceiling, 500 nodes and 2,000 edges, is about 16,000), and a prose prompt of the full 2 MiB character cap passes; only a source denser than about 5.7% structure (a long list of short items) does not. A fault in the decode's own duplicate-key bookkeeping is the typed `YamlDecodeInvariantError`, which the parsers report as `not valid YAML`, never as a document that passed. The CLI's catalog scan also charges the same count per scan, against 200,000 (see [`relavium list`](../cli/commands.md#relavium-list)).
- Authored validation diagnostics name field paths and schema-derived reasons (expected types/literals, enum choices and structural constraints). Field locators may name validated declared identifiers; reasons do not echo rejected scalar/enum/literal payloads. Standalone agent parsing uses the same reason authority while preserving `AgentParseError.fields`. Duplicate MCP-registration diagnostics do not repeat the registration identities.
- `schema_version` is the migration anchor. The format is a public API: breaking changes require a new `schema_version` and a migration tool. Add new optional fields freely; never repurpose or remove an existing one within `'1.0'`.
- Node `id`s must be unique within a workflow and are referenced by edges, conditions, templates, and `run.outputs`.
- Relavium resolves configured provider credentials from the OS keychain at call time and does not insert those values into YAML. Arbitrary authored strings can nevertheless contain credentials: schema validation is not content redaction. `secret` inputs are caller-supplied values admitted under [ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md), not automatic keychain lookups. MCP-server `env` uses its separate named-secret resolver; author `{{secrets.*}}` placeholders rather than literals. The CLI's [bounded authoring/snapshot review](../cli/commands.md#relavium-import--relavium-export) emits value-free notices at create/import/run and preserves the parsed document and admitted augmented snapshot faithfully. A clean review is not proof that the content is safe to share. See [key custody and content retention](../desktop/keychain-and-secrets.md).

For the run-time event stream a workflow produces, see [sse-event-schema.md](sse-event-schema.md). For how a run is scheduled and executed, see [../../architecture/execution-model.md](../../architecture/execution-model.md).

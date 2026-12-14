# ADR-0219: Read static pages as bounded live evidence

- **Status**: Accepted
- **Date**: 2026-12-13
- **Related**: [Dependency standard](../standards/architectural-principles.md#9-build-in-house-minimize-third-party-dependencies), [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md), [ADR-0216](0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md), [ADR-0217](0217-bind-chat-network-access-to-the-reviewed-request.md).

> Amended 2026-12-14: [ADR-0224](0224-review-built-in-web-requests-at-use.md) changes built-in interactive Web availability and approval at use. Other scopes retain the decisions below.

## Context

A search result can describe an older guide or omit a unit. Comparing
the guides requires independent reads and a way to inspect the passages.
An HTML response can contain scripts, hidden copies, navigation and
broken markup. Keeping the response, following a redirect or invoking
a browser would enlarge both the disclosure and the lifetime of data.
General HTTP already belongs to authored tools and workflows.

## Decision

Use a dedicated host projection of the original `http_request` definition
only for the recognized built-in chat agent. Bind one credential-free
HTTPS GET to the reviewed request, exact project origin and model
recipients within the [invocation ceiling](../roadmap/phases/mvp-7/web-execution.md#g30-and-the-invocation-lifetime).
Preserve the authored and workflow contracts. Require a new version of
[Auto acceptance](../reference/cli/command-permissions.md#the-acceptance)
before this additional unattended action. Keep activation closed until
[qualification](../roadmap/phases/mvp-7/qualification.md).

Bind each project choice to a host generation shared across projects.
Pin eligible generations at invocation start. Reconcile durable
generations with the validated standard global source at initial load
and refresh, including a verified empty set. Retire an absent host and
retire before publishing a managed removal. A re-added name requires
both a fresh invocation and fresh project selection. Even a new selection
in a second terminal cannot replace the first terminal's pinned generation.
Missing or inconsistent proof withholds the capability. A failed read
suspends use. Neither a transient failure nor an alternate config proves
removal from the standard source.
Use the same private authority, revision checks and admission claim as
[search](0217-bind-chat-network-access-to-the-reviewed-request.md).
A project withdrawal need not affect another project. Global removal
can retire many choices without an unbounded scan of projects.
Recheck at admission. Restrictive publication can survive a failed file
write and must be disclosed. An external removal restored entirely
between observations remains undetectable.

Select **parse5-sax-parser** for controlled integration as a lazy CLI
runtime dependency. Record its pin in the [stack](../tech-stack.md)
with integration. Require [dependency review and packaged proof](../roadmap/phases/mvp-7/baseline.md#page-extraction-and-interaction-choices)
and the [extraction rubric](../roadmap/phases/mvp-7/qualification.md#answer-and-extraction-quality)
before adoption. The [local comparison](../roadmap/phases/mvp-7/implementation-log.md#local-trials-before-activation)
favored incremental token consumption. It lets the host yield and
cancel between slices, discard excluded regions and bound active
structure without constructing a full document tree. Keep extraction,
response classification and evidence limits in Relavium. Never execute
markup or fetch subresources. Treat extracted passages as untrusted
tool content and label incomplete evidence.

A hand-written tokenizer would have to reproduce HTML state transitions,
entity handling and recovery from malformed markup. The full parse5 tree
recovers HTML structure more faithfully but retains the entire structure and
cost more on malformed samples. A browser adds scripts, state and extra
network activity. Limiting reads to plain text excludes common guides.

Assign live identities in the host. Retain only [bounded observations](../roadmap/phases/mvp-7/web-execution.md#outcomes-and-data-lifetime)
within a chat generation. Match a structured hit and read only by their
exact validated request URL. A read requires a successful response with
[usable extracted content](../roadmap/phases/mvp-7/web-execution.md#extract-useful-text).
Preserve the hit, mark excerpts, distinguish retrieval and publication
times and identify manual reads independently. Redirects, failures and
empty or unreadable responses remain [attempts](../roadmap/phases/mvp-7/experience.md#3-read-an-answer-and-inspect-its-evidence).
Server text cannot supply structured permission candidates. A model
citation cannot mint a source. Keep inspection inert and separate from
granting access. A durable source cache would turn failed calls, sensitive
queries and stale content into a second history. Keep only the existing
[content-free receipt](0128-content-free-tool-receipts-ground-later-chat-turns.md)
on the durable tool path.

## Consequences

### Positive

- The operator can compare a claim against the original search result
  and the passages actually retrieved.
- Offline chat startup need not load an HTML parser. The shared engine
  gains no platform import or dependency on a document model.

### Negative

- Token order can differ from a browser's repaired tree. Bound nesting
  and work, omit ambiguous content conservatively and test passages,
  associated units, empty pages and cancellation against a fixed corpus.
- The new package brings transitive code. Check release age, the frozen
  dependency graph, production audit, package closure and installed
  execution. Keep the parser outside general HTTP and the engine.
- Details expire after eviction or a chat rebuild. Explain expiration
  without re-fetching. Ordinary user messages, assistant prose and
  terminal scrollback can still preserve links or facts.

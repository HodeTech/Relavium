# MVP-12 unit 7B — Keep a search understandable when a service stops

> [Development results](results.md#entry-decisions-and-shell) · Plan · CLI Web and permissions · Full D64 review plus MVP-7 qualification · [Phase](../mvp-12.md) · [Setup](access.md) · [2026-12-14 service assessment](../../../analysis/account-free-search-2026-12-14.md)

**Unit 7B** will show one selected service, a recoverable limitation, source and attempt details, a visible off switch and a local alternative. **Hold automated switching** because the [service assessment](../../../analysis/account-free-search-2026-12-14.md) could not qualify two independent account-free backups. This is the stop condition in the [operator notes](findings.md#input-inventory). Do not draw a working backup checkbox, imply that opening the CLI contacts Exa or count personal credits as a fallback.

[ADR-0215](../../../decisions/0215-offer-account-free-search-through-one-selected-route.md) still governs the route. [ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) resolved the D90 design review. Activation evidence remains separate. [MVP-7](../mvp-7.md) owns transport, qualifications and any later ordered execution. The following extends the [two-service option](../mvp-7/search-routing.md) as a **conditional design** for up to three recipients. It grants no network access.

## Single-service experience

Keep route and eligibility on adjacent lines, e.g. **Without an account · Exa MCP** and **Available on request** for the [standard development build](../mvp-7/results.md#activation-and-handover) without a prior choice. Show **Off** for an explicit withdrawal. For a limited search say **Exa limited · no other service contacted** only from matching evidence. Otherwise use **Could not confirm a response · your query may have been sent**. Inspecting the status never resubmits the phrase. Offer a local continuation, a direct read of a user-supplied URL if eligible, and an explicit settings change between turns. Never automatically submit an old request after a change. Report an uncertain key charge independently. Retain the user's draft.

### Acceptance for unit 7B

Run the [controlled journey](verification.md) in Home and standalone chat in both renderers. Use one synthetic recipient and a second receiver that must observe zero requests. Record the build, displayed state, number of sends, any possible charge, evidence shown and draft after return.

| Case | Expected observation |
|---|---|
| Inspect availability before searching and after withdrawal | No contact on inspection. After Off a stale call makes no send. |
| Reviewed success or confirmed service limit | One search, one named recipient and an accurate result or limit. No backup and no automatic retry. |
| Disconnect after admission | One possible send. Report uncertainty and preserve the draft. A local continuation or a settings change sends nothing. |
| Selected keyed account and uncertain settlement | Expose the possible charge separately. No automatic switch or resubmission. |

Require matching UI and receiver evidence, including refusal and cancellation. Keep acceptance open until the results and separate security review are recorded.

## Conditions for a later ordered choice

1. Qualify each candidate independently against the [study](../../../analysis/account-free-search-2026-12-14.md) and MVP-7 thresholds. Record endpoint, operator, upstreams where known, maintenance owner, allowable usage, schema, independently identifiable terminal status, revocation, activation and rollback evidence. Recheck whether shared infrastructure defeats the intended redundancy. An unverified claim of independence fails this check.
2. Supersede ADR-0215 before changing dispatch. Reconcile ADR-0216, ADR-0217, the unattended risk version, per-recipient authority and tier-3 settlement. Preserve existing single choices on upgrade. Update the [built-in](../../../reference/shared-core/built-in-tools.md), [MCP](../../../reference/shared-core/mcp-integration.md), [effect journal](../../../reference/shared-core/effect-journal.md), [chat](../../../reference/cli/chat-session.md), [settings](../../../reference/cli/settings.md) and [permission](../../../reference/cli/command-permissions.md) references at implementation. No dependency is needed for the plan.
3. On a new opt-in selection show **Exa first → first approved backup → second approved backup**. Replace generic labels with qualified names, operators and destinations before actual use. Disclose that the same phrase can reach up to three independent recipients, along with exact fields, costs, limits, model delivery and the sole triggering condition. Allow **Exa only**, individual opt-out, and **Turn off Search**. Start additions unchecked. Saving cannot create a missing grant. Disabling the primary stops this choice. A user who wants a different primary must deliberately change setup.
4. Ask and Accept edits review the complete conditional disclosure once, with the ability to narrow to first only before approval. If the review cannot show the full plan, withhold approval. A current eligible Auto choice permits the exact ordered subset without runtime cards, extra reviewer, per-chat renewal or any extension of authority. Plan, workers, automatic worker delivery, unattended workflows, one-shot and unsupported renderers gain no new capability. No BYOK, automatic upgrade, managed gateway, operator server, general MCP or fetch path joins the sequence.

## Execution and feedback for that future option

Keep the decision deterministic and independent of rendering. `apps/cli/src/web/project-search.ts` today validates a single route. Give a later ordered selection a distinct reviewed version. Freeze exact normalized recipient identities, active subset, mode, model plan, risk acceptance, budget and a single phrase using `search-request.ts`. Prepare protocol-specific request bodies without translation, enrichment, new terms, history or location. Test equality through serialization, including dotted I, composed and decomposed Turkish characters. Share no headers or credential source with keyed requests.

The CLI's pure planner takes immutable facts and a clock. The host revalidates and dispatches. Keep exact MCP discovery, tool and call identity at `packages/mcp/src/sdk-http.ts` and `result.ts`. A normal MCP call cannot invoke a backup. No network APIs in core or new provider SDK. Journal each physical operation with independent identity and a content-free association to the lookup. Settle before advancing. Count each send against the current turn allowance with a maximum of three for this lookup, one per approved operator, one 15-second total deadline within the turn budget, no parallel calls, sleeps, retries or probes. Human approval wait is outside the network clock. Never reset the budget on a model retry.

| Observed fact | Decision |
|---|---|
| Valid usable response | Stop immediately. Attribute the serving source. Preserve suggestion versus page provenance. |
| Valid empty list, weak match or partial evidence | Stop and disclose the limitation. A quality score cannot authorize another disclosure. |
| Verified provider quota on the exact settled search operation | Only then advance once to the next enabled, eligible, reviewed recipient within budget. Repeat the same rule at the second. Honor a verified waiting period. A known wait can skip that exact approved route in a fresh plan. No shared-IP quota estimates. |
| Disabled backup before planning | Exclude it and show the remaining order. Primary disabled, missing trust or changed proof stops the affected plan. A mid-operation revocation, cancellation, mode or recipient change invalidates outstanding sends. |
| Invalid phrase, local denial or exhausted budget | No send beyond the point of refusal. No alternate path. |
| Timeout, connection loss, malformed response, untrusted quota prose, unrelated 429, 401/402/403 or 5xx | Stop. A disconnect cannot establish non-execution. Access refusal must not be routed around. Even a service error needs a proven settled, contractually safe condition before a later decision could broaden the allowlist. |
| All eligible entries exhausted | State the last proven reason and actual recipients. No automatic account use or background retry. Preserve any uncertainty on restart. |

Use a single changing line **Exa limited · Trying B** and a final **Search completed · C · 2 limited**. Inspect in order with provider, status, elapsed time, sent/possibly sent/skipped and serving source. A queued operation is never labelled sent. Use local live evidence only for the query and result. Keep raw queries, objectives, data, keys and vendor errors out of persistent operational records, analytics and diagnostics. A submitted user message can separately remain in the chat.

## Controlled tests before activation

A, B and C are isolated test receivers. Use a real SDK handshake for A and protocol-faithful fixtures for each other profile. Never force a live service to throttle. Assert receiver count, exact body, ledger, model handoff, displayed status, history and spent time against the same clock.

| Fixture | Expected search sends |
|---|---|
| Current single selection, A successful or limited | A once. No hidden B/C. |
| Approved A/B/C, A succeeds, empty or weak | A once |
| A limited, B succeeds | A, B |
| A and B limited, C succeeds | A, B, C, with C as sole result source |
| All limited | A, B, C and stop |
| B disabled before planning, A limited | A, C if C explicitly approved |
| A disabled, invalid input or cancelled before send | None |
| Auth error, unrelated 429, malformed, timeout or service error at A or B | Stop at failing receiver, even if the body says “quota” |
| Revocation, cancellation or deadline between attempts, one turn slot left, crash after A | No additional send. No replay on restart. |
| Eligible Auto, backup authorized, A limited | A, B with zero approval cards. Positive receiver evidence required. |
| Eligible Auto, A only, paid and self-hosted connections configured | A only, no credential access |
| Ask narrowed to first, Plan, web fetch or unrelated MCP | Only A for narrowed Ask. No search sends for other cases. |

Measure median and p95, CPU, cancellation, time to first usable evidence and recipients per lookup separately for warm and cold runs. Treat any surprise recipient, automatic charge, duplicate send or grant after rollback as a release blocker. Revert the ordered capability independently without promoting another service. These rows are **future tests**, separate from [current verification](verification.md).

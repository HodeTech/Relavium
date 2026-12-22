# ADR-0246: Reserve answer space on the reviewed Savant connection

- **Status**: Accepted
- **Date**: 2026-12-18
- **Related**: [Account limits](0208-provider-account-limits-govern-uncapped-byok.md), [interactive attempts](0227-use-provider-evidence-for-interactive-catalog-models.md), [workers](0228-keep-interactive-model-support-on-the-chat-deployment.md), [budget admission](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission), [workflow admission](0239-allow-bounded-catalog-attempts-in-workflows.md), [required reports](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [request evidence](../reference/shared-core/llm-provider-seam.md#what-must-be-normalized)

## Context

A response can spend its full allowance on reasoning and return no
answer. The [direct Chat Completions guidance](https://docs.subq.ai/endpoints/chat-completions-api/)
checked on 2026-12-18 recommends omission or more than 16,000 tokens.
Omission leaves the charge harder to bound. A context maximum alone
cannot tell the client how much room a particular prompt leaves.
Requesting the full four million tokens would leave no room for input.
Keeping 4,096 for every request can exhaust the allowance before an
answer. The client chooses 16,384 to exceed the recommended threshold
while retaining a finite request bound.

## Decision

Apply a client preference to governed Chat Completions attempts only
on the approved personal keychain
deployment of `subq-savant-1.4` on SubQ's default direct HTTPS Chat
Completions route. Require the packaged deployment, documented reasoning,
approved declaration and active key binding. The [route check](../../apps/cli/src/providers/shared-output-window.ts)
defines the exact match. Preserve all existing restrictions on who may
invoke the route. Never infer eligibility from a model name or a proxy.

With no explicit allowance and more than 16,384 tokens of context,
prefer 16,384. Keep the 4,096 default on narrower windows. Respect
a smaller declared or account bound. Preserve feasible explicit requests
on either side of the preference. Reject requests over a declared maximum.
Use the account-limited output allowance and full approved input ceiling
in metered reservations. Preserve strict
price checks, account exclusions and the person's spending limits.
An unpriced attempt without a cap retains its unverified status.

On this exact provider, route, model and endpoint, check input and output together even
without the preference. Bound their sum by the tighter of the four
million token window and applicable limits. Check the estimate at
admission and the serialized request again before transport. Use
UTF-8 bytes as a conservative estimate of input size. Explain how to
reduce a request that does not fit. Never silently drop the output
bound. Check reported usage against the shared ceiling, counting
overlapping categories once. An overrun leaves usage uncertain.

Keep existing deadlines. The byte estimate cannot prove tokenization
or image cost. Independently admitted image input can encounter the
guard. No new media path opens for workflow nodes. Connection probes,
other deployments, effort, tariffs and the catalog format stay unchanged.

## Consequences

### Positive

- Both the operator and the engine can distinguish a requested
  allowance from a terminal stop and the resulting answer.
- A future hard maximum cannot silently become the default request
  on the qualified route.

### Negative

- A larger reservation can require earlier budget confirmation. With
  no cap, a longer answer can cost more or reach a billed timeout.
  Authors can request a smaller allowance with `max_tokens`.
- The byte estimate can refuse a request that tokenization would fit.
- A larger allowance cannot guarantee a useful or complete answer.

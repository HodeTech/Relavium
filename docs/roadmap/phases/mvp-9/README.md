# MVP-9 supporting plans

> Last updated: 2026-12-13

[MVP-9](../mvp-9.md) owns scope, accepted checkpoints and release evidence for
[provider](../../../glossary.md#providers--tools), model and MCP management.
[Current state](../../current.md) owns delivery order. Revision 2 records the
[design decisions for all 16 findings](provider-model-redesign.md#review-disposition).
The accepted ADRs and the implementation gates remain separate.

| Start here | Question |
|---|---|
| [Implementation log](implementation-log.md) | What has landed locally and what did the checks establish? |
| [Qualification on 2026-12-13](qualification-2026-12-13.md) | Which provider and model changes are usable today, how were they measured, and what still blocks activation? |
| [Provider and model redesign](provider-model-redesign.md) | What should change across the packages, in which order, and how do we retire the duplicate paths? |
| [Selection, execution and recovery](provider-model-execution.md) | Which state survives a route change, a tool round, an update or a restart? |
| [Baseline and reproductions](provider-model-evidence.md) | What happens in the checked-out clients, where do decisions diverge, and what did we measure? |
| [Catalog delivery](catalog-delivery.md) | Which data can the publisher promote, how does the client adopt it, and how do the two repositories recover? |
| [User journeys and qualification](provider-model-journeys.md) | What should someone see and be able to do, and how do we prove correctness, speed and observability? |

These pages describe the target design inside V1–V7. They leave the canonical contracts,
implementation history, delivery sequence and outstanding qualifications in place.

## Related records

- [MVP-9 packaged catalog handover](handover-2026-12-15.md)
- [Provider and model review corrections](pr-106-corrections.md)

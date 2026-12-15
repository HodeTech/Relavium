# MVP-12 — A readable CLI that keeps work in view

> Planned · 2026-12-14 · Phase 2.6 · M3.5 · [Live order](../current.md#next-work--the-cli-mvp) · [Unit guide](mvp-12/README.md) · [Evidence and acceptance](mvp-12/verification.md)

A developer asks nine workers to review a change. The chat shows **one launch line**. One worker has a question. The developer opens Activity, follows the branch to that worker, reads the assignment and checks which model actually ran. After the answers arrive, a report cannot be written. The developer can tell what was saved, what the next message can use and how to finish without repeating earlier work.

That is the first demonstration. The second starts from a clean Home. Run a sample without an account, connect a model, enable an eligible search, inspect a server's tools, allow one, withdraw it, then return to the same draft. A person should be able to complete both journeys by keyboard in colour or monochrome. See the [design samples](mvp-12/palette.md) and [finding register](mvp-12/findings.md).

## Scope and position

MVP-12 follows [MVP-7](mvp-7.md) and the [MVP-9 handover](mvp-9/qualification-2026-12-13.md), before MVP-10 release work. Use the [PR #107 merge](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15) as the first integrated baseline. [Unit 0](mvp-12/verification.md#unit-0--capture-before-changing-behaviour) can start while production checks continue. Reconfirm all affected routes against the integrated revision before editing them. This plan does not declare any profile qualified, alter a current grant, close an older evidence obligation or release a product.

- **In scope** are the two chat hosts, Home, interactive run and consent flows, human shell output, accessibility, the model and access journeys, plus bounded changes in the engine and storage needed to explain or recover a turn. Maintain existing scripting and network boundaries.
- **Outside this increment** are a desktop or extension implementation, a shared UI package, full translation, general custom themes, durable worker execution, autonomous replay, broader child permissions, new search recipients without qualification and the paused Wave 3 compatibility launch. The [register](mvp-12/findings.md) names the destination for each remaining item.
- Keep the [current CLI references](../../reference/cli/README.md) about the running build. Text frames here illustrate intended interactions. Record the actual contract and measured evidence in the implementation change. Where a drawing abbreviates a control, the written behaviour governs.

## Decisions

| Decision | Consequence a person can see |
|---|---|
| [ADR-0220](../../decisions/0220-use-shared-terminal-roles-and-a-readable-content-grid.md) | Readable decisions and body text, a single grid, optional soft cyan, mint, amber, rose and lavender accents on light or dark terminals. |
| [ADR-0221](../../decisions/0221-protect-unsent-work-and-keep-decisions-in-context.md) | One idle interrupt cannot silently erase unsent work. The reader can scroll behind a pending decision, answer an input gate and run a real local sample. |
| [ADR-0222](../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md) | One summary, inspectable worker ancestry, explicit delivery evidence and a bounded correction path. The user controls reuse. |
| [ADR-0223](../../decisions/0223-separate-configuration-from-effective-access-in-the-cli.md) | Settings configures Web. Permissions explains and withdraws effective access. MCP shows tool identities without an implicit connection. |
| [Retain ADR-0215](../../decisions/0215-offer-account-free-search-through-one-selected-route.md) | [No two qualified anonymous backups](../../analysis/account-free-search-2026-12-14.md). Keep the reviewed recipient and expose the reason for a stop. A conditional plan protects future work. |

## Delivery order

The numbers identify work, not a requirement to finish a large unit before addressing a more consequential smaller change. Each row has a stopping point, a testable outcome and an owning document. **Start with 0. Then 1a, 1b, 2a, 6.2 and 6.3** alongside the ordinary-file reproduction in 4A. Complete a runnable slice through both hosts before migrating the next screen.

```mermaid
flowchart TD
    A["0 · baseline and fixtures"] --> B["1 · terminal primitives"]
    A --> C["3C–F · grants, evidence and catalog"]
    A --> D["4A · pre-effect correction"]
    A --> L["10.1 · terminology and section inventory"]
    B --> E["2 · chat and draft protection"]
    B --> F["6 · reviews and gates"]
    E --> G["3A–B · Activity"]
    C --> G
    D --> H["4B–D · continuity"]
    G --> H
    F --> H
    E --> I["5 · Home and discovery"]
    L --> I
    F --> J["7 · access"]
    L --> J
    J --> K["8 · MCP tools"]
    I --> M["9 · human CLI output"]
    K --> N["10 · management parity"]
    I --> N
    H --> O["11 · qualification"]
    M --> O
    N --> O
```

**Ownership** names the responsible implementation area. Each evidence row records the implementing and reviewing people or agents when assigned. The linked unit describes the work. For [D64](../current.md#next-work--the-cli-mvp), **Full** requires the rigor pass, a fresh cumulative review with no blocker, high or medium finding and a separate security sitting. **Milestone** covers the remaining changes. **Evidence** identifies baseline collection and **Integrated** checks the assembled result. Neither replaces review of a sensitive change.

| Unit | Responsible area | Deliverable and exit proof | Review |
|---|---|---|---|
| 0 · [Baseline](mvp-12/verification.md) | CLI verification | Freeze build and command inventory. Capture the two journeys, failing examples, widths and delivery observations with controlled fixtures. | Evidence |
| 1 · [Terminal system](mvp-12/visual-system.md) and [palette](mvp-12/palette.md) | CLI renderer | Protect scrollback and terminal exit, paint all decision keys, bound geometry, share a real field editor and prove effective colours. | Full for fields, evidence and terminal sinks |
| 2 · [Chat](mvp-12/transcript.md) | CLI chat | Save the draft on an accidental interrupt. Read a streamed answer, a tool failure and a copy result in either renderer. | Full for input and untrusted output |
| 3 · [Delegation](mvp-12/delegation.md) | CLI delegation | Verify actual grants, glob scope and controlled workflow discovery. Replace nine starts with one row. Find a grandchild, its assignment, effort and status. | Full |
| 4 · [Recovery](mvp-12/recovery.md) | CLI session host and core | Compare ignored and visible siblings. Correct only a proven preparation failure. Show saved, available, sent and unknown separately. Attach a reviewed result once. | Full |
| 5 · [Home and discovery](mvp-12/entry-and-discovery.md) | CLI Home | Run a local sample, find Help and Runs, review export, return to the right chat, survive setup and history errors. | Full for startup, export and approvals |
| 6 · [Reviews and questions](mvp-12/reviews-and-questions.md) | CLI approvals | Read context without answering. Complete a parked input gate. Correct early-key messages and inspect or withdraw consent. | Full |
| 7 · [Settings, permissions and Web](mvp-12/access.md) and [search continuity](mvp-12/search-continuity.md) | CLI Web and permissions | Configure and inspect separately. Demonstrate exact effective status, off, expiry, cancellation and return. Keep unqualified switching closed. | Full plus MVP-7 |
| 8 · [MCP](mvp-12/mcp.md) | CLI MCP management and MCP client | Test, browse, reopen, compare granted subsets, repair, detach, disable and remove. No network on browse. | Full plus MVP-9 and applicable MVP-7 gates |
| 9 · [Scripting](mvp-12/scripting.md) | CLI shell | Show what happened and what to do next. Compare plain, redirected, quiet and machine surfaces. Keep future parser work assigned. | Milestone unless D64 applies |
| 10 · [Management and terminology](mvp-12/management.md) | CLI settings | One vocabulary and effective-state model across provider, model, mode, budgets, undo and settings. | Full for sensitive paths |
| 11 · [Qualification](mvp-12/verification.md) | CLI verification | Publish the evidence register, real frames and dissenting or unresolved outcomes. Compare the assembled user journeys against the baseline. | Integrated |

## Implementation boundaries

- `apps/cli` owns presentation, operator permissions, orchestration, files and networking. Reuse renderer and popup owners. Keep the [Home](../../reference/cli/home.md) as the interactive entry point. A popup can inspect a state that only its existing authority owner may change.
- For new typed semantics start with `packages/shared` validation and [contract ownership](../../reference/contracts/README.md). Keep `packages/llm` provider types behind [the seam](../../reference/shared-core/llm-provider-seam.md). Use `packages/core` for pure policy and classified results with zero platform imports. Extend `packages/db` only for necessary bounded history with old-record tests. `packages/mcp` keeps the SDK and schema admission. `packages/authoring` keeps generated-definition validation. Implement the host only after its dependent behaviour is testable. Split cross-package commits by owner.
- Preserve [machine output](../../decisions/0049-cli-machine-output-contract.md), canonical event names and ordering. No new runtime dependency. An expanded permission, charge, data sink, unsupported platform or incompatible historical format cannot be waved through as visual polish.

## Phase acceptance

- [ ] All four urgent decision and data-loss clusters and all six special-review P0 items have passing reproductions or a documented, tested correction of the premise. Every remaining [source group](mvp-12/findings.md) has a disposition and an owner.
- [ ] The two demonstrations pass with real host wiring, controlled external services and explicit refusal paths. Read the results after interruption and restart. There are no unintended approvals, sends, data losses, duplicate effects or widened grants.
- [ ] Both pastel profiles and the terminal fallback are tested on light and dark samples. The same operations work in monochrome, inline, keyboard-only and assistive-technology trials. Report terminal-specific limitations.
- [ ] Real users can locate a worker, explain a permission and recover from a failure within the [task thresholds](mvp-12/verification.md). Missing evidence remains open.
- [ ] Each implementation unit has its tests, reference updates, review disposition, rollback proof and owner. MVP-7 activation, MVP-9 production qualification, release authorization and older platform obligations keep their own evidence. MVP-10 remains last.

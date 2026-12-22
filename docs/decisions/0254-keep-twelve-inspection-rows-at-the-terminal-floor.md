# ADR-0254: Keep twelve inspection rows at 80×24

- **Status**: Accepted
- **Date**: 2026-12-19
- **Related**: [Inspection screen](0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md), [popup host](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [layout](0220-use-shared-terminal-roles-and-a-readable-content-grid.md), [visual checks](../roadmap/phases/mvp-12/visual-system.md)

## Context

Section 7 of ADR-0148 called for fourteen body rows in the full
inspection popup at the minimum supported terminal size. The
implementation retained twelve. The 2026-11-28 correction in that
decision explicitly left the discrepancy open. The target tells
the reader what an approval concerns. The message area can explain
why an answer is unavailable. Both need room beside the evidence
and the actual controls.

## Decision

Under the maintainer's delegated MVP-12 decision authority, resolve
D1 and amend only the body-height requirement of ADR-0148 section 7.
At 80×24 keep the 78×23 inspection frame with a **twelve-row body**
before any additional rows. An Ask reason that occupies one row
leaves eleven for evidence. Warnings, search and wrapped headers
can reduce it further. Keep the target and message rows and use
paging for longer evidence.

Keep the same measured geometry for page construction, target
visibility, navigation and acknowledgement. A changed size requires
a new measured frame before approval. Preserve the existing width
cap and the separate rules for read-only details. This decision
does not change authority or the height of the docked approval card.

Removing the target and message would recover space at the point
of decision where readers need both. Moving labels alone cannot
provide the two extra rows. A taller frame would exceed the
available space at the supported floor.

## Consequences

> Amended 2026-12-20: separate the consequences of the
> [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
> layout correction. The row count and decision are unchanged.

### Positive

At the supported floor the target, message and controls stay visible
alongside the evidence.

### Negative

Long changes may require another page. Keep explicit progress,
the refusal path and the measurement checks. The [mounted
misfit tests](../../apps/cli/src/render/tui/inspection-popup-misfit.test.tsx)
exercise an extra row and a wider row. The [navigation cases](../../apps/cli/src/render/tui/tool-review-host.test.tsx)
compare the base page at 80×24 with fourteen rows at 80×26.
The
[geometry owner](../../apps/cli/src/render/tui/tool-review-screen.ts)
still governs the page. No runtime or storage migration is required.
Revisit the layout if a future frame can retain the same evidence,
message and controls at a larger reading height.

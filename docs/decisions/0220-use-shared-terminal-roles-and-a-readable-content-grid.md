# ADR-0220: Use shared terminal roles and a readable content grid

- **Status**: Accepted
- **Date**: 2026-12-14
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0145](0145-the-cli-has-one-surface-language.md), [ADR-0146](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md), [ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [MVP-12](../roadmap/phases/mvp-12.md)

> Amended 2026-12-23: [ADR-0144](0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md) applies these roles to unrecognized
> code fences and short inline code. [ADR-0146](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) applies the
> reading grid and emphasis to Home and chat.

## Context

The [Home and chat review](../roadmap/phases/mvp-12/transcript.md) found a 74-cell budget beside a 68-cell prompt at 80 columns. A long bold user message and coloured draft compete with the answer, while dim keys and status words can disappear. The operator prefers restful pastels. Terminals vary in background, colour depth and support for emphasis.

## Decision

Use one CLI-owned vocabulary of roles, one measured legend painter and one grid for related content. Follow [unit 1](../roadmap/phases/mvp-12/visual-system.md) and its [colour samples](../roadmap/phases/mvp-12/palette.md). Keep prose within 84 cells, ordinary grids within 96 and full inspection within 132. Surface-specific space for controls counts against those bounds. Reflowing a review must never unlock a hidden decision.

Use normal foreground for the draft and reading text, bold for the first visual row of the user's turn, and the reserved host margin for identity and notices. Use quiet accents for short actions and outcomes. Keep visual words, focus marks and operation scope without colour. Offer optional light and dark pastel profiles on capable terminals, terminal colours as the safe fallback and reduced motion independently. Keep inline progress event-driven. Test actual styles and actions in addition to screen text.

A single fixed pastel foreground would disappear on some light backgrounds. Colouring the entire transcript, adding heavier frames or depending on dim would reduce the space and contrast available for decisions. Defer a shared UI package until another product surface can validate the vocabulary. Preserve the [existing markup policy](0114-in-house-markdown-rendering-for-the-chat-transcript.md).

## Consequences

### Positive

- The same outcome is recognizable on a card, a tool row and a report. Existing terminal choices remain usable.
- Width, fit and reading order can be tested together, including the monochrome path.

### Negative

- Long values need more lines. Page evidence with explicit review progress and a stable anchor.
- Terminal overrides can change contrast. Keep a local preview, simple reset, ANSI fallback and a real-terminal qualification matrix.

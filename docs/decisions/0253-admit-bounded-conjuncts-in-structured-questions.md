# ADR-0253: Admit bounded conjuncts in structured questions

- **Status**: Accepted
- **Date**: 2026-12-19
- **Related**: [Structured questions and consent](0132-the-model-can-ask-the-user-a-structured-question.md), [terminal roles and layout](0220-use-shared-terminal-roles-and-a-readable-content-grid.md), [question contract](../reference/shared-core/built-in-tools.md), [terminal checks](../roadmap/phases/mvp-12/visual-system.md)

## Context

A model can supply the header, labels, descriptions and question in `ask_user`.
Each must fit the host's review surface. ADR-0132 limits a single
grapheme to four code points. This bounds work and prevents a long
run of Hangul jamo from forming one indivisible, exceptionally wide
unit. The same test can exclude ordinary language.

On the development Node 22 runtime the longest grapheme in each of
`स्वास्थ्य`, `राष्ट्रीय`, `রাষ্ট্র` and `ស្ត្រី` contains five or six code
points. The engine refused all four even in fields with enough bytes. Each
Hindi example takes 27 UTF-8 bytes, too long for a 24-byte header.
Changing how the terminal wraps them cannot help at that boundary.

## Decision

Under the maintainer's delegated MVP-12 decision authority, amend only the four-code-point rule in ADR-0132. Keep the limit of
four by default. Within **one grapheme returned by the existing
segmenter**, also admit the exact sequence letter, mark, letter,
mark, letter, with one optional final mark. Use Unicode general
categories L and M. This permits three linked letters with an
optional mark such as a vowel sign. A mark need not belong to the
same script. The exception accepts at most six code points.
Never concatenate adjacent segments to match the pattern.

The engine applies this check to model text on every surface. Preserve
the byte limits, normalization requirement, exclusions for invisible
and control characters, combining-mark limit, host glyph and key
restrictions, label uniqueness and reserved answers. Keep the current
rules for user-entered answers. An answer gives no permission. Apply the existing terminal filters independently. For example, a
wide spacing tone mark can be removed for display. Preserve the
original spelling of retained model text and selected labels in
answered records. [ADR-0133](0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)
still governs skipped headers, masking and retention.

Raising the general limit would also admit unrelated sequences.
A list of languages would depend on reliable language identification
for short labels. The structural exception can be checked with the
existing segmenter and bounded Unicode property tests.

## Consequences

### Positive

- The motivating words fit as labels, descriptions and question text. No language detection,
  extra dependency, schema change or new authority is needed.
- The original bound continues to apply to a long jamo cluster and
  any cluster outside the specified form.

### Negative

- Some larger conjuncts still require a shorter phrasing. Segmentation
  can vary with the host's ICU data. Older engines can reject a new
  live request that uses the exception.
- The structural rule cannot establish spelling, visual equivalence or
  terminal width. Check accepted and refused cases in core and measure
  the question at the terminal's minimum size in both renderers. Keep
  physical font and assistive technology checks separate.

import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { describe, expect, it } from 'vitest';

import type { EffortGateResult } from '@relavium/core';

import {
  capUsd,
  effortCappedNote,
  effortRejectedNote,
  effortTiersFor,
  effortUnavailableNote,
  effortWithheldNote,
  onceEffortNotice,
  reasoningFacts,
  reasoningWithheldByCapFor,
  unpricedModelNote,
} from './effort-notice.js';

/**
 * The withheld-tier notice channel (ADR-0071 §6) — the sentence, and the promise that it is said EXACTLY once.
 *
 * The gate turned a loud provider 400 into a quiet no-op. That is the better failure only if it is not quiet, and
 * an adversarial review found this channel wired at two of the nine places that build a session or an engine: a
 * `/clear`, a `/models` reseat, the bare Home, `agent run`, and `gate` all withheld in perfect silence.
 */
it('does not borrow official reasoning controls for an identical model on an inactive provider', () => {
  const model = 'claude-opus-4-8';
  expect(effortTiersFor(model, 'anthropic')).toContain('high');
  expect(effortTiersFor(model, 'example-relay')).toEqual([]);
  expect(effortRejectedNote(model, 'high', [], 'tui', 'example-relay')).toContain(
    'Reasoning effort is unverified for this connection',
  );
});

describe('effortRejectedNote — what the model refused, and what it would take', () => {
  it('names the refused tier AND the accepted ones, in canonical order', () => {
    const note = effortRejectedNote('gpt-5.4-pro', 'low', ['medium', 'high', 'max']);
    expect(note).toContain("does not accept reasoning effort 'low'");
    expect(note).toContain('it takes medium, high, max');
    expect(note).toContain('No tier is sent.'); // the consequence, stated — not left for the bill to reveal
  });

  it("re-sorts the gate's own list — its Set puts `off` LAST, the rows must not", () => {
    // `EffortGateResult.rejected.accepted` is `[...acceptedTiers(...)]`, and that Set adds `off` after the graded
    // tiers (it rides a different axis on three of the four providers). Printed raw it would read "high, off".
    expect(effortRejectedNote('claude-opus-4-8', 'max', ['high', 'off', 'low'])).toContain(
      'it takes off, low, high',
    );
  });

  it('degrades to the unavailable note when NOTHING is accepted — never "it takes " with an empty list', () => {
    expect(effortRejectedNote('deep-research-preview-04-2026', 'high', [])).toBe(
      effortUnavailableNote('deep-research-preview-04-2026'),
    );
  });

  it('SANITIZES the model id — it comes from an authored YAML, which only checks it is non-empty', () => {
    // `agent.model` is a bare `nonEmptyString` in the schema: no charset restriction. Two of the sinks write this
    // note RAW to a terminal (`relavium run` / `agent run` → stderr; a non-interactive `chat` → stderr), so an
    // escape sequence in a crafted workflow's model id would reach the terminal uninterpreted. `models.ts` already
    // guards the same class of input for the same reason (CWE-150).
    const note = effortRejectedNote('evil\u001b[31m\u0007model\nsecond-line', 'low', ['high']);
    expect(note).not.toContain('\u001b'); // no ESC — the CSI that would recolour the user's terminal
    expect(note).not.toContain('\u0007'); // no BEL
    expect(note).not.toContain('\n'); // and no newline, which would forge a second warning line of its own
    // ...and the LEGIBLE content survives (only control bytes are stripped), so it still names the model.
    expect(note).toContain('evil');
    expect(note).toContain('second-line');
  });
});

describe('effortUnavailableNote — the two empty lists are NOT the same sentence', () => {
  it('a model with no published knob will never have one — say so', () => {
    // `deep-research-preview-04-2026` ships `reasoning: {}`: it reasons, and upstream describes no controllable tier.
    expect(effortUnavailableNote('deep-research-preview-04-2026')).toContain(
      'publishes no controllable reasoning tier',
    );
  });

  it('a model MISSING from the catalog might just be newer than the snapshot — offer the fix', () => {
    // Same empty tier list, a different ACTION. The old id heuristic said "no reasoning control" for both, which
    // tells a user running a brand-new model nothing they can do about it.
    const note = effortUnavailableNote('some-custom-endpoint-model');
    expect(note).toContain('not in Relavium');
    expect(note).toContain('models refresh');
  });
});

describe('effortUnavailableNote — the refresh it offers is the one the surface has (ADR-0146 §6, MVP-11 OD-20)', () => {
  it('names `relavium models refresh` in the shell wording and the /models popup’s `Refresh the list` row in the interactive chat', () => {
    const shell = effortUnavailableNote('some-custom-endpoint-model');
    expect(shell).toContain('`relavium models refresh`');
    const tui = effortUnavailableNote('some-custom-endpoint-model', 'tui');
    expect(tui).toContain('Open /models and choose "Refresh the list"');
    expect(tui).not.toMatch(/relavium models|`/u);
    // The sentence that needs no refresh is the same on both surfaces.
    expect(effortUnavailableNote('deep-research-preview-04-2026', 'tui')).toBe(
      effortUnavailableNote('deep-research-preview-04-2026'),
    );
  });

  it('carries the surface through the two sentences that fall back to it', () => {
    expect(effortRejectedNote('some-custom-endpoint-model', 'low', [], 'tui')).toContain(
      'Open /models',
    );
    expect(
      effortWithheldNote({ kind: 'uncontrollable' }, 'some-custom-endpoint-model', 'tui'),
    ).toContain('Open /models');
    expect(effortWithheldNote({ kind: 'uncontrollable' }, 'some-custom-endpoint-model')).toContain(
      '`relavium models refresh`',
    );
  });
});

describe('effortCappedNote — the cap, not the model, was the blocker (review M6)', () => {
  it('names max_tokens as the fix and reads the on/off label for a budget model', () => {
    const note = effortCappedNote('claude-haiku-4-5', 'medium', 500);
    expect(note).toContain('max_tokens');
    expect(note).toContain('500');
    expect(note).toContain('claude-haiku-4-5');
    expect(note).toContain('on'); // a budget model's `medium` reads "on"
  });

  it('effortWithheldNote routes a `capped` verdict to it', () => {
    const capped: EffortGateResult = { kind: 'capped', requested: 'medium', maxTokens: 256 };
    expect(effortWithheldNote(capped, 'claude-haiku-4-5')).toBe(
      effortCappedNote('claude-haiku-4-5', 'medium', 256),
    );
  });

  it('sanitizes a hostile model id (the display boundary, like its sibling notices)', () => {
    const note = effortCappedNote('evil[31mmodel', 'high', 100);
    expect(note).not.toContain('');
    expect(note).not.toContain('');
  });
});

describe('reasoningWithheldByCapFor — the CLI cap-check the hosts inject (review M6)', () => {
  it('true for a budget model under a tight cap, false when roomy', () => {
    expect(reasoningWithheldByCapFor('claude-haiku-4-5', 'medium', 500)).toBe(true);
    expect(reasoningWithheldByCapFor('claude-haiku-4-5', 'medium', 8000)).toBe(false);
  });

  it('false for `off` (never budgeted) and for an uncatalogued model (no budget to exceed)', () => {
    expect(reasoningWithheldByCapFor('claude-haiku-4-5', 'off', 1)).toBe(false);
    expect(reasoningWithheldByCapFor('some-custom-endpoint-model', 'medium', 1)).toBe(false);
  });
});

describe('onceEffortNotice — a standing condition is not an event', () => {
  recordingCase(
    'observes a withheld effort warning only when issued, without its text',
    async () => {
      const shown: string[] = [];
      const sink = onceEffortNotice((note) => shown.push(note));
      await verifyRecording(['effort_withheld'], () => {
        sink('PRIVATE_NOTICE');
        sink('PRIVATE_NOTICE');
      });
      expect(shown).toEqual(['PRIVATE_NOTICE']);
    },
  );
  it('says it ONCE, however many turns consult the gate', () => {
    // The gate runs on every turn and every agent-node execution. A stale `off` bound on `gemini-2.5-pro` (which
    // cannot disable thinking at all) is withheld on turn one and on turn fifty — without this the transcript grows
    // a fresh copy of the same sentence every turn, and a workflow agent inside a `loop` prints it per iteration.
    const said: string[] = [];
    const sink = onceEffortNotice((note) => said.push(note));
    const note = effortUnavailableNote('gemini-2.5-pro');
    sink(note);
    sink(note);
    sink(note);
    expect(said).toEqual([note]);
  });

  it('…but a DIFFERENT condition still speaks up — it is a de-dup, not a mute', () => {
    // A `/models` reseat binds a new model; the tier that was fine a moment ago may not be. Suppressing that would
    // reintroduce the silence this whole channel exists to remove.
    const said: string[] = [];
    const sink = onceEffortNotice((note) => said.push(note));
    sink(effortRejectedNote('gpt-5.4-pro', 'low', ['medium', 'high']));
    sink(effortRejectedNote('gpt-5.4-pro', 'low', ['medium', 'high'])); // same → suppressed
    sink(effortRejectedNote('gpt-5-pro', 'low', ['high'])); // different model → spoken
    sink(effortRejectedNote('gpt-5.4-pro', 'off', ['medium', 'high'])); // different tier → spoken
    expect(said).toHaveLength(3);
  });
});

describe('capUsd + unpricedModelNote — the cost-cap notice (ADR-0071 §K7)', () => {
  it('formats a cap as the exact USD of the integer, never scientific notation and never rounded', () => {
    expect(capUsd(5_000_000)).toBe('$0.0500'); // the workflow-yaml-spec's own example cap
    expect(capUsd(1_000_000_000)).toBe('$10.0000');
    // A sub-cent cap keeps its digits: it reads $0.00000001, NOT `$1e-8` and NOT $0.00, which would say the cap is zero.
    expect(capUsd(1)).toBe('$0.00000001');
  });

  it('names the model, the cap, the fix, AND the surface-specific strict setting', () => {
    const chat = unpricedModelNote('my-local-model', 5_000_000, '[chat] strict_cost_cap');
    expect(chat).toContain('my-local-model');
    expect(chat).toContain('$0.0500');
    // QUOTED in the command — the id is pasted into a shell, and it is not ours (it comes from the live
    // catalog or a user's config). The prose occurrence above is unquoted; only the argument is escaped.
    expect(chat).toContain("models pricing 'my-local-model'");
    expect(chat).toContain('[chat] strict_cost_cap'); // a chat user edits config.toml…

    const workflow = unpricedModelNote('my-local-model', 5_000_000, 'budget.strict_cost_cap');
    expect(workflow).toContain('budget.strict_cost_cap'); // …a workflow user edits the YAML
  });

  it('says something DIFFERENT for an unrated modality — every clause of the model sentence is false there', () => {
    // The model-level sentence claims the model has no price and the cap does not apply. For a priced model
    // with an unrated modality both are false, and the remedy it names (`models pricing <id>`) adds no media
    // rate. Shipping the wrong sentence sends a user to fix something that is not broken, and the fix they
    // would reach for — restating token rates — writes a row that outranks the catalog for tokens too.
    const note = unpricedModelNote('claude-opus-4-8', 1_000_000_000, 'budget.strict_cost_cap', [
      'image',
    ]);
    expect(note).toContain('has no image rate');
    expect(note).not.toContain('has no price');
    // The cap DID apply to the token side, and saying so is what stops this reading as "the cap is off".
    expect(note).toContain('token cost still counts');
    // A runnable remedy, in the canonical BILLED unit (ADR-0044 §3) — not USD/Mtok.
    expect(note).toContain('--provider PROVIDER_ID --image USD_PER_IMAGE');
  });

  it('names every unrated modality, each with its own billed unit', () => {
    const note = unpricedModelNote('m', 1_000_000, 'budget.strict_cost_cap', ['video', 'audio']);
    expect(note).toContain('audio, video'); // sorted, so the sentence is stable
    expect(note).toContain('--audio USD_PER_SECOND --video USD_PER_SECOND');
  });

  it('falls back to the model sentence when no modality is given (the ADR-0071 §K7 case)', () => {
    // An empty array must not produce "has no  rate" — absent and empty are the same condition here.
    expect(unpricedModelNote('m', 1_000_000, 'budget.strict_cost_cap', [])).toContain(
      'has no price',
    );
  });

  it('SHELL-QUOTES the model id, so a hostile id cannot ride the pasted command', () => {
    // `sanitizeInline` makes an id safe to PRINT; it says nothing about what happens when the surrounding
    // line is copied into a shell — which is exactly what this message asks the user to do.
    const note = unpricedModelNote('evil; rm -rf ~', 5_000_000, '[chat] strict_cost_cap');
    expect(note).toContain("models pricing 'evil; rm -rf ~'");
    // …and a literal quote in the id cannot close the quoting.
    const quoted = unpricedModelNote("ev'il", 5_000_000, '[chat] strict_cost_cap');
    expect(quoted).toContain("models pricing 'ev'\\''il'");
  });

  it('SANITIZES a hostile model id (the display boundary, like every sibling effort notice)', () => {
    const note = unpricedModelNote('evil[31mid\nsecond', 5_000_000);
    expect(note).not.toContain(''); // no raw ESC
    expect(note).not.toContain(''); // no BEL
    expect(note).not.toContain('\n'); // collapsed to one line
  });
});

it('does not transfer a native minimum to a custom endpoint or infer mandatory thinking from missing tiers', () => {
  expect(reasoningFacts('gemini-2.5-pro', 'gemini', { nativeEndpoint: 'custom' })).toEqual({
    reasoning: 'unknown',
  });
  expect(reasoningFacts('gemini-2.5-pro', 'my-route', { effortTiers: ['high'] })).toEqual({
    reasoning: 'unknown',
  });
  expect(reasoningFacts('gemini-2.5-pro', 'my-route', { effortTiers: ['off', 'high'] })).toEqual({
    reasoning: 'optional',
  });
});

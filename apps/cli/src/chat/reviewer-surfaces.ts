/**
 * The words the reviewer says on the surfaces that show it ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 12): `/permissions`, `/doctor`, `/mode` and `/cost`. Pure builders over {@link ReviewerFacts}: fixed words, a count or a model id,
 * never a command, a typed word or anything a model wrote. The facts are read by the surface when it draws (`ReviewerControl.facts`).
 */
import { okCheck, warnCheck, type DoctorCheck } from './doctor.js';
import {
  REVIEWER_UNAVAILABLE_TEXT,
  type ReviewerModelUnavailableReason,
} from './reviewer-model.js';
import type { ReviewerTally } from './reviewer-state.js';

/** What a surface needs to say about this chat's reviewer; `undefined` (not this type) while it is `off`. */
export interface ReviewerFacts {
  readonly mode: 'shadow' | 'on';
  /** The model that answers, or what was configured while no model can (`session`, or a catalog id). */
  readonly modelLabel: string;
  readonly availability:
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: ReviewerModelUnavailableReason };
  /** Three failures in a row paused it for this chat. */
  readonly paused: boolean;
  readonly cap: number;
  /** The chat's calls have used up `cap`: it is asked no more in this chat. */
  readonly capReached: boolean;
  readonly large: boolean;
  /** The model is on the checked list for this prompt and these request parameters (`packages/shared/src/reviewer-checked.ts`). */
  readonly checked: boolean;
  readonly localCheckOnly?: boolean;
  readonly tally: ReviewerTally;
}

/** The `/mode` risk row while the reviewer is `on` (the product's closed words, like the four above it). */
export const REVIEWER_RISK_ROW = 'Risk: the reviewer may approve some stops and can be wrong';

/** The clause the `auto` effect text gains while the reviewer is `on`. */
export const REVIEWER_EFFECT_CLAUSE = ' The reviewer may approve some of those stops.';

// A pending account may be confirmed by the first turn after accepting
// Auto. Disclose that prospect here without making it eligible for a call.
export function showReviewerRisk(facts: ReviewerFacts | undefined): boolean {
  return (
    facts !== undefined &&
    facts.mode === 'on' &&
    (facts.availability.ok || facts.availability.reason === 'connection_pending') &&
    !facts.paused &&
    !facts.capReached
  );
}

/** How to change it: the settings sheet (new chats) and the one config key it writes, the operator's own. */
const TURN_OFF =
  'To turn it off for new chats, use /settings → Auto & safeguards → Reviewer, or set mode = "off" under [reviewer] in your own config.';

/**
 * The heading line of `/permissions`: `Reviewer: on · <model>`. `label` is the model as the surface may draw it (the popup passes it through its
 * scrub, which would otherwise change the separator too); it defaults to the model id as it is.
 */
export function reviewerPermissionsHeading(
  facts: ReviewerFacts,
  label: string = facts.modelLabel,
): string {
  return `Reviewer: ${facts.mode} · ${label}`;
}

/** The dim body under it: its state, its calls against the cap and, by mode, what it is and how to turn it off. */
export function reviewerPermissionsBody(facts: ReviewerFacts): readonly string[] {
  const state = !facts.availability.ok
    ? `Not running in this chat: ${REVIEWER_UNAVAILABLE_TEXT[facts.availability.reason]}.`
    : facts.paused
      ? 'Paused for this chat after three failures in a row.'
      : facts.capReached
        ? 'Not asked again in this chat: its calls are used up.'
        : 'Ready in Auto: it may review eligible remote changes, deletions outside the project and discarded local work.';
  const calls = `${String(facts.tally.calls)} of ${String(facts.cap)} calls used.`;
  return facts.mode === 'on'
    ? [`${state} ${calls}`, `It can be wrong. ${TURN_OFF}`]
    : [
        `${state} ${calls}`,
        `It only records what it would do; nothing runs because of it. ${TURN_OFF}`,
      ];
}

/** The `/cost` line, or `undefined` before the reviewer has made a call (its money is already in the total above). */
export function reviewerCostLine(facts: ReviewerFacts | undefined): string | undefined {
  if (facts === undefined || facts.tally.calls === 0) return undefined;
  const { tally } = facts;
  const parts = [
    `${String(tally.calls)} ${tally.calls === 1 ? 'call' : 'calls'}`,
    ...(facts.mode === 'on' ? [`${String(tally.approvals)} approved`] : []),
    ...(facts.mode === 'on' ? [`${String(tally.abstentions)} left to you`] : []),
    ...(facts.mode === 'shadow'
      ? [
          `${String(tally.shadowApprovals)} would approve`,
          `${String(tally.shadowAbstentions)} would ask`,
        ]
      : []),
    `${String(tally.failures)} failed`,
    `${String(tally.inputTokens)} in / ${String(tally.outputTokens)} out tok`,
  ];
  return `Reviewer: ${parts.join(' · ')} (included in the total)`;
}

/**
 * The `/doctor` rows while the reviewer is not `off` (invisible when off): `reviewer` (a local reading; nothing is sent, the provider's own
 * reachability is the `--deep` provider check), `reviewer model` (`passed local checks` or `not checked`) and, for a large model, `reviewer size`.
 */
export function reviewerDoctorChecks(
  facts: ReviewerFacts | undefined,
  deep: boolean,
): readonly DoctorCheck[] {
  if (facts === undefined) return [];
  if (!facts.availability.ok && facts.availability.reason === 'route_unqualified')
    return [
      warnCheck(
        'reviewer',
        'reviewer',
        `Reviewer disabled · ${REVIEWER_UNAVAILABLE_TEXT.route_unqualified}.`,
      ),
    ];
  const reach = facts.localCheckOnly
    ? 'local connection check only · no provider request'
    : deep
      ? 'its provider is checked with the provider keys'
      : 'nothing was sent · --deep checks the provider';
  const risk = facts.mode === 'on' ? ' · it can be wrong' : '';
  const state = !facts.availability.ok
    ? warnCheck('reviewer', 'reviewer', `${facts.mode} · not running in this chat · ${reach}`)
    : facts.paused
      ? warnCheck('reviewer', 'reviewer', `${facts.mode} · paused after three failures · ${reach}`)
      : facts.capReached
        ? warnCheck(
            'reviewer',
            'reviewer',
            `${facts.mode} · its calls are used up in this chat · ${reach}`,
          )
        : okCheck('reviewer', 'reviewer', `${facts.mode} · ${facts.modelLabel}${risk} · ${reach}`);
  const model = facts.availability.ok
    ? facts.checked
      ? okCheck('reviewer-model', 'reviewer model', 'passed local checks')
      : warnCheck(
          'reviewer-model',
          'reviewer model',
          'not checked · No evaluation is recorded for this model and reviewer prompt. This check does not test connectivity. See Reviewer in Settings for Auto approvals.',
        )
    : warnCheck(
        'reviewer-model',
        'reviewer model',
        `not checked · ${REVIEWER_UNAVAILABLE_TEXT[facts.availability.reason]}`,
      );
  const size =
    facts.availability.ok && facts.large
      ? [
          warnCheck(
            'reviewer-size',
            'reviewer size',
            'a large model: each call costs more and answers slower · a smaller model is the cheaper choice',
          ),
        ]
      : [];
  return [state, model, ...size];
}

import type { DispatchDenialClass } from '../tools/types.js';

/**
 * The model-facing text of a refusal that returns to the model
 * ([ADR-0117](../../../../docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md) §2).
 *
 * **One fixed text per class, identical for every target state.** A class that cannot meet that — an SSRF
 * refusal, a confidentiality refusal — never reaches this module: it stays fatal, because its wording could
 * otherwise map which targets exist. The only variable parts are (a) the user's own typed words, (b) the
 * mode's fixed label, and (c) in an unattended `auto` run, the fixed words that name the kind of stop
 * ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3.5),
 * all supplied by the host and bounded here; none depends on the target.
 *
 * The texts are also listed beside the tool contracts in `docs/reference/shared-core/built-in-tools.md`, which
 * is their canonical home; keep the two in step.
 */

/** ADR-0225. The host refused these calls before review or send. */
export const SEARCH_LIMIT_TEXT =
  'Search limit reached for this turn. This search was not sent. Answer from available results, state any gaps and do not retry.';
export const SEARCH_STOPPED_TEXT =
  'The previous search failed. This search was not sent. Answer from available results, state any gaps and do not retry or switch services.';
export const PAGE_LIMIT_TEXT =
  'Page limit reached for this turn. This page was not requested. Use the available evidence, state any gaps and do not retry.';

/** The longest explanation that is echoed back to the model (code points). */
export const DENIAL_EXPLANATION_MAX = 300;

/** The text for a repeat of an invocation the user already declined in this turn (ADR-0117 §3). */
export const REPEATED_DENIAL_TEXT =
  'The user already declined an identical call in this turn, so it was not run again. ' +
  'Nothing was run or changed. Stop this action and wait for new instructions. Do not retry by changing content, targets or tools, or by creating parent folders.';

// Control characters, bidirectional overrides and line separators are replaced with a space; the host
// already sanitised the text for display, so this is a second, independent bound on what reaches a model.
// U+2028/U+2029 are built from code points: a literal one inside a regex source is a line terminator.
const LINE_SEPARATORS = String.fromCharCode(0x2028) + String.fromCharCode(0x2029);
const UNSAFE_EXPLANATION = new RegExp(
  `[\\u0000-\\u001f\\u007f-\\u009f${LINE_SEPARATORS}\\u202a-\\u202e\\u2066-\\u2069]+`,
  'gu',
);

/** Bound and flatten a host-supplied explanation to one short line; `undefined` when nothing is left. */
export function boundedExplanation(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const flat = text.replace(UNSAFE_EXPLANATION, ' ').trim();
  if (flat.length === 0) return undefined;
  const points = [...flat];
  return points.length > DENIAL_EXPLANATION_MAX
    ? `${points.slice(0, DENIAL_EXPLANATION_MAX).join('')}…`
    : flat;
}

/** The fixed tool-result text for one refusal class, with the host's bounded explanation where it adds one. */
export function denialResultText(
  denialClass: DispatchDenialClass,
  explanation: string | undefined,
  steer?: 'file_ops_use_typed_tools',
  /** A run with no person that refused an action it names (ADR-0174 §3.5): the `unavailable` text then carries the host's fixed reason. */
  unattendedStop?: boolean,
): string {
  const detail = boundedExplanation(explanation);
  switch (denialClass) {
    case 'user':
      return (
        'The user declined this tool call. Nothing was run or changed, and the call must not be repeated. ' +
        'Stop this action and wait for new instructions. Do not retry by changing content, targets or tools, or by creating parent folders.' +
        (detail === undefined ? '' : ` The user's reason: "${detail}"`) +
        (steer === 'file_ops_use_typed_tools'
          ? ' For future authorized file operations use make_directory, move_file or delete_file.'
          : '')
      );
    case 'relay':
      return 'No answer was relayed. Check the current question in Activity. Use only its exact live answer. Do not retry the old answer.';
    case 'transfer':
    case 'stale_transfer':
      return (
        (denialClass === 'transfer'
          ? 'No current transfer approval covers this evidence and destination.'
          : 'The evidence or recipient approval is no longer current.') +
        ' Nothing was sent or changed by this action. Do not retry or suggest switching modes. Use only current results. Keep required independent review pending. No approval is waiting for this action. Activity shows recorded results. For independent work the user can start a new chat with only the new instructions.'
      );
    case 'mode':
      return (
        `This action is not available in the current mode${detail === undefined ? '' : ` (${detail})`}. ` +
        'Nothing was run or changed. Describe what you would do, so the user can switch modes or do it themselves.'
      );
    case 'unavailable':
      return (
        `No one is available to approve this action in this session${
          unattendedStop === true && detail !== undefined ? ` (${detail})` : ''
        }, so it was not run. ` +
        'Nothing was changed. Continue without it, or describe what you would have done.'
      );
  }
}

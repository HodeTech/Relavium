import type { ChoiceReview, ModelPermission } from '../../delegation/worker-choices.js';
import type {
  InstructionCardState,
  InstructionCardFrame,
  InstructionKeyResult,
} from './instruction-consent-card.js';
import { fitColumns, wrapWords } from './viewport.js';
import { legendItems, waitMark } from './legend.js';
import type { ChatKey } from './chat-input.js';

export interface ModelReviewState {
  readonly selected: readonly number[];
  readonly scope: ModelPermission;
  readonly confirming: boolean;
  readonly effort?: import('@relavium/shared').ReasoningEffort | undefined;
}
export const initialModels = (): ModelReviewState => ({
  selected: [],
  scope: 'discover',
  confirming: false,
});
const scopeLabels = {
  discover: 'Names and capabilities only',
  task: 'One assignment',
  chat: 'This open chat',
};
const control = (key: ChatKey, input: string, letter: string) =>
  key.ctrl === true && !key.meta && input === letter;

export function modelReviewFrame(
  review: ChoiceReview,
  card: InstructionCardState,
  state: ModelReviewState,
  width: number,
  height: number,
  locked: boolean,
): InstructionCardFrame {
  const choice = review.options[card.selected];
  const count = String(state.selected.length) + ' selected';
  const summary =
    scopeLabels[state.scope] +
    ' · ' +
    count +
    ' · ' +
    (state.effort ? 'Only ' + state.effort : 'All supported efforts');
  const lines = state.confirming
    ? [
        'Review · ' + review.purpose + ' · ' + summary,
        'Share model IDs, capabilities, limits and rates with the current chat model. Connection names stay here.',
        ...(state.scope === 'discover'
          ? ['No task or project data goes to a listed recipient.']
          : [
              'Allow assignments, local file reads, follow-ups, derived evidence and questions for the selected role. The immediate parent may receive results. Each call can cost money.',
              state.scope === 'task'
                ? 'Each choice ends at settlement. One result may return within 5 minutes or the earlier deadline. No later replay.'
                : 'Until withdrawal or chat replacement. An automatic return has at most 5 minutes.',
              'Withdraw in Activity. Already sent data and charges remain.',
            ]),
        ...state.selected.flatMap((index) => {
          const row = review.options[index];
          return row ? [row.title + ' · ' + row.connection, row.facts] : [];
        }),
      ]
    : [
        'Review models for this task · ' + review.purpose,
        summary,
        String(card.selected + 1) +
          ' of ' +
          String(review.options.length) +
          (state.selected.includes(card.selected) ? ' · Selected' : ' · Not selected'),
        choice?.title ?? 'No choices',
        choice?.connection ?? '',
        choice?.facts ?? '',
        choice?.reason ?? 'Choose one or more models and review the permission.',
      ];
  const body = lines.flatMap((line) => wrapWords(line, width));
  const perPage = Math.max(1, height - 1);
  const pages = Math.max(1, Math.ceil(body.length / perPage));
  const page = Math.min(card.page, pages - 1);
  const id = (n: number) => [width, height, n].join('/');
  const required = state.confirming ? Array.from({ length: pages }, (_, i) => id(i)) : ['select'];
  const ready = state.confirming && required.every((key) => card.inspected.has(key));
  const keys = state.confirming
    ? [
        legendItems([
          { keys: '← →', verb: 'page' },
          { keys: 'Esc', verb: 'edit' },
          { keys: 'Ctrl+N', role: 'danger', verb: 'cancel' },
        ]),
        legendItems(
          ready
            ? [{ keys: 'Ctrl+Y', role: 'ok', verb: 'allow', ...waitMark(locked) }]
            : [{ keys: '→', verb: 'review every page' }],
        ),
      ]
    : [
        legendItems([
          { keys: '↑ ↓', verb: 'model' },
          { keys: 'Space', verb: 'select' },
          { keys: 'Tab', verb: 'scope' },
          { keys: '← →', verb: 'page' },
        ]),
        legendItems([
          { keys: 'e', verb: 'effort' },
          { keys: 'Enter', verb: 'review' },
          { keys: 'Esc', verb: 'cancel' },
        ]),
      ];
  return {
    rows: [
      fitColumns('Page ' + String(page + 1) + ' of ' + String(pages), width),
      ...body.slice(page * perPage, (page + 1) * perPage),
    ],
    keyRows: keys,
    keys: keys.map((row) => row.text),
    lastPage: pages - 1,
    required,
    disclosed: state.confirming ? id(page) : undefined,
  };
}

export function modelReviewKey(
  review: ChoiceReview,
  card: InstructionCardState,
  state: ModelReviewState,
  frame: InstructionCardFrame | undefined,
  input: string,
  key: ChatKey,
): InstructionKeyResult {
  if (control(key, input, 'c')) return { kind: 'interrupt' };
  if (control(key, input, 'n')) return { kind: 'skip' };
  if (key.eventType === 'release' || key.meta || key.hyper || key.super) return { kind: 'foreign' };
  const update = (
    patch: Partial<ModelReviewState>,
    selected = card.selected,
  ): InstructionKeyResult => ({
    kind: 'navigate',
    next: { ...card, page: 0, selected, models: { ...state, ...patch }, inspected: new Set() },
  });
  if (key.escape) return state.confirming ? update({ confirming: false }) : { kind: 'skip' };
  if (
    control(key, input, 'y') &&
    state.confirming &&
    key.eventType !== 'repeat' &&
    state.selected.length &&
    frame?.required.every((id) => card.inspected.has(id))
  )
    return { kind: 'approve' };
  if (key.ctrl) return { kind: 'foreign' };
  if (key.leftArrow || key.rightArrow) {
    const page = Math.max(0, Math.min(frame?.lastPage ?? 0, card.page + (key.rightArrow ? 1 : -1)));
    return { kind: 'navigate', next: { ...card, page } };
  }
  if (state.confirming) return { kind: 'foreign' };
  if (key.upArrow || key.downArrow)
    return update(
      {},
      Math.max(0, Math.min(review.options.length - 1, card.selected + (key.downArrow ? 1 : -1))),
    );
  if (key.eventType === 'repeat') return { kind: 'foreign' };
  if (key.tab)
    return update({
      scope: state.scope === 'discover' ? 'task' : state.scope === 'task' ? 'chat' : 'discover',
    });
  if (input === ' ' && !review.options[card.selected]?.reason) {
    const selected = state.selected.includes(card.selected)
      ? state.selected.filter((i) => i !== card.selected)
      : [...state.selected, card.selected];
    return update({ selected, effort: undefined });
  }
  if (input === 'e' && state.selected.length) {
    const first = state.selected[0];
    const common = (first === undefined ? [] : (review.options[first]?.efforts ?? [])).filter(
      (effort) => state.selected.every((i) => review.options[i]?.efforts?.includes(effort)),
    );
    return update({ effort: common[state.effort ? common.indexOf(state.effort) + 1 : 0] });
  }
  if (key.return && state.selected.length) return update({ confirming: true });
  return { kind: 'foreign' };
}

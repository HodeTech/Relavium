import type { ChoiceReview, ModelPermission } from '../../delegation/worker-choices.js';
import { purposeLabel } from '../notation.js';
import { scrubConsentText } from './run-card-model.js';
import type {
  InstructionCardState,
  InstructionCardFrame,
  InstructionKeyResult,
} from './instruction-consent-card.js';
import { fitColumns, wrapWords } from './viewport.js';
import { plainFormInForce } from './glyphs.js';
import { legendItems, legendSeparator, type LegendItem, waitMark } from './legend.js';
import type { ChatKey } from './chat-input.js';

export interface ModelReviewState {
  readonly selected: readonly number[];
  readonly search?: string;
  readonly editing?: boolean;
  readonly matches?: readonly number[] | undefined;
  readonly scope: ModelPermission;
  readonly confirming: boolean;
  readonly verifying?: boolean;
  readonly failed?: boolean;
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
  const plain = plainFormInForce();
  const separator = legendSeparator(plain);
  const keyRow = (items: readonly LegendItem[]) => legendItems(items, plain);
  const choice = review.options[card.selected];
  const count = String(state.selected.length) + ' selected';
  const scopeLabel = () => {
    if (state.scope === 'task') {
      if (review.purpose === 'workflow' || review.purpose === 'synthesis')
        return 'One project workflow ' + (review.idle ? 'on your next message' : 'this turn');
      if (review.idle) return 'One assignment per choice on your next message';
      return 'One assignment per choice this turn';
    }
    return scopeLabels[state.scope];
  };
  const summary =
    scopeLabel() +
    separator +
    count +
    separator +
    (state.effort ? 'Only ' + state.effort : 'All supported efforts');
  const accessLines = () => {
    const accessDuration = () => {
      if (review.purpose === 'workflow' || review.purpose === 'synthesis') {
        const end =
          state.scope === 'task'
            ? 'Access ends when this workflow settles.'
            : 'Access lasts until withdrawal or chat replacement.';
        return end + ' The chat can receive multiple reports while work runs.';
      }
      return state.scope === 'task'
        ? 'Each choice ends at settlement. One result may return within 5 minutes or the earlier deadline. No later replay.'
        : 'Until withdrawal or chat replacement. An automatic return has at most 5 minutes.';
    };
    if (state.scope === 'discover')
      return [
        'This adds no permission to send work. Existing permissions and effort limits stay active. Inspect or withdraw them in Activity.',
      ];
    return [
      review.purpose === 'workflow' || review.purpose === 'synthesis'
        ? 'Allow this role in the reviewed workflow, including repeated tasks and efforts within its permission. Workflow agents receive assignments, project reads, earlier evidence and questions. Synthesis receives reports without tools. The root receives results. Each request can cost money.'
        : 'Workers approved for this role may also receive shared model facts for that role. Allow assignments, local file reads, follow-ups, derived evidence and questions for the selected role. The immediate parent may receive results. Each call can cost money.',
      accessDuration(),
      ...(review.purpose === 'worker' && state.scope === 'chat'
        ? [
            'Effort limits cover new and continued specialist work on this model and connection, including inherited tasks. Direct catalog agents keep their configured effort.',
          ]
        : []),
      'Changing an existing chat permission for this role stops its workers and withholds pending results. Withdraw in Activity. Already sent data and charges remain.',
    ];
  };
  const reviewLines = () => {
    if (state.verifying) return ['Checking the selected accounts locally. No model request.'];
    if (state.confirming)
      return [
        'Review' + separator + purposeLabel[review.purpose] + separator + summary,
        'Share model IDs, capabilities, limits and rates with the current chat model. Connection names stay here.',
        ...accessLines(),
        ...state.selected.flatMap((index) => {
          const row = review.options[index];
          return row
            ? [
                scrubConsentText(row.title) + separator + scrubConsentText(row.connection),
                scrubConsentText(row.facts),
              ]
            : [];
        }),
      ];
    return [
      'Review models for this task' + separator + purposeLabel[review.purpose],
      ...(state.failed ? ['Account unavailable. Check Models and try again.'] : []),
      summary,
      ...(state.editing || state.search
        ? [
            (state.editing ? 'Find' : 'Filter') +
              separator +
              (state.search ? scrubConsentText(state.search) : 'Type a model or account'),
          ]
        : []),
      String((state.matches ? state.matches.indexOf(card.selected) : card.selected) + 1) +
        ' of ' +
        String(state.matches?.length ?? review.options.length) +
        separator +
        (state.selected.includes(card.selected) ? 'Selected' : 'Not selected'),
      choice ? scrubConsentText(choice.title) : 'No matching models. Change the filter.',
      choice ? scrubConsentText(choice.connection) : '',
      choice ? scrubConsentText(choice.facts) : '',
      choice?.reason
        ? scrubConsentText(choice.reason)
        : 'Choose one or more models and review the permission.',
    ];
  };
  const lines = reviewLines();
  const body = lines.flatMap((line) => wrapWords(line, width));
  const perPage = Math.max(1, height - 1);
  const pages = Math.max(1, Math.ceil(body.length / perPage));
  const page = Math.min(card.page, pages - 1);
  const id = (n: number) => [width, height, n].join('/');
  const required = state.confirming ? Array.from({ length: pages }, (_, i) => id(i)) : ['select'];
  const ready = state.confirming && required.every((key) => card.inspected.has(key));
  const reviewKeys = () => {
    if (state.verifying) return [keyRow([{ keys: 'Ctrl+N', verb: 'cancel' }])];
    if (state.confirming)
      return [
        keyRow([
          { keys: '←/→', verb: 'page' },
          { keys: 'Esc', verb: 'edit' },
          { keys: 'Ctrl+N', role: 'danger', verb: 'cancel' },
        ]),
        keyRow(
          ready
            ? [{ keys: 'Ctrl+Y', role: 'ok', verb: 'allow', ...waitMark(locked) }]
            : [{ keys: '→', verb: 'review every page' }],
        ),
      ];
    if (state.editing)
      return [
        keyRow([
          { keys: 'Enter', verb: 'apply' },
          { keys: 'Esc', verb: 'clear' },
        ]),
        keyRow([{ keys: 'Ctrl+N', verb: 'cancel' }]),
      ];
    return [
      keyRow([
        { keys: '/', verb: 'find' },
        { keys: '↑/↓', verb: 'model' },
        { keys: 'Space', verb: 'select' },
        { keys: 'Tab', verb: 'scope' },
        { keys: '←/→', verb: 'page' },
      ]),
      keyRow([
        { keys: 'PgUp/PgDn', verb: 'jump' },
        { keys: 'e', verb: 'effort' },
        { keys: 'Enter', verb: 'review' },
        { keys: 'Esc', verb: 'cancel' },
      ]),
    ];
  };
  const keys = reviewKeys();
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
  if (state.verifying) return { kind: 'foreign' };
  if (state.editing) {
    const editFilter = (): InstructionKeyResult => {
      if (key.escape)
        return update(
          { editing: false, search: '', matches: undefined },
          Math.max(0, card.selected),
        );
      if (key.return) return update({ editing: false });
      if (key.ctrl) return { kind: 'foreign' };
      const prior = state.search ?? '';
      const editSearch = () => {
        if (key.backspace) return Array.from(prior).slice(0, -1).join('');
        if (input && /^[\p{L}\p{N} ._+:/()-]+$/u.test(input))
          return Array.from(prior + input.slice(0, 240))
            .slice(0, 120)
            .join('');
        return prior;
      };
      const search = editSearch();
      if (search === prior) return { kind: 'foreign' };
      const term = search.toLowerCase();
      const matches = term
        ? review.options.flatMap((option, index) =>
            (option.title + ' ' + option.connection).toLowerCase().includes(term) ? [index] : [],
          )
        : undefined;
      return update({ search, matches }, matches ? (matches[0] ?? -1) : 0);
    };
    return editFilter();
  }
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
  const chooseModel = (): InstructionKeyResult => {
    if (state.confirming) return { kind: 'foreign' };
    if (input === '/') return update({ editing: true });
    if (key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
      const moveSelection = (): InstructionKeyResult => {
        const count = state.matches?.length ?? review.options.length;
        if (!count) return { kind: 'foreign' };
        const index = state.matches ? state.matches.indexOf(card.selected) : card.selected;
        const movement = () => {
          if (key.pageUp) return -10;
          if (key.pageDown) return 10;
          if (key.upArrow) return -1;
          return 1;
        };
        const diff = movement();
        const next = Math.max(0, Math.min(count - 1, index + diff));
        return update({}, state.matches?.[next] ?? next);
      };
      return moveSelection();
    }
    if (key.eventType === 'repeat') return { kind: 'foreign' };
    if (key.tab) {
      const nextScope = () => {
        if (state.scope === 'discover') return 'task' as const;
        if (state.scope === 'task') return 'chat' as const;
        return 'discover' as const;
      };
      return update({
        scope: nextScope(),
      });
    }
    if (input === ' ' && review.options[card.selected] && !review.options[card.selected]?.reason) {
      const selected = state.selected.includes(card.selected)
        ? state.selected.filter((i) => i !== card.selected)
        : [...state.selected, card.selected];
      return update({ selected, effort: undefined });
    }
    if (input === 'e' && state.selected.length) {
      const cycleEffort = (): InstructionKeyResult => {
        const first = state.selected[0];
        const common = (first === undefined ? [] : (review.options[first]?.efforts ?? [])).filter(
          (effort) => state.selected.every((i) => review.options[i]?.efforts?.includes(effort)),
        );
        return update({ effort: common[state.effort ? common.indexOf(state.effort) + 1 : 0] });
      };
      return cycleEffort();
    }
    if (key.return && state.selected.length) return update({ confirming: true });
    return { kind: 'foreign' };
  };
  return chooseModel();
}

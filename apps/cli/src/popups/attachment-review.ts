import { intentLabels } from '../delegation/report-selection.js';
import { attachmentDisplay } from '../delegation/attachment-display.js';
import { displayText } from '../delegation/worker-assignment.js';
import type {
  ActivityWorker,
  WorkerActivity,
  WorkerAttachmentPreview,
} from '../delegation/worker-activity.js';
import { flowLine } from '../render/tui/flow-text.js';
import { wrapWords } from '../render/tui/viewport.js';
import { popupText, wrapRows, type PopupContent } from './frame-model.js';
import { POPUP_TEXT_COLUMNS, wrapPopupText } from './popup-text.js';

export function completedDirectWorker(row: ActivityWorker | undefined): row is ActivityWorker {
  return (
    !!row &&
    row.depth === 1 &&
    row.parentId === undefined &&
    row.status === 'completed' &&
    row.endedAt !== undefined &&
    row.resultAvailable &&
    row.pendingMessages === 0 &&
    row.question === undefined
  );
}

/** Eligibility here can only narrow a live host's offer. Delivery and
 * ownership are facts of that host, never inferred from Activity text. */
export function attachmentOffer(
  operator: WorkerActivity | undefined,
  row: ActivityWorker | undefined,
  intent?: import('../delegation/worker-activity.js').WorkerIntent,
) {
  if (!operator?.attachment || !completedDirectWorker(row)) return;
  const review = operator.attachment.preview(row.id, row.revision, intent);
  if ('reason' in review) return { reason: flowLine(displayText(review.reason)) };
  if (!exactAttachment(review, { id: row.id, revision: row.revision, intent }))
    return { reason: 'An exact review is unavailable.' };
  return { review, name: row.name };
}

export function exactAttachment(
  review: WorkerAttachmentPreview,
  source: Pick<WorkerAttachmentPreview, 'id' | 'revision' | 'workflow'> & {
    readonly intent?: WorkerAttachmentPreview['intent'];
  },
): boolean {
  return (
    Object.isFrozen(review) &&
    review.intent === source.intent &&
    review.workflow === source.workflow &&
    (source.workflow === undefined || review.workerDestination === undefined) &&
    review.id === source.id &&
    review.revision === source.revision &&
    !!review.excerpt.trim() &&
    review.excerpt === attachmentDisplay(review.excerpt) &&
    !!review.destination.trim() &&
    !!review.delivery.trim()
  );
}

function field(label: string, value: string): string[] {
  return [
    label,
    ...wrapRows(flowLine(displayText(value)), POPUP_TEXT_COLUMNS - 2).map((line) => '  ' + line),
  ];
}

export function attachmentReview(
  name: string,
  review: WorkerAttachmentPreview,
): PopupContent | undefined {
  // Distinguish real line breaks from a soft wrap. Preserve spaces,
  // blank lines and graphemes. No fallback '?' or second display edit.
  const excerpt: string[] = [];
  const source = review.excerpt.split('\n');
  const digits = String(source.length).length;
  for (const [index, line] of source.entries()) {
    const rows = wrapWords(line, POPUP_TEXT_COLUMNS - digits - 2);
    if (rows.join('') !== line || rows.some((row) => popupText(row) !== row)) return;
    rows.forEach((row, part) => {
      const number = part === 0 ? String(index + 1) : '';
      excerpt.push(number.padStart(digits) + '  ' + row);
    });
  }
  const attachmentExplanation = () => {
    if (review.intent === 'independent')
      return 'Write a clean task yourself. The new worker receives only that task and local read tools. No previous report, prior chat or relay. This separates inputs only.';
    return 'Your new instruction and the excerpt below go to a fresh reviewer with local read tools. This is not a blind review.';
  };
  return {
    kind: 'report',
    page: true,
    lines: [
      ...field(review.workflow ? 'Workflow task' : 'Source worker', name),
      ...(review.workflow
        ? ['Workflow revision ' + String(review.revision)]
        : field('Worker ID · revision ' + String(review.revision), review.id)),
      ...field(
        review.workerDestination ? 'Chat destination' : 'Destination model',
        review.destination,
      ),
      ...(review.workerDestination
        ? field('Continuing agent destination', review.workerDestination)
        : []),
      ...field('Prior delivery', review.delivery),
      ...(review.mayHaveSeen ? ['This model may already have seen the result.'] : []),
      review.mode === 'plan' ? 'This message · Plan' : 'This message · Ask',
      ...(review.intent
        ? [
            intentLabels[review.intent],
            'Prepare a draft. Nothing is sent until you submit.',
            ...wrapPopupText(
              review.intent === 'continue'
                ? 'Approve one new assignment with the same agent. It uses your new instruction, retained conversation and earlier model facts. Existing tool and effort limits apply. Recheck changed files. For one-task access, withdraw in Activity until delivery. This return expires within five minutes of completion.'
                : attachmentExplanation(),
            ),
            'The main agent receives the answer. Both requests may cost money.',
          ]
        : ['Attach adds to your draft. It sends nothing.']),
      'Sending may cost money and keep this text in chat history.',
      'Replies and summaries may quote it, including in exports.',
      ...(review.intent === 'continue' || review.intent === 'independent'
        ? []
        : [
            review.clipped ? 'Clipped excerpt' : 'Full excerpt · no clipping',
            'Worker text · original lines numbered',
            ...excerpt,
          ]),
    ],
  };
}

export function attachmentForm(review: WorkerAttachmentPreview): PopupContent {
  return {
    kind: 'form',
    guarded: true,
    summary: review.intent ? intentLabels[review.intent] : 'Use result in next message',
    radio: {
      verb: 'choose',
      label:
        'Revision ' +
        String(review.revision) +
        (review.mode === 'plan' ? ' · This message · Plan' : ' · This message · Ask'),
      initial: 'back',
      options: [
        { id: 'back', label: 'Back' },
        { id: 'attach', label: review.intent ? 'Prepare draft' : 'Attach' },
      ],
    },
    warning: 'Nothing is sent until you send your instructions.',
  };
}

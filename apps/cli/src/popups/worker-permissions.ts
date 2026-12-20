import type { ChoiceActions, ModelPurpose } from '../delegation/worker-choices.js';
import { purposeLabel } from '../render/notation.js';
import { flowLine } from '../render/tui/flow-text.js';
import { formFits, wrapRows, type PopupForm } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import { POPUP_TEXT_COLUMNS } from './popup-text.js';
import type { ReportOpenRequest } from './report-port.js';

const purposes: readonly ModelPurpose[] = ['worker', 'workflow', 'synthesis', 'authoring'];
export function workerPermissions(
  request: Pick<ReportOpenRequest, 'origin' | 'turnInFlight' | 'host'>,
  context: PopupContext,
  actions: ChoiceActions,
) {
  const grants = actions.inspect();
  let current: ReturnType<typeof actions.inspect>[number] | undefined;
  const busy = request.turnInFlight();
  context.openChild(
    {
      id: 'worker-permissions',
      title: 'Model permissions',
      origin: request.origin,
      steps: [
        {
          name: 'Models',
          enter: 'open',
          content: {
            kind: 'list',
            lead: 'This chat · Withdrawal stops new calls. Sent data and charges remain.',
            rows: [
              { id: 'back', label: 'Back' },
              ...grants.map((item, i) => ({
                id: 'grant-' + String(i),
                label: flowLine(item.title),
                detail: flowLine(item.details),
              })),
              ...purposes.map((purpose) => ({
                id: purpose,
                label: 'Review models · ' + purposeLabel[purpose],
                ...(busy ? { enabled: false, reason: 'Wait for the current turn to end.' } : {}),
              })),
            ],
          },
        },
        {
          name: 'Details',
          enter: 'continue',
          back: 0,
          content: { kind: 'report', lines: [], page: true },
        },
        { name: 'Withdraw', enter: 'choose', back: 0, content: { kind: 'form' } },
      ],
    },
    {
      enter: (child, row) => {
        if (child.stepIndex() === 1) {
          if (!current || !child.reportRead())
            return child.notify('Read the complete permission first.');
          child.goToStep(2);
          return;
        }
        if (!row || row.id === 'back') return child.close();
        const purpose = purposes.find((item) => item === row.id);
        if (purpose) {
          if (busy || request.turnInFlight())
            return child.notify('Wait for the current turn to end.');
          child.close();
          context.close();
          void Promise.resolve()
            .then(() => actions.review(purpose))
            .catch(() => request.host.handoffFailed('Model review unavailable.'));
          return;
        }
        current = grants.find((_entry, i) => row.id === 'grant-' + String(i));
        if (!current) return;
        // The summary is a single clipped row. Two valid model ids may
        // differ only at the end. Wrap the entire identity before choosing.
        const title = flowLine(current.title);
        const details = flowLine(current.details);
        const consequence =
          'Stop affected work and withhold pending results. Already sent data and charges remain.';
        const form: PopupForm = {
          kind: 'form',
          guarded: true,
          warning: [title, details, consequence].join(' · '),
          radio: {
            label: 'Withdraw this permission?',
            verb: 'choose',
            initial: 'cancel',
            options: [
              { id: 'cancel', label: 'Cancel' },
              { id: 'withdraw', label: 'Withdraw' },
            ],
          },
        };
        // Leave room for the transcript and composer in inline chat.
        if (formFits(form, 10, POPUP_TEXT_COLUMNS)) {
          child.setContent(2, form);
          child.goToStep(2);
          return;
        }
        child.setContent(1, {
          kind: 'report',
          page: true,
          lines: [
            'Model permission',
            ...wrapRows(title, POPUP_TEXT_COLUMNS),
            ...wrapRows(details, POPUP_TEXT_COLUMNS),
          ],
        });
        child.setContent(2, { ...form, warning: title + ' · ' + consequence });
        child.goToStep(1);
      },
      apply: (child, values) => {
        if (values.radio !== 'withdraw') {
          child.goToStep(0);
          return;
        }
        child.close(
          current?.withdraw()
            ? 'Permission withdrawn. Review sent attempts in Activity.'
            : 'Permission changed. Inspect again.',
        );
      },
    },
  );
}

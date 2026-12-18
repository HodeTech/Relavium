import type { ChoiceActions, ModelPurpose } from '../delegation/worker-choices.js';
import { flowLine } from '../render/tui/flow-text.js';
import type { PopupContext } from './popup-host.js';
import type { ReportOpenRequest } from './report-port.js';

const purposes: readonly ModelPurpose[] = ['worker', 'workflow', 'synthesis', 'authoring'];
export function workerPermissions(
  request: Pick<ReportOpenRequest, 'origin' | 'turnInFlight'>,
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
                label: 'Review models · ' + purpose,
                ...(busy ? { enabled: false, reason: 'Wait for the current turn to end.' } : {}),
              })),
            ],
          },
        },
        { name: 'Withdraw', enter: 'choose', back: 0, content: { kind: 'form' } },
      ],
    },
    {
      enter: (child, row) => {
        if (!row || row.id === 'back') return child.close();
        const purpose = purposes.find((item) => item === row.id);
        if (purpose) {
          if (busy || request.turnInFlight())
            return child.notify('Wait for the current turn to end.');
          child.close();
          context.close();
          void actions.review(purpose).catch(() => context.notify('Model review unavailable.'));
          return;
        }
        current = grants.find((_entry, i) => row.id === 'grant-' + String(i));
        if (!current) return;
        child.setContent(1, {
          kind: 'form',
          guarded: true,
          summary: flowLine(current.title),
          warning:
            flowLine(current.details) +
            ' · Stop affected work and withhold pending results. Already sent data and charges remain.',
          radio: {
            label: 'Withdraw this permission?',
            verb: 'choose',
            initial: 'cancel',
            options: [
              { id: 'cancel', label: 'Cancel' },
              { id: 'withdraw', label: 'Withdraw' },
            ],
          },
        });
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

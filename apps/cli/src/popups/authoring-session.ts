import { authoringChoices, runAuthoringFlow, type AuthoringPort } from '../authoring/flow.js';
import type { PopupOpenResult } from './popup-host.js';
import { startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';

/** The report host guards the initial choice. The existing native flow owns subsequent fields and consent. */
export function openAuthoringPopup(
  request: ReportOpenRequest,
  port: AuthoringPort,
  authorOnly: boolean,
): PopupOpenResult {
  const choices = authoringChoices(port, authorOnly);
  return request.host.openForUser(
    {
      id: authorOnly ? 'author' : 'create',
      title: authorOnly ? '/author' : '/create',
      origin: request.origin,
      steps: [
        {
          name: 'Choose',
          content: {
            kind: 'list',
            lead: 'Choose how to create a project artifact.',
            rows: choices.map((choice) => ({
              id: choice.value,
              label: choice.label,
              detail: choice.hint,
            })),
          },
          enter: 'continue',
        },
      ],
    },
    {
      enter: (context, row) => {
        const choice = choices.find((item) => item.value === row?.id);
        if (choice === undefined || request.turnInFlight()) return;
        context.close();
        startPopupWork(
          request.port.workOwner,
          async () => {
            await runAuthoringFlow(port, request.origin, authorOnly, choice.value);
          },
          (cause) => request.port.workOwner?.failure(cause),
        );
      },
    },
  );
}

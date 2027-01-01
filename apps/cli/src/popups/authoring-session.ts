import {
  procedureOptions,
  noProcedures,
  unavailableProcedures,
} from '../authoring/procedure-options.js';
import {
  authoringChoices,
  libraryChoices,
  runAuthoringFlow,
  type AuthoringPort,
} from '../authoring/flow.js';
import type { PopupOpenResult } from './popup-host.js';
import { startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';

/** The report host guards the initial choice. The existing native flow owns subsequent fields and consent. */
export function openAuthoringPopup(
  request: ReportOpenRequest,
  port: AuthoringPort,
  authorOnly: boolean,
  libraryOnly = false,
): PopupOpenResult {
  const controls = libraryOnly ? noProcedures : procedureOptions(port.options);
  const choices = libraryOnly ? libraryChoices(port) : authoringChoices(port, authorOnly, controls);
  let id: 'library' | 'author' | 'create' = 'create';
  if (libraryOnly) id = 'library';
  else if (authorOnly) id = 'author';
  const creationHint = () => {
    if (libraryOnly) return 'Choose a source. Templates are definitions, not runs.';
    if (controls.unavailable) return unavailableProcedures;
    return 'Choose an authoring action.';
  };
  return request.host.openForUser(
    {
      id,
      title: `/${id}`,
      origin: request.origin,
      steps: [
        {
          name: 'Choose',
          content: {
            kind: 'list',
            lead: creationHint(),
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
            await runAuthoringFlow(port, request.origin, authorOnly, choice.value, controls);
          },
          (cause) => request.port.workOwner?.failure(cause),
        );
      },
    },
  );
}

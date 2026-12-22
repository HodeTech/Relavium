import { optionalIsolation, isolationSummary } from '../engine/tool-host/confinement/isolation.js';
import { nodePlatformLimit } from './node-platform.js';
import { confinementCheck, okCheck, warnCheck, type DoctorCheck } from '../chat/doctor.js';
import {
  HOME_ACCESS_WITHDRAWN,
  type ConfinementAvailability,
  type ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import type { DoctorSurface } from './doctor-port.js';
import type { PopupContent, ReportEmphasis } from './frame-model.js';
import { wrapPopupText } from './popup-text.js';

export interface DoctorConfinement {
  readonly check: DoctorCheck;
  readonly content?: PopupContent;
  readonly find?: true;
}

const SAFEGUARDS = 'Open /settings safeguards and choose Confinement.';
const CHECK_AGAIN = 'Press Esc, then [r] to check again.';
const RESTART = 'Restart Relavium to check again.';
const STOP = 'Eligible Auto commands stop until confinement is available.';

function explanation(
  summary: string,
  reason: string,
  next: string,
  options: { readonly find?: boolean; readonly off?: boolean; readonly note?: string } = {},
): DoctorConfinement {
  const body = options.note ? [reason, options.note] : [reason];
  const check = options.off ? okCheck : warnCheck;
  const emphasis = new Map<number, ReportEmphasis>([[0, options.off ? 'heading' : 'warning']]);
  return {
    check: check('confinement', 'Confinement', [summary + '.', ...body, next].join(' ')),
    content: {
      kind: 'report',
      lines: [
        ...wrapPopupText(summary),
        ...body.flatMap((line) => wrapPopupText(line)),
        '',
        ...wrapPopupText(next),
      ],
      emphasis,
    },
    ...(options.find ? { find: true } : {}),
  };
}

// Only host-verified version numbers may reach the report or a copy.
function version(value: string | undefined): string | undefined {
  return value !== undefined && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(value) ? value : undefined;
}

function nodeProblem(
  state: Extract<ConfinementState, { kind: 'unavailable' }>,
  confinement: ConfinementAvailability,
  again: string,
  accessOff: boolean,
): DoctorConfinement {
  const issue = state.nodeIssue;
  if (issue === undefined || issue.kind === 'unknown')
    return explanation(
      'Couldn’t finish checking Node',
      'Chat still works.' + (state.currentProjectRequired ? ' ' + STOP : ''),
      again,
    );
  const profile = confinement.nodeSetup?.profile();
  const find = profile !== undefined && confinement.currentProject !== undefined;
  let reason: string;
  switch (issue.kind) {
    case 'selection':
      reason = 'This project needs its own selection before using the private copy of Node.';
      break;
    case 'withdrawn':
      reason = 'This Node release was withdrawn. Choose a different copy.';
      break;
    case 'architecture':
      reason = 'This Node build doesn’t match the processor type used by Relavium.';
      break;
    case 'signature':
      reason = 'This copy didn’t pass the official Node.js signature check.';
      break;
    case 'version': {
      const observed = version(issue.version);
      const required = profile?.versions.map(version).filter(Boolean).join(' or ');
      const name = observed ? 'Node ' + observed : 'This Node version';
      if (observed && profile?.versions.includes(observed)) {
        reason =
          'Node changed since Relavium started. Restart Relavium or review this copy for the project.';
        break;
      }
      reason = required
        ? name + ' is incompatible. This Mac needs ' + required + '.'
        : name + ' is incompatible with isolated tests.';
      break;
    }
    case 'file':
      reason = 'The selected Node file is missing or unsuitable for isolated tests.';
      break;
  }
  const nodeSetupNote = () => {
    if (state.homeAccessWithdrawn) return HOME_ACCESS_WITHDRAWN;
    if (accessOff) return 'Chat still works. Review project access after choosing Node.';
    return 'Chat still works. You can keep your current Node setup.';
  };
  return explanation(
    'Auto can’t run isolated Node tests in this project',
    reason,
    find ? 'Check this Mac first. Nothing will be downloaded.' : SAFEGUARDS,
    {
      find,
      note: nodeSetupNote(),
    },
  );
}

/** The two-step popup gets local evidence. Text and JSON keep their existing reason and severity. */
function describe(
  state: ConfinementState,
  confinement: ConfinementAvailability,
  surface: DoctorSurface,
): DoctorConfinement {
  if (optionalIsolation(state)) return { check: confinementCheck(state) };
  const again = confinement.currentProject && confinement.refresh ? CHECK_AGAIN : RESTART;
  const stopNotice = () => {
    if (state.homeAccessWithdrawn) return ' ' + HOME_ACCESS_WITHDRAWN;
    if (state.currentProjectRequired) return ' ' + STOP;
    return '';
  };
  const stop = stopNotice();
  if (state.kind === 'off')
    return explanation(
      'Confinement is off',
      'Auto isolation is turned off in operator settings.' + stop,
      'Review your settings before starting a new chat.',
      { off: !state.currentProjectRequired },
    );
  if (state.kind === 'active') {
    const check = confinementCheck(state);
    if (!state.currentProject) return { check };
    const scope = surface === 'home' ? 'New chats are' : 'This chat is';
    return { check: { ...check, detail: scope + ' ' + check.detail } };
  }
  const platformLimit = nodePlatformLimit(state.reason);
  if (platformLimit)
    return explanation(
      'Isolated Node tests are unavailable',
      platformLimit + stop,
      'You can keep chatting. Changing Node won’t enable isolation.',
      { off: confinementCheck(state).status === 'ok' },
    );
  const project = projectProblem(state, confinement, stop, again);
  if (project) return project;
  return unavailableCheck(state, surface, stop, again);
}
function projectProblem(
  state: Extract<ConfinementState, { kind: 'unavailable' }>,
  confinement: ConfinementAvailability,
  stop: string,
  again: string,
): DoctorConfinement | undefined {
  if (
    state.reason === 'current-project-runtime-required' ||
    state.reason === 'current-project-unverified' ||
    state.reason === 'current-project-grant-required' ||
    state.reason === 'current-project-grant-changed' ||
    state.reason === 'node-launch-unverified'
  ) {
    const access = confinement.currentProject?.status();
    if (access?.kind === 'unavailable')
      return explanation(
        'Couldn’t read project access',
        'Check the local permissions for this project.' + stop,
        again,
      );
    if (access?.replaced)
      return explanation(
        'Review access for this checkout',
        'The previous access and Node choice belong to a different checkout.' + stop,
        SAFEGUARDS + ' Review Current project confinement.',
      );
    if (
      access &&
      (state.reason === 'current-project-runtime-required' ||
        state.reason === 'node-launch-unverified')
    )
      return nodeProblem(state, confinement, again, access.kind === 'off');
  }
  return undefined;
}
function unavailableCheck(
  state: Extract<ConfinementState, { kind: 'unavailable' }>,
  surface: DoctorSurface,
  stop: string,
  again: string,
): DoctorConfinement {
  switch (state.reason) {
    case 'current-project-grant-required':
    case 'current-project-grant-changed':
      return explanation(
        state.reason === 'current-project-grant-changed'
          ? 'Project access changed'
          : 'Project access is off',
        'Auto needs permission to run isolated Node tests on a private copy of this project.' +
          stop,
        SAFEGUARDS + ' Review Current project confinement.',
        { off: !state.currentProjectRequired && state.reason === 'current-project-grant-required' },
      );
    case 'node-test-opt-in':
      return explanation(
        surface === 'home'
          ? 'Isolation for Node tests is off'
          : 'Isolation for Node tests is off in this chat',
        'This setting applies to new chats.' + stop,
        SAFEGUARDS +
          (surface === 'home'
            ? ' Enable confinement for Node tests.'
            : ' Review confinement for Node tests, then start a new chat.'),
        { off: !state.currentProjectRequired },
      );
    case 'current-project-unverified':
      return explanation(
        'Couldn’t verify this checkout or its settings',
        'Check project access and your local configuration.' + stop,
        again,
      );
    case 'current-project-git-unverified':
      return explanation(
        'Couldn’t verify Git for this project',
        'Auto needs Git to prepare a private snapshot.' + stop,
        'Check the local Git installation. ' + again,
      );
    case 'probe-failed':
      return explanation(
        'Couldn’t finish checking confinement',
        'Auto isolation could not be verified.' + stop,
        again,
      );
  }
  return { check: confinementCheck(state) };
}

export async function readDoctorConfinement(
  confinement: ConfinementAvailability,
  surface: DoctorSurface,
  refresh: boolean,
  signal: AbortSignal,
): Promise<DoctorConfinement> {
  try {
    if (refresh && !confinement.refresh)
      return explanation(
        'Couldn’t refresh confinement',
        'This host cannot recheck the current setup.',
        RESTART,
      );
    const state =
      refresh && confinement.currentProject && confinement.refresh
        ? await confinement.refresh()
        : await confinement.detect(signal);
    const description = describe(state, confinement, surface);
    if (!state.commandIsolation || state.commandIsolation === 'standard') return description;
    const prefix = isolationSummary(state);
    const check =
      state.kind === 'active' &&
      state.offlineTools !== 'uncertain' &&
      state.offlineTools !== 'unavailable'
        ? okCheck
        : warnCheck;
    return {
      ...description,
      check: check(
        'confinement',
        'Command isolation',
        description.check.detail.startsWith(prefix)
          ? description.check.detail
          : prefix + ' ' + description.check.detail,
      ),
      ...(description.content?.kind === 'report'
        ? {
            content: {
              ...description.content,
              emphasis: new Map([[0, state.kind === 'active' ? 'heading' : 'warning']]),
              lines: [...description.content.lines, '', ...wrapPopupText(prefix)],
            },
          }
        : {}),
    };
  } catch {
    return explanation(
      'Couldn’t finish checking confinement',
      'Auto isolation could not be verified.',
      confinement.currentProject && confinement.refresh ? CHECK_AGAIN : RESTART,
    );
  }
}

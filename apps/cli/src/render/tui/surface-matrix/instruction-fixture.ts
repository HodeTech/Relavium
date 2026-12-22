import { sanitizeModelBoundText } from '@relavium/shared';

import { budgetInstructions } from '../../../instructions/budget.js';
import type { InstructionSource } from '../../../instructions/discover.js';
import {
  measureInstructions,
  type InstructionConsentRequest,
  type InstructionSnapshot,
} from '../../../instructions/loader.js';
import type { ContextPort } from '../../../popups/context-port.js';
import {
  prepareInstructionCard,
  type InstructionCardRequest,
} from '../instruction-consent-card.js';

const body = 'Use a small local test fixture.\n';
const source: InstructionSource = {
  kind: 'source',
  modelLabel: 'AGENTS.md',
  layer: 'project',
  rootKey: 'a'.repeat(64),
  path: 'AGENTS.md',
  ledgerPath: 'AGENTS.md',
  depth: 0,
  aliases: [],
  bytes: Buffer.from(body),
  normalizedText: body,
  sha256: 'b'.repeat(64),
  realDigest: 'c'.repeat(64),
  linkTarget: undefined,
  model: sanitizeModelBoundText(body),
  tokens: 8,
};

export function instructionRequest(hidden = false) {
  const inspected = hidden ? 'Use a small local fi\u200Bxture.\n' : body;
  return prepareInstructionCard({
    questions: [
      {
        source: hidden
          ? {
              ...source,
              bytes: Buffer.from(inspected),
              normalizedText: inspected,
              model: sanitizeModelBoundText(inspected),
            }
          : source,
        verdict: { kind: 'needs_consent', reasons: hidden ? ['new', 'invisible'] : ['new'] },
      },
    ],
    purpose: 'load',
    ledgerUnreadable: false,
  });
}

export function reviewRequest(kind: 'model-review' | 'project-review'): InstructionCardRequest {
  const base = { questions: [], ledgerUnreadable: false };
  return kind === 'model-review'
    ? {
        ...base,
        modelReview: {
          purpose: 'worker',
          decision: () => {},
          options: [
            { title: 'Compact model', connection: 'Local account', facts: 'Tools supported' },
          ],
        },
      }
    : {
        ...base,
        projectReview: {
          title: 'Review project plan',
          action: 'Begin work',
          lines: ['Read three project files.', 'Share the results with the parent agent.'],
        },
      };
}

const entry = { status: 'loaded', source, verdict: { kind: 'approved' } } as const;
const snapshot: InstructionSnapshot = {
  root: undefined,
  off: undefined,
  entries: [entry],
  paths: [],
  notices: [],
  budget: budgetInstructions([source], { maxTokens: 8_000, maxFileTokens: 4_000 }),
  chainCut: false,
  ledger: undefined,
  consent: 'ledger',
};

export const contextApprovalRequest: InstructionConsentRequest = {
  purpose: 'approve_current',
  questions: [
    {
      source: { ...source, model: sanitizeModelBoundText('Use the local fi\u200Bxture.\n') },
      verdict: { kind: 'needs_consent', reasons: [] },
    },
  ],
  ledgerUnreadable: false,
};

export const contextSurfacePort: ContextPort = {
  read: () =>
    Promise.resolve({
      snapshot,
      environment: { body: 'workspace: fixture\ndirectory: .', tokens: 140 },
      rows: [
        { entry, changed: false, cut: false, omitted: false, mayApprove: false, mayWithdraw: true },
      ],
      budget: 8_000,
      driftLimit: 40,
      reconfirmDays: 90,
      totals: measureInstructions(snapshot, new Set()),
    }),
  reload: () => Promise.resolve(),
  approve: () => Promise.resolve('stale'),
  withdraw: () => false,
};

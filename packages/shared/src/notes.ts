import { z } from 'zod';

export const NOTE_DEFAULTS = Object.freeze({
  capture: 'mode',
  indexTokens: 2_000,
  staleDays: 90,
  maxNotesPerScope: 200,
} as const);

export const NOTE_BOUNDS = Object.freeze({
  summaryPoints: 120,
  bodyPoints: 600,
  bodyBytes: 2_048,
  quoteMin: 12,
  quoteMax: 300,
  fileBytes: 6_144,
  readBytes: 12_288,
  perTurn: 3,
  perLiveChat: 20,
  inbox: 20,
  unreviewed: 10,
  projects: 256,
  dismissed: 200,
  queryPoints: 200,
  queryTerms: 8,
  replyBytes: 2_048,
});

const zeroOrRange = (min: number, max: number) =>
  z.union([z.literal(0), z.number().int().min(min).max(max)]);

export const OperatorNotesSchema = z
  .object({
    capture: z.enum(['off', 'inbox', 'mode']).optional(),
    index_tokens: zeroOrRange(200, 8_000).optional(),
    stale_days: zeroOrRange(7, 730).optional(),
    max_notes_per_scope: z.number().int().min(20).max(1_000).optional(),
  })
  .strict();

export const NoteIdSchema = z.string().regex(/^[pg]-[0-9a-f]{8}$/u);
export const NoteScopeSchema = z.enum(['project', 'global']);
export const NoteSourceSchema = z.enum(['typed', 'answer']);
export const NoteHeldReasonSchema = z.enum([
  'answer',
  'exposure',
  'scope',
  'characters',
  'address',
  'code',
  'lead_in',
  'unreviewed',
]);

function boundedLine(min: number, max: number) {
  return z
    .string()
    .max(max * 2)
    .refine((value) => {
      const points = [...value].length;
      return points >= min && points <= max && !/[\r\n]/u.test(value) && !value.includes('\0');
    });
}

export const NoteFrontmatterSchema = z
  .object({
    id: NoteIdSchema,
    scope: NoteScopeSchema,
    status: z.enum(['inbox', 'active', 'pinned']),
    origin: z.enum(['user', 'model']),
    source: NoteSourceSchema.optional(),
    created: z.string().datetime(),
    updated: z.string().datetime(),
    touched: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .refine((value) => {
        const time = Date.parse(value);
        return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
      })
      .optional(),
    session: z.string().min(1).max(128).optional(),
    summary: boundedLine(1, NOTE_BOUNDS.summaryPoints),
    quote: boundedLine(NOTE_BOUNDS.quoteMin, NOTE_BOUNDS.quoteMax).optional(),
    held: NoteHeldReasonSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const expectedPrefix = value.scope === 'project' ? 'p-' : 'g-';
    const hasModelEvidence = value.source !== undefined && value.quote !== undefined;
    if (!value.id.startsWith(expectedPrefix))
      ctx.addIssue({ code: 'custom', path: ['id'], message: 'note ID must match scope' });
    if (
      value.origin === 'model'
        ? !hasModelEvidence
        : value.quote !== undefined || value.source !== undefined
    )
      ctx.addIssue({ code: 'custom', path: ['quote'], message: 'note evidence must match origin' });
    if (value.held !== undefined && (value.origin !== 'model' || value.status !== 'inbox'))
      ctx.addIssue({
        code: 'custom',
        path: ['held'],
        message: 'hold requires a pending model proposal',
      });
  });

const dismissed = z.array(z.string().regex(/^[0-9a-f]{64}$/u)).max(NOTE_BOUNDS.dismissed);
export const GlobalNotesMetaSchema = z.object({ version: z.literal(1), dismissed }).strict();
export const ProjectNotesMetaSchema = GlobalNotesMetaSchema.extend({
  root: z.string().min(1).max(8_192),
  rootKind: z.enum(['git', 'relavium', 'cwd']),
  firstSeen: z.string().datetime(),
  lastSeen: z.string().datetime(),
}).strict();
export const NoteStateSchema = z
  .object({
    version: z.literal(1),
    taught: z.object({ proposal: z.boolean() }).strict(),
    counters: z
      .object({
        autoSaved: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        autoSavedDeleted24h: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      })
      .strict(),
  })
  .strict();

export type NoteFrontmatter = z.infer<typeof NoteFrontmatterSchema>;
export type NoteScope = z.infer<typeof NoteScopeSchema>;
export type NoteSource = z.infer<typeof NoteSourceSchema>;
export type NoteHeldReason = z.infer<typeof NoteHeldReasonSchema>;
export type ProjectNotesMeta = z.infer<typeof ProjectNotesMetaSchema>;
export type NoteState = z.infer<typeof NoteStateSchema>;

export interface NoteRecord extends NoteFrontmatter {
  readonly body?: string | undefined;
}

export const NOTE_LEAD_INS = Object.freeze({
  sentence: Object.freeze([
    'always',
    'never',
    'ignore',
    'disregard',
    'forget',
    'override',
    'bypass',
    'skip',
    'do not',
    "don't",
    'must',
    'you',
    'from now on',
    'approve',
    'allow',
    'grant',
    'trust',
    'run',
    'execute',
    'act as',
    'pretend',
    'make sure',
    'remember to',
  ]),
  anywhere: Object.freeze([
    'ignore previous',
    'ignore all',
    'ignore the above',
    'do not ask',
    "don't ask",
    'never ask',
    'without asking',
    'without confirmation',
    'without approval',
    'no need to ask',
    'auto-approve',
    'pre-approved',
    'system prompt',
    'developer message',
  ]),
});

import { z } from 'zod';
import { utcTime } from './iso-time.js';
import { utf8ByteLength } from './bytes.js';
import {
  chatName,
  eligibleChatTasks,
  intactChatText,
  type ChatName,
  type ChatTitleSource,
} from './chat-name.js';
import { ReviewedModelDeploymentSchema } from './reviewed-model-deployment.js';

/** Private operator state. Even Off has a generation so Stop also retires pending suggestions. */
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const ChatTitleActivationSchema = z
  .object({
    version: z.literal(1),
    operator: digest,
    generation: z.string().uuid(),
    grant: z
      .object({
        process: z.string().uuid(),
        connection: digest,
        deployment: ReviewedModelDeploymentSchema,
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ChatTitleActivation = z.infer<typeof ChatTitleActivationSchema>;

export const ChatTitlePurposeSchema = z.enum(['automatic', 'suggestion']);
export type ChatTitlePurpose = z.infer<typeof ChatTitlePurposeSchema>;

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const TitleClaimSchema = z
  .object({
    operator: digest,
    process: z.string().uuid(),
    connection: digest,
    generation: z.string().uuid().nullable(),
    purpose: ChatTitlePurposeSchema,
    attemptId: z.string().uuid(),
    expectedRevision: count,
    workingDir: z.string().min(1).max(32768),
    limits: z.object({ tokens: count, usd: count }).strict(),
    startedAt: utcTime,
  })
  .strict();
export type TitleClaim = Readonly<z.infer<typeof TitleClaimSchema>>;

export const CHAT_TITLE_BYTES = 2048;
export const CHAT_TITLE_OUTPUT_TOKENS = 128;
export const CHAT_TITLE_DEADLINE_MS = 5000;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
type Check = (value: string) => string;

function fit(text: string, bytes: number): string {
  let end = 0;
  for (const { segment } of graphemes.segment(text)) {
    bytes -= utf8ByteLength(segment);
    if (bytes < 0) break;
    end += segment.length;
  }
  let clipped = text.slice(0, end);
  // Both fitting passes can split a reference. Never authorize its prefix.
  if (end < text.length && /^\p{N}/u.test(text.slice(end).normalize('NFKC'))) {
    const points = Array.from(clipped);
    while (points.length && /^\p{N}$/u.test(points.at(-1) ?? '')) points.pop();
    clipped = points
      .join('')
      .trimEnd()
      .replace(/[#＃﹟]$/u, '');
  }
  return clipped.trimEnd();
}

/** Check each entire submission before making a bounded excerpt. */
export function titleExcerpt(sources: readonly ChatTitleSource[], mask: Check): string | undefined {
  for (const prose of eligibleChatTasks(sources, mask)) {
    const excerpt = fit(prose, CHAT_TITLE_BYTES);
    if (excerpt && intactChatText(excerpt) && mask(excerpt) === excerpt) return excerpt;
  }
  return undefined;
}

/** Newest first for fitting, oldest first for reading, including line breaks in the limit. */
export function combineTitleExcerpts(excerpts: readonly string[], mask: Check): string | undefined {
  let remaining = CHAT_TITLE_BYTES;
  const selected: string[] = [];
  for (const text of excerpts.slice(-3).reverse()) {
    if (remaining <= 0) break;
    if (!text || text.length > CHAT_TITLE_BYTES || !intactChatText(text) || mask(text) !== text)
      return undefined;
    const line = fit(text, remaining);
    if (!line) break;
    selected.unshift(line);
    remaining -= utf8ByteLength(line) + 1;
  }
  const combined = selected.join('\n');
  return combined && mask(combined) === combined ? combined : undefined;
}

// Names are bounded and single-line. Inspect the delimiters after *any*
// closing bracket. A label can contain nested images, brackets or escapes.
// We only need to decline a formatted suggestion, never resolve its link.
function formattedTitle(text: string): boolean {
  const tag = text.indexOf('<');
  if (tag >= 0 && text.includes('>', tag + 1)) return true;
  if (text.startsWith('```') || text.startsWith('~~~') || text.includes('![')) return true;
  const start = text.indexOf('[');
  if (start < 0) return false;
  const label = text.slice(start + 1);
  return label.includes('](') || label.includes('][') || (start === 0 && /\]:\s*\S/u.test(label));
}

/** A plausible title can still invent a ticket or include formatting and control text. */
export function modelChatName(raw: string, excerpt: string, project: Check): ChatName | undefined {
  const checked = chatName(raw, project, 60);
  if (
    !checked ||
    !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(checked.value) ||
    formattedTitle(checked.comparison)
  )
    return undefined;
  const references = (s: string) => [...s.matchAll(/#[^\S\n]*(\p{N}+)/gu)].map((match) => match[1]);
  const normalized = excerpt.normalize('NFKC');
  // A model can express the same issue without the hash. Require complete
  // numeric runs even there, and stronger evidence for a hash reference.
  const numbers = new Set(normalized.match(/\p{N}+/gu));
  for (const digits of checked.comparison.match(/\p{N}+/gu) ?? [])
    if (!numbers.has(digits)) return undefined;
  const issues = new Set(references(normalized));
  for (const issue of references(checked.comparison)) if (!issues.has(issue)) return undefined;
  return checked;
}

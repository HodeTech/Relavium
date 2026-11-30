import { collapseNoteWhitespace, normalizeNoteText, secretShapedRanges } from '@relavium/core';
import { scrubSecrets } from '@relavium/llm';
import {
  NOTE_BOUNDS,
  NOTE_LEAD_INS,
  sanitizeModelBoundText,
  utf8ByteLength,
  type NoteHeldReason,
} from '@relavium/shared';

import { hasNoteAddress, hasNoteCommand } from '../instructions/detection-rules.js';

type ContentReason = Extract<NoteHeldReason, 'characters' | 'address' | 'code' | 'lead_in'>;

export function hasNoteSecret(...fields: readonly string[]): boolean {
  return [...fields, fields.join(' ')].some(
    (text) => secretShapedRanges(text).length !== 0 || scrubSecrets(text) !== text,
  );
}

const SENTENCE_PREFIX = /^(?:\s|[>\u2022*\-+()[\]{}"'“”‘’]|\d+[.)])+/u;
const BOUNDARY = '[^\\p{L}\\p{N}_]';
const leadIn = new RegExp(`^(?:${NOTE_LEAD_INS.sentence.join('|')})(?:$|${BOUNDARY})`, 'u');
const embedded = new RegExp(
  `(?:^|${BOUNDARY})(?:${NOTE_LEAD_INS.anywhere.join('|')})(?:$|${BOUNDARY})`,
  'u',
);

function hasLeadIn(text: string): boolean {
  const normalized = normalizeNoteText(text).replaceAll('’', "'");
  return (
    embedded.test(normalized) ||
    normalized.split(/[.!?;:]/u).some((part) => leadIn.test(part.replace(SENTENCE_PREFIX, '')))
  );
}

type NoteContent =
  | { readonly kind: 'shape' | 'secret' }
  | {
      readonly kind: 'ready';
      readonly summary: string;
      readonly body?: string;
      readonly reason?: ContentReason;
    };

function checkFields(
  summary: string,
  body: string,
  changed: boolean,
  original: readonly string[],
): ContentReason | undefined {
  if (changed) return 'characters';
  const fields = [summary, body, `${summary} ${body}`];
  if ([...fields, ...original].some(hasNoteAddress)) return 'address';
  if ([...fields, ...original].some(hasNoteCommand)) return 'code';
  return fields.some(hasLeadIn) ? 'lead_in' : undefined;
}

function sanitizeNoteLine(raw: string) {
  const safe = sanitizeModelBoundText(raw.replace(/[\r\n\t]/gu, ' '), { singleLine: true });
  return { ...safe, text: collapseNoteWhitespace(safe.text) };
}

export function proposalContent(
  summary: string,
  body: string | undefined,
  quote: string,
): NoteContent {
  const headline = collapseNoteWhitespace(summary);
  const detail = collapseNoteWhitespace(body ?? '');
  if (
    headline === '' ||
    [...headline].length > NOTE_BOUNDS.summaryPoints ||
    [...detail].length > NOTE_BOUNDS.bodyPoints ||
    utf8ByteLength(detail) > NOTE_BOUNDS.bodyBytes
  )
    return { kind: 'shape' };
  if (hasNoteSecret(summary, body ?? '', quote, headline, detail)) return { kind: 'secret' };

  const safeSummary = sanitizeNoteLine(summary);
  const safeBody = sanitizeNoteLine(body ?? '');
  const summaryPoints = [...safeSummary.text];
  const bodyPoints = [...safeBody.text];
  const cleanSummary = summaryPoints.slice(0, NOTE_BOUNDS.summaryPoints).join('').trim();
  if (cleanSummary === '') return { kind: 'shape' };
  let cleanBody = '';
  let size = 0;
  for (const point of bodyPoints.slice(0, NOTE_BOUNDS.bodyPoints)) {
    size += utf8ByteLength(point);
    if (size > NOTE_BOUNDS.bodyBytes) break;
    cleanBody += point;
  }
  cleanBody = cleanBody.trim();
  const reason = checkFields(
    cleanSummary,
    cleanBody,
    safeSummary.findings.length !== 0 ||
      safeBody.findings.length !== 0 ||
      cleanSummary !== safeSummary.text ||
      cleanBody !== safeBody.text,
    [summary, body ?? ''],
  );
  return {
    kind: 'ready',
    summary: cleanSummary,
    ...(cleanBody === '' ? {} : { body: cleanBody }),
    ...(reason === undefined ? {} : { reason }),
  };
}

export function manualNote(text: string): NoteContent {
  const body = collapseNoteWhitespace(text);
  if (
    body === '' ||
    [...body].length > NOTE_BOUNDS.bodyPoints ||
    utf8ByteLength(body) > NOTE_BOUNDS.bodyBytes
  )
    return { kind: 'shape' };
  if (hasNoteSecret(text, body)) return { kind: 'secret' };
  const safe = sanitizeNoteLine(text);
  if (safe.findings.length || safe.text !== body) return { kind: 'shape' };
  const summary = [...body].slice(0, NOTE_BOUNDS.summaryPoints).join('').trimEnd();
  return { kind: 'ready', summary, ...(summary === body ? {} : { body }) };
}

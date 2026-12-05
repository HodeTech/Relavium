import type { AuthoredKind } from '@relavium/authoring';
import { MAX_AUTHORING_REQUEST_CHARS } from './limits.js';

/** A literal user request, not a model response or permission to generate or run. */
export interface DirectAuthoringRequest {
  readonly kind: AuthoredKind;
  readonly description: string;
}

function creationClause(text: string): string {
  // A replacement prefix is a user action. Other colon-prefixed material
  // (for example a pasted description) is not an imperative creation request.
  const request = text.trim().replace(/^(?:replace draft|taslağı değiştir):\s*/iu, '');
  return (request.split(/[.!?\n:]/u, 1)[0] ?? '').replace(/[’‘]/gu, "'");
}

/**
 * Deliberately recognize clear creation requests rather than guessing intent
 * from a whole transcript. Ambiguous requests stay in ordinary chat.
 * The original text is retained unchanged; a clear user request can prepare a draft, never start a run.
 */
export function directAuthoringRequest(text: string): DirectAuthoringRequest | undefined {
  if (text.length > MAX_AUTHORING_REQUEST_CHARS) return undefined;
  const first = creationClause(text);
  if (
    first.length === 0 ||
    /^[/!>']/u.test(first) ||
    /[\x60"“”«»]/u.test(first) ||
    /(?:örnek cümle|alıntı|\bdedi\b|\bdiyor\b)/iu.test(first) ||
    /\b(?:how|why|what|explain|don't|do not|never)\b|(?:nasıl|neden|nedir|oluşturma|hazırlama)/iu.test(
      first,
    )
  )
    return undefined;

  const turkish =
    /\b(workflow|iş akışı|agent|ajan)\s+(?:oluştur(?:abilir|ur|un)?|hazırla(?:yabilir|r|yın)?|tasarla(?:yabilir|r|yın)?)(?:\s+(?:mısın|misin|musun|lütfen))?\s*$/iu.exec(
      first,
    )?.[1];
  const english =
    /^(?:(?:please|(?:can|could|would|will)\s+you|i\s+(?:want|need)\s+you\s+to)\s+)?(?:create|build|generate|make|draft)\s+(?:(?:a|an|the)\s+)?(?:(?!\b(?:a|an|the|to|of|about|for|using|with|from|on|in|explaining|describing|discussing|create|build|generate|make|draft)\b)[\p{L}\p{N}_'-]+\s+){0,14}?(workflow|agent|assistant)(?:\s+(?:for|that|which|with|to|using|called|named|in|from)\b|\s*$)/iu.exec(
      first,
    )?.[1];
  const noun = (turkish ?? english)?.toLocaleLowerCase('tr');
  if (noun === undefined) return undefined;
  const kind = noun === 'workflow' || noun === 'iş akışı' ? 'workflow' : 'agent';
  return { kind, description: text };
}

/** Explicit destination and replacement intent, never inferred from model text. */
export function explicitProjectArtifact(request: DirectAuthoringRequest): boolean {
  const first = creationClause(request.description);
  const noun =
    /\b(?:create|build|generate|make|draft)\s+(?:(?:a|an|new)\s+)*project\s+(workflow|agent|assistant)\b|\bprojeye\s+(?:bir\s+)?(workflow|iş akışı|agent|ajan)\s+(?:oluştur|hazırla|tasarla)/iu.exec(
      first,
    );
  const matched = (noun?.[1] ?? noun?.[2])?.toLocaleLowerCase('tr');
  if (matched === undefined) return false;
  return request.kind === (matched === 'workflow' || matched === 'iş akışı' ? 'workflow' : 'agent');
}

/** Deliberately exact user-owned prefix. Consume at most one formatting space/tab; preserve the sample, including additional indentation and newlines. */
export function directDraftSample(text: string): string | undefined {
  const match = /^\s*(?:test draft|taslağı dene):[ \t]?/iu.exec(text);
  return match === null ? undefined : text.slice(match[0].length);
}

export function explicitlyReplacesDraft(description: string): boolean {
  return /^\s*(?:replace draft|taslağı değiştir):/iu.test(description);
}

export function reviewCurrentDraftRequest(text: string): boolean {
  return /^(?:review (?:the )?draft|show (?:the )?draft|taslağı incele|taslağı göster)[.!]?$/iu.test(
    text.trim(),
  );
}

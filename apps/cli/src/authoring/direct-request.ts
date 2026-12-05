import type { AuthoredKind } from '@relavium/authoring';
import { MAX_AUTHORING_REQUEST_CHARS } from './draft.js';

/** A literal user request, not a model response or permission to generate or run. */
export interface DirectAuthoringRequest {
  readonly kind: AuthoredKind;
  readonly description: string;
}

/**
 * Deliberately recognize clear creation requests rather than guessing intent
 * from a whole transcript. Ambiguous requests stay in ordinary chat.
 * The original text is retained unchanged and the person chooses the action.
 */
export function directAuthoringRequest(text: string): DirectAuthoringRequest | undefined {
  if (text.length > MAX_AUTHORING_REQUEST_CHARS) return undefined;
  const first = (text.trim().split(/[.!?\n]/u, 1)[0] ?? '').replace(/[’‘]/gu, "'");
  if (
    first.length === 0 ||
    /^[/!>\x60"'“‘]/u.test(first) ||
    /\b(?:how|why|what|explain|don't|do not|never)\b|(?:nasıl|neden|nedir|oluşturma|hazırlama)/iu.test(
      first,
    )
  )
    return undefined;

  const turkish =
    /\b(workflow|iş akışı|agent|ajan)\s+(?:oluştur(?:abilir|ur|un)?|hazırla(?:yabilir|r|yın)?|tasarla(?:yabilir|r|yın)?)\b/iu.exec(
      first,
    )?.[1];
  const english =
    /\b(?:create|build|generate|make|draft)\s+(?:(?!\b(?:of|about|for|using|with|from|on|in)\b)[\p{L}\p{N}_'-]+\s+){0,14}?(workflow|agent|assistant)\b(?![-\p{L}])/iu.exec(
      first,
    )?.[1];
  const noun = (turkish ?? english)?.toLocaleLowerCase('tr');
  if (noun === undefined) return undefined;
  const kind = noun === 'workflow' || noun === 'iş akışı' ? 'workflow' : 'agent';
  return { kind, description: text };
}

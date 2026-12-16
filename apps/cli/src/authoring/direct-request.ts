import type { AuthoredKind } from '@relavium/authoring';
import { redactSourceExcerpt } from '../render/sanitize.js';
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

const ENGLISH_CREATION =
  /^(?:(?:please|(?:can|could|would|will)\s+you|i\s+(?:want|need)\s+you\s+to)\s+)?(?:create|build|generate|make|draft)\s+(?:(?:a|an|the)\s+)?(?:(?!\b(?:a|an|the|to|of|about|for|using|with|from|on|in|explaining|describing|discussing|create|build|generate|make|draft)\b)[\p{L}\p{N}_'-]+\s+){0,14}?(workflow|agent|assistant)(?:\s+(?:for|that|which|with|to|using|called|named|in|from)\b|\s*$)/iu;
const TURKISH_CREATION =
  /(?:^|\s)(workflow|iş akışı|agent|ajan)\s+(?:oluştur(?:un|ur\s+musun(?:uz)?|abilir\s+misin(?:iz)?)?|hazırla(?:yın|r\s+mısın(?:ız)?|yabilir\s+misin(?:iz)?)?|tasarla(?:yın|r\s+mısın(?:ız)?|yabilir\s+misin(?:iz)?)?)(?:\s+lütfen)?\s*$/iu;
const TEMPORARY_AGENT =
  /(?:\b(?:ephemeral|temporary|one-off|sub)\s+(?:[\p{L}\p{N}_'-]+\s+){0,14}(?:agent|assistant)\b|(?:^|\s)(?:alt|geçici)\s+(?:bir\s+)?(?:agent|ajan)(?=\s|$))/iu;
const IMMEDIATE_TOOL_CALLS =
  /(?:^|[.!?\n])\s*(?:(?:please\s+)?(?:now\s+)?(?:make|perform|run)\s+(?:[1-9][0-9]{0,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+tool calls?(?:\s+(?:now|immediately))?|(?:hemen\s+)?[1-9][0-9]{0,2}\s+(?:tool calls?|araç çağrısı)\s+(?:yapsın|yapmasını\s+istiyorum))(?=\s|[.!?]|$)/iu;

/**
 * A later hold or confirmation instruction turns a creation sentence into a request to stop and wait.
 * Direct authoring starts a paid auxiliary request, so a person who says "not until I say go" must not be
 * given one; `/create` remains available when they explicitly choose it.
 */
const ENGLISH_HOLD =
  /(?:^|[.!?\n])\s*(?:do not\b|don't\b|don’t\b|never\b|wait\b|hold\b|stop\b|ask (?:me|for)\b|confirm\b)/iu;
const TURKISH_HOLD_START = /(?:^|[.!?\n])\s*(?:onay|bekle|durdur|başlama)\p{L}{0,16}/iu;
const ENGLISH_HOLD_AFTER =
  /(?:^|\s)(?:do not|don't|don’t|never)\s+(?:start|run|create|write|execute|launch|prepare)\b/iu;
const TURKISH_HOLD_ANY = /(?:^|\s)(?:onay|bekle|durdur|başlama)\p{L}{0,16}(?=\s|$|[.!?,;])/iu;

function holdInstruction(description: string): boolean {
  return [ENGLISH_HOLD, TURKISH_HOLD_START, ENGLISH_HOLD_AFTER, TURKISH_HOLD_ANY].some((pattern) =>
    pattern.test(description),
  );
}

// A refusal continued with "ve" or "çünkü" is still a refusal.
// Coordinated nominal phrases such as "hazırlama ve test adımlarını" remain descriptions.
function turkishContinuedRefusal(description: string): boolean {
  const verbs = new Set(['oluşturma', 'hazırlama', 'tasarlama']);
  const nominal = new Set(['adımlarını', 'aşamalarını', 'sürecini', 'yöntemini']);
  const directive = new Set(['sadece', 'yalnızca', 'önce', 'henüz', 'şimdilik', 'lütfen']);
  return description.split(/[.!?;\n]/u).some((clause) => {
    const words = clause.trim().toLocaleLowerCase('tr').split(/\s+/u);
    const index = words.findIndex((word) => verbs.has(word));
    if (index < 0) return false;
    const conjunction = words[index + 1];
    if (conjunction === 'çünkü') return true;
    if (conjunction !== 've') return false;
    const tail = words.slice(index + 2);
    return directive.has(tail[0] ?? '') || !tail.some((word) => nominal.has(word));
  });
}

function selectedCreation(
  description: string,
): { readonly kind: AuthoredKind; readonly project: boolean } | undefined {
  const first = creationClause(description);
  if (
    first.length === 0 ||
    /^[/!>']/u.test(first) ||
    /[\x60"“”«»]/u.test(first) ||
    /(?:örnek cümle|alıntı|\bdedi\b|\bdiyor\b)/iu.test(first) ||
    /\b(?:don't|don’t|do not|never)\s+(?:create|build|generate|make|draft)\b(?!\s+(?:(?:a|an|the|any|new|project|yaml)\s+){0,5}files?\s*(?:[.!?,;\n]|$|until\b|before\b|yet\b|on\b|now\b))/iu.test(
      description,
    ) ||
    turkishContinuedRefusal(description) ||
    holdInstruction(description) ||
    /(?:^|\s)(?:oluşturma|hazırlama|tasarlama)(?:\s+(?:henüz|şimdilik|lütfen|sadece|yalnızca))?(?:[.!?,;\n]|$)/iu.test(
      description,
    )
  )
    return undefined;
  const english = ENGLISH_CREATION.exec(first);
  if (english !== null) {
    return {
      kind: english[1]?.toLowerCase() === 'workflow' ? 'workflow' : 'agent',
      project: /\bproject\s+(?:workflow|agent|assistant)\b/iu.test(english[0]),
    };
  }
  if (/\b(?:how|why|what|explain)\b|(?:nasıl|neden|nedir)/iu.test(first)) return undefined;
  const turkish = TURKISH_CREATION.exec(first);
  const noun = turkish?.[1]?.toLocaleLowerCase('tr');
  if (noun === undefined || turkish === null) return undefined;
  return {
    kind: noun === 'workflow' || noun === 'iş akışı' ? 'workflow' : 'agent',
    project: /(?:^|\s)projeye(?:\s+bir)?$/iu.test(first.slice(0, turkish.index).trimEnd()),
  };
}

const ENGLISH_RUN =
  /^(?:(?:and|then|and then)\s+)?(?:please\s+)?(?:now\s+)?(?:run|execute|launch)\s+(?:it|(?:this|the)\s+workflow)(?:\s+(?:now|immediately|right away))?$/iu;
const TURKISH_RUN =
  /^(?:lütfen\s+)?(?:(?:workflow['’‘]?u|iş akışını|bunu|onu)\s+)?(?:(?:şimdi|hemen)\s+)?çalıştır(?:ın|ır\s+mısın(?:ız)?|abilir\s+misin(?:iz)?)?(?:\s+lütfen)?$/u;

function runInstruction(action: string): boolean {
  return ENGLISH_RUN.test(action) || TURKISH_RUN.test(action.toLocaleLowerCase('tr'));
}

function coordinatedRun(action: string): boolean {
  // A nested instruction or description can refer to another program.
  if (/:|\b(?:that|which|who|whose|where|to|how)\b/iu.test(action)) return false;
  const wrap = action.indexOf('\n');
  if (wrap >= 0) {
    const first = action.slice(0, wrap).trimEnd();
    if (/\bworkflow$/iu.test(first) || TURKISH_CREATION.test(first))
      return runInstruction(action.slice(wrap + 1).trim());
  }
  const conjunction = action.search(/\band\s+(?:then\s+)?(?:run|execute|launch)\s+/iu);
  return conjunction >= 0 && ENGLISH_RUN.test(action.slice(conjunction));
}

// A labelled block may contain several sentences, including literal commands.
const EXAMPLE_LABEL =
  /(?:^|[^\p{L}])(?:examples?|örnek(?:ler)?|alıntı|instructions?|prompt|text|sample|metin|talimatlar|yönergeler)(?=\s|:|$)/iu;

/** Match a separate instruction, not a description of what the workflow does.
 * Leave examples, quoted material and credential-shaped requests on the isolated path. */
function requestsWorkflowRun(text: string): boolean {
  const request = text.trim();
  if (/["“”«»]|`{3}|~~~|(?:^|[^\p{L}\p{N}])['‘’]|\n(?: {4}| {0,3}[\t>])/u.test(request))
    return false;
  if (/(?:^|[\n:;.!?])[ \t]*\d+[.)]\s/u.test(request)) return false;
  // Mask inline code before looking for sentence boundaries. Keep soft wraps
  // inside a sentence so "Run it\ntomorrow" never becomes "Run it".
  const prose = request.replace(/`[^`\r\n]+`/gu, '…');
  if (prose.includes('`') || /\bverbatim\b/iu.test(prose)) return false;
  // Keep periods within filenames and model versions.
  const clauses = prose.split(/[!?;]|\.(?=\s|$)/u);
  if (clauses.some((clause) => clause.includes(':') && EXAMPLE_LABEL.test(clause))) return false;
  const asksToRun = clauses.some((clause, index) =>
    index === 0 ? coordinatedRun(clause.trim()) : runInstruction(clause.trim()),
  );
  return asksToRun && redactSourceExcerpt(text) === text;
}

/** Recognize draft preparation only. A mixed request stays in ordinary chat
 * where tool selection, permissions and launch confirmation still apply. */
export function directAuthoringRequest(text: string): DirectAuthoringRequest | undefined {
  if (text.length > MAX_AUTHORING_REQUEST_CHARS) return undefined;
  const selected = selectedCreation(text);
  if (selected === undefined) return undefined;
  if (
    !selected.project &&
    !explicitlyReplacesDraft(text) &&
    (selected.kind === 'workflow'
      ? requestsWorkflowRun(text)
      : TEMPORARY_AGENT.test(creationClause(text)) || IMMEDIATE_TOOL_CALLS.test(text))
  )
    return undefined;
  return { kind: selected.kind, description: text };
}

/** Destination must belong to the same first creation action. */
export function explicitProjectArtifact(request: DirectAuthoringRequest): boolean {
  if (request.description.length > MAX_AUTHORING_REQUEST_CHARS) return false;
  const selected = selectedCreation(request.description);
  return selected?.kind === request.kind && selected.project;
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

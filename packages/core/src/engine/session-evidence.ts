import type { FallbackPlanEntry, LlmMessage, LlmRequest } from '@relavium/llm';
import {
  type AbortSignalLike,
  type LlmRequestEvidence,
  type StopReason,
  SessionEvidenceInputSchema,
  type SessionDerivative,
  type SessionEvidenceInput,
  type SessionEvidenceScope,
  type SessionToolHistoryEntry,
} from '@relavium/shared';

import { markUntrusted, type Untrusted } from '../tools/untrusted.js';
import { AgentTurnError, EVIDENCE_UNAVAILABLE } from './agent-turn.js';

type Scope = SessionEvidenceScope;
type Purpose = 'turn' | 'summary';
export type TerminalObserver = (stop: StopReason, controls?: LlmRequestEvidence) => void;

/** ADR-0245. The host owns live authority and samples this same binding in
 * the synchronous persistence sink. A tool may tighten it before returning
 * its result. Losing permission must not clear the scope of an active item. */
export interface LiveEvidence {
  current(): Scope | undefined;
  /** A live spending hold waits without transferring the reviewed attempt. */
  readonly dispatchHold?: (() => Promise<void> | undefined) | undefined;
  /** Recheck source witnesses on each attempt, including retries after a budget wait. */
  verifySources?(signal: AbortSignalLike): Promise<boolean> | undefined;
  /** A bound child must keep its receiver even before it has seen reports. */
  boundRequest?(
    purpose: Purpose,
    model: string,
    provider: string,
    request?: Pick<LlmRequest, 'model' | 'reasoningEffort' | 'tools'>,
  ): boolean | undefined;
  summaryEffort?(): LlmRequest['reasoningEffort'];
  /** Bind only to the request just registered. No synthetic terminal on failure. */
  terminalObserver?(): TerminalObserver | undefined;
  /** Content-free output boundary for a controlled reader. */
  outputObserved?(): void;
  invoked?(
    purpose: Purpose,
    effort: LlmRequest['reasoningEffort'],
    model: string,
    provider: string,
    maxTokens?: number,
  ): void;
  /** The live host may intersect its own opaque restrictions. Missing
   * authority never falls back to a broader audience. */
  intersect?(left: Scope, right: Scope): Scope | undefined;
  /** A protected summary is handed to the private persistence binding
   * only for the synchronous boundary write, never via a public event. */
  select(scope: Scope | undefined, summary?: SessionDerivative): void;
  inert(text: string): string;
  /** A history read shares one inventory snapshot, never a dispatch
   * decision. The host must evaluate each scope separately. */
  allows(
    scope: Scope,
    purpose: Purpose,
    model: string,
    provider: string,
    historyRead?: object,
  ): boolean;
  /** ADR-0304. Applies only to authorized historical items. */
  separateDirectReads?(scope: Scope): boolean;
  withheld(): void;
}

const directGap =
  '[Earlier single-read results set aside. Do not assume their contents. Use delegation_status only if needed. Reading reports restricts later transfers.]';
const gap = '[Earlier evidence withheld. Do not assume its contents.]';

function refuse(): never {
  throw new AgentTurnError('validation', EVIDENCE_UNAVAILABLE, false);
}

function combine(previous: Scope | undefined, next: Scope, host: LiveEvidence): Scope {
  if (previous && previous.audience !== next.audience)
    next = host.intersect?.(previous, next) ?? refuse();
  return Object.freeze({ ...next, export: previous?.export === 'refuse' ? 'refuse' : next.export });
}

function restriction(part: SessionEvidenceInput | SessionDerivative, host: LiveEvidence): Scope {
  if (part.type === 'session_derivative') return part.scope;
  let scope: Scope | undefined;
  for (const frame of part.frames) scope = combine(scope, frame.scope, host);
  return scope ?? refuse();
}

function textMessage(role: 'user' | 'assistant', text: string): LlmMessage {
  return { role, content: [{ type: 'text', text }] };
}

/** Archive slots contain only the safe omission. The typed value, never a
 * second ordinary-text copy, survives suffix rebasing by object identity. */
export class SessionEvidenceArchive {
  readonly messages = new WeakMap<LlmMessage, SessionEvidenceInput | SessionDerivative>();
  readonly summaries = new WeakMap<Untrusted<string>, SessionDerivative>();

  constructor(readonly host: LiveEvidence) {}

  capture(source: SessionEvidenceInput): SessionEvidenceInput {
    const parsed = SessionEvidenceInputSchema.safeParse(source);
    return parsed.success ? parsed.data : refuse();
  }

  retain(input: SessionEvidenceInput): LlmMessage {
    const slot = textMessage(
      'user',
      input.purpose === 'attachment' ? input.instruction + '\n\n' + gap : gap,
    );
    this.messages.set(slot, input);
    return slot;
  }

  answer(text: string, scope: Scope): LlmMessage {
    const slot = textMessage('assistant', gap);
    this.messages.set(slot, {
      type: 'session_derivative',
      version: 1,
      purpose: 'answer',
      body: this.host.inert(text),
      scope,
    });
    return slot;
  }

  summary(body: string, scope: Scope): Untrusted<string> {
    const slot = markUntrusted(gap);
    this.summaries.set(slot, {
      type: 'session_derivative',
      version: 1,
      purpose: 'summary',
      body,
      scope,
    });
    return slot;
  }
}

/** One request projection. Ordinary projections may omit a historical item.
 * Pending input cannot be silently dropped. A fold cannot erase omitted history. */
export class EvidenceProjection {
  #scope: Scope | undefined;
  #missing = false;
  constructor(
    readonly archive: SessionEvidenceArchive,
    readonly primary: FallbackPlanEntry,
    readonly purpose: Purpose,
    source?: SessionEvidenceInput,
  ) {
    if (source) {
      const scope = restriction(source, archive.host);
      if (!this.#allows(scope)) refuse();
      this.#scope = scope;
    }
  }

  #allows(scope: Scope, historyRead?: object): boolean {
    return this.archive.host.allows(
      scope,
      this.purpose,
      this.primary.model,
      this.primary.provider.id,
      historyRead,
    );
  }

  #history(scope: Scope, historyRead: object): 'missing' | 'separate' | 'include' {
    if (!this.#allows(scope, historyRead)) {
      if (!this.#missing) this.archive.host.withheld();
      this.#missing = true;
      return 'missing';
    }
    if (this.purpose === 'turn' && this.archive.host.separateDirectReads?.(scope))
      return 'separate';
    this.#scope = combine(this.#scope, scope, this.archive.host);
    return 'include';
  }

  get missing(): boolean {
    return this.#missing;
  }

  message(slot: LlmMessage, historyRead: object): LlmMessage {
    const part = this.archive.messages.get(slot);
    if (!part) return slot;
    const selection = this.#history(restriction(part, this.archive.host), historyRead);
    if (selection === 'missing') return slot;
    if (selection === 'separate') {
      if (part.type === 'session_derivative') return textMessage('assistant', directGap);
      const instruction = part.purpose === 'attachment' ? part.instruction + '\n\n' : '';
      return textMessage('user', instruction + directGap);
    }
    if (part.type === 'session_derivative') return textMessage('assistant', part.body);
    const frames = part.frames.map((frame) => frame.excerpt);
    if (part.purpose === 'attachment') frames.unshift(part.instruction);
    return textMessage('user', frames.join('\n\n'));
  }

  summary(slot: Untrusted<string>, historyRead: object): Untrusted<string> {
    const part = this.archive.summaries.get(slot);
    if (!part) return slot;
    const selection = this.#history(part.scope, historyRead);
    if (selection === 'missing') return slot;
    return markUntrusted(selection === 'separate' ? directGap : part.body);
  }

  get protected(): boolean {
    return this.#scope !== undefined;
  }

  /** A worker can be bound before there is any protected history. Keep
   * the initial plan, quote and measured request on that same recipient. */
  get primaryOnly(): boolean {
    return (
      this.protected ||
      this.archive.host.boundRequest?.(
        this.purpose,
        this.primary.model,
        this.primary.provider.id,
      ) === true
    );
  }

  /** Revocation blocks egress, but can never declassify a settled item. */
  settle(): Scope | undefined {
    const live = this.archive.host.current();
    if (live) this.#scope = combine(this.#scope, live, this.archive.host);
    if (this.#scope) this.archive.host.select(this.#scope);
    return this.#scope;
  }

  activate(): void {
    this.archive.host.select(this.#scope);
    this.check();
  }

  /** Sample a newly protected tool result before measuring its round. Once
   * observed, the restriction cannot be relaxed by another callback. */
  invoked(
    effort: LlmRequest['reasoningEffort'],
    model: string,
    provider: string,
    maxTokens?: number,
  ) {
    this.archive.host.invoked?.(this.purpose, effort, model, provider, maxTokens);
  }

  outputObserved() {
    this.archive.host.outputObserved?.();
  }
  terminalObserver(): TerminalObserver | undefined {
    return this.archive.host.terminalObserver?.();
  }

  get dispatchHold() {
    return this.archive.host.dispatchHold;
  }
  verifySources(signal: AbortSignalLike) {
    return this.archive.host.verifySources?.(signal);
  }

  check(request?: Pick<LlmRequest, 'model' | 'reasoningEffort' | 'tools'>): boolean {
    const bound = this.archive.host.boundRequest?.(
      this.purpose,
      this.primary.model,
      this.primary.provider.id,
      request,
    );
    if (bound === false) refuse();
    const live = this.archive.host.current();
    if (!live) return this.#scope ? refuse() : bound === true;
    this.#scope = combine(this.#scope, live, this.archive.host);
    if (live.export !== this.#scope.export || !this.#allows(this.#scope)) refuse();
    return true;
  }
}

/** Keep receipt structure but never record a potentially quoted question or answer. */
export function structuralHistory(
  history: readonly SessionToolHistoryEntry[],
): SessionToolHistoryEntry[] {
  return history.map((entry) => {
    if (!entry.result.ask) return entry;
    const result = { ...entry.result };
    delete result.ask;
    return { ...entry, result };
  });
}

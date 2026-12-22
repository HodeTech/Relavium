import { incident } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';
import { setImmediate as yieldToInput } from 'node:timers/promises';
import { createChatNameStore, openTitleDatabase, titleDatabase, type Db } from '@relavium/db';
import {
  CHAT_TITLE_DEADLINE_MS,
  CHAT_TITLE_OUTPUT_TOKENS,
  combineTitleExcerpts,
  type TitleClaim,
  type ChatTitlePurpose,
} from '@relavium/shared';
import type { SubmittedNoteSource } from '../notes/quote-sources.js';
import type { BuiltChatSession } from './session-host.js';
import type { TitleOperator } from './title-operator.js';
import {
  authoredTitleExcerpt,
  editableChatName,
  maskTitleSource,
  project,
} from './session-title.js';
import { openTitleAccount } from './title-accounting.js';

interface Options {
  db: Db;
  operator: TitleOperator;
  built: Pick<BuiltChatSession, 'sessionId' | 'titleBilling'> & {
    context: Pick<BuiltChatSession['context'], 'workingDir'>;
    workOwner?: Pick<NonNullable<BuiltChatSession['workOwner']>, 'signal' | 'enter'>;
    session: Pick<BuiltChatSession['session'], 'runAuxiliaryRequest'>;
  };
  generation: string | undefined;
  idle: (purpose: ChatTitlePurpose) => boolean;
  limits: () => TitleClaim['limits'];
  refresh: () => void;
  warn?: () => void;
}
export type LiveTitles = ReturnType<typeof liveTitles>;
export type SuggestionReview = Extract<ReturnType<LiveTitles['review']>, { kind: 'ready' }>;

export function liveTitles(options: Options) {
  const { db, operator, built } = options;
  const { sessionId, workOwner, titleBilling } = built;
  const workingDir = built.context.workingDir;
  const recent: string[] = [];
  let epoch = 0;
  let automatic = !!options.generation;
  let active: { controller: AbortController; purpose: ChatTitlePurpose } | undefined;
  const available = () =>
    !operator.unsupported && !!workOwner && !!titleBilling && !workOwner.signal.aborted;
  function interrupt() {
    epoch++;
    active?.controller.abort();
  }
  workOwner?.signal.addEventListener(
    'abort',
    () => {
      recent.length = 0;
      automatic = false;
      interrupt();
    },
    { once: true },
  );
  function failed() {
    incident('storage_failed');
    if (!workOwner?.signal.aborted) options.warn?.();
  }
  // A closing owner refuses entry synchronously. An admitted job can
  // still reject before its own cleanup starts.
  async function retained<T>(
    owner: NonNullable<Options['built']['workOwner']>,
    operation: () => Promise<T>,
    release?: () => void,
  ) {
    let admitted = false;
    try {
      const job = owner.enter(operation);
      admitted = true;
      return await job;
    } catch {
      release?.();
      if (admitted) failed();
      return undefined;
    }
  }
  function revision() {
    return createChatNameStore(db).read(sessionId, workingDir)?.revision;
  }
  /** Consent is bound to a particular reviewed excerpt, editor and activation.
   * Each proposed action can be spent only once, including a failed admission. */
  function offer(
    purpose: ChatTitlePurpose,
    excerpt: string,
    expectedRevision: number,
    live: () => boolean,
  ) {
    const initial = operator.read();
    if (
      !available() ||
      active ||
      !initial.target ||
      !live() ||
      !options.idle(purpose) ||
      revision() !== expectedRevision ||
      (purpose === 'automatic' && (!initial.enabled || initial.generation !== options.generation))
    )
      return;
    const target = initial.target;
    const approval = {
      generation: initial.generation,
      connection: target.connection,
      process: initial.process,
      operator: initial.operator,
      purpose,
      attemptId: randomUUID(),
      expectedRevision,
      workingDir,
    };
    let spent = false;
    let notice = 'Not sent. Check the connection and /cost. Draft kept.';
    const current = () => {
      if (!available() || !live() || !options.idle(purpose) || revision() !== expectedRevision)
        return false;
      const status = operator.read();
      return (
        status.generation === initial.generation &&
        status.operator === initial.operator &&
        status.target?.connection === target.connection &&
        status.target.connectionId === target.connectionId &&
        (purpose === 'suggestion' || status.enabled)
      );
    };
    const run = async (signal: AbortSignal): Promise<string | undefined> => {
      if (spent || !workOwner || !titleBilling || active || signal.aborted) return;
      spent = true;
      const until = performance.now() + CHAT_TITLE_DEADLINE_MS;
      const controller = new AbortController();
      active = { controller, purpose };
      const stop = () => controller.abort();
      const combined = AbortSignal.any([signal, controller.signal, workOwner.signal]);
      const timer = setTimeout(stop, CHAT_TITLE_DEADLINE_MS);
      const eligible = () =>
        !combined.aborted &&
        performance.now() < until &&
        active?.controller === controller &&
        live() &&
        options.idle(purpose);
      const stillCurrent = () => {
        try {
          return eligible() && current() && eligible();
        } catch {
          return false;
        }
      };
      const watch = setInterval(() => {
        try {
          if (!eligible() || !operator.matches(initial.generation, initial.operator)) stop();
        } catch {
          stop();
        }
      }, 250);
      const release = () => {
        clearTimeout(timer);
        clearInterval(watch);
        if (active?.controller === controller) active = undefined;
      };
      const attempt = async () => {
        try {
          if (!stillCurrent()) return;
          const claim = {
            ...approval,
            startedAt: new Date().toISOString(),
            limits: options.limits(),
          };
          const owner = await openTitleAccount({
            db,
            sessionId,
            model: target.deployment.model,
            claim,
            current: () => {
              if (!eligible() || !operator.matches(initial.generation, initial.operator)) return;
              const limits = options.limits();
              return eligible() ? limits : undefined;
            },
            publish: (event) => titleBilling.publish(event),
            failure: () => titleBilling.failure(),
          });
          if (!owner) return;
          // An aborted preview can return to the user before closure.
          notice = 'No usable name. Request may count. See /cost. Draft kept.';
          try {
            if (!stillCurrent()) return;
            const result = await built.session.runAuxiliaryRequest({
              prompt: 'chat-title',
              model: target.deployment.model,
              temperature: 0,
              maxOutputTokens: CHAT_TITLE_OUTPUT_TOKENS,
              user: excerpt,
              signal: combined,
              title: {
                purpose,
                attemptId: approval.attemptId,
                money: owner.money,
                current: eligible,
                project,
              },
            });
            await owner.close();
            if (result.kind !== 'completed' || !stillCurrent()) return;
            const identity = owner.verified();
            const name = editableChatName(result.text);
            if (!identity || !name || !eligible()) return;
            if (purpose === 'suggestion') return name.value;
            const writer = openTitleDatabase(titleDatabase(db));
            try {
              createChatNameStore(writer.db).publishTitle({
                identity,
                id: sessionId,
                workingDir,
                verify: stillCurrent,
                name,
                claim,
                excerpt,
              });
            } finally {
              writer.sqlite.close();
            }
            options.refresh();
            return name.value;
          } finally {
            notice =
              owner.status === 'limit'
                ? 'Not sent. Chat limit reached or unverified. See /cost.'
                : owner.status === 'not-sent'
                  ? 'Not sent. Check the connection and /cost. Draft kept.'
                  : notice;
            await owner.close();
          }
        } catch {
          if (!combined.aborted) {
            notice = 'Chat name unavailable. Check /cost. Draft kept.';
            failed();
          }
          return undefined;
        } finally {
          release();
        }
      };
      // The automatic path already has an owner. A suggestion needs its own
      // retained job so Esc can release the editor before the bill settles.
      if (purpose === 'automatic') return attempt();
      const job = retained(workOwner, attempt, release);
      if (combined.aborted) return;
      let detach = () => {};
      const cancelled = new Promise<undefined>((resolve) => {
        const abort = () => resolve(undefined);
        combined.addEventListener('abort', abort, { once: true });
        detach = () => combined.removeEventListener('abort', abort);
      });
      try {
        return await Promise.race([job, cancelled]);
      } finally {
        detach();
      }
    };
    return { kind: 'ready' as const, target, excerpt, current, run, notice: () => notice };
  }
  function review(expectedRevision: number, editor: () => boolean) {
    if (operator.unsupported) return { kind: 'unavailable' as const, reason: operator.unsupported };
    try {
      const excerpt = combineTitleExcerpts(recent, maskTitleSource);
      if (!excerpt)
        return { kind: 'unavailable' as const, reason: 'No eligible messages in this live chat.' };
      const next = offer('suggestion', excerpt, expectedRevision, editor);
      if (next) return next;
    } catch {
      incident('storage_failed');
    }
    return {
      kind: 'unavailable' as const,
      reason: active
        ? 'A previous request is settling.'
        : 'Needs a reviewed local connection and a saved chat.',
    };
  }
  function begin(sources: readonly (SubmittedNoteSource | undefined)[]) {
    if (!available()) return;
    const excerpt = authoredTitleExcerpt(sources);
    if (!excerpt) return;
    const at = epoch;
    return (acknowledged: boolean) => {
      if (!acknowledged || !available()) return;
      recent.push(excerpt);
      if (recent.length > 3) recent.shift();
      if (!automatic || !workOwner) return;
      automatic = false;
      if (at !== epoch || workOwner.signal.aborted) return;
      let expected: number | undefined;
      try {
        expected = revision();
      } catch {
        failed();
        return;
      }
      if (expected === undefined) return;
      void retained(workOwner, async () => {
        try {
          await yieldToInput();
          if (at !== epoch || !options.idle('automatic')) return;
          const plan = offer('automatic', excerpt, expected, () => at === epoch);
          await plan?.run(workOwner.signal);
        } catch {
          failed();
        }
      });
    };
  }
  return {
    begin,
    // The waiting editor owns suggestion cancellation (Esc or Ctrl+C).
    // Incidental keys interrupt only the automatic, idle opportunity.
    input: () => {
      if (active?.purpose !== 'suggestion') interrupt();
    },
    interrupt,
    review,
    manualSave: () => {
      automatic = false;
      interrupt();
    },
  };
}

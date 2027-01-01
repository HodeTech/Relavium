import { isDeepStrictEqual } from 'node:util';
import { ReviewWindow, type AgentDefinition } from '@relavium/core';
import { estimateResolvedRequestCost, priceModel } from '@relavium/llm';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import { HOSTED_RUN_EXIT_SETTLE_MS } from '../render/tui/tui-constants.js';
import { assertPrivateEffort } from '../authoring/private-effort.js';
import { retainConnection } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { observePathIdentity, samePathIdentity } from '../run-core/artifact-identity.js';
import { runReviewedTextSession } from '../delegation/reviewed-text-session.js';
import { forecastReviewCost } from '../delegation/review-cost.js';
import type { DelegationSessionFactoryOptions } from '../delegation/session.js';
import type { DelegationHost } from '../delegation/host.js';
import type { RootCheckPort } from './comparison-check.js';
import { ComparisonRun, type ComparisonPort } from './comparison-run.js';
import {
  compareSupplied,
  comparisonInput,
  comparisonProcedure,
  type ComparisonRow,
} from './comparison.js';

// A fresh foreground approval after all earlier authority has expired
// may open a new window. Waiting work never clears unknown pressure.
const windows = new Map<string, { window: ReviewWindow; expires: number }>();
export function sharedWindow(provider: string, reviewed: number, deadline: number) {
  const current = windows.get(provider);
  const entry =
    current && (current.window.active || reviewed < current.expires)
      ? current
      : { window: new ReviewWindow(4), expires: deadline };
  // Publish and extend a quota window only after admission. A comparison
  // constrains the shared window to two for the lifetime of its permits.
  return {
    window: entry.window,
    commit() {
      entry.expires = Math.max(entry.expires, deadline);
      windows.set(provider, entry);
    },
  };
}

export interface ComparisonContext {
  readonly host: DelegationSessionFactoryOptions;
  readonly delegation: Pick<DelegationHost, 'comparisonPolicy'>;
  /** Only the explicitly enabled foreground control. No repository setting. */
  readonly enabled: () => boolean;
  readonly maximum: 6 | 20;
  readonly consumer?: Pick<RootCheckPort, 'enabled' | 'execute' | 'output'>;
  readonly notify?: (line: string) => void;
}

export interface ComparisonPreview {
  readonly rows: readonly ComparisonRow[];
  readonly provider: string;
  readonly model: string;
  readonly effort: string;
  readonly perAttempt: number;
  readonly initial: number;
  readonly replacement: string | undefined;
  readonly residents: number;
  readonly expires: number;
  readonly attemptMs: number;
}
export interface ComparisonReplacement {
  readonly preview: ComparisonPreview;
  readonly member: string;
}
type Pending = {
  readonly view: ComparisonPreview;
  readonly activate: (repair: boolean) => ComparisonRun | undefined;
};

function prepare(ctx: ComparisonContext, text: string, replacement?: string): Pending | string {
  const { host, delegation } = ctx;
  const source = compareSupplied(text);
  if (!source.ok) return source.reason;
  const count = source.rows.length;
  if (!count || count > ctx.maximum)
    return 'Choose between one and ' + String(ctx.maximum) + ' supplied comparisons.';
  if (replacement !== undefined && !source.rows.some((row) => row.member === replacement))
    return 'Choose the exact member to replace if missing.';
  const original = delegation.comparisonPolicy();
  const parent = host.parentUsage;
  if (parent?.usageStop?.stopped())
    return 'Usage unconfirmed. Check /cost and provider usage. Do not repeat the request.';
  const budget = parent?.governor;
  const reserve = budget?.reserveReview;
  if (!ctx.enabled() || !original || !parent?.bindChild || parent.sessionId !== original.sessionId)
    return 'Open a live Ask chat with independent readers enabled and delegation available.';
  if (
    !budget ||
    !reserve ||
    !original.rootCap ||
    original.rootCap !== parent.usdMaximum ||
    budget.exposureMicrocents === undefined
  )
    return 'Set a binding chat cost limit before requesting independent readings.';
  const { capture, ...terms } = original;
  const valid = capture();
  if (!valid?.()) return 'Review the inherited model and effort in Activity.';
  const { provider, model, effort, tree } = terms;
  const destination = verifiedOfficialTextRoute(host.providers, provider, model);
  if (!destination || !isBuiltInLlmProviderId(provider))
    return 'Choose a verified official text model.';
  const connection = host.providers.captureConnection?.(provider);
  if (!connection?.()) return 'Review this model connection before continuing.';
  const workspace = observePathIdentity(host.cwd, 'directory');
  const price = structuredClone(priceModel(model, parent.resolvePrice));
  const outputTokens = Math.min(1024, price.maxOutputTokens, host.chat.maxTokens ?? 1024);
  if (
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 128 ||
    price.provider !== provider ||
    price.inputPerMtokMicrocents <= 0 ||
    price.outputPerMtokMicrocents <= 0
  )
    return 'Choose a positively priced text model with room for the reply.';
  assertPrivateEffort(provider, model, effort, outputTokens);
  const inputBound = 4096;
  const estimate = estimateResolvedRequestCost(
    model,
    inputBound,
    outputTokens,
    [],
    parent.resolvePrice,
    true,
  );
  if (
    estimate.kind !== 'priced' ||
    estimate.microcents <= 0 ||
    estimate.unpricedModalities.length ||
    (original.workerCost > 0 && estimate.microcents > original.workerCost)
  )
    return 'The reading does not fit this worker’s limits.';
  const perAttempt = estimate.microcents;
  const attempts = count + Number(!!replacement);
  const forecast = forecastReviewCost({
    cap: original.rootCap,
    spent: budget.exposureMicrocents,
    outstanding: 0,
    starts: Array.from({ length: attempts }, () => ({ direct: true, microcents: perAttempt })),
    close: 0,
  });
  if (forecast.state !== 'fits')
    return 'The final reading does not fit this budget. Review a smaller selection.';
  const now = host.now();
  const view: ComparisonPreview = Object.freeze({
    rows: source.rows,
    provider,
    model,
    effort: effort ?? 'default',
    perAttempt,
    initial: count * perAttempt,
    replacement,
    residents: Math.min(original.workers || 2, 2, count),
    expires: now + 300000,
    attemptMs: Math.min(30000, Math.floor(299000 / attempts)),
  });
  const current = () => {
    try {
      const policy = delegation.comparisonPolicy();
      return (
        ctx.enabled() &&
        !!policy &&
        policy.tree === tree &&
        valid() &&
        isDeepStrictEqual({ ...policy, capture }, original) &&
        host.parentUsage === parent &&
        parent.sessionId === terms.sessionId &&
        parent.governor === budget &&
        samePathIdentity(observePathIdentity(host.cwd, 'directory'), workspace) &&
        isDeepStrictEqual(
          destination,
          verifiedOfficialTextRoute(host.providers, provider, model),
        ) &&
        isDeepStrictEqual(priceModel(model, parent.resolvePrice), price) &&
        connection()
      );
    } catch {
      return false;
    }
  };
  const activate = (repair: boolean) => {
    const start = host.now();
    if (start < now || start >= view.expires || !current() || parent.usageStop?.stopped()) return;
    const agent: AgentDefinition = {
      id: 'comparison-reader',
      provider,
      model,
      tools: [],
      system_prompt: comparisonProcedure,
      ...(effort ? { reasoning_effort: effort } : {}),
    };
    const consumer = ctx.consumer;
    const limit = 8192;
    const output = Math.min(outputTokens, consumer?.output ?? 0);
    const extra = (() => {
      if (!Number.isSafeInteger(output) || output <= 0) return;
      try {
        assertPrivateEffort(provider, model, effort, output);
        return estimateResolvedRequestCost(model, limit, output, [], parent.resolvePrice, true);
      } catch {
        // The optional root check cannot narrow the independent reader.
        return;
      }
    })();
    const check: RootCheckPort | undefined =
      consumer &&
      extra?.kind === 'priced' &&
      !extra.unpricedModalities.length &&
      extra.microcents > 0
        ? {
            ...consumer,
            ceiling: extra.microcents,
            inputBound: limit,
            output,
            effort,
            retain: (work) => (host.workOwner ? host.workOwner.work.retainWork(work) : work()),
          }
        : undefined;
    const quota = sharedWindow(provider, start, start + 300000);
    const window = quota.window;
    const port: ComparisonPort = {
      ...(parent.usageStop && { usageStopped: parent.usageStop.stopped }),
      ...(check ? { check } : {}),
      quote: { provider, model, perAttempt, attempts: count + Number(repair), close: 0 },
      tree,
      window,
      reserve,
      residents: view.residents,
      deadline: start + 300000,
      attemptMs: view.attemptMs,
      now: host.now,
      current,
      dispatch: async (call) => {
        const operationId = call.operation + '-' + String(call.lease.attempt);
        const workerId = 'comparison-' + operationId;
        return runReviewedTextSession(
          {
            ...host,
            providers: retainConnection(host.providers, provider, connection),
            buildSession: (options) =>
              host.buildSession({ ...options, onReviewPressure: call.pressure }),
            parentUsage: {
              ...parent,
              governor: {
                ...budget,
                get realizedCostMicrocents() {
                  return budget.realizedCostMicrocents;
                },
                preEgress: async (info) => {
                  if (info.route !== 'text' || info.inputTokensEstimate > inputBound)
                    throw new Error('The request exceeds its reviewed size.');
                  return call.preEgress(info);
                },
              },
            },
          },
          agent,
          {
            onUncertain: call.uncertain,
            dispatchHold: call.dispatchHold,
            workerId,
            operationId,
            inputs: {},
            outputTokens,
            task: comparisonInput(call.row),
            ceilingMicrocents: perAttempt,
          },
          price,
          call.current,
          call.signal,
        );
      },
    };
    const run = ComparisonRun.start(port, text, repair ? replacement : undefined);
    if (run) quota.commit();
    return run;
  };
  return { view, activate };
}

/** The popup owns presentation and fresh keys. Neither a cloned review
 * nor the initial approval can exercise the replacement decision. */
export class ComparisonHost {
  readonly #context: ComparisonContext;
  #pending: Pending | undefined;
  #replacement: ComparisonReplacement | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #run: ComparisonRun | undefined;
  #closed = false;
  readonly #listeners = new Set<() => void>();
  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
  #publish() {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch {
        this.#listeners.delete(listener);
      }
    }
  }
  get maxReaders() {
    try {
      return !this.#closed && this.#context.enabled() ? this.#context.maximum : 0;
    } catch {
      return 0;
    }
  }
  constructor(context: ComparisonContext) {
    this.#context = context;
  }
  get current() {
    return this.#run;
  }
  discard() {
    clearTimeout(this.#timer);
    this.#pending = undefined;
    this.#replacement = undefined;
  }
  review(text: string, replacement?: string) {
    this.discard();
    if (this.#closed || this.#run) return 'Finish and dismiss the current comparison first.';
    try {
      const next = prepare(this.#context, text, replacement);
      if (typeof next === 'string') return next;
      this.#pending = next;
      this.#timer = setTimeout(
        () => this.discard(),
        Math.max(0, next.view.expires - this.#context.host.now()),
      );
      this.#timer.unref?.();
      return next.view;
    } catch {
      return 'The current model, effort or connection cannot be verified.';
    }
  }
  confirm(preview: ComparisonPreview) {
    if (this.#pending?.view !== preview || this.#replacement) return;
    if (preview.replacement === undefined) return this.#start(false);
    this.#replacement = Object.freeze({ preview, member: preview.replacement });
    return this.#replacement;
  }
  decide(ticket: ComparisonReplacement, allow: boolean) {
    if (ticket !== this.#replacement || !this.#pending) return;
    return this.#start(allow);
  }
  #start(approved: boolean) {
    const plan = this.#pending;
    this.discard();
    if (this.#closed || this.#run || !plan) return;
    const run = plan.activate(approved);
    if (!run) return;
    try {
      void this.#context.host.workOwner?.work.retainWork(() => run.done);
    } catch {
      run.close();
      return;
    }
    this.#run = run;
    run.subscribeDisplay(() => this.#publish());
    void run.done
      .then(() => {
        if (this.#closed || this.#run !== run) return;
        const state = run.inspect();
        this.#context.notify?.(
          'Independent readings · ' +
            String(state.supported) +
            '/' +
            String(state.required) +
            ' supported. Inspect in /activity before expiry.',
        );
      })
      .catch(() => {});
    this.#publish();
    return run;
  }
  dismiss(operation: string) {
    const run = this.#run;
    if (!run || run.operation !== operation || !run.inspect().finished) return false;
    if (run.check?.busy) {
      run.check.stop();
      return false;
    }
    run.close();
    this.#run = undefined;
    this.#publish();
    return true;
  }
  async close() {
    this.#closed = true;
    this.#listeners.clear();
    this.discard();
    const run = this.#run;
    if (!run) return;
    run.close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const closed = await Promise.race([
        Promise.all([run.done, run.check?.done]).then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), HOSTED_RUN_EXIT_SETTLE_MS);
        }),
      ]);
      if (!closed) {
        this.#context.host.workOwner?.cleanupUncertain(
          new Error('Comparison shutdown unconfirmed. Check /cost before starting again.'),
        );
        return;
      }
      this.#run = undefined;
    } finally {
      clearTimeout(timer);
    }
  }
}

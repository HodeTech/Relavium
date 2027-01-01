import { privateRefusal, privateOutcome, type PrivateExitReport } from './private-delivery.js';
import { readHistoryCheckpoint } from '../engine/checkpointer.js';
import { pendingPrivateRelease } from '../run-core/private-resume.js';
import { isDeepStrictEqual } from 'node:util';
import type { ArtifactDraft } from './draft.js';
import { preparePrivateDraft } from './private-drafts.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { parseWorkflow, resolveAndValidateWorkflowInputs, serializeWorkflow } from '@relavium/core';
import {
  createPrivateRunCustody,
  createRunHistoryReader,
  type PrivateRunReceipt,
} from '@relavium/db';
import { resolveInputs } from '../commands/inputs.js';
import {
  RunHost,
  HOSTED_LEG_SETTLE_BOUND_MS,
  type HostedLegEnd,
  type HostedLaunch,
  type HostedResumeRequest,
  type RunHostOptions,
} from '../home/run-host.js';
import { gatesOfRun, readRunGates } from '../home/run-gates.js';
import { projectRootOf } from '../history/project-root.js';
import { CliError } from '../process/errors.js';
import { namesCredential, scrubLeaves } from '../render/output-masking.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { abandonProtectedDispatch } from '../run-core/abandon-dispatch.js';
import {
  PrivateAgentHost,
  type PrivateAgentContext,
  type PrivateAgentReview,
} from './private-agent.js';
import { PrivateRunSourceStore, type PrivateRunReview } from './private-run-source.js';
import type { ReportSelection } from '../delegation/report-selection.js';
import { privateDisplay, type KeptPrivateResult } from './private-results.js';
import type { PrivateDraftStore } from './private-drafts-store.js';

export interface PrivateWorkOptions extends PrivateAgentContext {
  readonly run: Pick<RunHostOptions, 'invocation' | 'db' | 'global' | 'io'>;
  readonly kept: PrivateDraftStore;
  readonly announce: (message: string) => void;
  readonly exits?: PrivateExitReport;
  readonly hostedBusy?: () => boolean;
  readonly selection?: () =>
    | Pick<ReportSelection, 'privateResult' | 'attach' | 'refreshPrivate'>
    | undefined;
  readonly reconcile?: (warn?: (text: string) => void) => Promise<void>;
}

interface WorkflowReview {
  readonly source: PrivateRunReview;
  readonly ceilingMicrocents: number;
  readonly pauseForApproval: boolean;
  readonly raw: Readonly<Record<string, string>>;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly content: string;
}

export type TemporaryReview =
  | { readonly kind: 'agent'; readonly review: PrivateAgentReview }
  | { readonly kind: 'workflow'; readonly review: WorkflowReview };
interface Operation {
  readonly kind: TemporaryReview['kind'];
  readonly id: string;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}
function refuse(message: string): never {
  throw new CliError('invalid_invocation', message);
}

function workflowInputs(content: string, entries: readonly (readonly [string, string])[]) {
  const definition = parseWorkflow(content);
  const raw = Object.freeze(Object.fromEntries(entries));
  if (
    entries.length !== Object.keys(raw).length ||
    entries.some(
      ([key, value]) =>
        namesCredential(key) || value.length > 48000 || redactSourceExcerpt(value) !== value,
    )
  )
    return refuse('Provide distinct plaintext inputs without credentials.');
  const admitted = resolveAndValidateWorkflowInputs(definition, resolveInputs(definition, raw));
  if (!admitted.ok)
    return refuse('Check the input names, required fields and types in the workflow.');
  const inputs = admitted.inputs;
  let masked = false;
  scrubLeaves(
    inputs,
    (value) => {
      masked ||= redactSourceExcerpt(value) !== value;
      return value;
    },
    () => {
      masked = true;
    },
    new Set(),
  );
  if (masked || JSON.stringify(inputs).length > 48000)
    return refuse('Use up to 48,000 characters of ordinary input data without credentials.');
  return { raw, inputs };
}

/** One live session owns a single attended launch. The view can return to
 * the composer while the original host retains the operation and its drain. */
export class PrivateWork {
  readonly #ctx: PrivateWorkOptions;
  readonly #agent: PrivateAgentHost;
  readonly #store: PrivateRunSourceStore;
  readonly #owner: string;
  #selection: TemporaryReview | undefined;
  #launchSource: PrivateRunSourceStore | undefined;
  #running: Operation | undefined;
  #last: KeptPrivateResult | undefined;
  #unsettled = false;
  #closed = false;

  constructor(ctx: PrivateWorkOptions) {
    const { host } = ctx;
    if (
      !host.parentUsage ||
      ctx.kept.options.ownerSessionId !== host.parentUsage.sessionId ||
      ctx.kept.options.home !== host.homeDir ||
      ctx.run.global.cwd !== host.cwd
    )
      refuse('Private execution needs one current chat and workspace.');
    this.#owner = host.parentUsage.sessionId;
    this.#ctx = ctx;
    this.#agent = new PrivateAgentHost(ctx);
    this.#store = new PrivateRunSourceStore({
      ownerSessionId: this.#owner,
      home: host.homeDir,
      workspaceDir: () => host.cwd,
      currentDraft: ctx.currentDraft,
      assertAdmitting: ctx.assertAdmitting,
      canPrepare: () => !this.#closed && ctx.canRun(),
      ...(ctx.canDispatch ? { canDispatch: ctx.canDispatch } : {}),
      providers: () => host.providers,
      currentMaximum: () => host.parentUsage?.usdMaximum,
    });
  }
  maximum(draft: ArtifactDraft) {
    const parent = this.#ctx.host.parentUsage?.usdMaximum;
    const authored =
      draft.kind === 'workflow'
        ? parseWorkflow(draft.content).workflow.budget?.max_cost_microcents
        : undefined;
    if (parent === undefined) return authored;
    return authored === undefined ? parent : Math.min(parent, authored);
  }
  readonly #listeners = new Set<() => void>();
  subscribe(notify: () => void) {
    this.#listeners.add(notify);
    return () => {
      this.#listeners.delete(notify);
    };
  }
  #changed() {
    for (const notify of this.#listeners) {
      try {
        notify();
      } catch (error) {
        this.#ctx.host.workOwner?.failure(error);
      }
    }
  }
  get active() {
    const op = this.#running;
    return op
      ? { id: op.id, kind: op.kind, stopping: this.#unsettled || op.controller.signal.aborted }
      : undefined;
  }
  get canChange() {
    return !this.#closed && this.#ctx.canRun();
  }
  get canResume() {
    return this.canChange && !this.#running && !this.#ctx.hostedBusy?.();
  }
  get canStart() {
    return this.canResume && this.#ctx.canDispatch?.() !== false;
  }
  get selection() {
    return this.#closed ? undefined : this.#ctx.selection?.();
  }
  get result() {
    return this.#last;
  }
  get kept() {
    return this.#ctx.kept;
  }
  get db() {
    return this.#ctx.run.db;
  }
  #check() {
    this.#ctx.assertAdmitting();
    if (this.#closed || !this.#ctx.canRun())
      refuse('Review this action in an active chat outside Plan.');
  }
  #idle() {
    this.#check();
    if (this.#running) refuse('Finish or stop the active temporary run first.');
  }
  #available() {
    this.#idle();
    if (this.#ctx.hostedBusy?.()) refuse('Finish the active workflow first.');
  }
  clearReview() {
    this.#selection = undefined;
    this.#launchSource = undefined;
    if (this.#running?.kind !== 'agent') this.#agent.clearReview();
  }
  reviewAgent(
    task: string,
    entries: readonly (readonly [string, string])[],
    ceiling: number,
  ): TemporaryReview {
    this.#selection = undefined;
    this.#available();
    if (this.#last)
      refuse('Keep or discard the last live answer before starting another private agent.');
    this.#selection = Object.freeze({
      kind: 'agent',
      review: this.#agent.review(task, entries, ceiling),
    });
    return this.#selection;
  }
  reviewWorkflow(
    entries: readonly (readonly [string, string])[],
    ceilingMicrocents: number,
  ): TemporaryReview {
    this.#selection = undefined;
    this.#available();
    const receipt = this.#ctx.currentDraft();
    if (
      receipt?.draft.kind !== 'workflow' ||
      !receipt.draft.reviewOnly ||
      !receipt.draft.generated ||
      (receipt.draft.privateOrigin !== 'pasted' && receipt.draft.privateOrigin !== 'generated') ||
      receipt.draft.catalogBindings ||
      workflowSourceDigest(receipt.draft.content) !== receipt.digest
    )
      return refuse('Select a current private workflow on verified official text routes.');
    const original = parseWorkflow(receipt.draft.content);
    if (
      original.workflow.nodes.some(
        (node) => node.type === 'human_gate' && node.timeout_action === 'approve',
      )
    )
      return refuse('Temporary work cannot approve on timeout. Set the timeout action to reject.');
    const authored = original.workflow.budget;
    const maximum = () =>
      Math.min(
        authored?.max_cost_microcents ?? Number.MAX_SAFE_INTEGER,
        this.#ctx.host.parentUsage?.usdMaximum ?? Number.MAX_SAFE_INTEGER,
      );
    if (
      !Number.isSafeInteger(ceilingMicrocents) ||
      ceilingMicrocents <= 0 ||
      ceilingMicrocents > maximum()
    )
      return refuse('Set a positive amount within the authored and current chat limits.');
    const pauseForApproval = authored?.on_exceed === 'pause_for_approval';
    const contentOverride = serializeWorkflow({
      ...original,
      workflow: {
        ...original.workflow,
        budget: {
          ...authored,
          max_cost_microcents: ceilingMicrocents,
          strict_cost_cap: true,
          on_exceed: pauseForApproval ? 'pause_for_approval' : 'fail',
        },
      },
    });
    const ctx = this.#ctx;
    const effective = {
      ...preparePrivateDraft('workflow', contentOverride, {
        privateOrigin: receipt.draft.privateOrigin,
        home: ctx.host.homeDir,
        providers: ctx.host.providers,
        assertAdmitting: ctx.assertAdmitting,
        parentGrants: () => new Set(),
      }),
      id: ctx.host.uuid(),
    };
    const content = effective.draft.content;
    const store = new PrivateRunSourceStore({
      ...this.#store.options,
      canPrepare: () => this.#store.options.canPrepare() && ceilingMicrocents <= maximum(),
      currentDraft: () => {
        const current = ctx.currentDraft();
        return current?.id === receipt.id &&
          current.digest === receipt.digest &&
          current.draft.privateOrigin === receipt.draft.privateOrigin &&
          current.draft.content === receipt.draft.content
          ? effective
          : undefined;
      },
    });
    const source = store.review(effective);
    const review = Object.freeze({
      source,
      content,
      ceilingMicrocents,
      pauseForApproval,
      ...workflowInputs(content, entries),
    });
    this.#launchSource = store;
    this.#selection = Object.freeze({ kind: 'workflow', review });
    return this.#selection;
  }
  launch(choice: TemporaryReview): void {
    const expected = this.#selection;
    const store = this.#launchSource;
    this.#launchSource = undefined;
    this.#selection = undefined;
    this.#available();
    if (this.#ctx.canDispatch?.() === false)
      return refuse('Restore the original workspace and connection before starting.');
    if (expected !== choice) return refuse('Review this exact invocation before starting.');
    if (choice.kind === 'agent') {
      const review = choice.review;
      this.#begin('agent', review.operationId, async (signal) => {
        const owner = this.#ctx.host.workOwner;
        const start = () => this.#agent.run(review, signal);
        const raw = owner ? owner.work.retainWork(start) : start();
        // A late receipt belongs to this chat. Keep its raw work in the
        // lifetime and leave the operation occupied if shutdown times out.
        let timer: ReturnType<typeof setTimeout> | undefined;
        let expire!: () => void;
        const timeout = new Promise<undefined>((resolve) => {
          expire = () => resolve(undefined);
        });
        const stopping = () => {
          timer = setTimeout(expire, HOSTED_LEG_SETTLE_BOUND_MS);
        };
        if (signal.aborted) stopping();
        else signal.addEventListener('abort', stopping, { once: true });
        const result = await Promise.race([raw, timeout]).finally(() => {
          if (timer !== undefined) clearTimeout(timer);
          signal.removeEventListener('abort', stopping);
        });
        if (!result) {
          this.#unsettled = true;
          const line = 'Private agent shutdown unconfirmed. Check /cost before starting again.';
          this.#ctx.exits?.observe(
            [{ kind: 'abandoned', runId: review.operationId, line }],
            undefined,
          );
          owner?.cleanupUncertain(new Error(line));
          return line;
        }
        if (result.notSent)
          return 'Private request not sent. Check the selected route and spending limit.';
        if (!this.#closed) this.#last = privateDisplay(review, result);
        return 'Private agent ' + result.status + '. Inspect the answer and cost in /author.';
      });
      return;
    }
    const { source, raw, inputs, content } = choice.review;
    const admitted = workflowInputs(content, Object.entries(raw));
    if (!isDeepStrictEqual(inputs, admitted.inputs))
      return refuse('Review the effective inputs again.');
    const runId = this.#ctx.host.uuid();
    if (!store) return refuse('Review this workflow again.');
    const scratch = store.confirm({ review: source, kind: 'run-temporarily' });
    const bound = store.reserve(this.db, scratch, runId, admitted.inputs);
    this.#workflow(runId, (host, signal) =>
      host.startPrivate({ source: bound, runId, store }, raw, signal),
    );
  }

  async refreshHistory() {
    this.#ctx.assertAdmitting();
    if (
      !this.#running &&
      !this.#closed &&
      this.#ctx.canRun() &&
      this.pending().some((item) => item.state === 'entered')
    ) {
      await this.#ctx.reconcile?.(this.#ctx.announce);
      this.#ctx.assertAdmitting();
    }
  }
  pending() {
    return createPrivateRunCustody(this.db).pending(this.#owner);
  }
  unlaunched() {
    let incomplete = false;
    const items = this.#store.unlaunched(this.db, () => {
      incomplete = true;
    });
    return { items, incomplete };
  }
  discardUnlaunched(row: { artifactId: string; digest: string }) {
    this.#idle();
    this.#store.discardUnlaunched({
      kind: 'discard-unlaunched',
      db: this.db,
      artifactId: row.artifactId,
      digest: row.digest,
    });
  }
  #current(receipt: PrivateRunReceipt) {
    const current = createPrivateRunCustody(this.db).lookup(this.#owner, receipt.runId);
    if (!current || !isDeepStrictEqual(current, receipt))
      return refuse('This private run changed. Open it again.');
    return current;
  }
  inspect(receipt: PrivateRunReceipt) {
    this.#ctx.assertAdmitting();
    return this.db.transaction(() => {
      const current = this.#current(receipt);
      const reader = createRunHistoryReader(this.db);
      const { runId } = current;
      const detail = current.state === 'entered' ? reader.loadRunDetail(runId) : undefined;
      if (current.state === 'entered' && !detail)
        return refuse('The original private history is unavailable.');
      const checkpoint =
        detail?.status === 'paused' || detail?.status === 'running'
          ? readHistoryCheckpoint(reader, runId)
          : undefined;
      const available =
        checkpoint &&
        !checkpoint.budgetRejections.length &&
        (reader.loadRunLeases([runId]).get(runId)?.expiresAt ?? 0) <= Date.now();
      const root = projectRootOf(this.#ctx.host.cwd);
      const parked =
        !available || !detail || checkpoint.runStatus !== 'paused'
          ? undefined
          : checkpoint.pendingDispatchHold
            ? readRunGates(reader, root, runId)
            : detail.projectRoot === root
              ? gatesOfRun({ loadRunStateEvents: reader.loadRunEventLogForReplay }, detail)
              : undefined;
      const afterRelease =
        !!available &&
        !!checkpoint.releasedDispatchBasis?.length &&
        !checkpoint.pendingDispatchHold;
      const cancellable =
        !!available &&
        !checkpoint.pendingDispatchHold &&
        (afterRelease || !!checkpoint.pendingGates.length);
      const unsafe = checkpoint?.unsafeReleasedDispatch === true;
      const released = afterRelease && !unsafe && pendingPrivateRelease(checkpoint);
      return {
        receipt: current,
        detail: detail && checkpoint ? { ...detail, status: checkpoint.runStatus } : detail,
        parked,
        cancellable,
        released,
        afterRelease,
        unsafe,
        lastSequenceNumber: checkpoint?.lastSequenceNumber,
      };
    });
  }
  resume(
    row: PrivateRunReceipt,
    sequence: number,
    answer:
      | Omit<HostedResumeRequest, 'runId' | 'signal' | 'secrets'>
      | { kind: 'private-dispatch' },
  ) {
    this.#available();
    const receipt = this.#current(row);
    const { runId } = receipt;
    const review = { store: this.#store, receipt, lastSequenceNumber: sequence };
    this.#workflow(runId, (host, signal) =>
      host.resumePrivate({ ...answer, runId, signal }, review),
    );
  }
  async abandon(row: PrivateRunReceipt, sequence: number, signal: AbortSignal, released = false) {
    this.#idle();
    const { runId } = this.#current(row);
    await abandonProtectedDispatch(
      this.db,
      released
        ? { runId, released: { store: this.#store, receipt: row, lastSequenceNumber: sequence } }
        : {
            runId,
            reviewedBlockedSequence: sequence,
            privateReview: { store: this.#store, receipt: row, lastSequenceNumber: sequence },
          },
      signal,
    );
  }
  async finish(row: PrivateRunReceipt, reason: Parameters<PrivateRunSourceStore['settle']>[2]) {
    this.#idle();
    try {
      await this.#store.settle(this.db, row, reason);
    } finally {
      this.selection?.refreshPrivate();
    }
  }
  releaseAgent(expected: KeptPrivateResult, keep: boolean) {
    this.#check();
    if (!this.#last || this.#last !== expected) return refuse('Reopen the private result.');
    if (keep) this.kept.keepResult(expected);
    this.#last = undefined;
    this.selection?.refreshPrivate();
  }
  discardKept(operationId: string, digest: string) {
    this.#check();
    try {
      this.kept.discardResult(operationId, digest);
    } finally {
      this.selection?.refreshPrivate();
    }
  }
  stop(id: string) {
    if (!this.#running || this.#running.id !== id) return refuse('This operation has ended.');
    this.#running.controller.abort();
    this.#changed();
  }
  async close() {
    this.#closed = true;
    this.clearReview();
    this.#last = undefined;
    const op = this.#running;
    op?.controller.abort();
    await op?.done;
  }
  #workflow(id: string, launch: (host: RunHost, signal: AbortSignal) => Promise<HostedLaunch>) {
    this.#begin('workflow', id, async (signal) => {
      const ctx = this.#ctx;
      const host = new RunHost({
        ...ctx.run,
        homeDir: ctx.host.homeDir,
        providers: ctx.host.providers,
      });
      // Start the host's own shutdown deadline even during acquisition.
      // A late leg can still write, so its owner retains the shared connection.
      let stop!: () => void;
      const stopping = new Promise<void>((resolve) => {
        stop = resolve;
      });
      const describe = (end: HostedLegEnd) =>
        privateOutcome(
          end,
          end.terminal.disposition === 'paused' &&
            !!readHistoryCheckpoint(createRunHistoryReader(this.db), id)?.pendingDispatchHold,
        );
      const run = async () => {
        signal.throwIfAborted();
        const result = await launch(host, signal);
        if (result.kind !== 'started') return privateRefusal(result);
        if (result.runId !== id) throw new Error('Unexpected private run.');
        return result.ended;
      };
      signal.addEventListener('abort', stop, { once: true });
      try {
        const outcome = await Promise.race([run(), stopping]);
        if (outcome !== undefined) return typeof outcome === 'string' ? outcome : describe(outcome);
        await host.close();
        const end = host.snapshot().last;
        if (end) return describe(end);
        if (host.abandoned) return 'Workflow shutdown unconfirmed. Check status before restarting.';
        return 'Private workflow stopped. Inspect /author.';
      } finally {
        signal.removeEventListener('abort', stop);
        try {
          await host.close();
        } finally {
          const end = host.snapshot().last;
          const facts = host.exitFacts();
          ctx.exits?.observe(facts, end?.terminal.safety);
          if (host.abandoned || end?.retirement === 'retained') {
            ctx.host.workOwner?.cleanupUncertain(
              new Error('Private workflow cleanup is unconfirmed.'),
            );
          }
        }
      }
    });
  }
  #begin(
    kind: Operation['kind'],
    id: string,
    invoke: (signal: AbortSignal) => Promise<string>,
  ): void {
    const work = this.#ctx.host.workOwner;
    const controller = new AbortController();
    const signal = work ? AbortSignal.any([controller.signal, work.signal]) : controller.signal;
    const run = async () => {
      let notice = 'Private work interrupted. Check /author and /cost before starting again.';
      try {
        signal.throwIfAborted();
        this.#check();
        notice = await invoke(signal);
      } catch (error) {
        if (!signal.aborted && !(error instanceof CliError)) work?.failure(error);
      } finally {
        if (kind === 'agent') this.#agent.clearReview();
        if (!this.#unsettled && this.#running?.id === id) {
          this.#running = undefined;
          this.#changed();
        }
        if (!this.#closed && !work?.signal.aborted) this.#ctx.announce(notice);
      }
    };
    const begin = () => Promise.resolve().then(run);
    const done = work ? work.enter(begin) : begin();
    this.#running = { id, controller, kind, done };
    this.#changed();
  }
}

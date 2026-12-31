import { expect, it } from 'vitest';
import { ReleaseBook, ReviewWindow, type BudgetGovernor } from '@relavium/core';
import {
  CostTracker,
  FallbackChain,
  LlmProviderError,
  makeLlmError,
  priceModel,
  type AttemptRecord,
  type LlmProvider,
} from '@relavium/llm';
import { scriptedProvider } from './test-support.js';
import { originals, rig } from './release-run.test-support.js';

// F. Isolated wire accounting. No change to the two-round foreground
// reader. The scripted route can positively reject one opening request.
const route = { provider: 'anthropic', model: 'claude-haiku-4-5' } as const;
const limits = { now: 0, expires: 300000, residents: 1, attempts: 200 };
type Reservation = NonNullable<ReturnType<BudgetGovernor['reserveRelease']>>;
type Ticket = Reservation['assignments'][number]['read'];

it.each([false, true])(
  'reconciles a repaired release with one approved retry %s',
  async (retry) => {
    const { root, store, client } = await rig(1);
    const pending = client.sqlite.prepare(`
      SELECT child_run_id, assignment, dispatch_id, round, chain_attempt, coverage_state
      FROM session_usage_invocations JOIN session_child_invocations
      USING (session_id, producer_id, ordinal)
      WHERE session_id = ? AND producer_id = ? AND ordinal = ?`);
    const ledger = client.sqlite.prepare(`
      SELECT assignment, child_run_id, calls, input_tokens, output_tokens,
             cost_microcents, pending_invocations, unknown_calls
      FROM session_child_usage JOIN session_children USING (child_run_id)
      WHERE session_id = ? ORDER BY assignment`);
    const usage = root.delegatedUsage;
    const reserve = root.governor?.reserveRelease;
    if (!usage || !reserve) throw Error('Missing root');
    const book = new ReleaseBook(originals(20).plan, limits);
    const window = new ReviewWindow(1);
    const rate = priceModel(route.model);
    const costs = new CostTracker();
    const invocations = new Set<string>();
    const sends = new Map<string, number>();
    const terminals: unknown[] = [];
    const paid: unknown[] = [];
    let now = 1,
      starts = 0,
      total = 0,
      resets = 0;
    const unsubscribe = root.handle.subscribe((event) => {
      if (event.type === 'cost:updated' && event.invocation)
        terminals.push({
          invocation: event.invocation,
          child: event.childRunId,
          cost: event.costMicrocents,
          model: event.model,
          input: event.inputTokens,
          output: event.outputTokens,
        });
    });
    const admit = (assignments: number, extra: boolean, renewal?: object) => {
      const funds = reserve({ ...route, assignments, retry: extra, perRequest: 1000000 }, renewal);
      if (!funds) throw Error('No reservation');
      return funds;
    };
    let funds = admit(200, retry);
    let index = 0;
    try {
      for (;;) {
        const lease = book.claim(now);
        if (!lease) {
          if (starts === 201) break;
          expect(starts).toBe(199);
          const proposal = book.repair(now);
          if (!proposal) throw Error('No repair');
          expect(book.approve(proposal, 200, now)).toBe(false);
          expect(funds.remaining()).toBe(2000000);
          expect(proposal.pending).toBe(2);
          funds = admit(proposal.pending, false, funds.renewal);
          index = 0;
          expect(book.approve(proposal, 201, now)).toBe(true);
          continue;
        }
        const pair = funds.assignments[index++];
        const worker = 'worker-' + lease.assignment;
        const owner = usage.bindChild?.({
          workerId: worker,
          childRunId: 'run-' + lease.assignment,
        });
        if (!pair || !owner) throw Error('Missing worker reservation');
        starts++;
        const gap =
          lease.subject === 's0-c1' && lease.role === 'comparison' && lease.generation === 1;
        const reads = lease.originals.slice(0, gap ? 4 : 5);
        const answer = {
          observations: reads,
          verdict: gap ? 'incomplete' : reads[0]?.value === reads[1]?.value ? 'equal' : 'different',
        };
        const before = total,
          prior = sends.size;
        for (const [round, ticket] of [pair.read, pair.answer].entries()) {
          const canRetry = retry && lease.assignment === 39 && round === 0;
          const inputTokens = 10 + (lease.assignment % 7);
          const outputTokens = 5 + round;
          const cost = Math.round(
            (rate.inputPerMtokMicrocents * inputTokens +
              rate.outputPerMtokMicrocents * outputTokens) /
              1000000,
          );
          let attempt = 0,
            reset = 0;
          let receipt: Awaited<ReturnType<Ticket['preEgress']>>;
          let permit: object | undefined;
          let issued: AttemptRecord['invocation'];
          let saved: Promise<void> | undefined;
          const records: AttemptRecord[] = [];
          const check = () => ({
            now,
            deadline: lease.expires,
            held: false,
            current: true,
            priced: true,
          });
          const adapter: LlmProvider = {
            ...scriptedProvider([]),
            generate: async () => {
              await Promise.resolve();
              if (!permit || !window.current(permit) || !receipt) throw Error('Unadmitted attempt');
              if (!issued) throw Error('Missing durable invocation before dispatch');
              expect(pending.get(root.sessionId, issued.producerId, issued.ordinal)).toMatchObject({
                child_run_id: 'run-' + lease.assignment,
                assignment: lease.assignment,
                round,
                chain_attempt: attempt,
                coverage_state: 'pending',
              });
              const key = [lease.assignment, round, attempt].join('/');
              if (sends.has(key)) throw Error('Duplicate attempt');
              const refusal = canRetry && attempt === 1;
              sends.set(key, refusal ? 0 : cost);
              if (!refusal)
                paid.push({
                  invocation: issued,
                  child: 'run-' + lease.assignment,
                  cost,
                  model: route.model,
                  input: inputTokens,
                  output: outputTokens,
                });
              if (refusal) {
                reset = now + 90000;
                window.throttle(now, reset);
                throw new LlmProviderError(
                  makeLlmError({
                    provider: route.provider,
                    kind: 'rate_limit',
                    status: 429,
                    message: 'Synthetic refusal',
                    retryAfterMs: 60000,
                  }),
                );
              }
              return {
                content: [{ type: 'text', text: JSON.stringify(round ? answer : reads) }],
                stopReason: 'stop',
                usage: { kind: 'complete', usage: { inputTokens, outputTokens } },
              };
            },
          };
          const chain = new FallbackChain(
            [{ provider: adapter, model: route.model, maxAttempts: canRetry ? 2 : 1 }],
            {
              keyFor: () => 'scripted-only',
              costTracker: costs,
              now: () => now,
              sleep: async () => {
                await saved;
                if (!reset) throw Error('Unexpected retry');
                expect(window.inspect({ ...check(), now: now + 60000 }).state).toBe('cooldown');
                now = reset;
                resets++;
              },
              preAttempt: async (info) => {
                const seat = ++attempt === 1 ? ticket : funds.retry;
                if (!seat || (attempt > 1 && (!reset || now < reset))) throw Error('Not reviewed');
                const next = window.acquire(check());
                if (next.state !== 'ready') throw Error('Blocked window');
                permit = next.permit;
                receipt = await seat.preEgress({
                  ...info,
                  route: 'text',
                  inputTokensEstimate: 256,
                  maxTokensEstimate: undefined,
                });
              },
              beginUsageInvocation: async (info) => {
                const invocation = await usage.begin(
                  { nodeId: 'reader', model: info.model, round, chainAttempt: attempt },
                  { owner, assignment: lease.assignment },
                );
                if (issued) throw Error('Repeated invocation before settlement');
                issued = invocation;
                return invocation;
              },
              onAttempt: (record) => {
                records.push(record);
                const { invocation, cost: actual } = record;
                if (!receipt || !permit || !record.providerInvoked || !invocation)
                  throw Error('Missing admission or invocation');
                expect(invocation).toBe(issued);
                issued = undefined;
                const id = [invocation.producerId, invocation.ordinal].join('/');
                invocations.add(id);
                if (!actual) {
                  if (
                    !canRetry ||
                    attempt !== 1 ||
                    record.outcome !== 'failed' ||
                    record.error?.kind !== 'rate_limit' ||
                    record.error.status !== 429 ||
                    record.contentReceived ||
                    record.customEndpoint ||
                    record.usage.kind !== 'missing'
                  )
                    throw Error('Unexpected unpriced attempt');
                  receipt.release();
                  window.release(permit, 'cancelled');
                  receipt = undefined;
                  permit = undefined;
                  saved = Promise.resolve(
                    usage.disposition({
                      nodeId: 'reader',
                      model: record.model,
                      invocation,
                      disposition: { kind: 'official_refusal', reason: 'pre_content_refusal' },
                    }),
                  );
                  return;
                }
                if (record.usage.kind !== 'complete' || record.priced === false)
                  throw Error('Expected a fully priced attempt');
                receipt.settle(actual.costMicrocents);
                window.release(permit, record.outcome === 'succeeded' ? 'success' : 'cancelled');
                permit = undefined;
                receipt = undefined;
                saved = Promise.resolve(
                  usage.record({
                    nodeId: 'reader',
                    model: record.model,
                    invocation,
                    attemptNumber: record.attemptNumber,
                    inputTokens: actual.inputTokens,
                    outputTokens: actual.outputTokens,
                    costMicrocents: actual.costMicrocents,
                    priced: true,
                  }),
                );
              },
            },
          );
          const result = await chain.generate({ model: route.model, messages: [], maxTokens: 100 });
          await saved;
          expect(result.content).toEqual([
            { type: 'text', text: JSON.stringify(round ? answer : reads) },
          ]);
          expect(records.map((r) => [r.outcome, r.cost?.costMicrocents])).toEqual(
            canRetry
              ? [
                  ['failed', undefined],
                  ['succeeded', cost],
                ]
              : [['succeeded', cost]],
          );
          expect(window.active).toBe(0);
          total += cost;
        }
        expect(
          book.settle(
            lease,
            {
              reads,
              answer,
              uncertain: false,
              requests: sends.size - prior,
              microcents: total - before,
            },
            now,
          ),
        ).toBe(true);
      }
      const count = 402 + Number(retry);
      expect(resets).toBe(Number(retry));
      expect(book.inspect(now)).toMatchObject({
        complete: true,
        attempts: 201,
        requests: count,
        reads: 1004,
        observations: 1000,
        microcents: total,
      });
      expect(sends.size).toBe(count);
      expect(invocations.size).toBe(count);
      expect(terminals).toHaveLength(402);
      expect(terminals).toEqual(paid);
      expect([...sends.values()].reduce((a, b) => a + b, 0)).toBe(total);
      const children = ledger.all(root.sessionId);
      expect(children).toHaveLength(201);
      for (let i = 1; i <= 201; i++) {
        const input = 2 * (10 + (i % 7));
        expect(children[i - 1]).toEqual({
          assignment: i,
          child_run_id: 'run-' + i,
          calls: 2,
          input_tokens: input,
          output_tokens: 11,
          cost_microcents: Math.round(
            (input * rate.inputPerMtokMicrocents + 11 * rate.outputPerMtokMicrocents) / 1000000,
          ),
          pending_invocations: 0,
          unknown_calls: 0,
        });
      }
      expect(funds.remaining()).toBe(0);
      expect(root.governor?.exposureMicrocents).toBe(total);
      expect(store.loadSessionCostBreakdown(root.sessionId)).toMatchObject({
        totalCostMicrocents: total,
        rows: [{ callCount: 402, costMicrocents: total }],
        coverage: { pendingInvocations: 0, unknownCalls: 0, unverified: false },
      });
    } finally {
      unsubscribe();
      funds.release();
    }
  },
  20000,
);

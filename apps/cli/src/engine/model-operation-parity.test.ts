import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { choose } from './official-responses-pilot-selection.test-support.js';
import {
  attempts,
  events,
  sessionId,
  setup,
  start,
  starter,
  terra,
} from './official-responses-pilot.test-support.js';

// A fixture oracle independent of the decision evaluator, adapter route constants and
// price lookup. An absent wire or store observation must never count as agreement.
const wire = z.object({
  model: z.string(),
  stream: z.literal(true),
  store: z.literal(false),
  max_output_tokens: z.literal(64),
  reasoning: z.object({ effort: z.string() }),
  tools: z.array(z.object({ name: z.literal('echo') })).length(1),
});

type Receipt = ReturnType<typeof attempts>[number];
type Observation = {
  id: string;
  url: string;
  model: string;
  effort: string;
};
function identity(row: Receipt) {
  return JSON.stringify([
    row.sessionId,
    row.producerId,
    row.selectionRevision,
    row.slot,
    row.ordinal,
  ]);
}
function compare(
  model: string,
  routeKey: string,
  starts: readonly Observation[],
  settled: readonly Receipt[],
) {
  // Two physical sends for the tool loop. The oversized follow-up is a separate
  // logical operation which must stop before admission, with no receipt.
  if (starts.length !== 2 || settled.length !== 2)
    throw new Error('Incomplete or duplicate observations');
  const unique = new Set(starts.map((row) => row.id));
  if (unique.size !== starts.length) throw new Error('Repeated dispatch');
  for (const receipt of settled) {
    const id = identity(receipt);
    const send = starts.find((row) => row.id === id);
    if (!send || !unique.delete(id)) throw new Error('Unmatched receipt');
    if (
      send.url !== 'https://api.openai.com/v1/responses' ||
      send.model !== model ||
      send.effort !== (model === starter ? 'xhigh' : 'max')
    )
      throw new Error('Wire mismatch');
    expect(receipt).toMatchObject({
      sessionId,
      selectionRevision: 1,
      slot: 0,
      model,
      state: 'complete',
      priced: true,
      costMicrocents: model === starter ? 3000 : 3600,
      inputTokens: 16,
      outputTokens: 4,
    });
    expect(JSON.parse(receipt.deployment)).toEqual({
      kind: 'official',
      provider: 'openai',
      protocol: 'openai-responses',
      route: 'responses',
      routeKey,
    });
  }
  return { starts: starts.length, settlements: settled.length, unmatched: unique.size };
}

describe('choice, observed transport and reopened receipt agree for each physical send', () => {
  it.each([
    [starter, 'picker'],
    [terra, 'shell'],
  ] as const)('%s via %s', async (model, surface) => {
    const home = setup();
    const selected = choose(home, model, surface, 'authored');
    const { routeKey } = selected.entries[0].deployment;
    const sends: Observation[] = [];
    const chat = start(home.db, (url, body) => {
      const pending = attempts(home.db).filter((row) => row.state === 'pending');
      const row = pending[0];
      if (!row || pending.length !== 1) throw new Error('Missing dispatch owner');
      const request = wire.parse(JSON.parse(body));
      sends.push({
        url,
        id: identity(row),
        model: request.model,
        effort: request.reasoning.effort,
      });
      return Promise.resolve(events(model, sends.length === 1));
    });
    await chat.send('use echo');
    expect(chat.effect).toHaveBeenCalledTimes(1);
    const count = sends.length;
    await chat.send('x'.repeat(4 * (model === starter ? 400_000 : 1_050_000)));
    expect(chat.rows.at(-1)).toMatchObject({
      type: 'session:turn_completed',
      error: { code: 'context_overflow' },
    });
    expect(sends.length - count).toBe(0);
    chat.close();
    const receipts = attempts(home.reopen());
    const match = (wireRows: Observation[], rows: Receipt[]) =>
      compare(model, routeKey, wireRows, rows);
    expect(match(sends, receipts)).toEqual({ starts: 2, settlements: 2, unmatched: 0 });

    const first = sends[0];
    const last = receipts[0];
    if (!first || !last) throw new Error('No controls');
    expect(() =>
      match(
        sends.map((item) => ({ ...item, url: 'https://api.openai.com/v1/chat/completions' })),
        receipts,
      ),
    ).toThrow('Wire mismatch');
    expect(() => match(sends, receipts.slice(1))).toThrow('Incomplete');
    expect(() => match([first, first], receipts)).toThrow('Repeated dispatch');
    expect(() => match(sends, [last, last])).toThrow('Unmatched receipt');
  });
});

# Which reports reach the next summary?

> 2026-12-30 · [Design index](README.md) · [Glossary](../../glossary.md) · [Phase 2.7 delivery checks](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#combined-delivery-limits)

The next summary request contained **80 of 200 complete reports**. Reversing
the order of the groups left 80 again, with **no shared report** between
the two summaries. All 200 bodies had reached the parent across successive
requests in both runs. A count alone would miss the change in evidence.

## What was measured

This extends the [100-report experiment](experiments-2026-12-29.md#test-the-actual-parent-input)
on revision `92fbbf397ad91cecf0c98e3d93aabd7992734fc0` using macOS arm64,
Node 22.23.1, pnpm 9.12.3 and Vitest 3.2.6. Each row ran separately in
Home and standalone chat. Both hosts gave the same sets. IDs start at zero.
The union counts full bodies in the newest messages of successive automatic
requests. The last two columns count full bodies across all messages of one
request at a time.

| Reports and release order | Union | Last automatic request | Next ordinary summary |
|---|---:|---|---|
| 80 forward | 80 | 80 (0–79) | 80 (0–79) |
| 81 forward | 81 | 81 (0–80) | 73 (8–80) |
| 100 forward | 100 | 84 (16–99) | 76 (24–99) |
| 200 forward | 200 | 88 (112–199) | 80 (120–199) |
| 200 reversed groups | 200 | 88 (0–87) | 80 (0–79) |

Each 200-report run supplied five distinct synthetic file markers per
report. Of 1,000 markers in the delivery union, 400 reached the next
summary. The 81-report case lost an entire group of eight from that
request. Check [report history](../../../apps/cli/src/delegation/report-history.ts)
and the [origin of each message](../../../packages/core/src/engine/session-evidence.ts)
together when investigating the first missing report.

These are controlled observations of request contents. The sessions,
delivery path and local SQLite history were real. Streams and markers
were scripted. No child read a file, no inference was purchased and no
terminal was timed. This does not establish model comprehension, permanent
loss, sustainable concurrency or support for 200 workers.

## Repeat the measurement

Use an isolated copy of the revision above with its installed dependencies,
built workspace packages and native test prerequisites. In a new file
`apps/cli/src/commands/replay.test.ts` copy lines 1–239 and 544–555 of
the [chat harness](../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
at that revision. These include its setup, cleanup, `latch`, `openChat`
and `workerToolRound`. In that copy only, add `maxActive: 200,` beside
`port: delegation,`. Append the test below. From the scratch root run
`pnpm exec vitest run --maxWorkers=1 --minWorkers=1 apps/cli/src/commands/replay.test.ts`.

There is no random seed. Launch in rounds of at most ten. Hold all child
streams until all distinct sessions have started. Release groups of eight,
waiting for all new bodies in each group before releasing the next.
Negative counts reverse the groups. Keep actual message membership in
the output. The 1.2-second quiet window is an observation rule. If the
batching or timing changes, report the first difference and repeat on
the pinned revision. The test checks the instrument. Compare its sets
with the table separately. Do not require a future implementation to
preserve a loss.

```ts
it.each(
  [true, false].flatMap((inline) =>
    [80, 81, 100, 200, -200].map((count) => ({ inline, count })),
  ),
)('report sets, inline $inline, count $count', async ({ inline, count }) => {
  const size = Math.abs(count);
  const rounds = Math.ceil(size / 10);
  const ids = Array.from({ length: size }, (_, i) => i);
  const reports = ids.map((i) => {
    const label = String(i).padStart(2, '0');
    const markers = size === 200
      ? Array.from({ length: 5 }, (_, j) => '[file-' + i + '-' + j + ']').join('')
      : '';
    return 'report-' + label + '-begin' + 'x'.repeat(900) + markers + '-end-' + label;
  });
  const children = scriptedResolver(reports.map(textTurn), 'openai');
  const worker = children.resolveProvider('openai');
  if (!worker) throw Error('missing scripted transport');
  const gates = Array.from({ length: Math.ceil(size / 8) }, latch);
  const send = worker.stream.bind(worker);
  let seq = 0;
  const sent = vi.spyOn(worker, 'stream').mockImplementation((...args) => {
    const chunks = send(...args);
    const i = seq++;
    const gate = gates[Math.floor((count < 0 ? size - 1 - i : i) / 8)];
    if (!gate) throw Error('extra child');
    return (async function* () {
      await gate.promise;
      yield* chunks;
    })();
  });
  const requests: LlmRequest[] = [];
  const launches = Array.from({ length: rounds }, (_, n) =>
    workerToolRound(...ids.slice(n * 10, n * 10 + 10).map(
      (i): [string, string, unknown] =>
        ['launch-' + i, 'delegate_task', { name: 'Same', task: 'Read this', tools: [] }],
    )),
  );
  const providers = scriptedResolver(
    [...launches, textTurn('All started.'), ...ids.map(() => textTurn('Received'))],
    'openai',
    (request) => requests.push(request),
  );
  const { built, persister, handler, close } = await openChat(
    providers, false, false, { inline, children },
  );
  try {
    persister.start();
    built.session.start();
    await handler.processLine('review');
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(size), { timeout: 15000 });
    expect(new Set(handler.delegationHost?.list().map((x) => x.id)).size).toBe(size);
    expect(requests).toHaveLength(rounds + 1);
    const members = (value: unknown) => {
      const data = JSON.stringify(value) ?? '';
      return reports.flatMap((body, i) => data.includes(body) ? [i] : []);
    };
    const markers = (value: unknown) =>
      new Set(JSON.stringify(value)?.match(/\[file-\d+-\d+\]/gu) ?? []).size;
    const newest = () => requests.slice(rounds + 1).map((r) => r.messages.at(-1));
    for (const [n, gate] of gates.entries()) {
      gate.resolve();
      const released = Math.min((n + 1) * 8, size);
      const expected = count < 0 ? ids.slice(-released) : ids.slice(0, released);
      await vi.waitFor(() => expect(members(newest())).toEqual(expected),
        { timeout: 8000, interval: 25 });
    }
    let prev = requests.length;
    let stable = 0;
    for (let n = 0; n < 100 && stable < 12; n++) {
      await new Promise((done) => setTimeout(done, 100));
      stable = prev === requests.length ? stable + 1 : 0;
      prev = requests.length;
    }
    expect(stable).toBe(12);
    const batches = newest().map(members);
    expect(batches.flat().sort((a, b) => a - b)).toEqual(ids);
    const delivered = markers(newest());
    const last = members(requests.at(-1)?.messages);
    await handler.processLine('Summarize the reviews.');
    expect(requests).toHaveLength(prev + 1);
    const summary = requests.at(-1)?.messages;
    console.log('SETS', JSON.stringify({
      inline, count, batches, delivered, last, next: members(summary), markers: markers(summary),
    }));
  } finally {
    gates.forEach((gate) => gate.resolve());
    await close();
  }
}, 60000);
```

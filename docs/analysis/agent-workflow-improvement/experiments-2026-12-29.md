# Which reports survive, and where does time go?

> 2026-12-29 · [Design index](README.md) · [Terminology](../../glossary.md)

**Changing return order changed which 24 reports disappeared from a later
summary request. The totals were identical.** This matters for any review where
one finding can reverse the answer. A second experiment shows why even a scheduler
that improves fairness can delay the last result.

## Test the actual parent input

These new measurements use `development` at
`3650cc9b320acfd191898cdce76e833168d14a0b`, macOS arm64, Node 22.23.1,
pnpm 9.12.3 and Vitest 3.2.6. The CLI was copied from Git to a temporary directory
with the installed workspace packages. The
[chat harness](../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
provided isolated projects, homes, local SQLite history, real sessions, the current
return path and scripted streams. There was no live inference, remote billing,
child tool use or physical terminal measurement. This extends the [scaling study](../subagent-scaling-2026-12-28.md#direct-workers-with-real-sessions)
with a separate scope and payload.

Raise the live ceiling to 100 **in test wiring only**. Submit ten responses of
ten independent launches and one closing response. Hold every child stream until
all have started. Each returns a distinct ASCII prefix, 900 copies of `x` and a
matching suffix. Parent replies are fixed acknowledgements. Release either all
streams together or a window at a time, waiting for its exact bodies in new
parent messages. This paces **completion**, with all starts already admitted.

Count each distinct full body across the newest messages of delivery requests.
Check every message in the last such request separately. Wait for a quiet interval
and submit one ordinary follow-up asking for a summary. Count exact bodies across
that new request. All injected reports are unique. No identity occurred in two
different new delivery messages. The byte total sums UTF-8 JSON encodings of
delivery request message arrays, including repeated history, excluding the
initial eleven requests, the follow-up and outer wire fields.

| Release window | New full bodies across deliveries | Automatic parent requests | Full bodies in last delivery request | Full bodies in next summary request | Delivery message bytes |
|---|---:|---:|---:|---:|---:|
| 100 together | 32 | 4 | 32 | 32 | 101,378 |
| 10 | 100 | 20 | 82 | 80 | 1,192,230 |
| 8 | 100 | 13 | 84 | 76 | 801,551 |
| 4 | 100 | 25 | 84 | 80 | 1,444,165 |

Each row was observed separately in Home and standalone chat with matching values
in the eight-case run. In every row the final live list length was 80 and the
saved worker count 32. A smaller total can reflect missing work. Comparing windows
eight and four, the extra 12 parent requests and 642,614 message bytes bought
four more bodies in the next request. Neither condition achieved full availability.
Token usage cannot be inferred from these byte measurements. A request to the scripted adapter proves input
presence, never understanding, citation or a correct final answer.

### Reverse the release order

In four further cases keep identifiers and their report content fixed. Flip which
stream ordinals enter the first group of eight, then the second and so on.
Within a group the harness releases a shared gate. It does not force an exact
completion order between members of that group.

| Stream groups released first | Hosts | New / last / next | Absent zero-based report numbers in the next request |
|---|---|---|---|
| Low ordinals first | Both | 100 / 84 / 76 | 0 through 23 |
| High ordinals first | Both | 100 / 84 / 76 | 76 through 99 |

Suppose report 07 alone describes a broken migration. The forward case lacks
its full body and the reverse case includes it. A dashboard showing 76% in both
hides that distinction. The intersection of available sets contains only 52
reports. Their symmetric difference contains 48. **Permutation invariance must
compare the identities and supported conclusions, even when totals match.**
This example does not assert that the synthetic fixture found a migration defect.

The [held and idle context owner](../../../apps/cli/src/delegation/agent-retention.ts),
[released records](../../../apps/cli/src/delegation/report-history.ts),
[recipient checks](../../../apps/cli/src/chat/evidence-grants.ts) and
[session projection](../../../packages/core/src/engine/session-evidence.ts)
explain why this can happen. A frame can lose its live proof. If several bodies
share a restriction their eligibility can change together. At width eight,
losing the first twenty individual sources would touch three batches. This is
consistent with the 24 missing bodies. The order experiment itself
changes the release grouping and leaves the eviction policy intact. No evidence here
justifies weakening a recipient check.

**Measurement errors retained.** In a preliminary eight-case run the six paced
cases failed an assertion waiting for a live list of 100 completed workers.
The list already contained only 80. A diagnostic variation also referenced a
helper outside its scope during cleanup and was discarded. The corrected paced
cases wait for exact new messages. The burst uses a transient all-completed
observation and can be timing sensitive. The 1.2-second quiet check is a sampling
boundary. A production test should use explicit quiescence at the collector.

## Compare policies under a controlled bottleneck

The second study is a discrete-time model, independent of the CLI. One hundred
positions in ten branches require one service each. Ordinary jobs take two
ticks. In the skewed case the first of each branch takes twelve. Each running
or undrained job owns a slot in a bounded return window. At every drain interval
the collector accepts at most four. Each tick settles, drains and then starts
eligible work. The model retains a distinct accepted set and checks conservation.

- **Waves** wait for the previous fixed group to be checked before opening the next.
- **Pool** refills available slots in input order.
- **Rotate** refills in branch round-robin order. In this fixture, sorting by
  within-branch position is equivalent to a rotation over ten always-ready lists.

Each cell below gives **the time when every branch has started / the time of
the last check accepted**. Zero is a possible first start. These are selected
rows of 24 parameter combinations, each run under all three policies.

| Work | Slots | Return places | Drain every | Waves | Pool | Rotate |
|---|---:|---:|---:|---:|---:|---:|
| Equal | 4 | 8 | 1 | 44 / 50 | 44 / 50 | 4 / 50 |
| Equal | 8 | 8 | 1 | 33 / 38 | 22 / 26 | 2 / 26 |
| Equal | 16 | 24 | 1 | 25 / 32 | 18 / 26 | 0 / 26 |
| Equal | 4 | 8 | 5 | 110 / 125 | 105 / 125 | 5 / 125 |
| Equal | 16 | 24 | 5 | 100 / 125 | 85 / 125 | 0 / 125 |
| Skewed | 4 | 8 | 1 | 134 / 150 | 66 / 78 | 24 / 76 |
| Skewed | 8 | 8 | 1 | 114 / 128 | 32 / 44 | 12 / 39 |
| Skewed | 4 | 8 | 5 | 200 / 225 | 105 / 125 | 24 / 140 |
| Skewed | 8 | 24 | 5 | 155 / 175 | 85 / 125 | 12 / 135 |

Three consequences follow.

1. Rotation can give earlier branch visibility at the same finish time.
   It also groups all the slow first jobs together in this particular distribution.
   The slow collector then misses early service windows. At four slots, better
   branch access costs 15 ticks versus input order. Never infer a universal winner.
2. With equal work and one drain every five ticks, the earliest possible last
   check is tick 125. Increasing both execution and return capacity cannot
   improve it. At four slots with eight places the pool's last job ends at 117.
   With 24 places it ends at 97. Both finish collection at 125.
3. Try age-bounded rotation with a mix of predicted short and long work only
   after measuring cost of estimation and maximum wait. Randomize which jobs are
   slow, skew by route, add late arrivals and compare against equal work and
   strict input order. The model assumes known work, perfect authorization,
   unit-sized returns, no failures, no planning and no real token or tool costs.
   Its slot counts do not override any route ceiling.

## Repeat the chat comparison

Use a private scratch copy at the revision above with matching built workspace
packages, installed dependencies and the native test prerequisites. In a copy of
the linked test file keep its imports, hooks, `latch`, `openChat` and
`workerToolRound` only. In the test host options inside `openChat` add
`maxActive: 100` beside `port: delegation`. Append the following test as
`apps/cli/src/commands/repeat.test.ts`. Run
`pnpm exec vitest run --maxWorkers=1 --minWorkers=1 apps/cli/src/commands/repeat.test.ts`
in that copy. A negative step reverses the release groups. The combined test
shares the forward width-eight control between comparisons. Success here means
the instrument ran. The observed losses are the baseline to improve.

```ts
it.each(
  [true, false].flatMap((inline) =>
    [100, 10, 8, 4, -8].map((step) => ({ inline, step })),
  ),
)(
  "capture $inline $step",
  async ({ inline, step }) => {
    const width = Math.abs(step);
    const reports = Array.from(
      { length: 100 },
      (_, i) =>
        "report-" +
        String(i).padStart(2, "0") +
        "-begin" +
        "x".repeat(900) +
        "-end-" +
        String(i).padStart(2, "0"),
    );
    const children = scriptedResolver(reports.map(textTurn), "openai");
    const worker = children.resolveProvider("openai");
    if (!worker) throw new Error("missing child transport");
    const gates = Array.from({ length: Math.ceil(100 / width) }, latch);
    let seq = 0;
    const send = worker.stream.bind(worker);
    const sent = vi.spyOn(worker, "stream").mockImplementation((...args) => {
      const chunks = send(...args);
      const gate = gates[Math.floor((step < 0 ? 99 - seq++ : seq++) / width)];
      if (!gate) throw Error("extra child");
      return (async function* () {
        await gate.promise;
        yield* chunks;
      })();
    });
    const requests: LlmRequest[] = [];
    const launch = (offset: number) =>
      workerToolRound(
        ...Array.from({ length: 10 }, (_, i): [string, string, unknown] => [
          "launch-" + String(offset + i),
          "delegate_task",
          { name: "Same", task: "Read this", tools: [] },
        ]),
      );
    const providers = scriptedResolver(
      [
        ...Array.from({ length: 10 }, (_, i) => launch(i * 10)),
        textTurn("All started."),
        ...reports.map(() => textTurn("Received")),
      ],
      "openai",
      (request) => requests.push(request),
    );
    const { built, persister, handler, close } = await openChat(
      providers,
      false,
      false,
      {
        inline,
        children,
      },
    );
    try {
      persister.start();
      built.session.start();
      await handler.processLine("review");
      await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(100), {
        timeout: 15000,
      });
      const host = handler.delegationHost;
      if (!host) throw new Error("no workers");

      const ids = host.list().map((x) => x.id);
      expect(new Set(ids).size).toBe(100);
      expect(requests).toHaveLength(11);
      const matches = (x: unknown) => {
        const m = JSON.stringify(x) ?? "";
        return reports.filter((r) => m.includes(r));
      };
      const fresh = () =>
        requests.slice(11).flatMap((r) => matches(r.messages.at(-1)));
      for (const [n, gate] of gates.entries()) {
        gate.resolve();
        if (width < 100)
          await vi.waitFor(
            () =>
              expect(new Set(fresh()).size).toBe(
                Math.min((n + 1) * width, 100),
              ),
            { timeout: 8000, interval: 25 },
          );
      }
      if (width === 100)
        await vi.waitFor(
          () =>
            expect(
              host.list().filter((x) => x.status === "completed"),
            ).toHaveLength(100),
          { timeout: 15000 },
        );
      let prev = requests.length,
        stable = 0;
      for (let n = 0; n < 100 && stable < 12; n++) {
        await new Promise((done) => setTimeout(done, 100));
        stable = prev === requests.length ? stable + 1 : 0;
        prev = requests.length;
      }
      expect(stable).toBe(12);
      const seen = fresh();
      expect(seen.length).toBe(new Set(seen).size);
      const delivery = requests.slice(11);
      const last = matches(delivery.at(-1)?.messages).length;
      const bytes = delivery.reduce(
        (a, b) => a + Buffer.byteLength(JSON.stringify(b.messages)),
        0,
      );
      await handler.processLine("Summarize the reviews.");
      expect(requests).toHaveLength(prev + 1);
      const next = matches(requests.at(-1)?.messages);
      console.log(
        "STUDY",
        JSON.stringify({
          inline,
          step,
          absent: reports.flatMap((r, i) => (next.includes(r) ? [] : [i])),
          received: seen.length,
          turns: delivery.length,
          last,
          next: next.length,
          bytes,
          retained: host.list().length,
          saved: loadSessionActivity(client.db, built.sessionId).workers.length,
        }),
      );
    } finally {
      gates.forEach((g) => g.resolve());
      await close();
    }
  },
  60000,
);
```

## Repeat the scheduling comparison

Save the following isolated exercise as `lab.mts` in a scratch directory.
Use `pnpm exec tsc --noEmit --skipLibCheck --strict --noUncheckedIndexedAccess --target es2022 --module nodenext`
with that path and run it with `node --experimental-strip-types` on the same
path. The three arrays report last branch start, last service completion, last
accepted check and peak occupied return places. The model uses linear scans
to stay inspectable. Production scheduling would need separate design.

```ts
type Policy = "waves" | "pool" | "rotate";
function trial(
  policy: Policy,
  slots: number,
  returns: number,
  drain: number,
  slow: boolean,
) {
  const ready = Array.from({ length: 100 }, (_, i) => i);
  if (policy === "rotate") ready.sort((a, b) => (a % 10) - (b % 10));
  const running = new Map<number, number>();
  const branches = new Set<number>();
  const queue: number[] = [];
  const checked = new Set<number>();
  let lastStart = 0,
    peak = 0,
    last = 0,
    endWave = 0;
  for (let t = 0; t <= 10000; t++) {
    for (const [id, end] of running)
      if (end === t) {
        running.delete(id);
        queue.push(id);
        last = t;
      }
    if (t % drain === 0) {
      for (const id of queue.splice(0, 4)) {
        if (checked.has(id)) throw Error("duplicate");
        checked.add(id);
      }
    }
    if (checked.size === 100) return [lastStart, last, t, peak];
    if (policy !== "waves" || checked.size === endWave) {
      endWave = Math.min(100, 100 - ready.length + slots);
    }
    while (
      ready.length &&
      running.size < slots &&
      running.size + queue.length < returns &&
      100 - ready.length < endWave
    ) {
      const id = ready.shift();
      if (id === undefined) throw Error("empty");
      const b = Math.floor(id / 10);
      if (!branches.has(b)) lastStart = t;
      branches.add(b);
      running.set(id, t + (slow && id % 10 === 0 ? 12 : 2));
      peak = Math.max(peak, running.size + queue.length);
    }
    if (ready.length + running.size + queue.length + checked.size !== 100)
      throw Error("lost");
  }
  throw Error("stalled");
}
for (const slow of [false, true])
  for (const drain of [1, 5]) {
    for (const slots of [4, 8, 16])
      for (const returns of [8, 24]) {
        console.log(
          [slow, drain, slots, returns].join("/"),
          trial("waves", slots, returns, drain, slow),
          trial("pool", slots, returns, drain, slow),
          trial("rotate", slots, returns, drain, slow),
        );
      }
  }
```

## Separate valid evidence from a true sentence

A further local Vitest control exercised the installed workspace's
[deliverable assessor](../../../packages/core/src/engine/deliverable.ts)
in the isolated CLI fixture. It used the same structured review approach
as the [engine tests](../../../packages/core/src/engine/deliverable.test.ts).
No model or actual file inspection was involved. The control supplied both
the inspection facts and the expected relation independently.

Cross guide values 0, 1, 12 and 21 with runtime values 0, 12 and 21. For
each of the twelve pairs, supply both a matching and a differing assertion
in English and Turkish. Keep the report kind fixed at no findings to isolate
its nonempty basis text. Use both required inspection names, a successful
structured generation, no omissions and a single operation. The numeric
values stay with the external grader. Neither the numbers nor that grader
are available to the assessor.

| Inspection evidence supplied | Cases | Structurally usable | Usable with a deliberately false equality assertion |
|---|---:|---:|---:|
| Both current | 48 | 48 | 24 |
| Runtime inspection stale | 48 | 0 | 0 |
| Guide inspection duplicated in place of runtime | 48 | 0 | 0 |
| Different operation identity | 48 | 0 | 0 |

The one parameterized comparison passed its four expected tallies. The
24 false cases were deliberately balanced by design. The experiment cannot
estimate model accuracy. The function correctly checks what it promises.
In the [workflow experiment](workflows-2026-12-29.md#a-workflow-control-that-can-run-today)
a deterministic comparison had the numbers available and could detect a
mismatch. Pass a validated decision fact to the presentation layer when
it exists. Treat the rest as interpretation requiring evaluation.

The combined ten-case chat replay also passed, reproducing all four table
rows and the reversal in both hosts. These successful fixture runs
establish the observations above, including the gaps. They do not establish
that the proposed group implementation exists.

## Confirm what controls the number of live workers

This separate parameterized control passed in the isolated CLI fixture.
Construct a global preference and a project chat setting with the same
[schemas and resolver](../../../apps/cli/src/config/resolve.test.ts) used in
the existing tests. Leave workspace values unset. For each pair, read
`resolveConfig({ global, project }).chat.delegationMaxActive`. This measures
the resolved value only. No worker is started.

| Operator preference ↓ · Project setting → | Absent | 4 | 100 | 0 |
|---|---:|---:|---:|---:|
| Absent | 20 | 4 | 100 | 0 |
| Explicit 0 | 0 | 4 | 100 | 0 |
| Explicit 8 | 8 | 4 | 8 | 8 |
| Explicit 20 | 20 | 4 | 20 | 20 |

The table records current behavior. The [proposed change](coding-journey-2026-12-29.md#second-turn--implement-the-decision)
would replace only the absent operator row with `20, 4, 20, 20`. The
explicit zero row remains `0, 4, 100, 0`. A zero on one layer never
removes a positive limit from another. These are expected outcomes for
a future test, pending a decision and a compatibility review.

An explicit positive operator ceiling
held in all eight relevant cells. An absent preference and an explicit 20
resolve to the same ceiling in an empty project but behave differently
in the last two columns. The [resolver](../../../apps/cli/src/config/resolve.ts)
uses the repository value before the fallback when the preference is absent.
[ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and the [limit description](../../reference/contracts/delegation-io.md#limits)
say repositories may only lower operator values. The more detailed
[config rule](../../reference/contracts/config-spec.md#delegation-and-budgets--phase-26n)
describes a positive operator setting and uses the default when both layers
are absent. The observations fit that interpretation. Decide whether the
default itself should be protected. I recommend protecting 20 until the operator explicitly
chooses otherwise, reviewing existing configurations and disclosing the change.
This is a policy recommendation. No setting has been changed.

## Check the unmodified baseline

The existing regression selection passed **838 tests in 14 files** in the
working checkout. These tests cover current behavior. The temporary chat,
assessor, configuration and workflow experiments above are separate. The
two TypeScript examples were also extracted from this document and rerun.
The combined ten chat cases passed, and the scheduling exercise passed its
strict type check and completed all 24 parameter combinations.

```sh
pnpm exec vitest run --maxWorkers=2 --minWorkers=1 \
  packages/core/src/engine/{adaptive-run,deliverable,session-evidence,agent-turn}.test.ts \
  packages/authoring/src/adaptive-workflow.test.ts \
  apps/cli/src/chat/{adaptive-evidence,adaptive-project,evidence-grants,work-mandate}.test.ts \
  apps/cli/src/delegation/{agent-retention,delivery-batch,host}.test.ts \
  apps/cli/src/commands/chat-delegation-delivery.test.ts \
  apps/cli/src/providers/route-transport.test.ts
```

Use a shell with brace expansion. This is a focused run, separate from the
repository's full CI, release qualification and any future group acceptance.

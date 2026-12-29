# Coordinating 100 and 200 real child sessions with a scripted parent

> Local engineering experiment · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

**A local test coordinator finished a 200-position review with four
assignments outstanding at a time.** It opened 200 distinct worker sessions,
observed 1,000 required file markers and selected 20 final checks from the
actual earlier results. When one input was missing, 198 positions finished
without it. A single replacement assignment and the previously blocked
check completed the work after the input became available.

This is evidence for a design direction. The test supplied the queue, task
dependencies, local result collection, verification and a simulated parent
acknowledgement. Those additions exist only in the fixture. A person cannot
rely on the current chat product to perform this protocol.

## What ran

The test used `development` at `3650cc9b320acfd191898cdce76e833168d14a0b`,
macOS arm64, Node 22.23.1 and Vitest 3.2.6. The CLI was copied from Git into
a temporary workspace with the matching installed dependencies. Each run
used a new project and operator home. No external inference or billing.

| Real Relavium path | Test apparatus |
|---|---|
| [DelegationHost](../../../apps/cli/src/delegation/host.ts) with a four-worker ceiling and one worker level, actual worker IDs, grants and lifecycle | One local loop calling the host directly. No model planning call, chat turn, Activity persistence or real parent input |
| [Child factory](../../../apps/cli/src/delegation/session.ts), built chat sessions, model request construction, tool loop and filesystem reads | A scripted provider creates the same five `read_file` calls per assignment and compares numeric markers in the next request. The usage writer is a test double |
| Host settlement callbacks, local worker retention and a real close | The callback copies each result into the fixture and immediately simulates successful delivery. This frees the live return. It proves no actual parent or peer received a report |
| Real offer and omission calculation for the child | A synthetic parent offers read, skill and write tools. The worker explicitly asks for all three. Each actual request exposed only `read_file` |

A project `AGENTS.md` and a project `SKILL.md` contained unique markers.
Neither marker appeared in the child messages. The launch receipt excluded
`use_skill` and `write_file` even with those tools in the synthetic parent
offer. A checked tool offer is stronger evidence than a prompt saying an
agent can use a skill. This negative control concerns the studied factory
and its explicit inputs. It does not test every way an authorized file could
be read or quoted.

## One job with a data-dependent final step

Use ten or twenty sections. Every section has ten positions with immutable
zero-based IDs. All worker display names are identical. Correlation depends
on the accepted worker identity and the assignment.

1. A first worker checks a five-file sample. Its settlement releases the
   eight primary comparisons in its own section. Other sections can proceed.
2. Each comparison requests five named local files in one response. The
   scripted provider extracts numbers from the returned content. Two numbers
   determine the equality verdict. All five observations are required.
3. Exactly one primary comparison per section differs. Its position varies
   by section. The coordinator selects that source for a fresh tenth worker
   only when all eight results are usable. The final worker rereads all five
   original files. The fixture checks both outgoing message arrays for
   earlier scripted verdict markers. This detects a copied result in
   those messages. Paraphrases and hints through selection remain untested.
4. The test checks every result against its planted truth and verifies exact
   distinct worker and position counts. The final reviewer uses the same
   scripted method. Its selection signals a potentially interesting source.
   This is a fresh check, with no claim of statistically independent judgment.

A clean 200-position run therefore has **20 initial checks, 160 primary
comparisons and 20 targeted rechecks**. It covers 180 distinct sets of
five files. The last 100 observations deliberately repeat earlier sources.
There are 900 distinct files with 1,000 required observation occurrences.
Do not count these as 1,000 independent source facts.

## Observations

| Run | Worker IDs | Completed positions | Scripted requests | Required markers observed across attempts | Missing marker events | Final host list |
|---|---:|---:|---:|---:|---:|---:|
| 10 sections | 100 | 100 | 200 | 500 | 0 | 80 |
| 20 sections | 200 | 200 | 400 | 1,000 | 0 | 80 |
| 20 sections, one missing input, before repair | 199 | 198 | 398 | 994 | 1 | Unmeasured at this point |
| Same run after targeted repair | 201 | 200 | 402 | 1,004 | 1 | 80 |

The fixture omits a file during setup and calls the worker host directly.
It has no group preflight or cumulative 200-start guard. In the proposed
[product control](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#a-release-review-that-must-work-end-to-end),
admit a complete inventory first and fail the fifth read after dispatch.
A known missing prerequisite at admission must be tested separately.

**Read the two fault rows as snapshots of the same run.** Worker position
4 first returned a gap because its fifth file was absent. The host could
finish that worker's turn successfully. The comparison still had no usable
verdict. Position 9, the dependent recheck, could not start. All nineteen
other sections and the eight unaffected positions in section zero finished.
That makes 198. Four observations from the incomplete attempt explain the
difference between 990 and 994 markers.

After all other work drained, the test supplied the missing file and explicitly
requeued position 4 under a fresh worker ID. The final check ran for the first
time. Only one previously started assignment repeated. The task required all
five observations from the same attempt, so four earlier reads were repeated.
The effective set was 1,000 at the end. All three cases passed.

**Do not confuse this with the [ordinary chat measurement](experiments-2026-12-29.md).**
There, actual parent requests supplied the observation boundary. Here the
test intercepted results immediately, tracked identities externally and
simulated acknowledgements. The final live list contained 80 workers even
when the fixture had checked 200. Neither list length nor a mocked receipt
can establish end-to-end delivery. The fixed queue makes no claim to
fairness, stable resource pressure or speed under a real provider.

**Sensitivity check.** A separate run injected each original scripted verdict
into the corresponding recheck brief. The added marker assertion rejected
all three variants, with 20, 40 and 40 detections across the two requests
for each recheck. Removing the injected text restored all three passes.
This checks the fixture's sensitivity to direct copies.

## What has to happen before this is a product

- Replace the fixture's queue with the [admission and capacity design](coordination-2026-12-29.md).
  Validate the full scope, require fresh sessions when requested and reserve
  the final check without paying for it before its target is known.
- Use current tool receipts and source versions. Five marker strings in a
  scripted message only test presence. A product must establish origin,
  completeness, permitted access, units and truth under the actual task.
- Replace simulated acknowledgement with a protected transfer to the real
  eligible consumer. Hold the root busy. Delay the collector. Trigger
  compaction, stale responses, a role change and a missing return. Require
  exact supported rows and visible gaps in both chat hosts.
- Integrate [role-specific context](agent-context-2026-12-29.md) and test the
  [tool loop](tool-use-2026-12-29.md) with and without required skills. Test any
  [directed cooperation](directed-communication-2026-12-29.md) separately.
- Repeat with a real usage owner, packaged CLI and authorized provider
  profiles. Measure billing, stop responsiveness and physical cleanup.
  Publish only the sizes that meet the [qualification gates](evaluation-2026-12-29.md).

## Reproduce in a temporary copy

Keep the beginning of [the session test](../../../apps/cli/src/delegation/session.test.ts)
through the `CHILD` declaration, stopping before the first `recordingCase(`
call. This supplies the imports, fresh directory hooks and `testLedger`.
Append the following code in the same temporary directory as the original
test, under `apps/cli/src/delegation/coordination-trial.test.ts`. Run
`pnpm exec vitest run --maxWorkers=1 --minWorkers=1 apps/cli/src/delegation/coordination-trial.test.ts`
in the temporary workspace. The test also passed a focused TypeScript
check extending the CLI configuration. The unmodified checkout separately
passed 625 tests across 17 relevant files. Those include overlapping coverage
with the earlier regression selection. Do not add the two counts.

```ts
import { writeFileSync, mkdirSync } from "node:fs";
import { stop } from "../chat/test-support.js";
import type { StreamChunk } from "@relavium/llm";
import type { DelegatedOutcome } from "./host.js";

type Job = { id: number; source: number };
it.each([
  { sections: 10, fault: false },
  { sections: 20, fault: false },
  { sections: 20, fault: true },
])(
  "run $sections sections (missing $fault)",
  async ({ sections, fault }) => {
    const files = (src: number) =>
      [0, 1, 2, 3, 4].map((k) => "case-" + src + "-" + k + ".txt");
    const expected = (src: number) =>
      src % 10 === 1 + (Math.floor(src / 10) % 8);
    const key = (src: number, k: number) => "OBS_" + src + "_" + k + "_";
    const fact = (src: number, k: number) =>
      key(src, k) + (k === 1 && expected(src) ? 12 : 21) + "_END";
    const pending: Job[] = [],
      done = new Map<number, boolean>();
    const ready = (id: number, source = id) => pending.push({ id, source });
    for (let g = 0; g < sections; g++) {
      ready(10 * g);
      for (let src = 10 * g; src < 10 * g + 9; src++)
        files(src).forEach((path, k) => {
          if (!fault || src !== 4 || k !== 4)
            writeFileSync(join(cwd, path), fact(src, k));
        });
    }
    mkdirSync(join(cwd, ".relavium"));
    writeFileSync(join(cwd, "AGENTS.md"), "PROJECT_ONLY_MARKER");
    mkdirSync(join(cwd, ".agents/skills/demo"), { recursive: true });
    writeFileSync(
      join(cwd, ".agents/skills/demo/SKILL.md"),
      "---\nname: demo\ndescription: SKILL_ONLY_MARKER\n---\nDemo\n",
    );
    const scripts: StreamChunk[][] = [];
    let reads = 0,
      calls = 0,
      seq = 0,
      active = 0,
      peak = 0;
    const errors: string[] = [];
    let restored = false,
      failedInputs = 0;
    const blocked: Job[] = [];
    const offers = new Set<string>();
    const turn = new Map<number, number>();
    const providers = scriptedResolver(scripts, CHILD.provider, (q) => {
      calls++;
      const msg = JSON.stringify(q.messages);
      const match = /JOB_(\d+)_SRC_(\d+)_END/.exec(msg);
      if (!match) throw Error("brief missing");
      const id = Number(match[1]),
        src = Number(match[2]);
      if (
        msg.includes("PROJECT_ONLY_MARKER") ||
        msg.includes("SKILL_ONLY_MARKER")
      )
        errors.push("ambient");
      if (q.tools?.map((t) => t.name).join(",") !== "read_file")
        errors.push("tools");
      if (id % 10 === 9 && /RESULT_\d+_\d+_(same|different|gap)_END/.test(msg))
        errors.push("prior verdict in recheck");
      const rounds = turn.get(id) ?? 0;
      turn.set(id, rounds + 1);
      if (rounds === 0) {
        const batch: StreamChunk[] = [];
        for (const [k, path] of files(src).entries()) {
          const call = "read-" + k;
          batch.push(
            { type: "tool_call_start", id: call, name: "read_file" },
            {
              type: "tool_call_delta",
              id: call,
              argsJsonDelta: JSON.stringify({ path }),
            },
            { type: "tool_call_end", id: call },
          );
        }
        scripts.push([...batch, stop("tool_use")]);
        return;
      }
      const values: number[] = [];
      for (let k = 0; k < 5; k++) {
        const v = new RegExp(key(src, k) + "([0-9]+)_END").exec(msg)?.[1];
        if (v === undefined) {
          failedInputs++;
          continue;
        }
        if (!msg.includes(fact(src, k))) errors.push("incorrect observation");
        values.push(Number(v));
        reads++;
      }
      const verdict =
        values.length < 5
          ? "gap"
          : values[0] !== values[1]
            ? "different"
            : "same";
      scripts.push(
        textTurn("RESULT_" + id + "_" + src + "_" + verdict + "_END"),
      );
    });
    const results: DelegatedOutcome[] = [];
    const assigned = new Map<string, Job>();
    const ids = new Set<string>();
    const common = {
      cwd,
      homeDir: home,
      projectConfigDir: join(cwd, ".relavium"),
      now: Date.now,
      uuid: () => "trial-" + String(++seq),
    };
    const host = new DelegationHost({
      ...common,
      ownerSessionId: "root",
      parentAgent: CHILD,
      parentTools: ["read_file", "use_skill", "write_file"],
      parentMaxCostMicrocents: undefined,
      parentCostMicrocents: () => 0,
      maxActive: 4,
      maxDepth: 1,
      mode: () => "ask",
      route: () => ({ provider: CHILD.provider, model: CHILD.model }),
      assertAdmitting: () => undefined,
      onProgress: () => undefined,
      onSettled: (outcome) => {
        results.push(outcome);
        host.recordDelivery(outcome, { state: "sent" });
      },
      buildSession: createDelegationSessionFactory({
        ...common,
        parentUsage: testLedger(),
        buildSession: buildChatSession,
        providers,
        chat: resolveConfig({}).chat,
      }),
    });
    try {
      const deadline = Date.now() + 60000;
      while (done.size < sections * 10) {
        while (pending.length && active < 4) {
          const job = pending.shift();
          if (!job) throw Error("queue");
          const { id, source } = job;
          if (id % 10 > 0) expect(done.has(id - (id % 10))).toBe(true);
          const launch = await host.delegateTask({
            name: "local check",
            task: "JOB_" + id + "_SRC_" + source + "_END",
            files: files(source),
            tools: ["read_file", "use_skill", "write_file"],
          });
          if (launch.status !== "accepted") throw Error(launch.reason);
          expect(launch.worker.grant?.granted).toEqual(["read_file"]);
          offers.add(
            JSON.stringify(
              launch.worker.grant?.omitted.filter((x) =>
                ["write_file", "use_skill"].includes(x.tool),
              ),
            ),
          );
          const wid = launch.worker.id;
          ids.add(wid);
          assigned.set(wid, job);
          active++;
          peak = Math.max(peak, active);
        }
        if (!active || Date.now() > deadline)
          throw Error(
            "stalled " + JSON.stringify([done.size, errors.slice(0, 2), calls]),
          );
        if (!results.length)
          await new Promise((resolve) => setTimeout(resolve, 2));
        for (const out of results.splice(0)) {
          const job = assigned.get(out.worker.id);
          if (!job) throw Error("unexpected settlement");
          assigned.delete(out.worker.id);
          active--;
          const { id, source } = job;
          const match = /RESULT_(\d+)_(\d+)_(same|different|gap)_END/.exec(
            out.result ?? "",
          );
          if (!match || out.truncated || out.worker.status !== "completed")
            throw Error(
              "bad result " +
                JSON.stringify([
                  out.worker.status,
                  out.result?.slice(0, 90),
                  errors.slice(0, 2),
                  calls,
                ]),
            );
          if (match[3] === "gap") {
            expect([
              id,
              source,
              fault,
              restored,
              Number(match[1]),
              Number(match[2]),
            ]).toEqual([4, 4, true, false, 4, 4]);
            blocked.push(job);
            continue;
          }
          const diff = match[3] === "different";
          expect([
            Number(match[1]),
            Number(match[2]),
            diff,
            done.has(id),
          ]).toEqual([id, source, expected(source), false]);
          done.set(id, diff);
          const g = id - (id % 10);
          if (id === g) for (let j = 1; j <= 8; j++) ready(g + j);
          else if (id < g + 9) {
            const group = Array.from({ length: 8 }, (_, j) => g + j + 1);
            if (group.every((x) => done.has(x))) {
              const selected = group.filter((x) => done.get(x));
              if (selected.length !== 1 || selected[0] === undefined)
                throw Error("bad conflict set");
              ready(g + 9, selected[0]);
            }
          } else expect(diff).toBe(true);
        }
        if (!active && !pending.length && blocked.length === 1) {
          expect([done.size, ids.size, done.has(4), done.has(9)]).toEqual([
            sections * 10 - 2,
            sections * 10 - 1,
            false,
            false,
          ]);
          console.log("PAUSED", done.size, ids.size, reads, calls);
          writeFileSync(join(cwd, "case-4-4.txt"), fact(4, 4));
          restored = true;
          turn.delete(4);
          pending.push(...blocked.splice(0));
        }
      }
      console.log("TRIAL", {
        sections,
        fault,
        failedInputs,
        offers: [...offers],
        ids: ids.size,
        done: done.size,
        peak,
        calls,
        reads,
        retained: host.list().length,
        errors: errors.slice(0, 3),
      });
      expect(errors).toEqual([]);
      expect([
        ids.size,
        done.size,
        peak,
        calls,
        reads,
        active,
        pending.length,
        failedInputs,
      ]).toEqual([
        sections * 10 + Number(fault),
        sections * 10,
        4,
        sections * 20 + (fault ? 2 : 0),
        sections * 50 + (fault ? 4 : 0),
        0,
        0,
        Number(fault),
      ]);
    } finally {
      await host.close();
    }
  },
  90000,
);
```

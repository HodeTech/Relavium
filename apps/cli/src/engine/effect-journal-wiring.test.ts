import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * **Every production surface that can dispatch a tool must wire the effect journal** (ADR-0080).
 *
 * This is a source-level lock, and it exists because the behavioural alternative does not work. A prior
 * review deleted the journal wiring from ALL FIVE production sites simultaneously and the entire 2,397-test
 * CLI suite stayed green — twice: once when three of five were genuinely unwired and shipped that way, and
 * again after they were fixed. Every surface's own tests inject a session or engine double, so the real
 * construction path — `createEffectJournalPort(createEffectJournalStore(opened.db, …))` — is never reached.
 *
 * The failure it guards is severe and silent: an unwired surface refuses EVERY effectful tool
 * (`run_command`, `!`-shell, an appending `write_file`, a non-GET `http_request`, every MCP tool) with a
 * message the user cannot distinguish from a genuine tool failure.
 *
 * A grep-shaped test is a blunt instrument and is chosen deliberately over nothing. If a surface later grows
 * a real integration test that dispatches a tier-3 tool against a temp-file `history.db` and asserts a
 * `run_effects` row, that test supersedes this entry — delete it here and say so.
 */

const SRC = join(import.meta.dirname, '..');

/** Production `.ts`/`.tsx` files, excluding test fixtures, as `SRC`-relative paths. */
function filesMatching(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = join(at, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'fixtures') walk(full);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        if (pattern.test(readFileSync(full, 'utf8'))) out.push(relative(SRC, full));
      }
    }
  };
  walk(dir);
  return out;
}

/** Each surface, and the call that proves it reached the journal. */
const SURFACES: readonly {
  file: string;
  what: string;
  needle: RegExp;
  /** The READ half — required only where the surface can RESUME a run (effect-journal.md §4). */
  resumeNeedle?: RegExp;
  /** §8's disclosure — required on every surface that can RESUME a session. */
  discloseNeedle?: RegExp;
}[] = [
  {
    // The shared run core (`prepareRun`, which `relavium run` calls) builds the engine's ports.
    file: 'run-core/prepare-run.ts',
    what: '`relavium run` — the workflow engine, wired by the shared run core',
    needle: /effectJournal:\s*\(correlation/,
    resumeNeedle: /effectResume:\s*createEffectResumePort\(/,
  },
  {
    // The shared resume core (`resumeRun`, which `relavium gate` calls) builds the engine's ports.
    file: 'run-core/resume-run.ts',
    what: '`relavium gate` — the FAR side of a human gate, where a tool-using node does its work; wired by the shared resume core',
    needle: /effectJournal:\s*\(correlation/,
    resumeNeedle: /effectResume:\s*createEffectResumePort\(/,
  },
  {
    file: 'commands/agent-run.ts',
    what: '`relavium agent run` — the one-shot',
    needle: /attachEffectJournal\(\(correlation/,
  },
  {
    file: 'commands/chat.ts',
    what: '`relavium chat` / `chat-resume` / the `/clear` re-drive',
    needle: /attachEffectJournal\(\(correlation/,
    discloseNeedle: /reconcileResumedSessionEffects\(/,
  },
  {
    file: 'home/drive-home.tsx',
    what: 'the bare-`relavium` Home',
    needle: /attachEffectJournal\(\(correlation/,
    discloseNeedle: /reconcileResumedSessionEffects\(/,
  },
];

describe('the effect journal is wired on every production surface (ADR-0080)', () => {
  for (const surface of SURFACES) {
    it(`${surface.file} — ${surface.what}`, () => {
      const source = readFileSync(join(SRC, surface.file), 'utf8');
      expect(source).toMatch(surface.needle);
      // …and against the real store, not a stand-in: a surface that wired a no-op would satisfy the regex
      // above while journaling nothing.
      expect(source).toContain('createEffectJournalStore(');
      // …and the READ half wherever the surface can resume. A surface that records effects and cannot read
      // them back has the write half of the guarantee and none of the enforcement — which is the state the
      // whole repo was in until the gate landed.
      if (surface.resumeNeedle !== undefined) {
        expect(source).toMatch(surface.resumeNeedle);
      }
      // …and §8's disclosure wherever the surface can resume a SESSION. A review found the Home resuming a
      // persisted session and saying nothing, while `chat-resume` — the same rows, the same user — did.
      if (surface.discloseNeedle !== undefined) {
        expect(source).toMatch(surface.discloseNeedle);
      }
    });
  }

  it('names every surface that builds a session or an engine — a new one cannot be added silently', () => {
    // The list above is only a lock if it is complete. This is the completeness half: any file that
    // constructs a session or an engine is a dispatch surface and must appear above.
    const builders = SURFACES.map((s) => s.file);
    // `session-host.ts` and `build-engine.ts` are the CONSTRUCTORS, not surfaces — they forward what a
    // surface supplies, which is why they are excluded rather than missing.
    expect(builders).toEqual([
      'run-core/prepare-run.ts',
      'run-core/resume-run.ts',
      'commands/agent-run.ts',
      'commands/chat.ts',
      'home/drive-home.tsx',
    ]);
  });
});

/**
 * The per-attempt deadline is wired on every surface that builds a chain
 * ([ADR-0082](../../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md) §6).
 *
 * Same shape and same reason as the journal lock above: the deadline is **both or neither**, so a surface
 * that forgets it does not get a weaker deadline — it gets none, silently, and an unbounded wait on a
 * provider that ignores its abort signal is the exact hang the item exists to remove. Every surface's own
 * tests inject a session or engine double, so the real construction path is never reached by them.
 */
describe('the per-attempt deadline is wired on every chain-building surface (ADR-0082)', () => {
  const CHAIN_HOSTS: readonly {
    file: string;
    what: string;
    /** Every needle must match — the port is both-or-neither, so half a check is no check. */
    needles: readonly RegExp[];
  }[] = [
    {
      file: 'authoring/portable-procedure.test-support.ts',
      what: 'portable local examples have only a sandbox executor and no agent runner',
      needles: [
        /new WorkflowEngine\(\{\s*host: createInMemoryHost\(\),\s*executor: createStandardNodeExecutor\(\{ sandbox: await createExpressionSandbox\(\) \}\),\s*\}\)/,
        /expect\(events\.some\(\(event\) => event\.type\.startsWith\('agent:'\)\)\)\.toBe\(false\)/,
      ],
    },
    {
      file: 'chat/review-method-trial.test-support.ts',
      what: 'method trials bound each provider attempt as well as the whole job',
      needles: [
        /setTimer:\s*hostDeadlineTimer/,
        /newAbortController:\s*createAbortController/,
        /setTimeout\(\(\) => session\.cancel\(\), 30000\)/,
      ],
    },
    {
      file: 'authoring/procedure-rehearsal.ts',
      what: 'reviewed local rehearsal with no provider runner and bounded case and batch times',
      needles: [
        /const review = reviewProcedure\(source, cases\)/,
        /const host = createInMemoryHost\(\{ baseEpochMs: [\d_]+ \}\)/,
        /const local = createStandardNodeExecutor\(\{ sandbox \}\)/,
        /new WorkflowEngine\(\{\s*host,\s*executor:\s*\{\s*async execute\(ctx\)/,
        /return local\.execute\(ctx\)/,
        /Math\.min\(performance\.now\(\) \+ 5000, deadline\)/,
        /const timer = setTimeout\(cancel, 5000\)/,
        /AbortSignal\.timeout\(60000\)/,
      ],
    },
    {
      file: 'engine/official-responses-pilot.test-support.ts',
      what: 'offline Responses qualification host',
      needles: [/setTimer:\s*hostDeadlineTimer/, /newAbortController:\s*createAbortController/],
    },
    {
      file: 'engine/build-engine.ts',
      what: 'the workflow engine — `relavium run` and `relavium gate`',
      // BOTH halves. `AgentRunnerDeps.newAbortController` is OPTIONAL, so deleting it here typechecks,
      // lints, and leaves the whole CLI suite green — while `#openDeadline` returns `undefined` and both
      // commands go back to fully unbounded. A review measured exactly that.
      needles: [/setTimer:\s*hostDeadlineTimer/, /newAbortController:\s*hostAbortController/],
    },
    {
      file: 'chat/session-host.ts',
      what: 'every session surface — `chat`, `chat-resume`, `agent run`, the Home',
      // `SessionDeps.newAbortController` is REQUIRED, so tsc catches its absence here; the timer is the
      // half that can go missing silently. A test may inject its own timer (`deadlineTimer`, the MVP-A7 seam
      // that observes the chat's scaled deadline); production must still fall back to the host timer.
      needles: [/setTimer:\s*(?:opts\.deadlineTimer\s*\?\?\s*)?hostDeadlineTimer\b/],
    },
    {
      file: 'home/sample-workflow.ts',
      what: 'the embedded sample admits only the fixed local input, transform and output steps',
      needles: [
        /source !== HELLO_WORKFLOW_YAML/,
        /host: createInMemoryHost\(\)/,
        /executor:\s*createDispatchingNodeExecutor\(\{\s*input:\s*createInputNodeExecutor\(\),\s*transform:\s*createTransformNodeExecutor\(\{ sandbox \}\),\s*output:\s*createOutputNodeExecutor\(\),\s*\}\)/,
      ],
    },
    {
      file: 'history/reconcile.ts',
      what: 'the reconcile-only engine — the Home-open liveness pass (2.6.G); it runs no node, so no chain',
      // Not a deadline: the PROOF that no chain exists. The engine is built with an executor that rejects
      // every node, so no agent runner and no provider attempt can start. Swapping in a real executor would
      // make this a chain host that owes the deadline, and these needles stop matching.
      needles: [/executor:\s*RECONCILE_ONLY_EXECUTOR/, /execute:\s*\(\)\s*=>\s*Promise\.reject\(/],
    },
  ];

  for (const host of CHAIN_HOSTS) {
    it(`${host.file} — ${host.what}`, () => {
      const source = readFileSync(join(SRC, host.file), 'utf8');
      for (const needle of host.needles) expect(source).toMatch(needle);
    });
  }

  it('names every surface that builds a chain — DERIVED, not restated', () => {
    // The earlier version compared a hardcoded array to itself, so a third chain-building surface would
    // have left it green while the test's own name promised otherwise. This reads the tree: every file
    // that constructs an `AgentSession` or a `WorkflowEngine` is a chain-building surface and must be
    // listed above. (`FallbackChain` itself is constructed only in `packages/core`.)
    const found = filesMatching(SRC, /new (?:AgentSession|WorkflowEngine)\(/);
    expect([...found].sort()).toEqual([...CHAIN_HOSTS.map((h) => h.file)].sort());
  });
});

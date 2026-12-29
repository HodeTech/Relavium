# What the root agent and each specialist need to know

```mermaid
flowchart TD
    O["Operator goal and allowed recipients"] --> R["Root session"]
    I["Eligible instructions, scoped rules and skills"] --> R
    R --> J["Propose a task, acceptance checks and dependencies"]
    J --> H["Host checks source, role, model, scope and budget"]
    I -. "Separately reviewed selection" .-> H
    H -->|fits| C["Worker with its own brief and tool offer"]
    H -->|required input unavailable| B["Hold this assignment and explain why"]
    C --> W["Private task record"]
    C --> T["Admitted tool action"]
    T --> E["Current observation and receipt"]
    E --> W
    W --> P["Proposed finding or question"]
    P --> V["Validate evidence and permitted readers"]
    V --> F["Owner's result and open questions"]
    F --> R
    V -. "Approved cooperation only" .-> S["Named dependent task"]
```

> Design proposal · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

Give every agent enough context to **start correctly, recognize a missing
fact, recover from interruption and finish with an inspectable result**.
A worker should know its objective, applicable project instructions, the
method it is expected to follow, tools actually available, evidence required,
people or roles it may contact and when to stop. The default should remain
a short assignment. A trivial read needs no extra planning round.

## What exists and what is missing

The conventional project filename is **`AGENTS.md`**. An operator can
configure an additional name such as `AGENT.md` through the existing
[instruction file mechanism](../../reference/cli/instruction-files.md).
There is no need for another discovery convention. An authored
[agent definition](../../reference/contracts/agent-yaml-spec.md) describes
an agent. A [skill](../../reference/cli/skills.md) describes a procedure.
An instruction file describes how to work in a particular project.
They have different authors, scopes and lifetimes.

| Surface | Current behavior | Proposed next step |
|---|---|---|
| Eligible interactive root | Project and operator instructions, approved rules, a bounded skill catalog, on-demand activation and eligible [Notes](../../reference/cli/notes.md) | Add a compact task record for ongoing work and an inspectable preview of exactly what would be given to each role |
| Catalog child | Authored definition and clamped tools, an explicit task, optional context and file references | Allow a reviewed selection of applicable project guidance and a role-specific procedure under a new decision |
| Ephemeral specialist | Fixed host preamble, role and task as labelled data, filtered tool offer | Select from the same eligible sources. A generated role cannot install a skill or acquire new authority |
| Nested worker | Own assignment with depth, launch and return constraints | Independently resolve its needs. No transitive delegation of an earlier approval or private scratchpad |
| Adaptive project | [Live project memory](../../../apps/cli/src/chat/adaptive-memory.ts) tracks results, eligible contexts and a possible fixed plan | Reuse current evidence checks for updates, keeping the project's own profile limits |
| Authored or generated workflow node | Explicit authored inputs and its own tool and execution rules. No ambient chat guidance | Keep the graph reproducible. A procedure required at execution must be explicitly representable, versioned and admitted, or remain live work |

Today the [child factory](../../../apps/cli/src/delegation/session.ts)
explicitly disables instruction loading. Neither a root's active skills,
Notes nor its transcript travel automatically. The
[existing delegation plan](../../roadmap/phases/mvp-12/delegation.md#3c--make-the-actual-grant-legible)
preserves that separation. See [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md), [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md), [ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) and [ADR-0205](../../decisions/0205-relavium-ships-a-product-owned-built-in-skill-library.md).
An ordinary authorized read of project text does not make it an activated
instruction or skill. The [new experiment](team-trial-2026-12-29.md) confirms an
excluded skill tool even when the test parent offers it.

[2.6.N](../../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage)
plans owner-isolated scratch storage and a host artifact port. That answers
where temporary material might live. The operating rules below address what
a worker should write, which facts can travel and what can be trusted later.
The first experiment can use live memory. Child access to guidance, a new
model-visible task record and durable recovery each need explicit design
decisions before shipping.

## Assemble an assignment

**Start from the requested outcome.** Resolve original intent, required
independence, project and input versions, stopping condition, time and cost.
Separate hard requirements from optional advice. A model cannot label a
paragraph mandatory and thereby widen access. A host-enforced rule such as
read-only operation is effective even if a model ignores all instructions.

1. **Identify applicable sources.** Use the existing verified inventory and
   [selection order](../../reference/cli/instruction-files.md). Restrict the
   view to the target subtree, role and current recipient. Review project
   scope once per stable source where policy allows. Keep personal, global,
   local-only and unrelated guidance out of child views by default. The
   parent receiving a file is insufficient authorization to redistribute it.
2. **Select the procedure.** Start with an explicit operator choice or a
   named requirement of an eligible definition. Otherwise compare the task
   and available catalog descriptions with the acceptance checks and tools.
   Pick the smallest relevant procedure. Show the reason. When the two most
   plausible methods have different effects, recipients or success rules,
   expose the choice. Do not activate an entire catalog as a precaution.
3. **Prepare once, project separately.** Use immutable, reviewed sources and
   private cache entries scoped to project, source version, policy and
   recipient. Share parsing work where legitimate. Recheck current access
   on every use. Send each worker only what it may see. Origin, authority
   and freshness travel with any derived excerpt.
4. **Check feasibility before scheduling.** Confirm the method's required
   reads and checks, current grants, available host, model support, context
   window, result space and permitted return route. If a required instruction
   or tool cannot fit, hold that role before its first paid request. Replan
   explicitly when an equivalent method exists. An optional omission can
   be reported without blocking independent work.
5. **Offer a bounded update path.** A worker may request an already eligible
   guide, report missing context, propose a different role or ask a question.
   The host resolves the current assignment and entitlement. A new source,
   audience or authority goes back to the proper owner. Coalesce equivalent
   reviews only when the exact same decision covers every listed use.
6. **Verify use.** Record separately what was eligible, selected, delivered
   intact, acted upon and verified. For a skill requiring a boundary example,
   the evidence is the example and its result. Seeing the name in a request
   supplies no evidence that the check happened.

### Proposed skill access for a child

Begin with **one reviewed, read-only procedure selected before dispatch**.
Use the built-in and file-backed provenance distinctions already present.
The parent can request a relevant procedure, and the host can include an
approved, bounded selection under a new policy. Preserve coherent mandatory
steps together. Do not let a summary silently remove a prerequisite or a
negative condition. A skill that cannot safely be excerpted must fit in full
or be marked unavailable.

A later trial may offer the child a filtered catalog and bounded access to
`use_skill` and `read_skill_file`. This changes the
[delegation floor](../../reference/contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth).
It needs a decision covering recipient consent, tool eligibility, source
confinement, version checks, companion files, simultaneous opens, history
and failure messages. Reuse the existing
[skill session](../../../apps/cli/src/skills/session.ts) and
[tool semantics](../../reference/cli/skills.md#5-the-two-model-tools)
where they apply. A companion must independently qualify. A referenced
script is never executed by opening it.

| Situation | Expected behavior |
|---|---|
| Two roles use the same approved project method | Reuse its checked local snapshot where permitted. Price every outgoing copy independently |
| One reviewer is blind | Exclude earlier verdicts, suggestive notes and peer-selected examples that would compromise the agreed test |
| A nested file is discovered during a read | Stage it via the [touch mechanism](../../../apps/cli/src/skills/touch.ts). Park dependent work and release the turn for review. Re-evaluate affected claims with the newly approved capture |
| Two sources conflict | Apply established precedence for presentation. Keep contradictory requirements visible. Resolve by scope, current facts or one owner decision before relying on either |
| A project skill and a built-in share a name | Follow existing reservation and shadowing rules. Show exact origin. A matching title cannot substitute for a pinned version |
| A skill changes, disappears or loses approval | Stop new dependent uses, mark derived checks for review and keep unrelated tasks current. No automatic switch to a different source |
| A method asks for a command, write, web request or MCP access | Check the actual host and current role. A read-only child reports the missing capability. The authorized owner decides on a separate action |
| Instructions are disabled, context is unavailable or memory is disabled | Preserve that choice. Do not rebuild the excluded material through summaries, a board, skill files or follow-up prompts |

Respect [one capture per turn](../../reference/contracts/agent-session-spec.md#one-capture-per-turn).
A successful touch can stage new context for a later turn. In Auto a nested
source requiring consent is offered after the turn ends. Never wait for that
sheet inside the same turn. Distinguish withdrawal, which blocks new use,
from a file change observed only on revalidation. Test edited files at an
explicit reload. A model switch reuses the loaded bundle.

## What a scratchpad should contain

A scratchpad here is an **explicit, inspectable work record**. It contains
intent, checked facts, pending actions and unresolved questions. Never request
or persist hidden reasoning, private model traces or provider replay data.
Do not create project files for routine scratch work.

| Scope | What belongs there | Who changes it and when it ends |
|---|---|---|
| Root | User goal, current plan revision, constraints, outstanding obligations, decisions, costs, blockers and next safe action | Host owns accepted state. Root can propose changes. Keep while the live assignment is open |
| Worker | Assigned question, selected procedure, attempted checks, references to current observations, failed approaches with conditions, unverified assumptions and next action | One live assignment and attempt. The worker proposes a bounded update. A replacement begins with a new record and only permitted carry-over |
| Shared task view | Approved dependencies, versions, ownership, permitted findings, counterevidence, questions and corrections | Local owner commits revisions. Each reader sees only its admitted projection. Clear on expiry or withdrawal |
| Persistent knowledge | Reusable facts or procedures the operator deliberately retains through the existing Notes, skill or authoring flow | Separate reviewed action. No automatic learning from generated text or private records |

**Separate the structural record from text.** Derive progress from observed
operations. A worker may add a concise unresolved question or candidate
finding at a meaningful checkpoint. It cannot mark a missing read successful.
The host updates facts without asking a model to rewrite a diary after every
tool call. Preserve a bounded current view and reverse references to the
sources. Keep earlier attempts for accounting as required.

```text
Worker 047 · Local limit comparison                       Revision 3
Question       Does the local default match the guide?
Procedure      Compare effective limits · required
Checked        Guide 21 · implementation 12 · same release
Open           Which profile is active?
Next           Read the selected profile if permitted
Blocked claim  Do not classify the difference yet
Share          No finding published · question with owner
```

An operator can inspect authorized details. Siblings cannot browse this
record. If the profile is established, the worker can propose a scoped
finding. A host can validate its source links and release it only along
an approved edge. A subsequent override change invalidates the comparison
and dependent conclusions. The original documentation reading can remain
valid. See the [communication design](collaboration-2026-12-29.md).

### Continuity and memory pressure

On a follow-up, identify the assignment, source versions, permitted reader
and whether the user wants the same agent or a fresh opinion. Restore only
current, eligible facts. Re-read what must be fresh. After compaction check
that mandatory context, the pending question and the completion test still
fit the real request. When context is gone say so. A new agent must not
impersonate the earlier worker.

Budget task records, retained evidence and actual prompt space independently.
For example, a 2 KiB private record for each of 200 assignments occupies up
to 400 KiB before object overhead, indexes and source proof. Sending a 12 KiB
guide to 200 workers costs 2,400 KiB of raw first-request input. A permitted
1 KiB selection each costs 200 KiB. This arithmetic says nothing about actual
tokens, repetitions or billing. Reuse a checked snapshot locally, measure
serialized requests, reserve mandatory evidence and output room, then drop
optional context first. A truncated mandatory procedure is a visible gap.

An initial live trial retires scratch with the owning operation. If queued
proof must remain available, transfer custody before retiring a worker.
A restart ends live authority. Future retained state requires the
[recovery and deletion decisions](phase-inputs-2026-12-29.md#recovery-is-a-product-choice)
and must respect the current history-at-rest posture.

## Test whether context actually helps

Compare identical tasks with a minimal explicit brief, selected project
guidance, a selected skill, both together and a version with the task record.
Use one eligible model, the same starting evidence and a fixed budget.
Measure correct decisions, compliance with applicable instructions, stale
rule use, duplicate reads, missing steps, repeated input, billable tokens,
time to the first verified fact and operator interruptions. Then change the
model while holding context policy fixed.

Use a legitimate root rule, a more specific subtree rule, an unrelated rule
with a distinctive marker and a skill requiring a boundary check. Change
the subtree rule after half the tasks finish. Include a worker with no
memory, a new recipient, a blind challenge, a skipped source, a skill that
exceeds the window, and one worker that opens the skill but skips its test.
Require zero unintended transfers and exact invalidation of affected work.
A gain in activation count alone earns no rollout.

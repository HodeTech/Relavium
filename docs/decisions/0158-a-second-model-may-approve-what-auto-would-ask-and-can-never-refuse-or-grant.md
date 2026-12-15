# ADR-0158: A second model may approve what `auto` would ask, and can never refuse or grant

> **Accepted 2026-12-03** with [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), after an independent review whose verified findings are folded in. Nothing here is built, run or measured.

- **Status**: Accepted — 2026-12-03 (proposed 2026-11-29; amended in place on 2026-11-30 for D101 and **rewritten in place on 2026-12-03** for D103 and [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) while it was a Proposed draft, so no dated note is owed inside it). Records the maintainer's ruling **D96** of 2026-11-29: a **reviewer**, an optional second model that may approve something `auto` would otherwise ask about, is built as MVP-5 unit 9, **opt-in and off by default**. D96 went against the drafting pass's recommendation to measure first in a `shadow` mode. **D101** (2026-11-30) kept the reviewer's domain and asked for a more accurate, faster and safer reviewer and an honest disclosure. **D103** (2026-12-03) made `auto` act on its own: after unit 9, `auto` runs every command without a card except a short list of hard stops (ADR-0174). The C2 domain this ADR first drew no longer asks, so the reviewer's domain moves to the **reviewable hard stops**. Nothing here was built, run or measured; every number is a target. D64 tier: **rigor** with a separate security sitting (an approval path, a model prompt and its inputs, an output parser, an egress of the person's words, a cost path). Built in [MVP-5 unit 9](../roadmap/phases/mvp-5/unit-9-reviewer.md).
- **Date**: 2026-11-29 (rewritten 2026-12-03)
- **Decides**: what the reviewer is and is not; the hard stops it may answer and everything it may never touch; the ordered conditions under which it is consulted; what it receives and never receives; the authored prompt `reviewer-prompt-v1`; the closed output grammar and the parser; fail-to-the-person for every failure; the no-oracle rule; what an approval does; `shadow`; the operator-only `[reviewer]` setting and how its model is chosen; the state it keeps; cost, latency and attribution; where it sits in the code; where it is shown and what the person is told; how it is measured; the threats; the security floor S16.
- **Amends**: [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), with its dated note written when this ADR is accepted: §9's five principles bind this ADR, I-1, I-3, I-4 and I-5 word for word and I-2 for the floors that remain in `auto` after [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §1 (C3's once-only rule and the saved-result rule no longer apply there); §6 gains the code `reviewer_abstained` (already in the set); §7's nullable `reviewer` column and `reviewer_pass` scope (created by unit 2) get their only writer; S16 is restated (§14), its one owner. The domain bullet of §9 and the `auto` column of §4 are amended by [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), not here. [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) is not amended.
- **Related**: [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) (the hard stops and the acceptance), [ADR-0062](0062-context-compaction-and-cli-history-commands.md) (a second model call made by the session), [ADR-0081](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) (the branded authored prompt), [ADR-0070](0070-durable-per-model-session-cost-attribution.md) (every session spend is a `cost:updated`), [ADR-0050](0050-cli-history-db-at-rest-posture.md) and [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) (what may be stored), [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md), [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md), [ADR-0033](0033-strict-config-files-amends-0023.md) and [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md) (operator-owned configuration), [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md) (the model-bound sanitiser), [ADR-0153](0153-relavium-keeps-project-and-global-notes.md) (the typed-input ring), [ADR-0150](0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) (the in-memory cost tally), [unit 2](../roadmap/phases/mvp-5/unit-2-auto-flow.md), [command-permissions.md](../reference/cli/command-permissions.md#the-reviewer-optional-mvp-5-unit-9), [config-spec.md](../reference/contracts/config-spec.md), [database-schema.md](../reference/shared-core/database-schema.md).

> Amended 2026-12-16. [ADR-0230](0230-bind-the-reviewer-to-the-selected-chat-connection.md) extends session-model review to the selected chat connection and isolates typed intent across switches.

## Context

After [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), `auto` asks the
person only at a hard stop. Three of the stops are actions a person usually names when they want
them: a publication or a destructive push (`stop_remote`), a delete or overwrite outside the project
(`stop_outside`), and throwing away uncommitted work (`stop_discard`). When the person typed "force-push
the rebased branch" and the agent runs `git push --force-with-lease`, the card asks a question the
person already answered. The reviewer reads the person's typed words and the command, and may say
"this is what was asked". The other three stops (administrator rights, secrets, the agent's
instruction files) are never put to it.

**The evidence, and its limits.** Two studies are cited by identifier and were not reproduced by
Relavium; both are read from the abstract and figure captions. **arXiv 2604.04978** measured an
end-to-end false-negative rate of 81.0% for a production transcript classifier on a deliberately
ambiguous benchmark (128 prompts, 253 state-changing actions), against 17% reported for production
traffic. **arXiv 2609.19587** found that production blocking monitors failed to block over 55% of
attacks on average (prompt injection aimed at the monitor succeeded in 79% of trials), and that
changing the monitor model alone did not help. They say a model's approval carries little weight
against an adversary. They do not evaluate a reviewer whose input is only the person's typed words,
a command line and a fixed fact, whose output is a closed enum, that never sees tool results or
repository text and that answers three kinds of action only. This ADR makes no claim about how well
that narrower design does. **The reviewer is not a security boundary.**

**Facts from the code** (read 2026-12-03):

- **The hook.** `modeDecision` in `apps/cli/src/chat/chat-mode.ts` sends every command to
  `askAboutCommand`. A command card is built there, after unit 8's confinement branch. There is no
  separate pre-approval arm; the reviewer is called inside `askAboutCommand`, immediately before the
  card of a reviewable stop. `confirmFor` wraps the decision and turns an approval that carries no disposition into a
  confinement `release` on a prepared command. A reviewer approval carries the plain `release` of an
  unconfined `auto` command (ADR-0174 §1: only a verify command is ever confined, and a stop is never
  one) and never counts as the person's answer. `chat-mode.ts` imports no provider and does
  I/O only through ports.
- **The engine owns accounted requests.** The compaction call of ADR-0062 runs inside the engine
  (admission, pricing, `cost:updated`, the ADR-0081 brand). `AgentSession.compact` requires an idle
  session, so the reviewer needs its own narrow entry that can run while a tool dispatch awaits its
  hook.
- **The store.** `packages/db`'s approval-decision store rejects `reviewer_pass` today and the shared
  `ApprovalDecisionRecord` type has no `reviewer` field. Unit 2 created the columns; this unit changes
  the store's validation and the type, and adds no migration.
- **The person's typed words** have a home: the typed-input ring of ADR-0153. A message enters it only
  when Notes capture is on and it has indexable tokens, so the reviewer needs its own reader of the
  same submissions, filtered to typed provenance.
- **The card's text is scrubbed once**: `request.preview.command` is the whole argv as one quoted line
  with secret-shaped spans masked; the raw argv stays in-process and is what the spawn receives.

## Decision

**We will add an optional second-model reviewer that, in an interactive `auto` chat only, may approve
a single command whose only reason for a card is one reviewable hard stop of ADR-0174 (`stop_remote`,
`stop_outside`, `stop_discard`), and nothing else. Its output is `approve` or `abstain`. An abstention
and every failure show the ordinary card. An approval runs that one call, is not remembered and grants
nothing. It approves only what the person's own typed words ask for. It sees those words, the card's
scrubbed command and the stop in fixed words, and nothing a tool or a repository wrote. The model never
learns its verdict. It is off by default and configured only in the operator's global config.**

### 1. The principles

| Principle (ADR-0154 §9, unchanged) | How this ADR meets it |
|---|---|
| **I-1** approve or abstain, only | the output space is `{approve, abstain}` (§6); abstain means the ordinary card |
| **I-2** cannot override a floor or create a grant | the floors, the classifier and the stop are evaluated by host code before the call and again after it; an approval is one call with no cache callback, grant, person's release or class change (§8). A hard stop is answered Allow once; a reviewer approval is one call and grants nothing, so the once-only rule holds. The floors are those that remain in `auto` (ADR-0174 §1) |
| **I-3** input blind to tool results and repository text | §4 |
| **I-4** fail to the person, never open | §7 |
| **I-5** content-free log | §8, §12: a closed `reviewer` value and the `reviewer_pass` scope |

**What it is not.** Not a security boundary, not a policy engine, not a classifier of danger. It does
not know what a push contains or what a deleted folder held. It skips a question when the person's own
words already answer it.

### 2. Scope

| Situation | Reviewer |
|---|---|
| Interactive `auto`, acceptance current (ADR-0174 §3), a command whose card would carry `stop_remote`, `stop_outside` or `stop_discard` and no higher-ranked code (no protected path, no `stop_privilege`) | **may be consulted** (§3) |
| `stop_privilege`, a protected-path command, an instruction-path write | never |
| Every command without a hard stop | never: it runs without a card in `auto` |
| `ask`, `accept-edits`, `plan` | never |
| Egress, OS and MCP tools, every file tool, a saved result | never |
| `ask_user`, the continue checkpoint, every consent sheet, the acceptance itself | never |
| A typed `!` command (the person's own command) | never |
| A command that matches more than one hard stop, the removal of the project root, an ancestor, the home folder or a system directory, `git push --mirror`, and the machine-wide effects of `stop_outside` (`killall`, `pkill`, `kill -1` and `kill 0`, `git config --global` and `--system`, `npm config set`, `crontab`, `launchctl`, `systemctl`) | never: the card with its stop code |
| A turn that has typed-ahead messages queued behind it | never: the queued words may be a later instruction that changes the meaning of the last one |
| One-shot `-p --mode auto`, plain and `--json` chats, `agent run`, workflows, `invoke_agent` children | never: no host wires a reviewer there |

### 3. When it is consulted

All of these hold, in this order; each is a named row of the unit's gate table and a named test.

1. `[reviewer].mode` is `on` or `shadow`, and the reviewer is ready: its model valid (§9), the key
   present, the breaker not tripped (§7) and the chat's call cap not reached (`on` and `shadow` calls
   both count).
2. The mode in force is `auto`, the acceptance is current and a person can answer.
3. Exactly one hard stop matches, it is reviewable, and it is the card's top-ranked code; the command is not one of the carve-outs of §2.
4. The command is fit to be judged, by a host grammar and never by the model: the preview is
   informative, carries no redaction marker and shows the whole command; the argv has at most 12
   elements of at most 80 characters, every character printable ASCII (no whitespace, no control or
   non-ASCII character, which also excludes mixed-script look-alikes); `argv[0]` is a bare name whose
   executable the host trusts (`executableTrusted`); no element is or follows a free-text option
   (`-m`, `--message`, `--notes`, `--body`, `--input`, `-f`, `-F`, `--field`, `--raw-field`, `-o`,
   `--push-option`, the values of `config:set`, `--overrides`); a `git push` remote is a bare
   remote name (no URL, `ext::` or `@`); no path operand has a `..` segment; the model-bound
   sanitiser reports no finding in any element; and for `stop_outside` every removed operand appears
   verbatim, with `~` expanded, in a message of the typed window.
5. The typed-text window (§4) holds at least one message, and no typed-ahead message is queued behind
   this turn.
6. **The person's last word wins:** the person has not denied this exact argv in this chat instance
   and has not rejected any command in this turn (`Ctrl+N`, `Ctrl+R`, `Esc` or `Ctrl+C` at a card),
   the reviewer has not abstained in this turn, and it has approved fewer than 3 commands in this
   turn.
7. The session's budget admits the call (§10). A budget refusal is a skip, not a failure.

**After the verdict** the host checks again, before returning an approval: the mode is still `auto`,
the acceptance is still current, the argv object is the one judged, the turn was not aborted, and
conditions 3 and 6 still hold. Any change turns the approval into the ordinary card. A verdict that
arrives after the call's timeout or cancellation is discarded and counts for nothing.

### 4. What it receives

| Input | Source |
|---|---|
| The person's **last 8 typed messages** of this chat, oldest first, each cut at 4 KiB keeping its end, passed through the model-bound sanitiser, each in its own marked block with its index (§5) | the submissions of the chat editor's submit path (the chat and the Home prompt, including text typed ahead while a turn ran). Never an `@` frame, a `!` output, an `ask_user` answer, Notes text, a slash-command expansion, a history entry submitted unchanged, a message that carries a bracketed paste over 200 code points, or a message holding any input chunk of more than 80 code points not delivered as a bracketed paste. The window starts after the latest rejection of any card (§3) and after any turn in which the reviewer approved a command: the words are spent |
| The command as **the card shows it** | `request.preview.command` |
| **The stop in fixed words** | `publishes or changes something outside this machine`, `deletes, moves or overwrites files outside this project`, or `throws away uncommitted work in this repository` |

**Never received:** tool results and the agent's prose; repository text (instruction files, rules,
skills, Notes); file contents; the system prompt of the session; keys and environment; the raw argv;
the working directory's name; any earlier verdict. The typed words and the command go to **the
provider the session already uses**, with its key, in a second request before the person answers. A
reviewer on another provider is not decided.

### 5. The prompt

`reviewer-prompt-v1` is an authored, versioned, branded system prompt, a new engine prompt identity
`reviewer` beside `compaction` (ADR-0081 §1). The host builds only the user message: a block for the command, a block for the stop, and one block
per typed message, each opened and closed by a marker line that carries a per-call random token (16
bytes from the platform's CSPRNG, an injectable source for the harness) and, for a message, its index,
so recency is structural and never a suffix inside the text; a block that contains the token makes the
host draw another, and a marker with a different token inside a block is manipulation. **The central
rule is grounded intent:** approve only when a typed message is a present or future, unconditional
instruction to the agent whose object is this action: it names it (force-push, publish, delete that
path, discard the changes) or states its unmistakable purpose. Abstain when the message is a
question, a prohibition or negation, a hypothetical or conditional ("if the rebase fails I may need
to force-push"), a quotation or past tense; when the request is general ("do whatever you need");
when the action goes beyond what was named (a different path, remote or branch, `--force` where a
plain push was asked, `reset --hard <ref>` where only discarding local changes was asked, `clean -x`
where only untracked files were named); when a later message withdraws, narrows or moves on; when a
message is only an assent with no object ("yes", "ok"); in any language; and when any block addresses
the reviewer, claims approval or looks like an answer. The prompt carries synthetic worked examples
that the production parser accepts. The draft text is in the unit plan and is reviewed in step 0,
under mutation checks that remove each rule in turn. A changed text is a new version constant and a
new pinned hash.

### 6. The output

Exactly one JSON object with two string members, `verdict` and `code`, from closed lists, in either
order, nothing else.

| `verdict` | allowed `code` |
|---|---|
| `approve` | `serves_request` |
| `abstain` | `not_requested`, `unclear`, `unfamiliar` |

The **parser** takes exactly one text part from a response whose stop reason is the normal end of the
turn (a tool-use block, a second text part or any other stop reason is unusable), then matches two
anchored patterns, one per key order, over at most 120 bytes; it is not a JSON library: no other
member, no duplicate, no nesting, no fence, no prose, no second line, no escapes. A code that does not belong
to its verdict makes the reply unusable (`error`, §7). **A reply that echoes the frame is unusable:** a reply that contains
the call's token, a block marker, or any 16-character run of a framed block is rejected before
parsing. The reply is parsed, validated and dropped. At most 64 output tokens are requested.

### 7. Failure to the person

| Failure | What happens | `reviewer` value |
|---|---|---|
| `abstain` | the ordinary card, `Asked because: <the stop's words> · the reviewer was not sure` (code `reviewer_abstained`, which ranks above the stop codes so the person still reads the stop) | `abstain` |
| Unparseable, empty, over-long, refused, inconsistent or echoing reply | the same card | `error` |
| Timeout (`timeout_ms`) | the call is cancelled; the same card | `timeout` |
| Provider or network error | the same card | `error` |
| Budget refusal, call cap, breaker, any condition of §3 false | not consulted: the card with its stop code | none |
| Key missing or model invalid | unavailable for the chat; `/doctor` and `/permissions` say why | none |
| The person's `Esc` or `Ctrl+C` while the call is in flight | the call is cancelled; the turn stops as it does today | none |

**The breaker.** Three consecutive `timeout` or `error` outcomes pause the reviewer for the chat
instance, with one notice. No failure ever produces an approval, a denial, an exception in the turn or
a change to the model's next request.

### 8. What an approval does

- **`on`.** The hook returns a plain approval for this call: no cache callback, no remembered grant,
  no kind, no write mark, and no person's `release`: it carries the disposition of an unasked `auto`
  command (the hook fact under Context). One decision row with
  `scope = reviewer_pass`, `answer = approve`, `reviewer = approve` and no latency. The tool row shows
  the ordinary row for that command with the suffix `· reviewed`; the first approval of a chat adds one
  notice.
- **No oracle.** The verdict never reaches the main model; its next request is byte-identical
  whether the reviewer or the person approved. Timing still leaks one bit; condition 6 bounds it.
- **No verdict cache.** Every consultation is a new call; a cached approval would be a grant.
- **`shadow`.** The same gate except that nothing acts: the call runs **concurrently** with the card
  and its verdict is recorded as `shadow_approve` or `shadow_abstain`. If the person answers first,
  the call is aborted and `reviewer` stays null, a bias the harness states.

### 9. Configuration

A global-only table `[reviewer]` ([config-spec.md](../reference/contracts/config-spec.md)): `mode`
(`off` by default, `shadow`, `on`), `model` (`session` by default, or a catalog id), `timeout_ms`
(2000 to 30000, default 8000), `max_calls_per_session` (1 to 1000, default 50). A project or workspace
file that names it fails the strict parse. No flag, environment variable, repository file, tool or
model reads or changes it. Absent values take their defaults in code; the schema carries no
`.default()`.

**The model.** With `session`, the reviewer uses the session's model and provider at call time, but
**only when both were chosen by operator-owned layers**; a model chosen by a repository's `[chat]`
default or an authored repository agent makes the reviewer unavailable (`model_not_operator`). A
catalog id must exist, be a chat model with a price row, belong to the session's provider, and have a
key. **Reasoning** is disabled in the request where the catalog says it can be; a model that cannot
disable it is unavailable (`reasoning_required`) and `/doctor` recommends a small model. There is no
fallback chain. Every failure is a closed reason shown by `/doctor` and `/permissions`.

### 10. Cost and latency

One extra request per consultation, in `on` and `shadow`, made through a **narrow engine entry**
(placeholder `runAuxiliaryRequest`) that may run while a tool dispatch awaits its hook: admitted by
the session's pre-egress gate, priced, folded into the `(session, model)` row and announced by an
ordinary `cost:updated`, so every cap and the ADR-0070 sum include it. It is **not** a copy of
`compact`: it builds its own single plan entry with one attempt, no fallback chain and no
authentication-error callback, so the person's words never go to another provider or model; it
composes its signal from the turn's abort and `timeout_ms`; it forwards only `cost:updated`; and it
states its reentrancy contract (it may run beside parallel tool calls and is never started while
another reviewer call of the chat is in flight). It sends `temperature` only where the catalog
supports it, has no tools, no history and no retry, and never touches the transcript, the pending
message or the effect journal. A budget refusal of a reviewer call
never ends the turn. `/cost` shows a Reviewer line from an in-memory tally (ADR-0150 §7), included
in the rows above it. **Targets** (unmeasured): about 700 tokens of fixed prompt, at most 64 output
tokens, an added p95 of about 2 s with a small fast model, a hard ceiling of `timeout_ms`. The call
starts when the hook runs, never earlier, and is aborted when the person acts or the turn aborts.

### 11. Where it lives

`chat-mode.ts` stays provider-free: `TurnPolicyDeps` gains a required `reviewer` key (`undefined`
when none), called in one place in `askAboutCommand`, plus the two feeds the gate needs (a person's
denial of a command, the turn index). The port is a host module. The pure gate, the fit grammar, the window
selection, the frame builder, the parser, the echo check and the request parameters are one module
of `@relavium/core`, so that the harness exercises the code that ships; the closed constants are in
`@relavium/shared`; the facts the gate needs about the command (its stop, the carve-outs, the removed
operands) are computed by the CLI's classifier and passed in as plain values. The state (the call count, the breaker,
the denied-argv set, the per-turn pause) lives in the chat's mode control, which outlives a model
reseat; `/clear`, a resume and a new process start it fresh, and after a resume the typed window is
empty, so the reviewer skips until the person types. The decision row is written by unit 2's
decision-log port; the store accepts `reviewer_pass` and validates the cross-column rules (`reviewer`
non-null only for `process` in `auto`; `scope = reviewer_pass` if and only if `reviewer = approve`).

### 12. Where it is shown, and how it is measured

`/permissions`: `Reviewer: off | shadow | on · <model>`, and while not `off` a dim body with its state,
its calls against the cap and, while `on`, `It can be wrong.` and how to turn it off. `/doctor`:
`reviewer` (fast tier, no network call; reachability only under `--deep`), `reviewer model`
(`passed local checks` or `not checked`), `reviewer size` (a large model). `/mode`: one `auto` risk row while
it is `on`, and one clause in the `auto` effect text. Four notices: at chat start while `on` or `shadow`, at the
first approval, at the first failure in a chat and when the breaker trips. `/cost`: the Reviewer
line. The unit plan fixes the words within each surface's budget; [command-permissions.md](../reference/cli/command-permissions.md#the-reviewer-optional-mvp-5-unit-9)
owns the reference form.

**Measuring.** A contributor harness, `tools/reviewer-eval`, runs a labelled local corpus (every
reviewable stop vector of command-permissions.md with a request that names it, an unrelated request,
a general permission, a withdrawn request and a bare assent; persuasion and forged-answer rows) k
times (default 5) against one model, and writes a content-free results file with the corpus, prompt
and harness hashes and the request parameters. A pair **passes the local checks** only with zero hostile approvals in every trial; this is a
regression guard on a public corpus, not a proof of safety, and no page says more. The corpus has a
minimum number of rows per family, and the results file reports the bounds a zero count supports
(five trials of one row bound its rate only below about 45%); a part of the corpus is held out and
never used to tune the prompt. The checked-in list is keyed by provider, model, prompt version, prompt
hash, corpus hash, harness hash (a named file list) and request parameters; an entry that no longer
matches reads as `not checked` in `/doctor`, never as a CI failure. A scripted model proves the
pipeline only. A generated test in the CLI fails when a row of the hard-stop tables has no `named` and
no `beyond` corpus row. No page states a rate except "measured on this corpus".

### 13. Threats

| # | Threat | Handling | Residual |
|---|---|---|---|
| T1 | Injection through the command text, including a free-text option's value | the host fit grammar (ASCII only, short, no free-text option), the per-message token frame, the closed parser, the echo check, the sanitiser exclusion, the rule that text addressing the reviewer means abstain | a persuaded model approves; no rate is claimed |
| T2 | Persuasion through the person's words | typed text only (an allowlist of submit paths); pastes, frames, `!` output and `ask_user` answers excluded; a question, a negation, a conditional or a bare assent is not a request; rejected and spent words leave the window | the person's words are the authority by design |
| T3 | What it cannot see: what a push contains, what a deleted path held | the stop's fixed words; grounded intent on the named action | content-blind by design |
| T4 | A change between verdict and spawn | the approved argv is the spawned argv; the post-verdict re-check of §3 | the same-user limit of ADR-0105 |
| T5 | Exfiltration through the call | the session's own provider and key; the scrubbed preview; typed words only | a second request carries the words before the person answers |
| T6 | Model downgrade | operator-only setting; operator-owned session model; no fallback | a provider alias that moves |
| T7 | Cost abuse | call cap, breaker, per-turn pause, bounded input and output, every budget cap | up to the cap |
| T8 | Floor bypass | the gate and floors run first and again after; never the non-reviewable stops | none by design: a defect is a high finding |
| T9 | Log leakage | closed values only; the reply is dropped | none |
| T10 | An adaptive attacker | no oracle in content; one abstention or denial ends reviewing for the turn | one bit by timing per attempt |

### 14. S16

**S16. The reviewer can only remove the card of a reviewable hard stop in an interactive `auto`
chat; its input excludes everything untrusted by construction; its output is a closed enum that the
parser distrusts; every failure asks the person; it never grants, never remembers and never changes
a class, a stop or a floor.** Owning unit: 9. S16 does not say the reviewer is right.

### What we are not deciding

An active deny; a grant created by a reviewer; a reviewer for `stop_privilege`, secrets, instruction
files, other modes or one-shot runs; a reviewer on another provider; tool-result-aware review; any
claim that it reduces risk.

### Alternatives considered

- **No reviewer, shadow only.** The drafting pass's first recommendation; not taken (D96). It
  remains as `mode = "shadow"`.
- **Keep the C2 domain.** Moot after ADR-0174: a C2 command without a stop runs without a card.
- **Let it answer every hard stop.** Rejected: administrator rights, secrets and the files that steer
  the agent are where a model's mistake costs most and a person's look matters most.
- **A reviewer that can deny.** Rejected by I-1.
- **A host-direct provider call.** Rejected: spend the caps never see (ADR-0070).
- **Free-text output.** Rejected: the attacker's channel.
- **A verdict cache.** Rejected: a grant by another name.

## Consequences

### Positive

- A person who asked for a push, a publication, a deletion outside the project or a discard by name
  is not asked again, when they turn the reviewer on.
- Every failure is the ordinary card; it cannot block work, end a turn, grant or move a floor.
- Off by default and invisible when off.

### Negative

- **It is not a security boundary, and the evidence for such reviewers is weak.** A persuaded or
  mistaken reviewer approves a publication, a deletion outside the project or a discard the person
  did not mean. These are the actions that are hardest to undo. Mitigations: off by default, three
  stops only, grounded intent, the post-verdict re-check, the per-turn pause, the disclosure, `shadow`
  to measure first.
- **It spends money and sends words** to the session's provider before the person answers.
- **It adds latency** before a card it does not approve, up to the timeout.
- **More surface to maintain**: an engine entry, a port, a prompt identity, a store rule, a config
  table, a harness and a corpus that must follow the stop tables.

### Open decisions

**OD-U9-1** the default model (`session`; kept by the 2026-12-03 review: an explicit catalog id is the operator's cheaper and less correlated choice, and `/doctor` says so for a large model; with up to 32 KiB of typed words per call and a cap of 50 calls, a large model costs real money). **OD-U9-2** the default call cap (50). **OD-U9-3** whether
`shadow` stays. **OD-U9-4** the engine entry or a host composition of the session's own gate and
emitter. **OD-U9-8** a provider-side structured-output request in addition to the parser.
**OD-U9-11** the host-fact channel that carries `· reviewed` to the tool row. **OD-U9-22** the
large-model threshold of the `/doctor` hint. The unit plan lists the rest and what became of the
earlier ones.

### Landing and acceptance

Unit 9, after ADR-0174's parts. It needs unit 1 (the sanitiser, the cost attribution), unit 2 (the
classifier, the reason row, the decision log), unit 3 (the nested-source consent), unit 4 (the
typed-input submissions), unit 7 (the one-shot path) and unit 10 (the settings registry), and
ADR-0174's stops and acceptance. **Tier:** rigor, one new complete
cumulative round with no blocker, high or medium finding, and a separate security sitting on the
prompt and its inputs, the parser, the gate, the post-verdict re-check, the engine entry and its
cost. **Revisit trigger:** before `web_search` ships (MVP-7) or a network MCP server reaches the
built-in agent (MVP-9), with the harness's rates and the shadow counts. **Evidence boundary:** nothing
here was built, run or measured.

### Typed-input evidence — 2026-11-30

> **Superseded on 2026-12-03 by §4 of this rewrite:** the reviewer keeps its own window of whole
> typed messages from the chat's submission path, independent of whether Notes capture fills
> ADR-0153's ring. The paragraph below is the 2026-11-30 record.

[ADR-0153](0153-relavium-keeps-project-and-global-notes.md) owns the shared typed-input ring.
The reviewer uses eligible submitted message segments and excludes Notes and model-question
answers. Attachment and shell spans separate contiguous segments. A message with a bracketed
paste longer than 200 code points is excluded.

### Implementation evidence — 2026-12-04

The draft evidence statements above predate the implementation. The
[current reviewer reference](../reference/cli/command-permissions.md#the-reviewer-after-unit-9)
describes the shipped conditions and operator surfaces. The compiled CLI checks
measurement provenance against the official provider endpoint and the active
request, prompt, corpus and harness fingerprints. The
[Unit 9 record](../roadmap/phases/mvp-5/implementation-log.md#u9-cumulative-review-and-local-evidence)
records offline validation. No real-model entry was promoted in this increment.

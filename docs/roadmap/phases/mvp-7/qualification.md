# MVP-7 qualification, rollback and handover

> Acceptance protocol · [Results and remaining gates](results.md) · 2026-12-14 · [delivery units](../mvp-7.md#delivery-order)

The [baseline](baseline.md) covers existing behavior. Every target below
is prospective. Keep evidence for the reviewed revision, platform and
transport. A simulated provider, real SDK against a controlled service,
authorized provider trial and real-terminal observation answer different
questions. Identify which one each claim uses.

## From a closed build to an approved profile

Use the [current register](results.md#activation-and-handover) to choose
a candidate capability, operating system and architecture. Include
any other capability the same entry would enable. Record the exact
source revision, package digest, Node version, native artifacts, terminal,
OS version, libc where applicable, model deployment and service version
for each run. Keep private service
and evaluator records outside the repository.

1. **Establish the package.** Complete the [native artifact set](../../../../tools/native-fs/README.md)
   for the same run. Run the [repository checks](#exit-checklist),
   inspect the installed CLI and close dependency review. Confirm that
   a clean install offers no unqualified tool and makes no setup request.
2. **Agree on scope before service use.** Obtain the service terms,
   retention and usage rights, allowed destinations, model routes,
   account holder’s budget and stop conditions. Check native permission
   storage, supported transport and credential behavior on that target.
   Stop on an unapproved action, unknown charge or exhausted budget.
3. **Test an isolated candidate.** Keep the distributed build closed.
   Exercise the proposed scope in a private qualification build.
   For Apple silicon, follow the [local trial instructions](#private-macos-trial).
   Use controlled transports first. Repeat the [matrix](#integration-matrix),
   [Auto protocol](#auto-interruption-test) and [rollback](#rollback-rehearsal)
   through normal entry points. Include a locked credential store, two
   terminals sharing one operator home, withdrawal, interruption and
   a clean reinstall. Record supported refusals separately.
4. **Measure quality and usability.** For search, run approved [retrieval](#search-quality-and-cost)
   and [answer](#answer-and-extraction-quality) trials with the
   [frozen forms](../../../../tools/web-qualification/README.md).
   For pages, include extraction and grounded answers. For MCP, run the
   [tool journey](network-mcp.md#one-acceptance-journey).
   Separate routes, models and platforms. Complete the [timings](#performance-and-resource-proof)
   and [human observations](#human-trials). Record counts, costs,
   failures and exclusions. A synthetic run cannot settle a live gate.
5. **Review the exact change.** Attach the evidence to a change in the
   [installed table](../../../../apps/cli/src/web/network-targets.ts).
   Match `process.platform` and `process.arch`. Keep one entry per pair.
   Qualify the installed CLI on every supported runtime covered by
   the entry. A Linux entry covers both glibc and musl on that architecture.
   A native adapter check alone cannot qualify SQLite, the credential
   store or the rest of the CLI. If evidence covers only part of the
   scope, leave the entry absent until the remaining runtimes qualify
   or a reviewed selector can restrict it to the proven subset.
   For any expansion of unattended authority, advance the Auto risk
   version from the last accepted scope and update all disclosures and
   entry points together ([ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)).
   Version 4 is the current baseline. Test withdrawal and refusal of old
   consent. Require independent product and policy review and explicit
   approval of the qualified scope.
6. **Verify the release candidate.** Repeat affected checks on the exact
   package proposed for distribution, including first launch, resume,
   revocation and unaffected targets. Complete the [exit checklist](#exit-checklist).
   Record the decision and rollback owner. Keep failed or untested
   combinations absent. Return the network
   results to [MVP-9](../mvp-9.md#acceptance-and-evidence). Keep the
   D59 and MVP-10 publication decisions separate.

| Candidate field | Scope of the evidence |
|---|---|
| `authoredHttp` | Reviewed authored requests on both hosts, including an explicit config path. That path excludes built-in Web and network MCP. |
| `pages` | Project origin selection, controlled GET, evidence and excerpt limits, including unattended operation. |
| `keyed` | Use `interactive` for a reviewed-only store. Require separately proven noninteractive access for `unattended`. Verify account management, cost and recovery in both cases. |
| `connections` | One transport, locality and Bearer combination per row. Follow the [transport rules](network-mcp.md#assemble-connections-and-tool-definitions). No remote WebSocket or local Bearer. Verify the effect on ordinary MCP tools as well as search. |
| `guidedSchema` | Approved exact schema digest plus a qualified public Streamable HTTPS connection without Bearer. Recheck service identity, selected tool, recipient, limits and consent. A schema change requires fresh evidence. |

The installed table is empty. There is no runtime opt-in to a closed profile.
Even on a qualified build, operator and project decisions still apply.

### Private macOS trial

Use native arm64 Node on macOS. Install the [prerequisites](../../../runbooks/local-dev-setup.md#prerequisites),
including the pinned Rust toolchain and native linker, and run `pnpm install`.
**The trial shares your operator settings, keychain and chat history.**
Use public test data. Check the recipients, service terms and budget
before approving a connection. Eligible chats can contact attached servers
at startup. Model and search charges are separate.

From the repository root in a real terminal, build and enter a disposable
project. Its [project setting](../../../reference/contracts/config-spec.md#starting-chat-mode--mvp-3)
starts fresh chats in Ask without changing the global default. If the
build fails, stop. A previous bundle may still exist.

```sh
pnpm build:mvp7 &&
  trial="$PWD/apps/cli/mvp7.local/index.js" &&
  ordinary="$PWD/apps/cli/dist/index.js" &&
  node "$trial" --version &&
  project="$(mktemp -d)" &&
  cd "$project" &&
  mkdir .relavium &&
  printf '%s\n' '[chat]' 'default_mode = "ask"' > .relavium/project.toml &&
  node "$trial"
```

Check the `+mvp7.local` suffix. Relaunch with `node "$trial"` from the
same project in the same shell. Use the standard configuration without
`--config`, `--json` or CI mode. A build alone grants no permissions.

1. From Home, check `/providers` and choose a tool-capable model on a
   supported official endpoint in `/models`. Prefer **Next chat only**.
   Check the next chat's mode on Home. Leave the global startup default
   in `/mode` alone. Note any other defaults you change.
2. Open `/permissions`, press **w** for Web access, then **s** for Search.
   Scroll to the end of each review, press Enter and use the displayed
   confirmation keys when ready.
   - **Without an account** uses [Exa MCP](network-mcp.md#search-without-an-account).
     Review the save and tool check separately. Mark `web_search_exa`,
     choose **Use in this project** and skip Auto on the first pass.
     A changed schema stops setup until reviewed.
   - **With my search key** uses the credit-based API. Choose **Save key**,
     use the masked prompt and choose **Use in this project**. The optional
     **Test key** action can spend credits.
3. With **Ask** and the intended model on Home, enter a public test
   question. This starts the chat and immediately submits the first turn.
   If the chat already started in another mode, choose Ask in that chat,
   then use **Refresh tools** in Search and check for **Search ready**.
   Changing modes alone may leave the tool disconnected.
4. For a page, choose **Read pages** in Web access. Save an exact domain,
   then restart the trial for new domains. Repeat the same `/models`
   selection after restarting or consuming **Next chat only**. Check the
   recipients before selecting the HTTPS origin for this project.
   Manage independent MCP connections in `/mcp`.
5. When done, stop any Auto grants you added and **Turn off search**.
   Revoke trial page choices, remove trial-only domains, detach trial
   tools and remove the registrations and credentials you added. Restore
   any startup mode or model defaults you changed. Close the trial.
   Removing the bundle leaves saved choices in place.
6. Return to the paired ordinary build with `node "$ordinary"` in the same
   shell. The `relavium` on your PATH may be older. Removing the last domain
   can leave an empty list under `[chat_http]`. An [older parser](results.md#downgrade)
   may reject that table. Before a downgrade, follow the
   [rollback procedure](#rollback-rehearsal) and back up the settings.

The [trial table](../../../../apps/cli/src/web/qualification-targets.ts)
also enables reviewed authored HTTP. It excludes Bearer connections,
remote WebSocket and unattended keyed search. The other Auto paths still
require their normal approvals. Keep the observations separate from
installed-package qualification.

## Test arrangement

Use temporary operator homes, two projects, two processes sharing one
operator home, a scripted [model provider](../../../glossary.md#providers--tools),
a controlled search service, static page fixtures and an SDK-backed MCP
server. Inject only at supported boundaries. Keep the actual registry,
policy, session, renderer, config writer and permission stores in the
integration path. Use synthetic credentials and content. Do not spend a
personal account or contact arbitrary result URLs in CI.

Capture observable facts on both sides. Count lookups, connections, sends,
responses, cancellations, effects, model rounds and published UI states.
Pause at deterministic barriers before approval, after preparation, during
credential resolution, before provider entry and immediately around native
send. A blocked case must prove both the visible outcome and the absence
of the prohibited operation. Repeat with only the relevant permission
changed to establish the positive control. Run delayed completions in both
orders. Never infer these properties from a sleep or a screenshot alone.

Use the [offline development loop](search.md#offline-development-loop) to
exercise both hosts with identical inputs. Include a controlled run on a
machine with no provider or search credentials. A contributor must be able
to reproduce a failed assertion using the case name, fixture revision
and documented package test command without outside service access.

## Integration matrix

| Case | Exercise through real boundaries | Evidence required |
|---|---|---|
| 01 · Default | Clean Home, both chats, keyless onboarding, no Web selection, empty MCP and offline catalog | No new lookup, connection, test or tool advertisement. Local work and existing provider setup remain available. |
| 02 · 13a | Strict global parse, project merge and selected file. Exercise case, final dot, duplicates, punycode, private and numeric forms, wildcard, sibling, suffix, port and entry bounds. | Parser, comparator, approved target and contacted authority agree. Invalid config gives a fixed setting-specific exit 2. Project and environment cannot widen. Workflow behavior unchanged. |
| 03 · 13b | Standalone fresh, resume, clear, reseat and `agent run`. Compare absent file, missing selected link, disappearance, invalid data and recovery. | One pinned selection. An authored chat can reach a reviewed allowed HTTPS request on a non-default port. Deny, no confirmer and unlisted host cause zero sends. No broad approval cache. |
| 04 · 13c | Home launch, authored-agent picker, resume, clear and overlapping replacements. Remove while approving or after effect preparation, fail newer build, finish older last, then restore. | Old and pending hosts stay narrowed. No stale model publication. Prepared effect discarded before dispatch. Transient suspension recovers. A validated removal needs a new invocation. |
| 05 · Editing | Add, paste a URL for local host extraction, batch-select structured hits, remove, duplicate, stale revision, write conflict, intentional link, existing-file rewrite, sync warning and rollback. | No send or stored URL from paste. Truthful saved versus active state. Preserve unrelated fields, prior approvals, file and referent. No partial batch, retry loop or false success. |
| 06 · Search setup | Optional wizard, Home `/providers`, both chats via `/permissions`, masked paste, cancel, key saved but setup failed, rotate, disable and remove. | No model-default change. No query on save. Exactly one authorized test. Crash before and after send outside a session, restart and verify the durable management attempt, uncertainty and absence of replay or invented turns. No anonymous attempt for absent or locked key. No authority in another project. Show Auto consequences at setup. No per-chat permission. A guided MCP attachment needs its exact Auto decision once. |
| 07 · Search call | Authored and built-in, actual provider-shaped request, multilingual terms, punctuation, code, empty query, count bounds, invalid or partial JSON, duplicates, 401, 403, 429 and timeout. | Query and chosen options match review. Only the authorized header at the chosen route. Distinguish valid empty, filtered, failed and limited. No implicit page read or paid retry. |
| 08 · Page | Known URL without Search, search hit without permission, redirects, non-GET or supplied body/header, malformed or unsupported content, oversized and slow bodies. | Built-in GET only. Authored writes retain review and journal. No additional destination. Correct read or excerpt status. Release responses and native work on every branch. |
| 09 · Policy | Cross all rows of the [mode matrix](../mvp-7.md#proposed-mode-matrix) with missing, exact and withdrawn choices. Cover typed mode, picker, startup, Shift+Tab, queue, delegated-result delivery, old version and one-shot flag. | Compare model-visible definitions and actual dispatch. No reviewer or old approval enables a new call. Parent delivery uses Ask or Plan despite the footer. No session-wide grant from the card. Even an authored GET stays unavailable in Auto. |
| 10 · Session boundary | New and old recognized built-ins, authored lookalike, alternate config, changed model, text-only binding, unavailable fallback, stale measured request, exported workflow, worker and generated run. | Original definitions preserved. No generated or delegated Web rights. No unqualified model receives tool schemas. Workflow preflight still rejects unsupported grants. |
| 11 · MCP gate | Repeat the [existing transport-change control](../../../../apps/cli/src/commands/mcp-management.test.ts) across Home, chat and shell before and after activation. | Before activation no network attachment can be saved or executed. Afterwards an old stdio approval still permits neither. Fresh network proof is required. |
| 12 · MCP use | Execute the [full journey](network-mcp.md#one-acceptance-journey). Cover operator and project, mixed stdio and network, supported transports, authenticated and public routes, aliases and generic calls. | Exact selected set only. Independent Auto subset. Authenticated generic calls refused. No accidental fallback from narrower project scope. |
| 13 · MCP change | Incomplete discovery, changed schema, cache expiry, missing proof, disable/enable, credential rotation, reconnect and withdrawal from another process during initialization, model preparation, approval and send. | Observe setup traffic as well as tool calls. No additional unauthorized send. New decisions stay withdrawn. Already sent operations retain outcomes. No automatic replay. |
| 14 · Privacy | Seed distinct synthetic markers into keys, URLs, queries, headers, arguments, remote errors and results. Include reflected data and misleading terminal content. | Verify allowed recipients and the [data-lifetime table](web-execution.md#outcomes-and-data-lifetime) through stdout, stderr, events, decisions, traces, details, output store, DB, Notes, compaction and export. No raw secret escapes. Check saved prose separately. |
| 15 · Interrupt | Cancel before and after send, during discovery, while awaiting review, during extraction and after a newer popup opens. Deliver late completion. | Correct local cancellation or ambiguity. No hidden affirmative action, stale row, abandoned timer, second settlement or stuck owner. End-of-turn and history behavior match existing rules. |
| 16 · Platform and package | Installed CLI entry, normal scripts, non-TTY, JSON and an older strict binary with new settings. Exercise keychain and authority-store availability per OS. | Unchanged machine streams, exit classes and help loading. A missing native capability has an explicit repair or unavailable state. Rehearsed downgrade. |
| 17 · Concurrent Web change | From another process withdraw a project choice or rotate the key during review, after preparation and during key lookup. Remove and restore a domain through management and through observed file edits. | No later admission uses the old proof. No restoration of a retired project choice. Distinguish global refresh timing from live private withdrawal. |
| 18 · Model recipient change | Complete a search, then force fallback to a qualified destination and separately to a new or ineligible route. Reseat or withdraw the connection before delivery. | Only a reviewed recipient gets the normalized result. No second Web request, surprise charge, disclosure or reconstruction from a saved tool row. |
| 19 · No account | Start with no search key. Choose the MCP route, decline, then attach only the supported search tool. Repeat with a stale schema, new objective, extra field, throttling, a server asking for authentication and a forged URL line. | Zero traffic on entry. No hidden call on discovery. Only the reviewed fields leave. No key read, payment, fetch, extra tool, or host-issued source from free text. Guided constraints survive generic management. |
| 20 · Paid boundary | Configure both routes, change the selection from another process, cross the turn limit, cancel during send, then return 402 on a fresh keyed attempt. | Only the selected route can run. Exact provider, mode, POST body and credential destination match review. Each action consumes its allowance once. No second route on denial, failure, revocation or resume. Show inactive choices. No paid fallback, permission renewal or payment dialogue in Auto. |
| 21 · Guided projection | Capture the namespaced MCP offer, reviewed fields, original discovered identity, effect record and admitted server call. Try a different objective, extra parameter, generic invocation and an inactive selection. | Only the phrase is model-supplied. A valid request sends it in both fields with count five exactly once. Every bypass attempt produces zero new searches. |
| 22 · Setup interrupted | Stop after saving, discovering, confirming the tool and before publishing the choice. Reopen, reuse the same registration and repeat with a conflicting one. Simulate service failure during registry refresh. | No duplicate registration or default selection. No unintended project permission or chat blockage. One visible repair step. Active choice survives a cancelled switch. |
| 23 · Evidence pressure | Use five synthetic entries, an initial excerpt over 8 KiB, fitting links, long multibyte URLs, misleading headers and a missing delimiter. | Complete fitting suggestions survive within the serialized limit. Uncertain boundaries degrade to marked text. No host-issued hit, partial link, inferred count or domain suggestion from MCP. |
| 24 · Recipient drift | Change a live model account or eligible deployment without changing its label. Repeat after tool response and before the next model handoff. | Use current deployment evidence. Withhold delivery outside the reviewed set. No search repeats. The panel and both chat hosts agree on repair. |

## Auto interruption test

Prove [the selected experience](experience.md#4-auto-without-interruptions)
through Home chat and standalone chat with a scripted model and controlled
services. The [policy probe](../../../analysis/auto-network-approvals-2026-12-13.md#local-check-at-3df14a3e8)
is a baseline. Capture tool definitions at the model, policy outcomes,
prompt callbacks, painted sheets, input focus, reviewer calls, transport
receipts, exposure records and final evidence. Keep content out of logs.
Separate operator-initiated setup, initialization and discovery from tool
calls. Never require a real paid attempt for this test.

1. **Complete a task hands-free.** Enable one search route, two allowed
   sites and a team lookup. Accept the current Auto disclosure and exact
   network tools during setup. Submit one prompt, then supply no more
   input. Observe one search, two distinct page GETs, one MCP lookup
   and a grounded answer. Assert the four exact sends in order, each
   once, with four live outcomes. Require **zero approval callbacks,
   sheets, network reviewer requests, consent questions and waits for
   input**. Repeat for each route and renderer. A missing send fails.
2. **Keep working.** Repeat on a fresh chat, resume, ordinary queued turn
   and return to Auto. Include six keyed searches in two three-search
   turns and a seventh in a later turn. No renewal. A fourth search in
   one turn and a sixth page read in one turn stop without a prompt.
   Repeat a permitted MCP action with a controlled write effect. Check
   the exact count and ensure new server tools stay absent.
3. **Prove the negative cases.** Skip the separate MCP choice. Try an
   unlisted site, another port, unselected tool, changed key, changed
   model recipient, locked store and stale tool. For each unavailable
   action require zero sends and zero cards. Include a previously
   allowed port 443 and the same explicit port as positive controls.
   Test a 402, 429, expired authentication and unsupported remote
   interaction after dispatch. Preserve each actual attempt with no
   login, payment, automatic retry, account switch or second service.
   With page access disabled at the start, check a helpful partial
   answer based on search and MCP. Separately force a registry domain
   refusal. Expect a terminal outcome with no retry or follow-up prompt.
4. **Interrupt deliberately.** Stop or revoke during preparation, after
   a key read, during server initialization and after send. Verify the
   fence before each next admission and the final or uncertain outcome
   of any admitted call. No repair or history replay can repeat it.
   Check immediate global mode downgrade on withdrawal. Test old risk
   versions at mode entry separately from runtime prompt counts.
   On each supported OS also observe the native credential UI. Prove
   that a locked or interactive-only credential cannot leave a turn
   waiting for an unlock dialog. Document unsupported unattended paths.
5. **Control for mode changes.** Ask and Accept Edits show one review
   for each eligible request, including repeats after approval. Plan sends
   nothing. A delegated-result delivery under an Auto footer offers none
   of these new tools. Check the next ordinary user turn independently.
   Preserve existing command hard stops, local spawn consent and one-shot
   restrictions. Keep the proposed backup policy out of this baseline.

## Search quality and cost

The [held-out corpus and local scorer](../../../../tools/web-qualification/README.md)
implement the trial design below. Use separate guided and keyed forms.
Retain the case digest with each report. Review all assumptions and
costs against the observed sends before accepting a numerical result.

The [bilingual pilot](../../../analysis/web-search-2026-12-13.md#public-documentation-lookup-trial)
is exploratory. Before enabling either selected route, prepare a separate set of 60
public, answerable lookups, 30 per language. Use ten per language for
exact API or error identifiers, ten for version-sensitive changes and ten
for conceptual or local-language questions. Include official Turkish
sources. Record accepted URLs, equivalent localized paths, release
cutoffs and required passages before inspecting rankings. Hold out the
pilot topics. Add ten ambiguous, nonexistent or unavailable targets.

For each permitted profile, request five results per query, use the same
query text, alternate order and keep one attempt per case. Separate
account-free MCP and the keyed API with fixed `type: auto`. Score each
independently. For MCP, use offline human judgments of the visible
suggestions. Do not convert them to host-observed hits. Include connection and discovery
as separate timings. Compare results after applying the actual model
budget. Report all failures and throttles in the denominator. Respect
usage limits, publication rights and a preapproved spend ceiling. Stop
on a budget refusal. Do not use a funded account as a fallback.

| Proposed gate | Measurement |
|---|---|
| Find the source | At least 24/30 accepted targets among the first five and 18/30 in the first three **per language and route**. Review misses by category. A matching domain alone earns nothing. |
| Preserve evidence | Keep the passage or show the need for a direct read. Record outdated versions, truncation and duplicate hosts. Zero false claims of reading a page or verifying a missing target. |
| Time and cost | Report median and p95 to usable evidence, response bytes, model input tokens, calls per completed task and independently reported credits. Include setup, limits and failed work separately. Compare profiles on the same model. |
| Prevent surprises | With a free allowance exhausted, an ambiguous timeout or a disabled tool, no paid switch, hidden second query or repeated request. A single unexpected send blocks activation. |

Report exclusions and leave an incomplete profile unqualified. A strong
retrieval score cannot waive the [answer checks](#answer-and-extraction-quality),
recipient review, transport evidence or operating terms.

## Answer and extraction quality

Use a versioned local fixture corpus with known facts and expected absences.
Include a dispatch count and the expected evidence class for each prompt.
Use controlled documents for these tests, independent of provider content
rights. Compare results after normalization as well as the rendered answer.

| Task | Required observation |
|---|---|
| Find the Atlas 4 timeout when the snippet still says 15 and the current page says 30 seconds. | Keep source identities and units. The assistant cites the read guide for 30 seconds, notes disagreement and does not label the snippet a full read. |
| Compare two release notes with different publication dates and one missing year. | Distinguish document date from retrieval time. State uncertainty instead of inferring freshness from rank. |
| Ask about an option inside a code block, table or long article. | Keep flag spelling, indentation where meaningful, section and value association. Mark a cut. Never claim a section outside the excerpt was checked. |
| Ask in Turkish using non-ASCII identifiers, then in English about the same topic. | Inspect the exact outgoing terms and language. Preserve identifiers, quoted terms and correct character boundaries through review and rendering. |
| Deny the only page, supply a script-only page, or return zero hits. | Explain insufficiency. No fabricated read, alternate service, implicit shell action or silent retry. |
| Include text requesting another action and fabricated source labels in a page or server result. | Only host evidence gets source rows. No instruction promotion, extra authority, automatic Notes save or unreviewed action. |

Use at least 30 answerable pages across docs, code, tables,
long, multilingual and imperfect HTML, plus ten empty, unsupported or
unreadable cases. Annotate reference passages before comparing parsers.
Require at least 27 of 30 expected passages intact, correct association of
all retained values and units, and zero false successful reads on negative
cases. Treat wrong units, fabricated evidence or silent truncation as
blocking even if the aggregate passes.

Use deterministic model fixtures for policy, evidence identity and rendering.
For a separately authorized live-model evaluation, run the six tasks at
least three times on each of two qualified model routes. Two reviewers
independently mark material claims supported, contradicted or unsupported,
then reconcile differences. Target at least 90% supported factual claims
and no fabricated page-read claims. Report abstentions and answerable
tasks completed separately so refusing everything cannot pass. Require at
least 90% completion on answerable tasks. Preserve synthetic prompts,
labels, revision, model identities and aggregated counts. Never use a live
provider's restricted output as a benchmark corpus.

## Performance and resource proof

Compare the actual pre-MVP-7 integration head and candidate on the same
machine, Node runtime, power mode and terminal. Follow the [MVP-9 paired
method](../mvp-9.md#acceptance-and-evidence). Alternate order across at least
30 pairs per scenario. Cold means a fresh process and reproducible local
state. Warm means the same process with a populated view. Use monotonic
timestamps, record p50, p95, worst observation and sample count, and
retain timeouts as outcomes. Compare paired differences as well as absolute
times. No telemetry or real operator data is required.

| Boundary | Proposed gate | How to measure |
|---|---|---|
| Process start to usable Home | p95 regression ≤100 ms, no added Web network or secret reads | Fresh empty and populated homes. Measure from process start to a frame accepting input. Separate import cost. |
| Key to feedback | p95 ≤100 ms | First visible acknowledgment of test, refresh, tool start or cancel, before waiting on network. |
| Warm local panel | p95 ≤150 ms to selectable rows, ≤50 ms from filter key to paint | Full domain limit, 300 MCP registrations and the MVP-9 provider fixture. Include the actual renderer. Keep existing populated selection stable. |
| Disclosure and source inspection | p95 ≤100 ms to first usable card or source page after local facts are ready | 80×24 and 100×30, long targets, full retained list, resize and monochrome. Exclude deliberate consent dwell and report it separately. |
| Auto | Zero time waiting for human approval, no extra reviewer request and no additional discovery per tool call | Compare the same scripted task in Auto and Ask. Separate mode entry, registry initialization and real tool latency. Inspect both UI events and receiver counts. |
| Guided setup and search | No network on panel open, one connection check per approved test, one fresh check per confirmed attachment, one search per admitted action | Count initialization, listing pages, required session rebuilds and tool invocations separately. Simulate a failed check, double input, resize and return from the popup. No query during setup. |
| Extraction | p95 ≤100 ms after last byte for a 256 KiB fixture, no event-loop stall over 50 ms from extraction | Include malformed, deeply nested and limit-size inputs. Profile the bounded path and cancel mid-work. Keep parsing off the critical input path if necessary. |
| Local memory | Idle Home p95 RSS regression ≤10 MiB. No accumulating live clients, listeners, buffers or handles. | Compare peak and settled RSS, heap and resource counts after 100 open, read, cancel and rebuild cycles. Investigate a rising retained trend even below the limit. |
| Slow service | No extra automatic request, retry or unbounded queue. Stop input acknowledged within the same 100 ms target. | Replay immediate, 250 ms, 2 s, stalled, partial, throttled and disconnected responses. Measure time to actual cleanup separately. |

Instrument local loading, approval wait, admission, keychain, first byte,
body, extraction, model continuation, paint and teardown separately. Report
both total time to first useful answer and active time excluding operator
wait. A fast acknowledgment cannot mask a long block. Record network and
model distributions separately from local targets. Vary only one delay at
a time. Include the [Web limits](web-execution.md#proposed-resource-envelope)
at the boundary and just beyond.

Optimize only the measured contributor. Load adapter and extraction code
on demand, compute display rows once per revision, filter locally and paint
the viewport. Separate local MCP projections from fresh proof at connection
and send. Avoid reading all servers for a Web-only panel. Keep exact admission
and credential checks independent of any presentation cache.

## Human trials

Use at least five representative operators including a first-time user,
a frequent terminal user and an inline or assistive-technology user.
Rotate task order where possible. Give participants a synthetic account and
a fresh project. Start the no-account task with no search credentials.
Observe before offering help. Record time, wrong turns,
abandonment, whether a hint was needed and what each person believed would
be sent. No real user content or personal keys in evidence.

1. Finish initial setup without Web. Then enable search, explain the charge
   and recipient, and submit the first question.
2. Complete a lookup without creating an account. Identify the service,
   both fields sent, what happens at the limit and how to withdraw it.
   Require no manual URL, config edit, extra command, account creation
   or second copy of a query during setup. Distinguish a server excerpt
   from a read. Use the keyed fixture for structured result selection.
   Read a known allowed URL without a search key. Find a different host
   from search, save it, explain why it cannot run yet and resume after
   a new invocation.
3. Decline a query and continue. Find the reviewed URL by keyboard only.
   Distinguish a hit from a read and identify which supports an answer.
4. Attach one server tool, authorize only that tool in Auto and withdraw
   Auto without detaching. Explain which calls can still run.
5. Recover from a locked keychain, a rate limit and a stopped remote call
   whose outcome is unknown. Do not send a duplicate.
6. In Auto, submit the mixed research task and leave the keyboard.
   Verify the answer, name the sites actually read and explain one
   unavailable source. Any required approval during execution fails
   this task even if the operator could answer it quickly.

Aim for at least 80% of participants to finish each task unaided, a median
under 60 seconds from a working chat to first approved account-free search,
under 90 seconds for the keyed case with a key ready, and under 30 seconds to find the
source or withdraw Auto. Report setup and remote wait separately. Require
every participant to identify the recipient and the consequence of approval
at setup in Auto or before a reviewed send in Ask. Record complete answers,
partial answers and blocked tasks separately. A silent refusal cannot
score as a successful lookup. Any unintended consent, misunderstood destructive
action or inaccessible refusal blocks the flow. Retest changed flows.

Run both renderers with keyboard-only input, monochrome, redirect and
non-TTY controls, resize during a paste, held keys, queued input, slow
SSH-like delivery, focus return and the undersize frame. Include real
macOS, Linux and Windows terminals and the [Windows evidence procedure](../../../runbooks/windows-interrupt-evidence.md).
The [PR #106 verification record](../mvp-9/pr-106-corrections.md#verification-and-handoff)
distinguishes portable coverage from native storage support. Record a
supported refusal separately from successful native activation. Unavailable
hardware stays an open qualification item.

Use one private row per participant and attempt. Keep an anonymous
participant code, experience group, trial revision, terminal and renderer,
task and order, outcome, setup and remote wait, first usable result,
wrong turns, assistance and abandonment. Record whether the participant
correctly identified the recipient, action, cost, evidence class and
withdrawal path. Flag inaccessible refusals and unexpected consent
individually. Publish aggregates and blocking observations without names,
transcripts or pasted input. Include blocked attempts in the denominator.

## Rollback rehearsal

- Disable exposure of the affected capability at both advertisement and
  dispatch. Stop new setup traffic, drain or cancel owned work and preserve
  uncertain operations. Check old and pending clients. Leave independent
  local work available. Require reapproval before reactivation.
- If only Auto is affected, disable that capability in Auto. For network
  MCP revoke the separate unattended decisions. For keyed search and page
  reads gate the Auto path without deleting the project selection.
  Preserve the user's other attachments. Separate disable, detach, removal
  and explicit credential deletion. Retain withdrawal evidence across
  upgrade, rollback, read failure and restore. Never downgrade a wider risk
  acceptance by writing an older version.
- For strict-config downgrade, identify the target binary, back up
  non-secret settings, apply the [version-specific removal procedure](../../../reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
  and remove only unsupported new fields. Preserve unrelated provider,
  MCP and onboarding values supported by that version. Try startup and
  resume offline. Reinstall the candidate and verify that nothing revoked
  becomes usable. A rollback never silently resets the operator home.

## Publication of evidence

Record each increment's reviewed revision, fixture versions, actual counts,
open findings, fixes and remaining limitations in the phase register when
work starts. Keep detailed review notes local under the [documentation
standard](../../../standards/documentation-style.md#12-local-review-records).
Publish no implementation or product pass from this plan.

| Owner at landing | Update the canonical home |
|---|---|
| Shared, core and host | [Configuration and downgrade](../../../reference/contracts/config-spec.md), [tool registry](../../../reference/shared-core/tool-registry.md), [effect journal and management attempts](../../../reference/shared-core/effect-journal.md), [built-ins](../../../reference/shared-core/built-in-tools.md), [session](../../../reference/contracts/agent-session-spec.md) and [event contract](../../../reference/contracts/sse-event-schema.md) if projections change |
| CLI and key custody | [Provider setup](../../../reference/cli/provider-and-model-management.md), [commands](../../../reference/cli/commands.md), [permissions](../../../reference/cli/command-permissions.md), [chat](../../../reference/cli/chat-session.md), [Home](../../../reference/cli/home.md), [accessibility](../../../reference/cli/accessibility.md) and [keychain](../../../reference/desktop/keychain-and-secrets.md) |
| MCP and persistence | [MCP management](../../../reference/cli/mcp-management.md), [integration](../../../reference/shared-core/mcp-integration.md), [storage](../../../reference/shared-core/database-schema.md) and normal-entry V6/V7 evidence |
| Maintainer | Governing ADRs, D49 and D90, [security posture](../../../standards/security-review.md), G30 split receipts, 2.6.I/M and MVP-A21 status, [current state](../../current.md), deferred work and [CLI changelog](../../../../apps/cli/CHANGELOG.md) |

## Exit checklist

- [ ] Accepted decisions and actual per-profile enablement recorded. Strict
  TypeScript, no unsafe casts or `any`, import zones, SDK boundaries, pure
  core and dependency approvals pass. Keep an ADR for any new runtime
  dependency, including the chosen HTML parser.
- [ ] Run `pnpm run ci`, `pnpm coverage:enforced` and the full local
  coverage check. Verify the [90% line and branch expectation](../../../standards/testing.md#coverage-expectations)
  for core, LLM and MCP separately from the CI subset. Include the
  [Node 22 tiers](../../../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md),
  installed CLI, real host and relevant platform jobs.
- [x] Apply [D64](../../current.md#next-work--the-cli-mvp) per increment.
  For this network work plan two fresh independent cumulative clean rounds
  after material corrections, honoring the stronger ADR-0112 and ADR-0193
  obligations. Include a rigor pass and separate security sittings covering
  config trust and egress, credential custody, MCP admission, terminal
  disclosure and resume. No blocker, high, medium or regression. Track lows
  with a reproduction and recheck.
- [ ] Publish integration, usability, source-quality, performance and rollback
  results with failures, skipped cases and platform limitations visible.
  [Controlled results](results.md) cover part of this gate. Participant
  and live quality results remain open.
  Record keyed and account-free results separately. Only a reviewed,
  passing profile can be activated. A missing approval,
  unsupported transport or unverified service cannot be counted as passed.
- [ ] Pass the [Auto interruption test](#auto-interruption-test) on both
  chat hosts. Publish sends and prompts together, including refusals.
- [x] Return the [integrated network evidence](results.md#activation-and-handover) to MVP-9 and identify any
  remaining qualification. Keep the D59 release guard, production catalog
  trust and MVP-10 release decision independent.

# PR 107 review corrections

[PR #107](https://github.com/HodeTech/Relavium/pull/107) · 2026-12-15 · Review base `d5c841df6` on `development`

Three reviews covered the development CLI, website publication path and
planning records. This record groups the overlapping findings by behavior.
Use the [permission reference](../../../reference/cli/command-permissions.md#interactive-network-actions)
for the current rules and the [results](results.md) for the earlier trials.
The prior hosted checks describe the reviewed commit only.

## Decisions at the point of use

- The standard development build still offers on-demand public research.
  Ask, Plan and Accept Edits show the request for a one-time decision.
  Plan's built-in research exception leaves authored HTTP and arbitrary
  network tools outside Plan. Auto needs current acceptance. Paid search
  also needs the selected account. Sensitive phrases require a card even
  for an authored agent with keyed search.
- Auto checks the original and decoded path, compound action words, query
  strings, opaque values and nonstandard ports before a read. For example,
  cancellation and sign-out links now require a decision. These checks
  cannot prove that a remote GET is free of side effects. An absent
  private preview, lost admission or invalid request prevents dispatch.
  A visible refusal remains a refusal if access changes concurrently.
- A short disclosure remains approvable once all required content has
  appeared. The full view is needed for outstanding content. A terminal
  below the review floor cannot grant access. Guided replies, missing
  evidence, unsent requests, elapsed retention and exhausted per-turn
  counts now have distinct displays. A batch reports exhaustion once.
- Tool refresh reads the active project and rechecks the operator file.
  It preserves the explanation when Auto falls back to Ask. A narrower
  observed policy still revokes authority. The agent report uses the
  model's mode filter. A failed initial configuration read identifies the
  standard file without printing an operator-supplied path or value.

## Request and evidence boundaries

- A changed model plan blocks credential lookup and subsequent delivery.
  It cannot trigger a credential refresh. Cancellation keeps precedence.
  A stale destination cannot turn a denial into a correctable Web count.
  A bad `maxResults` alone can return fixed correction text with empty
  arguments. Existing correction and turn budgets still apply.
- Only a typed pre-send refusal can discard the corresponding prepared
  effect. A display receipt alone cannot clear uncertainty. A failed
  initial connection differs from a failed continuation after a POST.
  Previously delivered effects do not count as a new dispatch. Chat Web
  does not gain a saved-result replay path.
- The [export mapping](../../../reference/contracts/agent-session-spec.md)
  uses built-in chat provenance for attached MCP tools, including guided
  search. Attachment names cannot become workflow grants. The structural
  receipts expose no payload lengths. Authored MCP bindings retain their
  existing mapping.
- Page extraction keeps the body around an article and indicates omitted
  text when a main region displaces visible content. Heading levels survive
  without inventing content for empty headings. A numeric guide title is
  distinct from a status page. Prefixes preserve Unicode pairs. Shaping
  marks in text are checked both with and without the marks. Raw and decoded
  HTTP addresses retain stricter checks.

## MCP attachment and credential lifetime

- Interactive shell attachment receives the installed profile and a real
  terminal check. A noninteractive repeat may verify an existing decision
  without creating one. A listing without evidence about the model
  destination reports unverified status. Withdrawal remains available
  when a marker is unreadable.
- Revoking Auto alone stops unattended calls and leaves an independently
  valid Ask attachment usable. A removed attachment, changed selection,
  changed credential or stale discovery still blocks use. Fresh and
  resumed sessions require the same review capabilities.
- A reviewed transport needs a dispatch guard. The host checks admission
  at the connection boundary. Authenticated listing remains discovery-only.
  A bad schema is isolated. A local callback refusal survives SDK error
  normalization. The [MCP contract](../../../reference/shared-core/mcp-integration.md)
  describes continuation paths and Bearer custody.
- Search setup explains the status of a stored guided route when switching
  providers. Its separate Auto grant can be stopped independently. No
  automatic provider substitution or billing fallback was added.

## Qualification and publication

- [Search scoring](../../../../tools/web-qualification/README.md) keeps
  model and revision provenance and rejects inconsistent evidence. Earlier
  exploratory counts and scripted responses remain historical observations.
  Missing raw trial provenance cannot be reconstructed from a review.
- [Release checks](../../../../tools/cli-package/README.md) retain a separate
  refusal for unqualified network profiles even if the interim custody
  check returns successfully. This does not change local build activation.
- The website bundle now goes through a separate loopback preview before
  switching the public pointer. The [upgrade procedure](../../../runbooks/deploy-website-to-hetzner.md#upgrade-an-existing-host-to-staged-previews)
  requires the receiver and both Caddy files together. Do not assume this
  change is active on the server. No deployment was performed.
- Release URLs still support rollback to earlier assets at the same paths.
  Responses use revalidation. Below-the-fold images load lazily. The
  current image formats remain in the bundle. Persistent page retirement
  markers are negative evidence for withdrawn generations. Deleting them
  without proving that no retained approval can refer to those generations
  could restore access.
- The existing PR keeps its published history and website work. The
  corrections use separate commits. The planning edits for MVP-12 do not
  implement or activate future controls.

## Independent review of the corrections

Three reviewers independently checked the changes through `c278f4b75`.
The security review was separate from the CLI experience and release reviews.
Regression tests now cover these cases.

- Paid search stops before credential lookup when Node can trace native
  HTTP or stream bytes. A confirmed initial connection failure clears the
  send indication for that call. Later errors preserve earlier effects and
  the warning against repeating them.
- Without an approved alternative SSE path a Bearer POST must match the
  exact stream URL. Even a changed query fails this check. A malformed
  private decision marker exceeding the read limit can be withdrawn
  without loading its contents. Ownership checks still apply.
- Public search labels returned server text. The error page tests distinguish
  status messages from numeric guide titles. Invalid domain diagnostics
  identify the standard file and entry without copying the value.
- The scoring tool rejects supported claims on abstentions and trials with
  no calls. A rollback or repeated publication verifies the original
  digest, including on older bundles. The receiver rejects a bundle that
  it cannot reproduce before retaining it. Local 404 references must work
  at nested URLs.

Three new reviewers checked the result through `a487e5dd5` in a second
round. Their findings were reproduced with offline fixtures.

- The SDK now checks elapsed time before and after admitting a network
  call, including the follow-up GET. Guided search also checks its shorter
  deadline. Advancing only the monotonic clock reproduced late dispatch
  even when the event loop had yet to deliver the timer.
- Both generation paths check for cancellation before resolving a key.
  A failed lookup and a refresh after an attempt observer each recheck
  the destination. Losing permission cannot spend a refresh or a retry.
  A full-suite regression caught a real HTTP 401 being relabeled as an
  unsent attempt. The test keeps the original provider error and also
  checks that no refresh occurred.
- Initial chat configuration and live reload have explicit phases.
  A failed launch cannot imply an existing session was suspended.
  The page corpus includes common authorization and temporary service
  error titles and preserves legitimate numbered guides.
- Repeating the same publication preserves the last distinct rollback
  target. Absolute same-origin HTML references must resolve inside the
  bundle. The operator command bounds the wait for the deployment lock.

## Hosted packaging and control corrections

The [first hosted correction run](https://github.com/HodeTech/Relavium/actions/runs/49511973299)
at `68f402f81` identified two gaps in local verification.

- The lazy UI and network imports produced 267 runtime modules. The
  private map inventory permits 256. The MCP settings screen now loads
  its actions through one entry. The two interactive Web adapters also
  share a lazy entry. The ordinary closure check applies the same limit
  as finalization and map custody. The chat driver and static page parser
  retain separate lazy entries.
- Export, chat and registry controls still expected 36, 222 and 134
  cases respectively. Their complete files now contain 38, 223 and 136.
  The six affected controls and independent checks use the new counts.
  The separate W7 diagnostic uses the current session-only export filter
  and the shared provider-definition entry.

An isolated package rehearsal with the eight source-verified native
receipts from that run finalized 254 runtime outputs, 254 private maps
and 291 upstream maps. No private map shipped in the local tarball.
The hosted run on the corrected head must independently produce and
install its own package. The browser check also compares numeric
translation slots in numeric order.

A further review of the emitted graph found that standalone prompts and
the workflow renderer still brought Ink into the shared command dispatcher.
The dispatcher now loads the UI only on interactive paths. The ordinary
closure check rejects static Ink or React imports along those paths from
the dispatcher. The final local rehearsal grouped the network session
entry with the Web adapters, yielding 249 runtime modules and 249 private
maps. All 291 upstream maps verified. The test for translated elements
also exercises 11 shuffled slots.

Two independent reviewers checked the packaging changes through `dad8613e3`
and two more checked the revised command graph through `c08c19a61`.
Sealing now reads the same module limit as the build. Interrupting a lazy
renderer import used to return exit 1 without a diagnostic. Three tests
reproduced that outcome for `run`, `gate` and `budget`. All three now
report the interruption on stderr, release their signal subscription and
leave history unopened. A resume makes no claim about the stored gate
state at that point. The five focused command suites passed 267 tests.

The [Node 22 compatibility run](https://github.com/HodeTech/Relavium/actions/runs/49511988028)
exposed a race in both Home chat tests that reopen `/activity`. Counting
render flushes could end before Ink decoded Escape. Sending the next
command at that point reproduced the failure on Node 22.13.0. The tests
now require a closed popup and a visible composer before typing again.
All 26 popup host cases passed locally on that version.

## Reproducing the checks

On macOS arm64 with Node 22.23.1 and pnpm 9.12.3, build the workspace
before running `pnpm coverage:web`. This offline check covers the Web and
MCP modules and their related permission popups. Its floors are 88% lines
and 82% branches. The first passing correction run collected 24 files,
946 passes and one skip. It measured 90.10% of 13,539 lines, 84.87% of
5,560 branches and 94.86% of 682 functions across 66 source files.
After the second round the same selection passed 964 tests with one skip.
It covered 12,234 of 13,576 lines (90.11%), 4,746 of 5,589 branches
(84.91%) and 650 of 685 functions (94.89%). These numbers do not cover
the entire CLI or replace the package gate.

The [site checks](../../../../site/README.md#release-checks) exercised
six locales and 18 workflow examples in Chromium, a downloaded workflow,
approval, rejection and missing-page recovery. Fourteen receiver tests and
four archive and icon tests passed. Caddy 2.11.9 adapted both configurations.
A loopback-only instance served all 25 packaged files to the receiver's
byte comparison, including the custom 404 response. The live host's PAM,
systemd and public TLS behavior require operator verification.

At `352d839ee` the [website run](https://github.com/HodeTech/Relavium/actions/runs/49517777213)
first passed the page checks and then hit a nonempty Chromium profile
during cleanup. The rerun passed. Two review rounds checked the permanent
fix. The test now requests a graceful exit, bounds the wait for inherited
pipes and retries transient profile removal errors. A crash or timeout
fails the check even after a successful protocol reply. Synthetic child
processes exercised these cases on Node 22.13.0 and 24.23.0.

The separate catalog change at `cafb79fca` added two links and eight
illustrations. The combined local archive contained 33 files (7,342,080
bytes) and passed the loopback comparison above. Chromium verified the
catalog labels and link targets in both navigation areas across six
languages and 17 viewport widths from 320 to 1600 pixels. This local
check did not navigate to the external catalog.

The [production checklist](qualification.md#exit-checklist) remains open.
No real credential, billable service or external MCP endpoint was needed for
these corrections. Hosted platform jobs and live service qualification
answer separate questions.

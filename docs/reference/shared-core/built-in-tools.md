# Built-in Tools

- **Status**: Stable
- **Canonical home**: the catalog of tools every local agent can call out of the box
- **Related**: [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md), [../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md), [mcp-integration.md](mcp-integration.md), [../desktop/keychain-and-secrets.md](../desktop/keychain-and-secrets.md), [../../architecture/local-first-and-security.md](../../architecture/local-first-and-security.md)

Tools are the capabilities an agent can invoke beyond pure text generation. Relavium ships a fixed set of **built-in tools**; an agent or `tool` node opts in by listing tool ids in `tools:` (see [../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md) and [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md)). Beyond these, agents can call **MCP** tools and user **plugins** — see [mcp-integration.md](mcp-integration.md).

A tool declaration in YAML has a `type` discriminator:

| `type` | Source | Examples |
| --- | --- | --- |
| `builtin` | shipped with `@relavium/core` | the table below |
| `mcp` | a registered MCP server tool | see [mcp-integration.md](mcp-integration.md) |
| `plugin` | a user-supplied npm package | see [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md) |
| `http` | an arbitrary REST endpoint | configured per call |

<a id="proposed-edit-search-and-ranged-reads--mvp-3"></a>

## Edit, search and ranged reads — MVP-3

**Accepted design (2026-11-11); Step 1 locally accepted (2026-11-12):**
[ADR-0120](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md)
and its linked plan authorize these additions. Ranges, discovery, observed-read
bookkeeping and the session spill store are implemented on `development`, with
the [source-bound local acceptance](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-1-local-acceptance-2026-11-12)
distinguishing review/security gates from checkpoint CI.
[Step 2 is also accepted on development](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-2-acceptance-2026-11-12),
including editing/prepared writes and native metadata validation.
[Step 3 is accepted on development](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-3-acceptance-2026-11-12):
fresh built-in conversations receive the read/search/find/write/edit grant.
Older and authored conversations retain their frozen grants; the
[chat contract](../cli/chat-session.md) owns the mode and lifecycle behavior.

- `edit_file` accepts `path`, nonempty `old_string`, `new_string` and optional
  `replace_all` (default false). A nonunique match without `replace_all`, no
  match, binary/invalid UTF-8 source, stale source or insufficient observed
  source intervals refuses without a write. Exact replacement copies untouched
  bytes, including line endings; replacement text is UTF-8 encoded as supplied,
  without silent newline normalization. Every changed occurrence must be
  observable through the [prepared-write contract](tool-registry.md#proposed-prepared-writes-and-live-previews--mvp-3).
- `read_file` gains mutually exclusive line and byte ranges for a single file;
  ranges cannot combine with glob. Line indices are one-based and inclusive;
  byte offsets are zero-based, start-inclusive/end-exclusive UTF-8 offsets.
  Refuse negative/reversed ranges, a line `start` past the last line (the error
  names the file's line count), a byte range past the file's size, and byte cuts
  inside a UTF-8 sequence. A line `end` past the last line is **clipped** to it
  ([ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md)
  §2): the result's `range.end` is the last line actually delivered and
  `range.requestedEnd` carries the end that was asked for, present only when the
  request was clipped. The same clipping and range metadata apply to session output references. Return source range/size and explicit omitted counts
  alongside text. The CLI continues to refuse binary/media reads: the catalog's generic
  media-handle description does not activate CLI media support.
- Successful model-facing reads establish source-identity/content-version and
  delivered-byte intervals for the active agent turn's tool loop, in sessions
  and workflow agent nodes alike. Bound both retained
  sources and intervals; eviction only removes edit eligibility. Exact raw read
  objects stage evidence only after untruncated model bounding; the next model
  response promotes it before that response's tool batch. Sibling read/edit
  calls cannot borrow evidence from a result not yet sent to the model. The
  current implementation conservatively grants no evidence for truncated
  results or spill reads: re-read the original file in a narrower source range.
  A future spill mapping would have to prove original snapshot intervals.
  Search snippets, find results and
  arbitrary spill paths do not certify a file read. Reset on turn end/abort,
  context reset, clear, resume and model reseat; do not implement CR-70's
  deferred cross-turn tool-content carry.
- `search_files` takes a literal nonempty single-line pattern, optional case-sensitive and
  whole-word matching, a scoped directory and optional file glob. Whole-word
  boundaries use Unicode letters/numbers/underscore, not locale-dependent
  casing or a model-supplied regular expression. Results identify usable paths,
  one-based line numbers and bounded line excerpts. Omitted/skipped counts and
  incomplete traversal are explicit; an unknown unvisited count is labelled
  unknown, never invented as exact. A file or directory in scope that the walk
  reached and did not read (oversized, hard-linked, vanished, unreadable), or a
  link it did not follow, makes the result incomplete and the walk goes on, so
  "no match" is never said of a file that was not searched (MISC-2; stats below).
  The search reads one line at a time, so a pattern containing `\r` or `\n` can
  never match: the tool's schema refuses it, and the host refuses it again when it
  is called without the schema, instead of returning a complete-looking empty
  result.
- `find_files` takes a scoped directory and glob. Sort the admitted scanned set
  by descending mtime with relative-path order as a deterministic tie-break.
  A capped walk is labelled incomplete; it cannot claim the newest files in
  the whole tree. Both tools reuse the existing jail, lexical/canonical
  confidentiality checks, no-directory-symlink descent and bounded fd reads.
- Ignore behavior starts with the existing documented in-house root-file subset:
  workspace-root `.gitignore`, then `.relaviumignore`, last match wins;
  comments, negation, directory suffixes, anchoring and `*`/`?`/`**` are
  supported. Nested ignore files, character classes and other unsupported
  syntax are not silently advertised as Git parity. Ignore rules only hide;
  they never grant access. Bound ignore bytes/rules and matching work, preserve
  security-pruned directories even under negation, and report unreadable or
  unsupported ignore inputs rather than silently treating them as empty. The
  workspace `.gitignore` and `.relaviumignore` govern scans inside the workspace
  only: a scan of a granted root outside it loads neither and applies none of
  their rules, so a workspace ignore file that is unreadable or unsupported says
  nothing about such a scan and does not end it. Discovery does not prune `.git`:
  only a `.git/config` or `config.worktree` is refused on read, so a search or
  find inside the workspace may walk the rest of a `.git` directory.
- All discovery work is capped independently of matches: visited entries,
  directories, depth, candidate files, per-file and aggregate bytes, pattern
  and ignore work, results, output bytes and line width. Yield/check cancellation
  during traversal and matching. Named finite defaults are below. No unbounded
  walk/exponential matcher sits behind a bounded result list. Existing byte
  ceilings remain floors. `list_directory` exposes its existing truncation.

### File-tool inputs, results and resource limits

`read_file` accepts `path`, optional `glob`, and optional `range: { unit:
"lines" | "bytes", start, end }`; `range` and `glob: true` are exclusive. A
range result adds `{ unit, start, end, startByte, endByte, omittedBytes }` to the
existing file result; `sizeBytes` is the original source length. Empty files
have zero lines: whole reads and byte `[0, 0)` succeed, line 1 is out of range.
Whole/line reads scan at most 8 MiB. Byte seeks may address larger files with at
most 8 MiB of requested bytes, plus an 8 KiB binary prefix and two one-byte
boundary probes; only that prefix and requested UTF-8 slice/boundaries are
inspected, not the unscanned file. Such large-file seeks confer no edit
evidence. Stable source evidence hashes complete files of at most 8 MiB. Each
active tool loop retains at most 256 eligible interval records and separately
stages at most 256 records awaiting the next model response. Promotion keeps
the newest 256 combined records; eviction only denies later edit eligibility.

Glob reads admit at most 8 MiB of complete source reads in aggregate, including
fully read candidates later skipped for NUL/invalid UTF-8. Each opened descriptor's
size is admitted against the remaining source budget before its full read.
The existing prefix-only binary skip is separately bounded by 8 KiB per matched
file (at most 200 matches by default); it consumes no full-source budget.
Returned glob `sizeBytes` counts delivered text sources, excluding skipped ones.

`find_files` accepts `glob` and optional `path` (default `.`). `search_files`
accepts a nonempty `pattern`, optional `path`/`glob`, `caseSensitive` (default
true) and `wholeWord` (default false). Both discovery tools take a directory as `path`, not a file. For a single known file use `read_file`, or narrow search to its containing directory and a filename glob. Paths/globs are at most 4,096 UTF-8 bytes;
literal patterns are at most 1,024 and hold no line break. Case-insensitive search uses locale-independent
per-code-point lowercase with source-offset mapping; it is not full Unicode
case folding. Word boundaries are tested on the original source.

#### Which files can match?

Globs match paths relative to the selected directory. A single `*` or
`?` stays inside one path segment. A whole segment `**` can span zero
or more directories. Use `/` between segments.

| Tool | Selected directory only | Include subdirectories |
|---|---|---|
| `find_files` | `glob: "SKILL.md"` | `glob: "**/SKILL.md"` |
| `search_files` with a literal `pattern` | `glob: "SKILL.md"` | `glob: "**/SKILL.md"` |
| `list_directory` | `glob: "SKILL.md"` | `recursive: true` and `glob: "**/SKILL.md"` |

Find and search may visit subdirectories even with a single-level filter.
Listing defaults to one level. With a filter, listing a nested entry
requires both recursion and a matching relative path. Listing applies
its own access checks and filter. Discovery ignore rules apply to find
and search only.

An empty CLI result for a single-level glob can include a fixed
`scopeHint`, such as “No match at this level. Use `**/name` to include
subdirectories.” An unfinished scan qualifies the observation as partial.
A filtered one-level listing also explains how to enable recursion.
The hint never copies the supplied pattern or runs another search.

#### How much did the scan cover?

Find returns `files` with a path, size and modification time. Search
returns `matches` with a path, line number, excerpt and omitted byte
count. Both include `stats`. In live chat, `/details` shows the selected
scope, examples and measured counts. A partial result describes only
what this call reached or returned. An absent count is unknown.

| Field in `stats` | What the CLI counts |
|---|---|
| `entriesVisited` | Entries encountered before filtering. When the entry limit stops the walk, this includes the entry that triggered the stop. |
| `filesScanned` | Regular file candidates before the final open, read and skip checks. |
| `filesReturned` | File records returned by find. |
| `textFilesSearched` | UTF-8 text files searched through the last line. A file stopped partway through can contribute hits. |
| `matchingLines` | Lines returned by search, at most one hit per line. |
| `matchingFiles` | Distinct paths among the returned lines. |
| `bytesScanned` | Source bytes read by search, including reads later skipped as binary or invalid UTF-8. |

Find opens candidates to check their identity. The CLI reader can probe up
to 8 KiB of a nonempty file for binary content before checking the zero
size limit that find passes. Find never searches those bytes. Its
`bytesScanned` stays zero because that field tracks search reads.

`incomplete: false` applies only within the admitted scope. It tells
you nothing about ignored paths, confidential entries, files outside
the glob or text inside a binary file. A true value means a
limit ended the walk, an ignore input could not be applied, or an
in-scope entry was skipped. The first two cases set `limit`. Skips
alone allow the walk to continue and leave `limit` absent.

- `skippedOversize` counts files over the 1 MiB search ceiling.
- `skippedHardLink` counts files refused by the jail’s alias check.
- `skippedVanished` counts entries that disappeared or changed type
  before the reader could check them.
- `skippedSymlink` counts links the walk did not follow without
  disclosing their targets. A link to an admitted regular file can be
  read as a file. The walk never descends a directory link.
- `unreadable` counts permission or I/O failures for files or directories.

Hosts may omit the hard link, vanished and symlink counts if unmeasured.
Find also reports skips, including refused hard links. Search counts
binary and invalid UTF-8 files in `skippedBinary`. They are outside
its text scope, so that counter alone leaves `incomplete` false. Files
and links hidden by ignore or confidentiality rules can count toward
`entriesVisited` without adding to a skip counter.

Each search read observes the remaining aggregate byte budget.
Each clipped line states its exact omitted byte count. Unsupported
rules, unreadable ignore inputs and nested ignore files cause an
incomplete result.
Ignore matching uses canonical workspace-relative candidates, including an
invocation whose working directory is a permitted symlink. A present but
unresolvable root ignore entry is unreadable input, not a proven absent file.
Scoped discovery checks up to 32 admitted ancestors above its selected root for
unsupported ignore files, stopping at workspace, grant or confidentiality
boundaries. It also
checks each visited non-workspace directory before enumerating it; presence is
enough, so nested rule contents and final symlink targets are never read. A
visited directory whose probe cannot run because the directory cannot be searched
is one counted unreadable skip, and the walk goes on to the rest; a nested ignore
file, an unsupported rule or a failed probe of an ancestor still stops the walk
with `limit: 'ignore'`.
An exhausted ancestor check reports the depth limit rather than a complete scan.

| Independent host ceiling | Default |
|---|---|
| Visited entries / directories / depth | 10,000 / 1,000 / 32 |
| Additional admitted ancestor directories checked for ignore files | 32; up to two fixed-name presence probes per directory |
| File candidates / returned records | search 10,000, find 1,000 / 200 |
| Search bytes per file / call | 1 MiB / 64 MiB |
| Literal search work units per call (`search_files`, ADR-0142) | 67,108,864 |
| Conservative matcher work units (ignore and glob rules) | 16,777,216 per call, including failed matches. The same limit applies to `list_directory` and `read_file` globs. Those tools refuse an exhausted walk. |
| Bytes / rules per root ignore file | 64 KiB / 256 |
| UTF-8 bytes per search excerpt | 2,048 |
| Ordinary directory entries | 200 by default; a host-selected limit cannot exceed 1,000 |

Directory truncation adds `truncated` and `omittedEntries: null` when the
remaining count is unknown; `incomplete` distinguishes an unfinished walk.
`entryLimit` is present only when the result-entry cap was reached, not when
another traversal bound stopped the walk. Glob reads refuse an incomplete walk
or an observed extra match beyond their 200-file default rather than silently
dropping matches. Directory streams
are bounded without materializing huge `readdir` arrays. Cooperative cancellation
is checked across traversal, matching and chunked fd reads.

Chat wires `ToolHost.outputStore` to a random per-session-instance private
subtree admitted by an exact [host scratch descriptor](#host-issued-scratch),
with owner-only POSIX directory/file modes and the existing Windows profile/ACL
assumption. The model receives an opaque reference readable only by that
session's bounded read capability; possession is not cross-session authority.
Stored output is the bounded-result contract's content projection, not raw
inline media or structurally excluded secrets. Cap individual and aggregate
spill bytes/files. Join/cancel producers before clear/reseat/end cleanup; a
next-start sweep checks ownership and identity, refuses links and preserves
live or uncertain owners. Failure refuses a spill or reports cleanup honestly.
Native production builders receive the operator home explicitly. Allocation
creates `~/.relavium/session-outputs-v1/output-v1.<pid>.<uuid>` and an identity
marker. Model refs use `output://<instance-uuid>/<file-uuid>`, never native paths;
only that instance's read closure recognizes them. Ordinary filesystem grants
do not gain the store root or write authority. Limits are 16 MiB per spill,
64 MiB and 64 files per instance. Spills containing NUL are refused as invalid
text before reserving bytes/files or creating an artifact; the existing
preview-only fallback still reports full output unavailable. A no-range
`output://` read whose complete JSON `FileRead` envelope exceeds the default
model-result byte/line ceiling refuses with a fixed request for an explicit
line or byte range. It neither truncates nor creates another spill/reference.
Small full reads and explicit ranges keep their existing semantics; an
oversized explicit range remains subject to ordinary result bounding.
Startup sweep inspects at most 128 subtrees and 129 children per candidate, deletes only a proven dead PID's privately
owned, matching regular/link-free tree, and preserves live/reused or uncertain
owners and unmarked/malformed entries. An incomplete scan emits a fixed safe
notice. Close seals new work, joins actual read/write producers, then validates
and removes only owned files; cleanup uncertainty is reported. This is bounded
filesystem work under owner-controlled storage, not an OS race-free jail.
If exclusive temporary creation succeeds but its native identity cannot be
captured, the instance seals admission, retains the reservation and reports
cleanup uncertainty; an unpinned file is never guessed safe to delete.
No content/ref is added to session messages, display metadata, session effects,
exports or `history.db`. This lifecycle is not the future child-artifact store.

Prepared writes cover replacement, append, new files and optional parent
creation with the same target policy. Existing bytes and final content are
bounded before diffing. No `mkdir` or temporary publication precedes approval
and durable effect preparation. An unchanged source identity/version and
missing-target expectation are rechecked immediately before atomic publication;
detectable replacement/change refuses with a fresh-read/preview remedy. Preserve
existing file metadata policy and untouched bytes. This is not an OS-level
compare-and-swap or a race-free parent-directory jail against a hostile same-user
process (ADR-0105). A host lacking the required prepared-write capability fails
closed for the new interactive contract; it never shows a diff then dispatches
an unbound legacy write.

For an admitted `write_file` without parent creation, the CLI can prove
a parent folder is missing before any effect. On a surface with tool
correction enabled, this consumes the ordinary no-progress allowance.
A new call with `createDirs: true` needs fresh validation and approval
under the current policy. No folder is created on refusal. The review
uses the host's prepared folder count and distinguishes append from
replacement. The host checks proposed and resolved folder names and
the existing ancestor before offering this correction. Each new folder
must belong to this write. A failure after creating a directory requires
attention even if the file was never published. Git ignore rules affect discovery independently of direct
write scope. Never move the report to a different location implicitly.
See [ADR-0222](../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md).

<a id="ask-the-user--mvp-3d"></a>

## Ask the user — MVP-3d

> **Accepted — [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md); MVP-3d.**
> This section is the contract; the decisions (the delegate, the pause, what is and is not recorded, why an answer is
> never consent) are the ADR's.

`ask_user` pauses the turn, shows the person a host-drawn card and returns their selection. It dispatches through the
`askUser` engine **delegate**, not a host arm: a surface with no person to answer wires none, and the tool is then never
offered to the model (a workflow node, `relavium agent run`, `--json`, a non-TTY chat). It is **not governed** — no action
class, approval, effect journal entry or cache — it opens its card in **every** chat mode, and an answer never changes a
permission. A delegated child agent never inherits the delegate.

**Arguments** (strict; the whole call is validated before any card opens). A call outside a bound is refused as
`invalid_args`, which names the **field path** (the registry reports paths, not bounds — the bounds are in the
model-facing description):

| Field | Bound |
| --- | --- |
| `questions` | 1–4 entries |
| `questions[].header` | non-empty, at most 24 UTF-8 bytes |
| `questions[].question` | non-empty, at most 150 UTF-8 bytes |
| `questions[].multiSelect` | boolean, default `false` |
| `questions[].options` | 2–4 entries; labels unique within the question |
| `questions[].options[].label` | non-empty, at most 60 UTF-8 bytes |
| `questions[].options[].description` | non-empty, at most 72 UTF-8 bytes |

**Plain text, refused rather than repaired.** Every model-authored string is refused (never escaped, flattened or
truncated) when it: contains a control character (which includes ESC, so every terminal sequence — and a newline or
tab), a line or paragraph separator, a format character (bidirectional controls, zero-width characters and joiners,
tag characters, the byte-order mark), a private-use, unassigned or unpaired-surrogate code point, or a run of more than
three combining marks; contains a **default-ignorable or invisible** code point (a Hangul filler, a combining grapheme joiner,
a variation selector, the braille blank — only the variation selector-16 that makes an emoji an emoji, or precedes a keycap, is
admitted); uses any space but the ordinary one; builds one grapheme from more than four code points outside
the [conjunct exception](../../decisions/0253-admit-bounded-conjuncts-in-structured-questions.md) (letter, mark, letter, mark,
letter and one optional final mark in a single segment, using Unicode categories L and M); is not NFC;
has leading or trailing whitespace; or begins with a marker a list could draw (`1.`, `2)`, `[x]`, `[ ]`, `( )`, a bullet). The
host's own drawing is refused **anywhere** in the string, not only at its start — the cursor `›`, the own-answer glyph `✎`, the
field cursor `█`, the box-drawing range `─`–`╿` (including the gutter `│`), the tick shapes `(•)`, `( )`, `[x]`, `[ ]`, and the
key tokens a card draws: `[v]`, any `[Ctrl+<letter>]` in any case (`[Ctrl+Y]`, `[Ctrl+G]`, `[Ctrl+N]`, `[Ctrl+R]`, `[Ctrl+O]`, `[Ctrl+S]`, `[Ctrl+C]`, `[ctrl+g]`, … — so a chord a later card adds needs no list change) and `[Esc]` (and the single-letter tokens `[y]`, `[a]`, `[n]`, `[c]` the card drew before its answers became chords) — because a question is hard-wrapped and a forged row can start at any
byte. A **label** must also be unique within its question after NFC, trimming, whitespace collapse and a locale-independent
lower-casing (`toLowerCase`; no `ß`/`ς` folding), must not fold to `other`, must not contain `type your own`, and must not begin
with `✎`. Look-alike letters (a Cyrillic `а`) are not detected — [ADR-0120](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md)
accepts that residual.

**Layout.** The host adds a final **type-your-own-answer** row (`✎`, unnumbered, not a model label). At the 80×24
floor the docked card has twelve rows (`cardRowBudget(24)`): the rule, two key rows and nine body rows — progress and
header (1), question (≤ 2), options (≤ 4), the type-your-own row (1), the highlighted option's description (1). The
question uses 76 cells after the two-cell gutter inside the 78-cell body. The host wraps by measured
display width at whole grapheme boundaries. A cluster that will not fit moves to the next row.
The byte limits still apply independently to each field. A terminal smaller than 80×24 gets the approval card's "too small" state; only the stop keys work.
The rule row is the sheet's heavy rule and reads **`Question from the agent · not an approval`** (fixed host text, cyan where colour is on — never the
approval card's amber `Approval needed` — with the wait clock on its right, `waiting 0:41`; [chat-session.md](../cli/chat-session.md#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27) owns the frame). **A call with one question has no tabs.** A call with several shows them as **tabs** — one dot
per question (`●` answered, `○` not yet, the tab on screen in brackets) and a final **Review** tab — in the progress row, and the person moves
between them freely. Every row of
model-authored text (the question, the highlighted option's description) is drawn **behind the host's gutter `│ `** — the glyph is
refused inside model text, so the renderer owns column 0 of every wrapped line; the usable width of those rows is two columns
narrower, which the bounds already allow (a code point is never wider in columns than in bytes, and 150 bytes fit two 76-column
rows). In `accept-edits` and `auto`, where no card follows a write, the stop row also reads `· an answer is guidance, not a veto`.
The **Review** tab lists every question with its answer exactly as it will be sent (`● 2 Also → one, “my text”`, `○ 3 Last → not answered yet`) and a
line saying what `Enter` does, within the same nine-row body bound as a question tab. An answer is shown **whole**: it wraps under its own row, indented (column 0
stays the host's, so answer text cannot pose as a row), and the rows left after the title and the note are shared — a short answer takes one, a long one takes what is left. Where even
that cannot hold an answer, its last row ends with how many characters it leaves out (`… 123 more characters not shown`), so the tab never shows less than `Enter` will send without saying so.
Host text (hints, the own-answer note) is **not** behind the gutter —
the gutter always means "the agent wrote this".

**Delegate** (`SessionDeps.askUser`, copied into the dispatch context): `(request, signal) => Promise<AskUserAnswer>`.
`request` is the validated questions. The answer is `{ kind: 'answered', answers: [{ selected: string[], other?: string }] }`
— one entry per question, `selected` the chosen option labels — or `{ kind: 'skipped' }`. The engine re-validates an
answer: its **shape** first (a strict schema, before anything is read from it — a `null`, a string where an array belongs or a
non-promise is a host fault, never a stray `TypeError`), then the count, that every `selected` is one of that question's
labels, that a **single-select question carries exactly one of a label or its own text, never both**, that a multi-select question
carries at least one label or text, and that `other` is one line of at most 500 code points; a malformed answer is a host fault. The delegate **resolves, or rejects with an `AbortError`**; any other
failure — a malformed answer included — is fatal and **not retryable**, because a retry would reopen the card. A store
that is sealed or closed while a question is pending rejects it with an `AbortError`. **A host must show the person every question of a
call before it resolves `answered`**: the stored record keeps each answered question's text on exactly that basis
([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md) amendment 7). A host that cannot show
them all resolves `skipped` (stored as headers only) or rejects with an `AbortError`. Only the CLI's docked card wires a delegate today, and it
satisfies this by requiring an answer on every question's own acknowledged frame.

**Result** (the model-facing value; every case below is a successful, non-error result and is recorded `ok`):

| Case | Model-facing result |
| --- | --- |
| Answered | `{ "status": "answered", "answers": [{ "header", "selected": [<labels>], "other"? }] }` — one entry per question in order; `selected` is empty when only text of the person's own was given; `other` is present only when given, one line, secret-shaped runs masked |
| Skipped (`Ctrl+S`, or `Enter` on Skip) | `{ "status": "skipped", "message": "The user chose to skip this question. Continue with your best judgment, or ask in your reply. Do not ask again this turn." }` |
| After a skip, same turn | `{ "status": "not_asked", "reason": "skipped_earlier", "message": "The user already skipped a question in this turn, so no question was shown. Continue with your best judgment, or ask in your reply." }` |
| Stopped (`Esc`, `Ctrl+C`; `Esc` first leaves Skip or closes an open own-answer field) | no result: the call is recorded `cancelled` and the turn ends ([ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)) |
| No delegate | the typed `tool_unavailable` (a throw, not a result; the tool is not offered in that case) |

A skip closes questions for the rest of the turn. That is enforced inside the tool from per-turn state (`skipped`) on the dispatch
context the session builds once per turn, so every surface behaves alike. There is **no count of cards per turn**: a turn is already
subject to the session's optional [tool-round controls](../../decisions/0171-agent-turn-limits-are-opt-in.md) and the ceiling of 16 calls per response. A call carries up to four questions, and the person holds an instant,
turn-wide circuit breaker — `Ctrl+S` ends every further question this turn. A fixed ceiling would only stop a task that genuinely needs more
answers. These are successful results, so by [ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md)
§1 each one **resets** the correction budget.
A session-ending cancel (`/cancel`, a second `Ctrl+C` inside the arming window, the process signals) and a crash roll the turn back
(ADR-0119); only `Esc`/`Ctrl+C` **at the card** abort the turn and retain it.

**Keys** (the card is routed before the composer and before `Shift+Tab`, and ignores choosing keys until its exact frame
has been acknowledged visible — the approval card's measured-frame acknowledgement, keyed on a **frame the store mints** when the card
opens, moves to its next question, or is resized or resumed from suspend — **and has been on screen for 250 ms**, so a held or
auto-repeating key cannot answer a question the person has not had time to read; the stop keys always work and never wait).
Release Enter, the choice digit or `Ctrl+S` and
wait two seconds before using the same key again. Each repeat extends the wait.
A distinct key or an accepted paste breaks the sequence. Some terminals report auto-repeat as a fresh press.

| Key | On a question | In the text field | On the Review tab |
| --- | --- | --- | --- |
| `↑` / `↓` | move the highlight (no wrap; it starts on the first option, and nothing is pre-chosen) | `↑` returns to the list, keeping the text as a draft | page through answers |
| `←` / `→` (`Shift+Tab` / `Tab`) | previous / next question **without answering**; `→` from the last question opens Review; on a single question, `Tab` focuses Skip | `←` / `→` move the cursor | `←` back to the last question. `Tab` focuses Skip |
| `1`–`4` | single-select: choose that option and move on; multi-select: toggle it; a digit with no such option is ignored | typed as text | `1`–`n` jump to that question |
| `Space` | multi-select: toggle the highlighted option; single-select and the `✎` row: ignored | typed as text | — |
| **any other printable key** (letters, punctuation or a fast-typed chunk) | **starts the person's own answer**: the field opens on the `✎` row with that text, wherever the highlight was | typed as text | — |
| `Enter` | single-select: choose the highlighted option and move on; multi-select: **confirm** the question (needs a tick or text; otherwise a hint) and move on; on the `✎` row: open the field — except in a multi-select question whose text is already saved, where it confirms | non-empty: **save** the text. Single-select: it is the answer, move on. Multi-select: it is **saved and counts, but the question stays open** (a note says so) — the person may keep picking, and the next `Enter` confirms. Empty: back to the list and **clear** any saved text and draft | all answered: **send**. Otherwise: go to the first unanswered question with a note — a hole is never sent |
| `Backspace` | on the `✎` row with saved text: reopen the field to edit it | deletes | — |
| `Ctrl+S` | **skip the whole call**; answers given so far are discarded | skip | skip |
| `Esc` | **stop the turn** | **close the field** (the typed text discarded, the call still pending); a second `Esc` stops the turn | **stop the turn** |
| `Ctrl+C` | **stop the turn** (and arm the interrupt keymap) | **stop the turn** | **stop the turn** |

When Skip has focus, `Enter` skips the entire call. `Esc`, `Tab`, `←` or `↑`
returns without skipping. Use this route if the terminal intercepts `Ctrl+S`.
`Ctrl+Q` never answers a question. A bracketed paste inserts text only when
the own-answer field is open.

No bare letter is a command, so typing — including an `s` — never skips. A one-question call sends from the question itself (there is no
Review tab); a call with several questions sends only from Review, so every answer can be seen and changed first.

The person's text is one line of at most 500 code points: control
sequences are removed and newlines become spaces on paste; a paste that would pass the limit is refused whole, not cut,
and a counter shows `n/500` from 400. While the `✎` row is highlighted the description row reads that the text is **sent
to the model**. A highlighted row, a chosen row and a plain row are drawn differently (a chosen row is green where colour is on).

**What is recorded** ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)).
The durable session row is the ordinary tool structure (the call's argument byte count; the result's byte count and outcome)
**plus one optional `ask` record on the result part** — and only on a successful `ask_user` call that showed a card (an answered
or skipped one; a stopped, failed or never-shown call leaves none). The record is what the person was asked and what they
answered, and nothing else:

| Field | Content |
|---|---|
| `status` | `answered` or `skipped` |
| `items[]` (1–4, in question order) | `header` (≤ 24 B); for an **answered** item also `question` (≤ 150 B — required, the card necessarily showed it), and `selected` (the chosen labels, in the order the question offered them; ≤ 4, each ≤ 60 B) and/or `other` (the person's own text, masked of secret-shaped runs by the engine, ≤ 500 code points). A **skipped** item stores its `header` only: `Ctrl+S` ends the whole call from any tab, so a question the person never reached must not outlive the turn ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md) amendment 7). A stored skipped item that still carries a `question` is read and ignored. |

Never recorded: the options that were not chosen, the option descriptions, the `multiSelect` flag, the model's call id or any
argument byte beyond these. Every string is one line without a control character, line or paragraph separator or unpaired
surrogate; the shape is the strict `SessionAskRecordSchema` in `@relavium/shared`, checked when the row is written and when it
is read, and a record is accepted in a history entry only for an `ask_user` call with outcome `ok`. There is **no SQL
migration**: `content_parts` is a JSON column.

The record is built by `ToolDef.askRecord` (a pure, total function of the validated arguments and the tool's own result; **honoured
for built-in tools only**; a throw or a record the schema refuses costs the record, never the result). It travels in the typed
`SessionToolHistoryEntry` of `session:turn_completed.toolHistory` — the channel a surface persists session rows from — and in no
other event: `agent:tool_result.outputSummary` is still a closed phrase from a pure, optional display-summary function on the tool
definition (`ToolDef.displaySummary`, given the tool's result and nothing else; honoured for built-in tools only, its result must be a
short single line of printable ASCII (at most 64 characters) or the fixed phrase `completed` is shown instead, and a throw is
contained the same way; every other tool keeps the derived summary): `answered N question(s)`, `skipped` or `not asked`.
`agent:tool_call.toolInput` carries the sanitised arguments as it does for every tool. A surface that logs events wholesale must
treat `toolHistory` as conversation content, as it treats the person's own messages. A session export (`/export`, `chat-export`) drops the field from the exported rows. The tool defines **no `preview`**, so its tool
row shows the name only; the question and the choice appear in the transcript entry the host builds from the answer it holds, and
a resumed session rebuilds the same entry from the stored record ([chat-session.md](../cli/chat-session.md)).

**What a later turn sees.** The record is carried by the ADR-0128 receipt of the call and rendered under it, quoted:

```
1. ask_user — ok
   answered: "Scope" — "Which module?" → chose "alpha"; own text "keep the API stable"
```

([agent-session-spec.md](../contracts/agent-session-spec.md#content-free-action-receipts--adr-0128) owns the format, the
bounds and the retention rule). The same text is built from the rows after a resume, so a resumed session's first request
carries exactly what the live one did. An `ask_user` record whose text was not kept (an older row, a call that showed no card,
a note past the budget) reads `ask_user — ok (no question text kept)`. An answer guides the model and never restricts it: in
`accept-edits` and `auto` no card follows a write, and a recorded answer is context for a later request, not a new request.

**Model-facing description** (code-owned; the exact words are pinned by a test): ask a question only the user can answer —
a choice between real alternatives, a preference, a requirement that cannot be found by reading; give two to four options
with a short description each and do not add an "Other" option, because the user can always type their own answer; the
limits (a question of at most 150 bytes, labels of at most 60, descriptions of at most 72, headers of at most 24, plain text
only); the plain-text rules a refusal would otherwise hide (the registry reports only the field path of an invalid argument):
no leading list marker, no box-drawing or tick glyphs, no `[y]`-style key tokens, no zero-width or invisible characters, no
leading or trailing spaces, NFC only; ask up to four related questions in one call; never ask for a password, token or other
secret; do not use it to ask permission, because approval of writes and commands is requested by the system and an answer here
changes no permission; and know that the question and the answer are kept with the conversation (a long answer may be shortened), so later turns can refer back to them — while still stating any decision relied on in the reply.

## The built-in tools

[Workflow isolation](../contracts/workflow-yaml-spec.md#require-isolated-commands)
selects the host's optional `ProcessCapability.spawnIsolated` for the
affected `run_command` or `git_commit` dispatch only. An absent capability
is unavailable. No invocation of ordinary `spawn` may replace it.
Approval and existing checks, including the commit gate, still apply.
The CLI implementation supports the [offline profile](../cli/offline-tools.md)
for unattended execution. Typed Git inspection has its own read policy.

| Tool id | Purpose | Returns (shape) | Notes |
| --- | --- | --- | --- |
| `read_file` | Read UTF-8 text, optionally by line/byte range or multi-file glob. | `{ content, mimeType, sizeBytes, lastModified, range? }`; generic media-capable hosts may use durable handles, while CLI hosts refuse binary/invalid UTF-8 text | Respects FS scope; source evidence requires an untruncated result and a later model response. A multi-file glob read grants **no** edit evidence — re-read a file by its own path before `edit_file`. In a glob view each file's header name has control characters, line separators and Unicode format characters (bidi controls, zero-width marks, a BOM, tag characters) written as `\uXXXX` (`\u{XXXXX}` above the BMP). |
| `search_files` | Bounded literal single-line content search with case/word options and root ignore rules. | `{ matches: [{ path, line, content, omittedBytes }], stats, scopeHint? }` | Idempotent. Snippets give no edit evidence. |
| `find_files` | Find by bounded glob, newest-first within the scanned set. | `{ files: [{ path, sizeBytes, lastModified }], stats, scopeHint? }` | Idempotent. Incomplete traversal is explicit. |
| `write_file` | Write or append content to a file. Optionally creates parent directories. | `{ path, bytesWritten }` | Within the allowed scope only. |
| `edit_file` | Replace exact text in a previously observed unchanged UTF-8 file. | `{ path, bytesWritten }` | Scoped read evidence, exact matching, bounded diff approval and durable effect admission; binary or stale sources refuse. |
| `list_directory` | List directory contents with optional recursion and a glob filter. | `{ entries: [{ name, type, sizeBytes, lastModified }], scopeHint? }` with optional [truncation fields](#how-much-did-the-scan-cover). `type` is `file`, `directory` or `symlink`. Links use their own entries without resolving or following the target. Other entries such as FIFOs, sockets and devices use `file`. | Respects FS scope. For a fresh, complete, verified `require_read` result with room under both tool limits, the model also receives `visibleCounts` with `entries`, `files`, `directories` and `symlinks`. These count the visible types only. Output mapping, event summaries and inspection evidence retain the original contract. |
| `run_command` | Spawn an OS process with **`shell: false`** (no shell interpretation) and return its byte-bounded captured output. | `{ exitCode, stdout, stderr, durationMs }` | **Exact-match allowlist required** in a workflow — see below; a headless chat surface refuses every governed call, and in an interactive chat a command outside it needs a person's approval ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1). |
| `http_request` | HTTPS request. The [built-in chat page reader](#interactive-web-tools) accepts a URL only. | response body or bounded page evidence | Block private, loopback, link-local and metadata addresses. Enforce the applicable host policy below. |
| `web_search` | Search a host-selected endpoint. [Interactive chat](#interactive-web-tools) uses the fixed account-free Exa MCP route or a selected Exa key. | bounded search results | The host controls the route and any credential. Guided MCP search has a separate namespaced tool. |
| `git_status` | Run `git status` / `git log` / `git diff` in the workspace (read-only). | the raw `git` process result | The model picks only the subcommand; any extra flags are **author-pinned via config**, not model-supplied (a model-controlled `--no-index`/`-p --all` would read arbitrary files / dump history). |
| `git_commit` | Create a commit with a message and an explicit list of literal relative files (does **not** `git add`/stage). | commit result | **Requires `gateApproved`** at the registry boundary. Both production agent-context producers currently supply `false`, including workflows; chat confirmation cannot provide it. Review changes and commit manually. The CLI host requires explicit, unprotected regular files inside the workspace. Git options and pathspec magic are refused. |
| `read_clipboard` | Read current clipboard text. | `string` | Powers "process what I just copied" triggers. |
| `notify` | Send a native desktop notification (title, body, optional action buttons). | `void` | Lets an agent request attention mid-run without blocking the run. |
| `mcp_call` | Connect to a registered MCP server and invoke one of its tools by name. | the MCP tool result as JSON | Server resolved from config; see [mcp-integration.md](mcp-integration.md). |
| `invoke_agent` | Start one **catalog agent** from an interactive chat (or dispatch a workflow agent node in a future host), with a task string or `{ task, context?, files? }` input. | a launch receipt (`{ status: 'accepted', worker, note }`) or a typed refusal | Read-only delegation floor, parent-grant clamp; the child has no approval hook, and its delegation tools are present only while depth remains. Interactive chat wires it; a workflow host does not yet. Powers [`/activity`](../cli/chat-session.md#delegated-work-in-chat) and the [delegation I/O contract](../contracts/delegation-io.md). |
| `list_agents` | List the catalog agents the chat may delegate to. | `{ id, name?, description?, tools }[]` | Read-only; starts nothing. Offered with the delegation host, including to a worker that may still delegate. |
| `delegate_task` | Start one ephemeral read-only specialist from a bounded `{ name, role?, task, context?, files?, tools?, choice?, single_read? }` spec. The [one-read guarantee](../contracts/delegation-io.md#one-read-per-assignment) applies only to a direct assignment. | a launch receipt or a typed refusal | Tools are clamped to the parent grant and the depth-appropriate floor; the role is bounded data in the first user message and cannot widen authority. |
| `delegation_status` | Inspect delegated workers, optionally waiting up to 30 s, or page through contexts or live model choices. | `DelegationResult[]` or a [lookup](../contracts/delegation-io.md#status-and-control) | A complete matching result read consumes that delivery. Lookup leaves it pending. A live snapshot carries a pending `question`. |
| `delegation_control` | Send a labelled follow-up, collect a specific report revision, answer a pending question or stop a worker. | the worker's current snapshot/result | Follow-ups and answers are data with sender and ordering; they are never approval and cannot widen a tool grant. A stop spends no parent turn. |
| `save_agent` | Save a completed ephemeral specialist as a reusable agent definition. | `{ status: 'saved', destination, path }` or a typed refusal | `fs_write`-governed, but the built-in chat omits this offer because it has no separate human gate. An older definition that reaches the gate without approval receives `gate_required`. A persistent definition comes from operator-owned authoring. Project accepts any validated definition; the personal library accepts a tool-free generated definition only. |
| `author_workflow` | Create one new project workflow from strict model-supplied YAML. | `{ status: 'saved', slug, path, display, note }` or a typed refusal | `fs_write`-governed reviewed write to the protected `.relavium/workflows/<slug>.relavium.yaml`, so the approval card is shown in every acting mode, including `auto`; an existing file is never overwritten. It declares the tier-3 native-write effect. The YAML is parsed and validated as a **generated** workflow: read-only project tools only, no secrets, no MCP servers, manual trigger, text output only, sandboxed project scope. Before authoring, the model is told to open the `workflow-authoring` built-in skill for the generated subset. The [chat review](../cli/chat-session.md#model-authored-workflows-in-chat) covers the destination and exact file before publication. Saving grants no run. |
| `list_workflows` | Read a page of project names explicitly shared with the current chat. | `{ status: 'ok', names, nextPage? }` or `{ status: 'unavailable' }` | Root chat delegate, read-only. [Selection and limits](#workflow-name-sharing). |
| `run_workflow` | Run a generated workflow inline, or request a saved project workflow by its catalog slug. | `{ status: 'completed', workflowId, outputs, summary, costMicrocents, costComplete?, usageComplete?, tokens, durationMs, note }`, `{ status: 'failed', reason, cancelled?, partialOutputs?, summary?, tokens?, costMicrocents?, costComplete?, usageComplete? }`, `{ status: 'queued', workflow, note }` or a typed refusal | With `yaml`, the YAML is validated as a **generated** read-only workflow, its tool grants are clamped to the read-only tools this chat itself offers, and it runs inside the turn on a `chat-read-only` host (no write, command, egress or MCP), returning its output nodes and node summary; a human gate, secret, output write, effectful grant or a tool outside the parent's offer is refused. It creates no project file and the host records its spend in the parent session's durable ledger, so the cap and a resume both see it. Before authoring, the model is told to open the `workflow-authoring` built-in skill. With `workflow`, it is a catalog slug, never a path: the host queues it and the ordinary launch view takes the operator's confirmation, inputs and secret prompts after the turn. |
| `text_perspectives` | Two or three distinct fixed benign text assessment perspectives on the host-captured current literal user turn. | `{ status, results }` with bounded per-perspective text/status; [chat behavior](../cli/chat-session.md#independent-text-perspectives-in-auto-chat) | One batch per interactive built-in Auto turn, no model-supplied source or instructions, tool-free accounted requests, no general child-session authority (ADR-0199). |
| `ask_user` | Ask the person one to four structured questions mid-turn (two to four options each, multi-select, always a type-your-own row) and return the selection. | `{ status: 'answered', answers }`, `{ status: 'skipped' }` or `{ status: 'not_asked' }` — see [Ask the user](#ask-the-user--mvp-3d) | **Not governed** (no approval, effect or cache) and never a permission. Dispatches through the `askUser` engine delegate, so it is offered **only** on a surface with a person at it (the standalone chat and the Home); a workflow node or a one-shot run never sees it. A delegated worker's `ask_user` is a host relay to its parent model (ADR-0203), not a direct card. |
| `read_media` | Read a produced/received media asset by its durable `media://sha256-…` handle (**whole handle** — no byte range), so a media-capable model can look at it. | a short **text descriptor** (mime type, byte length, handle) as the `tool_result`; the media itself arrives as a top-level `media` part on a **marked, engine-synthesized `user` message** appended right after it ([ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §1) | **Scope-set authz** — the requesting `session`/`workspace` must be in the handle's `allowedScopes` ([ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md) §1); knowing a sha256 is **not** authorization; read-only (bypasses the action gate), secret-free `media_scope_denied`. The tool never touches bytes: it authorizes a handle and describes it, and the chain's egress re-materialization resolves the handle per attempt (ADR-0043 §1), so a failover or a resume re-resolves from the canonical handle. The synthesized message carries a fixed engine-authored preamble naming the tool — it must never present as the user's own words. Because the media rides the ordinary media-INPUT rail it is bounded by it: `read_media` **refuses** a video, a PDF (never inline at any size) or an image/audio handle over `INLINE_MEDIA_CEILING`, with a correctable `invalid_args` naming the limit — so the model picks another handle instead of the next request dying on a schema error after the tool has already run. A response's tool calls may deliver at most `ADMISSION_CEILINGS.mediaAttachmentsPerResponse` attachments, refused by the engine before the seam's own per-message cap. All of a response's attachments arrive on **one** synthesized message appended after the FINAL tool result — after every one of them, never interleaved between two — a tool result must stay contiguous with its siblings or the providers reject the turn. And a model that does not accept image input refuses the turn rather than being handed a descriptor for something it never received. *(The delivery path ships as of `W5`/`CR-50`. The host `MediaReadAccess` delegate and the `session`/`workspace` scope population remain unwired in production — see [deferred-tasks.md](../../roadmap/deferred-tasks.md); absent the delegate the tool fails closed with `tool_unavailable`.)* |

> **Where each tool runs.** `http_request` and `web_search` need the host's egress arm, `read_clipboard` and
> `notify` its os arm. The CLI wires both only in the approval-gated chat host; `relavium run` (and `gate`) wire
> neither, so a workflow whose agent node grants one of these four is refused before the run starts (exit `2`),
> naming the tool, rather than failing with `tool_unavailable` partway through (2.6.A, MVP-1). The check reads the
> grant in the effective workflow: a node's `tools:`, or its agent's. Explicit `$ref` entries are resolved and
> checked before a fresh launch under [ADR-0058](../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md). MCP tools reach through their own arm and pass, but `relavium run`
> wires that arm only when an inline agent declares `mcp_servers`, so `mcp_call` without a declared server still
> fails at its first call. A run resumed by `relavium gate` or `budget resume` is not re-checked. `read_media` is outside
> this check: it needs an engine delegate rather than a host arm, no path wires it yet, and the engine never offers it to
> the model, so a grant of it is inert rather than failing. `ask_user` is delegate-backed and wired only by the
> interactive chat surfaces, so a grant of it on a workflow node is inert in the same way. The six delegation tools
> (`list_agents`, `invoke_agent`, `delegate_task`, `delegation_status`, `delegation_control`, `save_agent`) are wired only
> through a chat delegation host. Chat hides `save_agent` because there is no separate save gate. A worker below the depth ceiling
> receives the other five and a nested host; a workflow host still wires none of them, so a workflow grant is inert.
> A worker's `ask_user` is a host relay: the child asks, its parent model asks the person, and the answer returns through
> `delegation_control {action:'answer'}` (ADR-0203). Authoring, inline execution and optional workflow name discovery belong to that interactive chat host
> (they are absent wherever delegation is absent, including every worker). `run_workflow` runs a generated read-only
> workflow inline, clamps its grants to the chat's own offered read tools, and returns its outputs; a saved slug still
> reaches the operator's own launch confirmation
> ([ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md)).

> **Mandatory guardrails (security tightenings — [ADR-0029](../../decisions/0029-tool-policy-hardening.md)):** `run_command` only executes commands that **exactly match** (element by element, [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3) the workflow's `allowedCommands` allowlist (opt-in glob via `allowedCommandGlobs`; defined under `spec.tools.allowedCommands` — see [workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md#tool-policy-spectools); empty or absent ⇒ disabled). For `http_request` the host supplies an exact `allowedDomains` entry for each eligible built-in page request under [the interactive policy](#interactive-web-tools). Other uses require an existing **exact FQDN** allowance (empty/absent ⇒ disabled). The tool is **HTTPS-only** and **blocks private/loopback/link-local/metadata IP ranges** — the same vetted SSRF primitive applied to provider base URLs and MCP server URLs ([security-review.md](../../standards/security-review.md)). `git_commit` retains its registry gate floor and is refused by current production agent producers, as the table records. All are enforced by the engine, not by convention. `run_command` is the **only** allowlisted shell-exec built-in — there is no separate `run_javascript` tool (sandboxed JS evaluation is the engine's job for `condition`/`transform` expressions, not a callable tool).

**Interactive command choice.** The CLI can describe `run_command` from
the eligible tools at request time. The engine uses that description for
request sizing and submission and reports the tools offered on an actual
invocation. The CLI can then pause general routes before another dispatch,
including a sibling call in a single reply. A held call gets fixed
correction feedback without argument values. The original result,
dispatch policy and effect journal remain authoritative. See
[choosing between a command and a server](../cli/chat-session.md#choosing-between-a-command-and-a-server).
A workflow or authored agent does not inherit this built-in chat preference.

> **Command timeout and failed start.** Interactive chat and one-shot runs return the bounded output and an explanation to the model. The timeout line reads `[host: the command did not finish within <N> s and was stopped]`. A failed start reads `[host: the command could not be started]`. The host does not retry, and records an ambiguous dispatch when it cannot prove the effects. The third consecutive timeout counts against the correction budget. Chat and print use `[preferences].command_timeout_seconds` from the [operator configuration](../contracts/config-spec.md). A workflow node keeps its own retry policy. See the [command recovery rules](../cli/command-permissions.md#what-no-longer-ends-a-turn).
>
> **Return shapes.** The *Returns* column is the **logical** shape. Outside the interactive projections below, `http_request` / `web_search` / `mcp_call` / `git_status` dispatch the **raw host response** (`EgressResponse` / the MCP tool result / the `git` `ProcessResult`); a downstream `transform` node shapes it. The file tools (`read_file` / `write_file` / `list_directory`) and `run_command` already return the documented shape.

For prepared `write_file`, `bytesWritten` is the UTF-8 byte size of the supplied
`content` payload. With append, it counts only the appended fragment and excludes
the retained prefix. For `edit_file`, it is the UTF-8 byte size of the complete
published file. Neither value counts filesystem write syscalls.

## Adaptive project workflow

The interactive root can bind `run_workflow` to one foreground project
review under [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md).
This binding replaces the YAML and slug inputs for that turn. Ordinary
workflows retain the inputs in the table. A script, a pasted example or
a workflow output cannot activate the interactive execution path.

Use `{ adaptive: { action, operation, … } }` with one decision per reply.
The [strict request schema](../../../packages/shared/src/adaptive-workflow.ts)
defines the fields for each action. A preview binding offers only `preview`.
The project turn limits `delegation_status` to `view: "models"` and an
inquiry for `workflow` or `synthesis`. The initial execution offer takes
`start` or `preview` with a complete plan. After host admission the tool
offers live actions without a second plan. Keep input IDs and paths
distinct within each job. Use an object for `adaptive` and supply only
the fields that belong to the action.
A `start` proposes a goal, required coverage, discovery assignment,
eligible reviewers and optional synthesis. The host verifies the user's
intent, available read tools and [recipient choices](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md).
Only discovery runs first. A linked `follow` uses the operator's selected
reviewer and instruction. It cannot add a team. The host only treats a
complete, direct project-wide imperative as a start without further scope
review. Embedded examples and translation requests remain previews. If the
scope or recipient is uncertain, review the proposed plan before any work.
A scout restricted to part of the project also requires review before
the host can accept its findings as the basis for project coverage.

Use a new operation ID for a new decision. Supply the live `run` and current
revision as `base` on subsequent calls that address a run. In an open
project review, `lookup` takes only the action, operation ID and a `page`
from 1 to 4. Each page returns up to four task IDs with role, attempt,
state, revision, coverage, question ID if present and continuation
availability in the current project. It returns the run, sequence and
revision without exposing paths or acknowledging a report. It cannot
select a reviewer from another run or restore an expired permission.

Use `observe` with `after` set to
the last sequence and optional `waitMs` up to 300000. A bounded wait needs
no provider polling. When `information.moreReports` is true, observe again
before joining. The host pages questions, attempt usage and reports
together. Usage identifies the planner's choice and actual effort. It
separates known microcents and tokens from their completeness flags.
Connection labels stay in the operator view. A short, unchanged poll
can park the next planning request until progress or intervention.

A complete report page for an ordinary project may include
`information.coordination` if space remains. `reviewJobs` counts
review and verification jobs once, excluding discovery and synthesis.
`continuations` counts jobs using earlier context. `usable` requires
a usable job with a matching current attempt receipt. Of those,
`confirmedEarlier` counts reports the planner acknowledged earlier.
Replayed reports can overlap that count. Do not add the page size to
it. `usableScoutOnly` counts usable review or verification jobs with
only discovery as a dependency and no continuation. These jobs can
still share evidence. Their count alone cannot establish independence.

Give each requested independent review its own required ID and job.
Check the expected count against the actual assignments, dependencies,
reads and usable reports before joining. An empty gap list can mean
that one report covered several outcomes. The join example describes
the operation shape and cannot certify that the requested team ran.

After all current jobs have usable results, `nextReviewBudget` estimates
capacity for another revision. It can appear with no gaps when a job
covers several outcomes. Use that estimate to check whether separately
requested reviews still fit. A limit on additional reviews leaves a
valid grouped result eligible for the usual join checks. The estimate counts
request admissions, including reservations that never reached the
provider. The usage rows still count actual invocations.

- `workerRequests` gives the total worker request ceiling for a fresh
  revision with one observation, at most 27. Each additional planning
  call in that revision takes one from this ceiling. Allow one request
  per input and one per report when planning a review.
- `oneReadRepairIncluded` indicates whether the estimate also leaves
  room for one separately approved single-read repair, its report and
  the planning calls to request and observe it.
- `maxOneReadWave` counts single-read jobs assuming they finish
  separately. Each needs its own observation. The calculation includes
  task slots, concurrency, remaining operations, the revision and run
  request limits, any repair allowance and the final handoff.
- `scoutEdgesRemaining` counts how many more jobs can depend directly
  on discovery. At most eight jobs across all revisions can list `scout`, including
  jobs that also depend on another review. Zero means no further direct
  jobs can fit. Waiting for a free slot or splitting work into another
  revision cannot change this limit. A check of an earlier report may
  still fit within `maxOneReadWave`. Report any shortfall in independent
  reviews separately.
- If the budget cannot fit a single-read job regardless of its
  dependencies, `limitedBy` identifies `requests`, `operations`,
  `tasks` or `revisions`. The host omits the first-wave group size
  and revision example.

After a single usable scout, `firstWaveIfIndependent` is a ceiling
for optional single-read jobs, bounded by open outcomes, direct
dependencies and free slots. Zero means no immediate capacity unless
`verifiedEmpty` confirms an empty scope. Preserve required work across
waves or explain a shortfall.

When the user delegates effort selection, the planner can consult
`reviewEffortIfDelegated.tiers`. The host lists distinct settings
in plan order only when all reviewer choices share one key, each
specifies effort and at least two settings differ. The list carries
no preference or permission. Weigh dependencies, exceptions, conflicts
and room for the report. Require evidence of equivalent accuracy,
coverage, verification, clarity and requested format before optimizing
time or cost. Keep the reviewed choice when unsure
([ADR-0310](../../decisions/0310-preserve-quality-in-review-selection.md)).

These estimates reserve no slots and confer no permission. Preserve
explicit counts, independence and effort. Extra tool rounds, retries
and further pages can reduce the available capacity. Joining still
checks acknowledged receipts, live access and current sources. Linked
follow-ups retain their selected reviewer.

The [model-facing result](../../../packages/core/src/tools/types.ts)
limits each delivery. Leave 20 KiB for the observation and refuse an
individual report that needs more than the remaining 30 KiB after JSON
string encoding. If project inputs change during planning, the host can
drop the current turn's intermediate messages before building the next
request. It retains the cost and tool record. Use `lookup` and then
`observe` from sequence zero to collect current evidence again. `revise` names dependent tasks, input scopes and
coverage. Adding a new eligible reviewer choice or effort after discovery
requires approval on the affected revision and keeps the original limit
of eight reviewer options. Reserve a synthesis edge even on an intermediate
review. `answer` and `skip` target a question on a particular attempt.
`repair` requests one replacement for a settled failure. A changed
task label cannot reopen a held input scope. Admitting synthesis fixes
its source set. A continuation names the exact earlier attempt and
can only narrow its reads. `pause` holds new
tasks, `resume` rechecks eligibility and `stop` targets a task or the run.
`join` names omissions for explicit partial review or supplies an empty
list. Report `optionalOmissions` separately from the required gaps.
An omitted optional check alone does not require partial approval.
Synthesis receives both sets of omissions. A successful decision can
still report a failed or incomplete run.
See [decision outcomes](tool-registry.md) and [Activity](../cli/chat-session.md#adaptive-project-reviews).

One clock covers all revisions. The default is 15 minutes with a maximum
of 30. Lower operator limits apply. Allow up to 16 tasks, depth and fan-out
eight, four concurrent tasks, 16 revisions, 32 decisions and four repairs,
at most one per task. A recorded refusal uses a decision. Use a fresh
operation ID for each observation, including the final read after a
separate synthesis. At the revision limit a matching question may
still be skipped. Count physical requests including planning, retries
and synthesis against 32 per revision and 128 total. Allow up to eight
retries, one per logical request. Bound evidence to 64 KiB per task and
1 MiB per run. A handle expires with its owner. No saved workflow, history
record or model output can restore it.

## Workflow name sharing

`list_workflows` requires a grant, an interactive root delegate and the
operator's explicit [selection in this chat](../cli/chat-session.md#model-authored-workflows-in-chat).
The catalog scan returns only eligible project workflows. Exclude ambiguous
slugs, credential-shaped names and personal library items. Use the optional
integer `page` from 1 through 4. Each page lists up to eight selected names in
code-unit order. An empty page is a successful read. A missing or changed
recipient, inaccessible catalog or unusable response cannot supply names.
If a bounded file read fails, the host withholds the entire name list.
It cannot establish that another file does not claim an otherwise eligible slug.
Recheck source identity and remove stale selections. Do not include paths,
descriptions, definitions or inputs. The worker host receives no delegate.

`run_workflow` accepts a literal user-supplied name, a name saved in this
chat or a shared name. The launch view rechecks the reviewed source, project
and references. A request cannot enumerate the rest of the catalog.
An abandoned turn clears its pending requests. A generated draft retains
its isolation requirement even if a later message mentions its name.

For `author_workflow`, review the proposed file and its destination
before checking name availability. A refused publication does not name
an existing artifact or offer an overwrite.

## Interactive Web tools

The standard development build specializes [interactive chat](../cli/chat-session.md#interactive-web-access)
for maintainer validation. [Production qualification](../../roadmap/phases/mvp-7/results.md)
remains open. Workflow schemas and config-only fields do not change.

- **Public pages** use `http_request` with only a credential-free public
  HTTPS URL. The host admits the target for this GET alone. Public mode
  requires no project origin entry or global domain entry. Restricted
  mode requires both the saved project origin and current global ceiling.
  Off blocks page reads. Strip the fragment, send no caller headers or
  body, follow no redirects and execute no active content.
- **Page evidence** has a 1 MiB input ceiling and at most 16 KiB and
  400 lines of structured evidence. In HTML, prefer visible nonempty
  `main` or `role="main"` content. Otherwise keep the body, including
  text around an `article`. Preserve heading levels with `#` markers.
  Mark size cuts and omitted surrounding readable content as excerpts.
- **Authored HTTP** keeps its own domain ceiling and [once-only review](../cli/chat-session.md#authored-http-review).
  Auto and Plan omit it.
- **Account-free search** defaults to the host-owned `web_search` route
  `exa-public`. A short-lived client checks the live tool at the fixed
  Exa MCP endpoint on demand. It sends one phrase as query and objective
  and requests five results. No registration or attachment is needed.
- **Personal key** uses `web_search` for one POST to the fixed Exa API.
  The model supplies a phrase and optional result limit of 1 to 10,
  default 5. The host fixes automatic search and highlights and resolves
  the key. This is the only route for an authored agent declaring
  `web_search`. Keep empty results distinct from a response with no usable hits.
- **Guided search** keeps its [namespaced MCP tool](mcp-integration.md#mvp-9-credential-discovery-and-authority-contract),
  selected attachment and separate Auto decision.

Only one search route is active. A failure cannot select a different
service. A server excerpt does not establish a page read. Apply the
[mode matrix](../cli/command-permissions.md#interactive-network-actions)
and [journal search attempts](effect-journal.md#3-what-is-journaled).

## Tool input/output mapping

A `tool` node (direct tool execution without an LLM) and an agent's tool call both use `input_mapping` / `output_mapping` to wire workflow state into the tool and the result back out. Tool credentials are referenced by id from the secret store and are **never** inlined into the workflow JSON or echoed into event payloads (`agent:tool_call.toolInput` is sanitized; see [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md)).

## Config-only parameters

A built-in tool's parameters split into two tiers. **LLM-visible** parameters form the JSON Schema the `ToolNormalizer` lowers to each provider's wire shape — the only parameters a model may supply. **Config-only** parameters take their **values from the node's `tool_config` / `agent_config` block** ([node-types.md](node-types.md) — `parameters`), are merged at dispatch (config wins), and **never** appear in the LLM-facing schema: a model-supplied argument can never override one. This keeps prompts small and pins safety-relevant values (a root path, a base URL, a timeout) out of the model's reach. The `ToolDef` field shape and the dispatch-time merge are canonical in [tool-registry.md](tool-registry.md); the decision is [ADR-0037](../../decisions/0037-engine-tool-execution-boundary.md).

## Tool input bounds

The executable validator checks the full effective arguments before policy-target construction,
confirmation, effect preparation, dispatch hooks or host work. Limits are inclusive **UTF-8 byte**
limits, independent of operating-system command-line capacity.

| Argument | Maximum |
| --- | --- |
| `write_file.content` | 8 MiB (8,388,608 bytes) |
| `edit_file.old_string` / `edit_file.new_string` | 8 MiB each; `old_string` remains non-empty |
| Filesystem tool `path` / `root`, and file discovery/list `glob` when supplied | 4,096 UTF-8 bytes; required paths remain non-empty |
| `http_request.headers` | HTTP token names and byte values containing only tab, space, visible ASCII or bytes 128–255 |
| `git_commit.files` | Required, 1–32 literal relative paths of at most 4 KiB each |
| `http_request.body` | 1 MiB (1,048,576 bytes), when supplied |
| `git_commit.message` | 16 KiB (16,384 bytes); still non-empty |
| `run_command.args` | 256 entries, each at most 16 KiB, totaling at most 64 KiB (65,536 bytes) |

Empty file content, HTTP body and argument entries remain valid; omitted body/arguments and an empty
argument vector remain valid. Impossible UTF-16 lengths and argument counts are refused before byte
scanning; the vector's cheap aggregate check precedes all member byte scans. The existing shared
byte counter measures plausible values, including multibyte text and unmatched surrogates.

The byte admission ceiling is independent of review complexity. Prepared diffs
also cap each source at 100,000 lines, emit at most 200,000 operations and bound
the Myers frontier to 1,000,000 work units and 8 MiB of trace storage. Linear
empty-side and common-prefix/suffix paths retain line/operation bounds and
cooperative cancellation. A complex admitted input may still receive
`diff_limit`; the content bound does not promise reviewability for every diff.

The model-visible properties and array items describe their use, defaults and these limits through
all supported dialect normalizers. JSON Schema `maxLength` is a necessary character bound, **not**
the byte authority; descriptions communicate the UTF-8 constraint and aggregate argument limit.
Config-only parameters remain excluded. These limits apply only to the listed arguments, without
imposing matching-name limits on unrelated fields such as `notify.body` or `git_status` configuration.

## Refusals that return to the model

[ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md) returns
a refusal that was decided from the call and the session's own policy to the model
as an `isError` tool result, on the interactive surfaces (`relavium chat`, the Home,
a one-shot `agent run`) and never in a workflow node. There is **one fixed text per
class, identical for every target state**; the only variable parts are the user's own
typed words and the mode's fixed label, both bounded to 300 code points with
control characters, bidirectional overrides and line separators flattened to a
space. The code owns the strings in `packages/core/src/engine/denial-text.ts` (and, for the
protected-path row, `apps/cli/src/engine/tool-host/fs.ts`); this table is their canonical
description, so the two must change together.

For [protected transfers](../contracts/delegation-io.md#status-and-control)
and relays, omit the denied arguments from the correction. Recheck
authority at dispatch. A second identical rejection in the turn
ends it before another model round.

| Class | Model-facing text |
|---|---|
| Evidence transfer (`transfer`) | No current transfer approval covers this evidence and destination. Nothing was sent or changed by this action. Do not retry or suggest switching modes. Use only current results. Keep required independent review pending. No approval is waiting for this action. Activity shows recorded results. For independent work the user can start a new chat with only the new instructions. |
| Stale evidence (`stale_transfer`) | The evidence or recipient approval is no longer current. Nothing was sent or changed by this action. Do not retry or suggest switching modes. Use only current results. Keep required independent review pending. No approval is waiting for this action. Activity shows recorded results. For independent work the user can start a new chat with only the new instructions. |
| Question relay (`relay`) | No answer was relayed. Check the current question in Activity. Use only its exact live answer. Do not retry the old answer. |
| Local chat search limit ([ADR-0225](../../decisions/0225-keep-web-evidence-at-the-turn-limit.md)) | Search limit reached for this turn. This search was not sent. Answer from available results, state any gaps and do not retry. |
| Local skip after a failed search ([ADR-0260](../../decisions/0260-finish-chat-after-a-failed-search.md)) | The previous search failed. This search was not sent. Answer from available results, state any gaps and do not retry or switch services. |
| Local chat page limit | Page limit reached for this turn. This page was not requested. Use the available evidence, state any gaps and do not retry. |
| `user` | The user declined this tool call. Nothing was run or changed, and the call must not be repeated. Stop this action and wait for new instructions. Do not retry by changing content, targets or tools, or by creating parent folders. *(+ ` The user's reason: "<their words>"` when they gave one.)* A declined class F command also adds `For future authorized file operations use make_directory, move_file or delete_file.` |
| `mode` | This action is not available in the current mode *(+ ` (<mode label>)`, e.g. `plan mode is read-only`)*. Nothing was run or changed. Describe what you would do, so the user can switch modes or do it themselves. |
| `unavailable` | No one is available to approve this action in this session, so it was not run. Nothing was changed. Continue without it, or describe what you would have done. |
| repeat | The user already declined an identical call in this turn, so it was not run again. Nothing was run or changed. Stop this action and wait for new instructions. Do not retry by changing content, targets or tools, or by creating parent folders. |
| protected path *(a write the host refuses from the path text alone)* | `write_file: this path is protected and cannot be written; choose a different path`. A fixed string (`PROTECTED_PATH_REFUSAL` in `apps/cli/src/engine/tool-host/fs.ts`) that names neither the protected list nor the target, so it is the same whether or not the target exists. |
| confidential path *(a read the host refuses from the path text alone)* | `<tool>: this path is confidential and cannot be read; ask the user to share any content you need`, with `<tool>` one of `read_file` (a single read and a glob read), `list_directory` or `discovery` (`find_files`, `search_files`). One fixed sentence per tool (`sensitiveReadRefusal` in `apps/cli/src/engine/tool-host/fs.ts`) that names neither the confidential list nor the target, so it is the same whether or not the target exists. |

A repeat is the same tool name with the same canonical arguments within one turn.
Each returned refusal counts toward the correction budget, which counts
**consecutive rounds in which no call ran to a result**; a round with at least one
success resets it (ADR-0131 §1). A refusal after an effect was admitted, a
saved-result delivery, a revoked starting-`auto` authority and the wiring faults stay
fatal.

**Which protected-path refusals return.** Only the **lexical arm**: a write whose
path *text* names a protected directory (`.git`, `.relavium`, `.ssh`, the host's own
staging directory, and git's XDG user-global `.config/git/`, which is matched as a run of consecutive segments so a bare `git` elsewhere stays writable) or a shell startup or config file. It is decided before any
filesystem resolution (the host's scratch subtree is not even inspected), so its outcome cannot depend on the target's
state ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), 2026-11-19 implementation note;
ADR-0117's own test). A refusal by the **credential-store arm** (`.env`, `.npmrc`,
`.aws`, `.docker/config.json`, credential dotfiles), and one that only resolution
reveals (a link into a protected directory), stay **fatal**: saying so would tell the
model which paths hold credentials or which names are links. (`.ssh`, `.relavium` and
`.gitconfig` are members of both predicates; the lexical check runs first, so a write to them
returns.)

**Which confidential-path refusals return (reads).** The same split applies on the read side
([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), 2026-12-01 amendment). A read whose
path *text* names a credential/secret store (the read floor listed under [CLI authority and floors](#cli-authority-and-floors) —
`.ssh`, `.relavium`, `.aws`, `.env` and `.env.*`, a git `config`, the credential dotfiles) is refused **before any
filesystem resolution**, with the fixed text above, and **returns to the model**: the turn continues, the model can say it cannot read the
path and ask the person to share what it needs, and each refusal draws on the correction budget. The text names no list and no
target, so it is the same for a path that exists and one that does not (ADR-0117's own test). Two read refusals stay **fatal**:
a path whose own spelling is innocent but whose *resolved* target is a credential store (a link into one), because saying so
would tell the model which names are links; and the operator skill store's refusal. A write to a credential store stays fatal as
above. A workflow agent node (`recoverToolFailures` off) keeps failing fast on every one of them.

## Tool result bounding

The result a tool hands **back to the model** (which re-enters the next request) is size-bounded — distinct from the `agent:tool_result.outputSummary` *event* field, which is truncated separately for display ([sse-event-schema.md](../contracts/sse-event-schema.md)). The bound is **model-facing only**: `output_mapping` writes the **full** result into workflow state, so a downstream node still gets the real value; only the model-facing copy is replaced by a **bounded preview** (honoring **both** the byte and the line ceiling), an explicit **truncation marker**, and an authorized **reference** to the full output in the host-owned **output store**, where wired (native chat joins producers before instance cleanup). This closes the model-facing context-window cost/DoS surface the pre-egress budget governor ([ADR-0028](../../decisions/0028-workflow-resource-governance.md)) cannot see — an oversized `read_file` / `http_request` / MCP result blows the *next* request's window. *v1.0 caveat:* the bound is over the **in-memory** result the dispatch returns; the stream-and-spill-at-the-source guarantee (the engine never holding the full bytes) is a **host-capability obligation** that lands with the first genuinely-streamed large source (see [tool-registry.md §Result bounding](tool-registry.md#result-bounding-and-spill-to-file)). The output store is its own host capability, so bounding works even on a host with no filesystem (`web_search` / MCP).

| Knob | v1.0 default | Note |
| --- | --- | --- |
| Byte ceiling | 50 KB | over ⇒ spill + preview (model-facing only) |
| Line ceiling | 2000 lines | over ⇒ spill + preview (model-facing only) |
| Preview | head + tail slice within the ceiling | the marker names the omitted span; a result over the ceiling only by the inline media its text omits keeps that media-free text as its preview |
| Spill | the host-owned output store; native chat reclaims after session-instance producer join | the path is handed to the model; readable via the FS-scope-tiered tools |

**Inline media counts against the ceiling (2026-11-04).** The bound counts the inline media a result still
holds — a base64 `data:` URI, a canonical base64 source, a binary buffer at its `byteLength` — at its full size,
although the summary, spill and preview show only a marker for it. A builtin's media rides the attachment rail
([ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §1). Media left in a dispatch result is
settled into the effect journal as it is, and the seam refuses raw media bytes in `tool_result.result`
([ADR-0031](../../decisions/0031-llm-seam-shape-amendment-multimodal-io.md)), so under the ceiling such a result fails the next request (a recorded
low). Over the ceiling, the model gets the media-free preview, and the marker counts the text's bytes plus the
omitted media's (a 30 MiB data URI had been measured as its 25-character marker); when the media-free text fits
the ceiling, that text is the preview.

The ceiling is a **byte/line** bound — no token count, which would need a provider-specific tokenizer and break engine purity. These defaults are tunable and revisited if real workflows hit them (the [deferred-tasks.md](../../roadmap/deferred-tasks.md) tool-output-gate framing). The dispatch lifecycle that applies them is in [tool-registry.md](tool-registry.md#result-bounding-and-spill-to-file).


### Finite diagnostic credential masking

Tool-input previews, result summaries and journal argument projections recognize a
finite set of credential shapes: labelled credential values, authentication schemes,
URL userinfo and known token families, including hyphenated OpenAI/Anthropic key
bodies. Recognition consumes the complete supported span before diagnostic clipping.
This is conservative pattern masking, not proof that arbitrary sensitive content is
absent; raw dispatch/model results, full spills and historical rows retain their
existing content-sensitive handling.

A raw `?` or `#` before a URL authority's `@` begins public query or fragment text only when the
text before it is host-shaped (a dotted name or IPv4, `localhost` or a bracketed IP literal, with an
optional port) **and** an `=` assignment follows it; otherwise the userinfo is masked. This is the
same predicate as the
[LLM diagnostic backstop](diagnostic-secret-backstop.md), including
its 260-character bound on the host-shaped prefix. Masked userinfo that holds such a raw `?` or `#`
leaves the authority ambiguous: the userinfo may also be a query that another rule reads
(`https://gateway?password=P@ss.word1`). The backstop masks through the authority's end unless a
host-shaped name follows its last `@`. This projection, like the backstop, finds every rule's ranges
on the same text and merges overlapping ranges before it replaces anything, so no rule's mask
removes the key name, scheme label, PEM marker or URL scheme another rule reads. Its key/value and
opaque-query rules read every key and parameter in a userinfo but its username's and mask each value
they recognize — a secret key's, unquoted from six characters, or an opaque one of 24 or more
characters — to its own end: through the last `@`, and on through the host, path and query when no
delimiter of theirs comes first (`https://gateway?password=P@ss.word1` → `https://[redacted]`;
`jdbc:sqlserver://db.example:1433;user=sa;password=P@ssw0rd2024;encrypt=true` →
`jdbc:sqlserver://[redacted];encrypt=true`; `https://user:password=<v>@host.example/v1/a` →
`https://[redacted]`). Such a value is a recognized credential, so calls that differ only in the
host or path it runs through share a journal projection. A value no rule recognizes is masked only
as far as the userinfo's last `@`, so its text after that `@` reads as the host
(`https://svc?a=1&code=Adm1n@2024prod` → `https://[redacted]@2024prod`), where the backstop masks an
authority with no host-shaped name after its last `@` to its end. The username is the text before
the userinfo's first `:` when no raw `?` or `#` comes before that colon; a userinfo with no such
colon has none, and a username never reaches past an LF or TAB. A key in the username names the
user, so its value does not run on through the public host and path
(`https://x-access-token:<t>@github.com/o/r` → `https://[redacted]@github.com/o/r`), and a key on
the line after a split URL masks its value to its own end
(`see https://\nDB_PASSWORD=P@ssw0rd123 now` → `see https://\n[redacted] now`). The projection
uses an initial authority scan that stops at `"`, `'`, `,`, `}` and `]`.
Additional scans can still require masking across those boundaries.
The initial scan recognizes schemes of up to 32 characters. A
userinfo with no password is kept as a vanity handle below 16 characters and masked from 16 on,
under every scheme.

[ADR-0237](../../decisions/0237-add-url-credential-masks-on-original-text.md) adds a separate scan
for a comma or slash inside a password. It reads the source and a copy
joined across CR, LF, tab, U+2028 and U+2029,
stopping at whitespace, a quote, a closing object or array bracket, or a separate URL.
When a split resembles a scheme (`u:p://tail@host`) or the password begins with
two slashes (`postgres://app://tail@host`), the scan includes one more segment.
The scan masks an intact inner `user:password` even when a diagnostic rule
does not recognize the inner scheme. The journal refuses that ambiguity.
Before skipping to the last two separators before an `@`, the scan checks
whether a slash in a password precedes another `://`. If the credential
boundary is unclear, it hides the entire diagnostic and refuses replay.
It masks through the last applicable `@`, keeping the host and any subsequent path, query
or fragment. This includes `postgres://app:/pw@db` and `https://user:pa,ss@host`. It preserves
a numeric port followed by a path (`host:8080/a@b`), a dotted authority or `localhost` after
userinfo, and public query contacts. These finite rules cannot distinguish a numeric password
prefix before a slash from a port. A comma can occur in either username or password.
A dotted username with a numeric password prefix followed by a comma is still masked.
Structured summaries also scan the equal-length view of JSON-escaped tabs and line breaks.
Percent-encode delimiters in credentials.

The extra scan advances linearly, including on dense lists of schemes. Core combines the
earlier masks and the additional reading on original offsets, including keys whose values
run through a URL. If it cannot reconcile them with the independent stable projection,
it hides the text. [Journal admission](effect-journal.md) also refuses ambiguous identities.

For `run_command`, the approval preview and the `agent:tool_call` event check the
executable and arguments together. If a credential is only visible after joining
or quoting arguments, the event can hide the entire argument list. The process
still receives the approved vector. The [journal](effect-journal.md) checks its
own stable projection before execution.

In an argument vector, the element after a credential flag, or the value of its `--flag=value`
spelling, is masked whole. A flag is a credential flag when it is one of the anchored names (`-p`,
`--password`, `--token`, `--api-key`, …) or its last word names a credential, read with the object-key
rule's words as written (`--auth-token`, `--access-token`, `--db-password`, `--pwd`, `--x-api-key`,
`--credentials`). A flag that only mentions a credential (`--password-stdin`, `--token-file`,
`--max-tokens`) or begins with `no-` does not count, so the argument after it keeps its own identity.
Only `-p`/`-P` keep a port exception. A `-u`/`--user` value (curl's `user:password` spelling, glued as
`-ualice:secret` or not) is masked when it holds a `:`, unless it is a `uid[:gid]` or a URL. The rule does
not know the program, so a `name:group` (`docker run -u app:app`) or another colon-bearing value after
`-u` is masked too, and calls that differ only there share one journal identity. A credential flag in value position may be the
previous flag's value (`--password -MySecret`) or a flag of its own (`--ask-password --password <password>`),
so it is masked as a value and still masks the element after it: neither reading leaks, at the cost of the flag
name there. After a `-u`/`--user` with no pair (`unzip -u -P <password>`) the element is read as any other. A
`--flag=value` spelling keeps an anchored name (`--password=[redacted]`), and a last-word name only where the
text rules keep it too; where they mask it with its value (`--db-token=<value>`), the whole element is masked,
and a glued `-u` pair keeps its `-u` on the same terms. These rules only add masks to the anchored rule of
before 2026-11-04: an element is masked whenever the element before it is any credential flag, and a
`--flag=value` or glued spelling never shows text the text rules mask.
Short-option clusters (`curl -su alice:secret`),
`-U`/`--proxy-user` and flags whose last word is not a listed credential word (`--oauth2-bearer`,
`--pass`, openssl's `-passin`, keytool's `-storepass`) are outside the rule, a recorded limit.

LF/TAB inside a recognized token-shaped credential extends the masked original span. An ambiguous
token-alphabet continuation after LF/TAB is conservatively masked with that credential; an
LF/TAB-split header label that begins a line inside such a continuation is still read (`sk-…` ending
a line before a split `api-k\tey:` label). A credential that begins such a line is masked as far as
the continuation reaches, so when the continuation takes the start of its prefix and the credential
is itself split again, its rest stays visible (`hf_…` ending a line before an LF-split `glpat-…`).
An LF or TAB right after a URL's `://`, right before its userinfo's `@` or inside its `scheme://`
belongs to the split userinfo, which is masked as one span. A credential glued to the end of another
starts at the earlier mask's boundary, so it is read on the next pass; a run of three or more glued
credentials (`AKIA…ASIA…AKIA…`) therefore does not settle (below). When the earlier mask takes the
start of the glued credential's prefix — for example a variable-length token masked to the end of
its alphabet (`ghp_<body>ghp_<body>`) or its LF/TAB continuation, a scheme label's token, or a key's
value masked to its delimiter — the rest of that credential stays visible, as it did before this
projection's corrections; so does the first line of a glued credential split by an LF or TAB whose
continuation another rule masks in the same pass, which leaves that line below its family's minimum
(`AKIA…ghp_<15 characters>\n<continuation>token=…`). A quoted value closes on its line, at the later
of two readings: one with the masks before and inside it filled, as the next pass reads them, and one
where each mask keeps the backslashes it ends with, as the text has them. So a mask that takes the
backslash escaping a later quote neither closes the value early
(`password="Bearer\nabcdefgh token=xyz\"tail" more` → `[redacted] more`) nor, when that quote is the
value's only closer, leaves it open (`password="say \"…?sig=<24 or more characters>\"` →
`[redacted]`), in a summary too. Both readings are also taken with the scheme labels' tokens filled,
as the key rule read them before this projection merged its rules, so a token that takes the value's
line break lets it close at its real quote. One that does not close on its line is decided once the
pass's other masks are known: when one of them takes its line break (a scheme label's token, a nested
key's value), it closes as the next pass reads it and is masked whole, as before this rule, and it is
read with and without the key rule's own masks, so another key's value that takes its closing quote,
or ends at its opening one, does not keep it open (`password="a b Bearer\nxyzxyzxy token="q" more` →
`[redacted] more`); otherwise it is read as an unquoted value from after its quote — a run
of at least six characters up to whitespace, a quote, `,`, `;` or `&` — and no further than its
line's end, since its quote may instead close a string the key sits in: the text after such a quote
stays (`stop logging "token=" values`), so calls that differ only there keep distinct projections,
and the later words or lines of a value that never closes or closes on a later line stay visible
(`password="firstline\nsecond"` → `[redacted]\nsecond"`; a first line under six characters stays as
well). A run is masked from its key in the pass that finds it, so a key or a line break that only a
later pass reads, behind a glued credential's mask
(`password="AKIA<16>abcdefghijklm_token: <v>\n…"`), goes with the run and the value behind it stays.
A value opened by an escaped quote (`\"…\"`, as JSON inside a JSON string writes it) is read one
decoding level down, also behind escaped tabs and line breaks after its separator
(`password:\t\"…\"`), where an apostrophe, which JSON leaves unescaped, opens a value too
(`password:\n '…'`); a raw double quote behind them, as `util.inspect` or `repr` print one
(`password:\t"…"`), does not, a documented limit. A key inside an opaque query value loses its value
to that value's mask, which runs to the escaped quote and takes its backslash
(`?state=<24 or more characters>;password=\"…\"` keeps the quoted text), a documented limit. Only
its escaped quote closes it: a raw line break, behind a backslash or not, or a raw quote of its own
kind ends the string around it, so a value that has not closed by then is read as a run, like one
that does not close on its line (`"stop logging \"token=\" values"` stays as it is); a raw quote of
the other kind does not end that string, since an apostrophe is ordinary text in a JSON string, so
inside a string delimited by that kind the value runs on. One quoted two or more JSON levels down is
outside the shapes, and so is a single-quoted value inside a JSON string whose apostrophe is escaped
(`'ab\'…'` written as `'ab\\'…'`): JSON doubles the backslash, so the value closes at that
apostrophe and the rest stays. A key's value runs through every span an earlier rule masks, line
breaks included, as through an applied mask, so a quoted value that carries a split credential or a
PEM block is masked whole. A key word must start within the first 33 characters of its word, counted
from the last word boundary (a `-` starts one, a `_` does not), so a longer name is no key
(`MY_APPLICATION_PRODUCTION_DATABASE_PASSWORD=…` stays). A key's mask starts where its word starts,
so a credential glued to the front of a key name (`<token>password=…`) is masked with that key's
value and stays when the value is empty or too short to mask; a glued token of 33 or more characters
puts the key word past that window, so no key is read and the value stays visible unless another rule
recognizes it (`ghp_<36 characters>password=…`). A key inside another key's value, and
a scheme label inside another label's token, start a credential of their own
(`token=a>password: <secret>` → `[redacted]`; `Bearer a/Bearer <t>` →
`Bearer [redacted] [redacted]`), and an LF/TAB-split header label or a scheme label may start right
after a credential or a PEM block, as after an applied mask. Core's scheme rule reads one unquoted
label followed by whitespace, so a self-quoted label (`"Bearer" <t>`) or a concatenated run
(`BearerBearer <t>`), which the backstop masks, is outside its shapes. A scheme label that takes a
URL scheme as its token no longer hides that URL's password (`token postgres://app:pw@db` →
`token [redacted]://[redacted]@db`). The projection repeats until its output stops changing, at most
three passes, and becomes `[redacted]` if it has not settled — as a run of glued credentials or a
key whose short value names the next key can need more — so projecting a projection changes nothing;
a display field that does not settle (three glued fixed-length ids suffice) therefore shows as
`[redacted]` whole, and of such calls only a tiered one is refused. A tiered call whose journal
projection has not settled, or whose arguments hold two member names of one object that project
alike, which leaves one of the members, is refused before it is prepared
([tool registry](tool-registry.md#resolution--the-dispatch-lifecycle)), so neither that constant nor
a lost member stands for two different arguments in the journal. Every rule's scan stays linear in
the admitted text, and none uses a backtracking pattern whose stack an admitted value can exhaust: a
quoted value is read by a character scan no further than its line, and a summary decides its values
that stop at a line break by one backward scan. Ordinary spaces and punctuation separate public
prose; the masker does not discard the whole diagnostic because a credential appears. A summary uses
the projection with the differences below, since a summary is shown, never compared. A quoted value
that one of its readings stops at a line break is masked through the nearest later quote that could
close it outside the values the rule masks or, when every such quote is inside one, through the last
of them, and only else to the end of its line, in whichever reading reaches further, and through the
closing of a reading that closes too; one that reaches the end of the string around it or of the text
without closing is masked to that end. A key's value whose escaped opening quote ends an earlier
mask's backslashes opens where that mask keeps them, so a query value at the end of a line that runs
on through the next line's key in a structured result's JSON does not hide that key's value (a
`cat .env` result's `?sslmode=require\nPOSTGRES_PASSWORD=\"…\"` → `?sslmode=[redacted]\n`); the
journal projection keeps its reading, so the same JSON as a text argument still shows such a value, a
documented limit. A structured (non-string) result is summarized from its JSON with
every member under a credential-named key and every argument after a credential flag masked whole
(a count such as `input_tokens` too, the text rules then masking the member's name with it). The text
rules read that JSON once before those masks, which the same pass applies, so a quoted value or a PEM
block that runs into or out of a masked member is masked across members, as reading the unwalked JSON
masks it. The summary marks those values with the private-use character U+E000, so a result whose JSON
already holds one is summarized from the walk's masks alone and such a value or block is not masked
across members there, a documented limit. The text rules read the JSON as one text, a value one
JSON string down included, so a JSON-escaped line break is no delimiter and a PEM block or a quoted
value that runs across members keeps its key and markers. A summary also reads a private-key marker whose words a line break, a tab or more than
one space separates (`-----END RSA PRIVATE\nKEY-----`), as a block wrapped at a fixed width can split
one: one to eight whitespace characters between `PRIVATE` and `KEY`, and up to 40 characters of type
words and whitespace after `BEGIN` or `END`. A marker wrapped further is read only after the summary's
one-line normalization, which a key's value that takes the BEGIN marker first prevents
(`PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\n<body>\n-----END PRIVATE\n        KEY-----` shows the body),
a documented limit. The journal projection reads such a marker as before, and a structured result's
summary does not read one whose line break or tab its JSON escapes
(`{"a":"…-----END RSA PRIVATE\nKEY-----"}`), a documented limit. A private-key block is masked only from a BEGIN marker to an END marker that starts
at most 20,000 characters after it, so a block cut off before its END marker (`head -n 5 key.pem`)
stays visible in every projection, a documented limit. A block ends at its first END marker even where
another rule's match is glued to it (`?sig=<v>-----END …`): text after that marker stays, and a key's
quoted value whose closing quote lies inside the block shows its front
(`api_key='x <v> -----BEGIN …' ?sig=<v>-----END …` → `api_key='x <v> [redacted]`); base masked these only
because its rules ran in turn and the glued match erased the marker, a documented relaxation. In a
summary, a key's unquoted value behind an escaped line break and indentation (`password:\n  <v>` in a
structured result's JSON) is not read, a documented limit. Every summary also reads its text a second time with each
escaped line feed, carriage return or tab (`\n`, `\r`, `\t`, behind any run of backslashes) as that
separator, for the rules a separator decides: a credential or a scheme label right after one, and a
credential split by one, are masked as in raw text (`{"stdout":"keys:\nsk-…"}` →
`{"stdout":"keys:\n[redacted]"}`), while a header label split by one is not read; the journal
projection reads no escape. Core does not read a credential or a scheme label glued to a terminal
sequence's final byte (`ESC[1msk-…`), which leaves no word boundary there, a documented limit; the
backstop's terminal handling is in the
[diagnostic secret backstop](diagnostic-secret-backstop.md). Supported
split shapes are recognized **before** complete-text one-line normalization, by that projection's
full fixed point, followed by ordinary recognition and length clipping. This preserves multiline
quoted-value recognition without exposing a split token's suffix. Public argument bytes are not
globally whitespace-normalized for journal identity. The
[journal contract](effect-journal.md#11-secrets-what-a-row-may-hold) owns recognized-credential
equality and persisted compatibility; diagnostic masking grants no permission to repeat an effect.

## Subprocess environment

A tool that spawns a process (`run_command`, `git_*`) runs with **`shell: false`** under an **explicitly-constructed environment** — **never** a blanket copy of the host environment, which would hand every subprocess the host's secrets and hijack vectors (`PATH`, `NODE_OPTIONS`, …). Because the engine is platform-free it cannot build a platform base env or resolve an executable on `PATH`, so the split is: the **engine** supplies the policy (the allowlist-checked command) plus the declared extra variables; the **host** resolves the executable, supplies the platform-minimal base env, and merges only the declared variables under an audited allowlist. The seam is in [tool-registry.md](tool-registry.md#the-toolhost-capability-seam).

## Filesystem permission tiers

File scope is host-enforced. `ToolDispatchContext.fsScope` describes the tier captured by the host; it does not grant per-call roots or widen an already-created filesystem capability. The immutable host policy is the authority. The desktop uses its scoped filesystem layer and Tauri v2 capabilities ([tauri-plugins.md](../desktop/tauri-plugins.md)); its native permission-dialog/capability-grant mechanism is surface-specific. The Node CLI uses the host-owned policy below ([ADR-0105](../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md)). A committed path declaration alone never authorizes CLI access.

| CLI tier/surface | Effective roots |
| --- | --- |
| Sandboxed chat | workspace only |
| Project chat | workspace plus invocation-authorized selected roots |
| Full chat | clamped to project |
| Workflow full | retains author-trusted full-tier behavior |

A valid host-issued scratch descriptor conditionally adds only its exact subtree in sandboxed/project tiers. Exact [argv grants](../cli/commands.md#global-options) and [TOML selectors](../contracts/config-spec.md#chat-filesystem-root-selectors) have their own canonical homes. Workflow `run` does not consume chat roots.

### CLI authority and floors

The CLI owns an immutable, process-local policy with pinned lexical/canonical directory identities, rechecked at each capability operation. Device and inode compare as exact bigints: a 64-bit file ID (NTFS, or an overlayfs `xino` inode) exceeds a Number's precision. Read/list/glob, mention/completion, discovery and write boundaries check lexical provenance and canonical targets; recursive enumeration prunes denied directories **before descent**. An ordinary extra-root grant never overrides confidentiality or protected-write floors, including full tier and auto mode.

Synchronous root admission uses native canonical resolution, matching asynchronous file operations. Windows short-name and long-name spellings must resolve to the same canonical authority; lexical spellings remain separately pinned for provenance and confidentiality checks. Native path membership alone cannot equate two unresolved aliases.

Raw UNC tool paths refuse before asynchronous path resolution, enumeration or byte I/O,
including literal and wildcard globs before separator normalization. On Windows the
equivalent forward-slash and mixed-separator UNC prefixes also refuse; this does not
change POSIX double-slash absolute-path semantics. A full tier does not bypass this floor.

The read floor refuses `.ssh/`, `.relavium/`, `.aws/`, `.env/`, `.kube/`, `.azure/`, `.terraform.d/`, `gcloud/`, `legacy_credentials/`, `.gnupg/`, `.password-store/`, and the nested stores `Library/Keychains/`, `.local/share/keyrings/`, `.config/gnupg/` and `.config/op/`; dotenv files `.env`/`.env.*`; `.docker/config.json`; the GitHub CLI token file `gh/hosts.yml` (`GitHub CLI/hosts.yml` on Windows); repository `.git/config` / `.git/config.worktree` (including linked worktrees and bare `*.git` repositories) and git's XDG `credentials`; and credential basenames `.gitconfig`, `.git-credentials`, `.netrc`, `.npmrc`, `.pypirc`, `.pgpass`, `.envrc`, `.dockercfg`, `application_default_credentials.json`, `credentials.tfrc.json`, `.terraformrc` and `terraform.rc`. The write floor inherits the entire sensitive-read credential set above and additionally refuses whole `.git/` directories, git's XDG user-global configuration directory `.config/git/` (git reads its `config` exactly as it reads `~/.gitconfig`, `core.fsmonitor` and `[alias] x = !cmd` included, and `git_status` runs without a card; PR #101) and shell-startup files; `.relavium/` and `.ssh/` are already included in that inherited set. Components are folded for Windows case, trailing dot/space and alternate-stream aliases. The shared [declared-env predicate](../../../packages/shared/src/declared-env.ts) refuses credential/config redirects for subprocesses; it is not a filesystem grant.

Chat uses the full-capability `chat-read-write` host with writes/egress/os gated by the per-tool approval floor: default `ask` shows a card for every governed action and `plan` refuses them ([ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md)). Credential/protected-path refusals remain mode-independent. `read_file` still fails closed on binary/media until its durable-handle host path is wired. Existing tool-fs bounded fd reads and hard-link controls remain, including the scoped [pnpm virtual-store read residual](../../roadmap/deferred-tasks.md). That exemption does not apply to CAS.

Permitted extra-root results remain usable as workspace-relative paths retaining necessary `..`, or canonical absolute paths when a relative representation is impossible across Windows drives. Glob reads accept literal paths as well as `*`, `?` and `**` patterns: the parent prefix before the first metacharacter, or the parent directory of a literal path, is admitted under the same roots and floors. Absolute and workspace-relative paths into selected extra roots obey the same authority. Directory entry names are relative to the requested directory; mention/completion consumers do not anchor them twice. Renderers still treat returned text as untrusted.

### Shared ancestor resolution

`deepestExistingReal(startDir, ops)` in `@relavium/shared` is platform-free. Its injected operations are asynchronous `realpath(path)` and `lstat(path)` (returning `isDirectory()`), `dirname(path)`, and `isMissing(error)`. It climbs only when both canonical resolution and lexical inspection prove an entry missing. Permission failures, EACCES/ELOOP/ENOTDIR, non-directories and existing dangling links refuse with a content-free error. The consumer owns containment and permissions.

CLI tool fs and native `save_to` reuse this algorithm without sharing authority: trusted persistence may write `.relavium/runs`, model tools cannot. `save_to` rejects all Windows drive prefixes, including `C:relative`, before I/O, alongside absolute/UNC/traversal paths.

### Host-issued scratch

The host-only `issueHostScratchRoot({ homeDir, rootDir })` factory issues an opaque descriptor for one exact, existing private subtree beneath the trusted home `.relavium` anchor; `createFsPathPolicy({ workspaceDir, extraRoots?, scratch? })` accepts that descriptor. String paths, TOML and tool arguments cannot construct the authority. `assembleToolEnv({ fsPolicy, scratch })` composes the descriptor with an already admitted policy while retaining its original workspace, selected-root and invocation-grant pins. Reattaching the same descriptor is idempotent; forged or conflicting descriptors refuse. At the filesystem-capability factory an opaque `pathPolicy` takes precedence over string `extraRoots`; those strings do not add to its authority. Host construction performs native pinning I/O; the engine remains platform-free.

Both lexical and canonical containment must hold. Anchor/root identities are pinned and rechecked; anchor/root and descendant directories require owner-only POSIX modes and ownership, and symlink descendants refuse. The descriptor exempts only the ancestor `.relavium` component for accesses inside that exact subtree. Home config/history, every project `.relavium`, siblings/prefixes and nested secret/protected components remain denied. Windows retains the owner-controlled profile/ACL assumption; POSIX-bit checks do not verify Windows ACLs.

Native chat provisions the private session-output lifecycle described [above](#file-tool-inputs-results-and-resource-limits); its opaque reference reader does not add that subtree to ordinary filesystem grants. Automatic global tmp provisioning remains removed without deleting existing directories. [Phase 2.6.N](../../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage) still owns child-artifact provisioning, per-parent isolation, join, cleanup and recovery; the session-output store does not activate that foundation.

### Physical media storage and limits

The filesystem CAS pins its canonical root on the first admitted operation; reads/GC do not create an unused store, and later absence/replacement/retargeting revokes access. Every root pin, file snapshot, owned-file, claim-directory, marker and read identity check compares device and inode as exact bigints taken from one stat. Shards/final descendants cannot be symlinks; files must be regular without extra hard links, with exclusive no-follow temporary ownership, one-fd read identity checks, atomic publication and the same physical containment checked for read, delete and GC. CAS has no pnpm exemption. Handle/port semantics live in the [MediaStore reference](llm-provider-seam.md).

An opened CAS read descriptor may become unlinked when a cooperating publisher atomically republishes the same handle. Reads validate the current root/shard/final-entry floor independently, retain the one opened regular descriptor (at most one remaining link), and verify its bytes against the requested hash before delivery. They do not require the final pathname to retain that descriptor's inode. Temporary ownership and destructive operations retain their stricter identity checks.

CAS deletion is idempotent when a cooperating process has already removed the admitted blob. Only the missing-file unlink outcome qualifies; the pinned root/shard authority is rechecked, and unsafe paths or other I/O failures still refuse. This does not weaken temporary-file cleanup ownership or claim atomic coordination between reference updates and garbage collection.

A pathname stat can itself observe the just-detached regular inode with zero links during concurrent replacement. Non-owning read and publication admission accept that snapshot; temporary ownership, deletion and GC still require one link. On Windows, if native replacement refuses with `EPERM` or `EBUSY`, a publisher performs one independent opened-file/hash verification of the existing winner. Only a valid matching blob satisfies the put; its unpublished owned temp is cleaned up. Missing, corrupt or physically unsafe winners refuse. There is no rename retry or weaker ownership check. A fixture that the OS prevents from replacing an open file proves native refusal, rather than claiming that replacement occurred.

These are owner-controlled storage/cooperating-host controls. Neither pre/post realpath nor final `O_NOFOLLOW` makes parent-directory swaps race-free or supplies a descriptor-relative jail against a hostile same-user process. Windows file-tool reads explicitly refuse an already-planted final symlink before open; Node's ignored Windows `O_NOFOLLOW` supplies no syscall-race guarantee. Native path membership accepts Windows case aliases while refusing sibling and cross-drive escapes. Filesystem grants do not constrain arbitrary subprocess arguments or provide an OS sandbox. Command allowlisting remains independent of file-tool scope.

[ADR-0106](../../decisions/0106-media-publication-requires-bounded-verified-bytes.md) adds independent
store bounds and byte admission. The exact supported format profiles, errors and host API are in the
[media publication contract](llm-provider-seam.md#bounded-verified-media-publication-adr-0106).
`get`, `readRange` and `resolveForEgress` check the actual opened regular fd against the **25 MiB**
object ceiling before allocation and cumulatively during reads, including old-layout blobs and tiny
range requests. Oversized legacy bytes refuse without automatic deletion. `validateMedia` instead
uses an incremental hash/format/count scan without whole-object `get` or base64 materialization.
Both reference stores check range pre-abort and cancellation before delivery; filesystem operations
join their owned fd close and remove listeners. `readRange` still has whole-object backing under
CR-53; this is bounded cancellable delivery, not streaming range delivery. Windows replacement
contention verifies the existing winner through the bounded scanner rather than `get`.

New producers use exclusive owner-private `media-v1.<PID>.<UUID-v4>.tmp` files inside the pinned
root. Automatic `sweepTemporaries({ now? })` has a separate **24-hour** minimum age and requires
the producer PID to be proven absent. A live/reused PID, uncertain/permission-denied probe,
future timestamp, malformed candidate or unsafe entry is retained. An atomic claim preserves
original file identity and producer/claimant nonces. Destructive ownership requires one link;
dead claimant recovery recognizes pre/post-move and post-unlink states without recursive deletion
or stealing live claims. Recovery itself uses an exclusive claimant marker. Producer and offline
maintenance handshakes prevent a new writer from starting inside maintenance. This protocol is
local-device cooperating storage, not a distributed lease or hostile same-user jail.

Marker acquisition retains its captured descriptor identity through joined native close and
post-close ownership admission. A caught acquisition failure removes only its original known
regular one-link marker under the original pinned root; recovery additionally requires the exact
original claim-directory identity. Failed recovery acquisition leaves the claim directory for a
later normal sweep, so claim removal is counted only by successful directory cleanup. Unknown
identity, a replaced entry or revoked root is retained. Secondary cleanup failure cannot replace
the fixed primary acquisition error or expose native diagnostics.

New `media-claim-v2` records encode native bigint device/inode identities as bounded
canonical unsigned 64-bit tokens. Claim creation, post-move admission and final recovery
revalidation compare these exact identities without a Number conversion. Node reports a
64-bit file ID with its top bit set as a negative bigint; its token is the unsigned value
(`BigInt.asUintN(64, …)`), so such a temporary can be claimed, and every other value keeps
its token. Existing v1
claims retain their safe-integer/canonical validation; an ambiguous unsafe historical
token is retained, never promoted to deletion authority. Producer, maintenance and
recovery-marker layouts are unchanged. This targeted identity check supplements the
existing cooperative root/path floor; it does not upgrade that floor to a hostile-parent jail.

`pruneLegacyTemporaries({ legacyOffline: true, force: true })` requires **both** strict boolean
acknowledgements before mutation. It refuses the entire maintenance operation before any legacy
deletion if a new producer is live or uncertain. It admits only the two historical ownerless
grammars: root `stream.<UUID>.tmp` and one two-hex shard containing `<62-lowercase-hex>.<UUID>.tmp`.
Other suffix matches, symlinks and special entries do not acquire authority. An unrecognized
`media-maintenance-` prefix is not an unrelated stray: producer admission refuses it with
`maintenance_active`, offline maintenance refuses it with `owner_unknown`, and normal sweeping
retains it as `malformed`. An unknown owner or future protocol never acquires automatic deletion
authority. The flags acknowledge that old binaries, which have no producer records, are stopped. The
[CLI maintenance command](../cli/commands.md#relavium-media-prune-temporaries) fixes the global CAS
destination; absence reports zero without provisioning it or opening config/history/key services.
Normal temporary sweeping is independent of published-object reference GC and active run filters.

Both maintenance methods return `{ removed, retained, reasons }`, counting a claim plus its blob
as one candidate. For concurrent dead-claim recovery, the successful final claim-directory
removal accounts for that candidate, even when that recovery first retained a live peer's
marker and the peer subsequently removed the blob. After identity-checked removal of its
own marker, a losing recovery treats the peer's directory removal as contention rather than
I/O failure. Earlier marker/identity admission, pinned-root revocation and non-missing I/O
errors retain their refusal semantics. Retained reason counts sum to `retained`. Fixed reasons are `too_young`,
`future_timestamp`, `owner_live`, `owner_unknown`, `claimant_live`, `claimant_unknown`, `malformed`,
`unsafe_entry`, `identity_changed`, `legacy_offline_required`, `io`.
Arbitrary unrelated strays and published blobs are not candidates. `MediaTemporaryMaintenanceError`
has fixed `flags_required`, `producer_active`, `owner_unknown` or `maintenance_active` reasons;
physical root failures remain `MediaStoreFilesystemError`. No path, bytes or native error detail
is added to the public report. Step 6's cumulative review and native-platform gates separately
certify these mechanisms; this description does not infer Windows execution from portable tests.

## Where tools run

Built-in tools execute inside `@relavium/core`. On the desktop the engine and its tool dispatch run in the **WebView's JS runtime** (a Tauri WebView has no backing Node context); privileged side-effects are delegated to the Rust core through explicit Tauri commands — the authenticated LLM HTTPS egress goes through the `llm_stream` command ([ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)), and `run_command` and similar shell executions spawn real OS child processes through the shell plugin under the allowlist. In the CLI and VS Code surfaces the same tools run in the Node.js host process. What is identical across surfaces is the **engine-level tool contract** — the dispatch semantics and the documented result shapes — because the engine is shared. What varies is the **execution location** (above) and **which host capabilities are wired, and their posture** — e.g. the CLI's approval-gated `chat-read-write` `relavium chat` profile (governed actions denied in the default `ask` mode), the `read_file` binary/media fail-close until a media store is wired, and the active fs-scope tier. Those are host- and phase-specific and are governed by their authoritative ADRs (the [CLI-host note](#filesystem-permission-tiers) above, [ADR-0055](../../decisions/0055-cli-host-capability-seam-tool-environment-factory.md), [ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)), **not** restated as a cross-surface guarantee here: a tool that is *available* behaves and returns identically everywhere, while its *availability* is never promised to be uniform. See [../../architecture/execution-model.md](../../architecture/execution-model.md) and [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md).

Because `@relavium/core` has **zero platform-specific imports**, the engine cannot itself touch the filesystem, spawn a process, or open a socket. It owns the tool **policy and dispatch** (registration, exact-match resolution, argument validation, the guardrails below, result bounding, untrusted-data tainting) and performs every side effect through a host-injected **`ToolHost`** capability seam — the same purity seam as the `read_file` interpolation filter ([ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)'s injected transport, generalized). The seam, the dispatch lifecycle, and the `ToolDef` shape are canonical in [tool-registry.md](tool-registry.md); the decision is [ADR-0037](../../decisions/0037-engine-tool-execution-boundary.md).

## Notes, skills, Git inspection and planned file-structure tools — MVP-5

MVP-5 introduced the Git inspection, Notes, Skills and structural file tools. The
decisions are [ADR-0154 (the policy of asking in auto)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md)
for `git_inspect` and the approval behaviour, [ADR-0153 (Relavium keeps project and global notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md)
for the note tools, [ADR-0152 (skills are a catalog the model and the user can open)](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md)
for the skill tools and [ADR-0155 (file changes are snapshotted and can be undone)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md)
for the file-structure tools. The builds are MVP-5 units
[2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md), [4](../../roadmap/phases/mvp-5/unit-4-notes.md),
[5](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md) and [6](../../roadmap/phases/mvp-5/unit-6-undo.md). These entries describe the implemented contracts. This page is the catalog's home: the **registry rows** (id, grant, advertise rule, governance class,
approval per mode), the argument schemas, the bounds and the fixed result texts of the note and skill tools. Their
behaviour in full (the quote rule, the capture policy and the auto-save content gate, the confinement steps, the active-set
caps) is owned by the [notes reference](../cli/notes.md) and the [skills reference](../cli/skills.md), which this page does
not restate.

The registered catalog, in code order (`BUILTIN_TOOL_IDS`, sorted by code unit): `ask_user`, `author_workflow`,
`delegate_task`, `delegation_control`, `delegation_status`, `delete_file`, `edit_file`, `find_files`, `git_commit`,
`git_inspect`, `git_status`, `http_request`, `invoke_agent`, `list_agents`, `list_directory`, `list_workflows`, `make_directory`,
`mcp_call`, `move_file`, `notify`, `propose_note`, `read_clipboard`, `read_file`, `read_media`, `read_skill_file`,
`recall_note`, `run_command`, `run_workflow`, `save_agent`, `search_files`, `text_perspectives`, `use_skill`,
`web_search`, `write_file` (34).
`git_status` stays. The ADR-0128 receipt labels and the `approval_decisions.tool_label` set derive from this list
automatically. When the catalog changes, update tests for the count and order in the same commit (`builtins-identifier-order.test.ts`, `builtins.test.ts`, `registry.test.ts` and
`builtin-model-schema.test.ts` in `packages/core`, and `default-agent.test.ts` in the CLI).

### Governance and approval, per tool and mode

A tool is **governed** when its policy carries an action class (`fs_write`, `process`, `egress`, `os`); only a governed
call reaches a card. Behaviour in each chat mode ([ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md)
owns the modes):

| Tool | Class | `plan` | `ask` | `accept-edits` | `auto` |
|------|-------|--------|-------|----------------|--------|
| `git_inspect` | none (C0, ungoverned, like `git_status`) | runs | runs | runs | runs |
| `list_agents`, `invoke_agent`, `delegate_task`, `delegation_status`, `delegation_control` | none (delegate) | offered | offered | offered | offered |
| `save_agent` | `fs_write` | hidden and refused (`plan mode is read-only`) | refused (`gate_required`) | refused (`gate_required`) | refused (`gate_required`) |
| `author_workflow` | `fs_write` | hidden and refused (`plan mode is read-only`) | once for each call | once for each call (the `.relavium` target is protected) | always asks (the `.relavium` target is protected) |
| `list_workflows` | none, needs explicit sharing | read selected names | read selected names | read selected names | read selected names |
| `run_workflow` | none (generated YAML runs read-only inline; a saved slug is only a request) | offered; inline runs read-only, a saved slug still confirms | offered; inline runs read-only, a saved slug still confirms | offered; inline runs read-only, a saved slug still confirms | offered; inline runs read-only, a saved slug still confirms |
| `recall_note`, `use_skill`, `read_skill_file` | none | runs | runs | runs | runs |
| `propose_note` | none; the capture policy decides, never a card | inbox | inbox | inbox | saved at once when the auto-save content gate passes (project scope only), else inbox |
| `make_directory`, `move_file`, `delete_file` | `fs_write` | hidden and refused with `plan mode is read-only` | fresh **Once** approval for each call | an exact operation covered by undo may run without a card (D99). An uncovered call asks **Once** and shows `undo_uncovered` | the same rule as `accept-edits` |

The `propose_note` row is the default setting (`[notes].capture = "mode"`); the full table of capture setting by mode, the auto-save
content gate and the live admission and disk-resume rules are in the [Notes reference](../cli/notes.md#3-capture-policy). Both tools require an available store, interactive host, enabled memory and a positive Notes index budget. `capture = "off"` removes proposal while permitting recall.

For the three structural tools, **no card** has the exceptions `write_file` has, and no more:

- a target on the protected-path floor is refused in every mode (the lexical arm returns to the model with a fixed text,
  the credential and resolution arms stay fatal, as in [Refusals that return to the model](#refusals-that-return-to-the-model));
  a **move names two paths and both are tested**;
- a path the instruction-file write floor names (`AGENTS.md`, `AGENTS.local.md` and the other instruction paths of
  [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md)) always
  asks, in every mode: the card offers once only, no remember and no always, and nothing is cached;
- a delivered saved result is asked about, not waved through, as for `write_file` in `accept-edits` (ADR-0130); `auto` has
  no such check today, and giving it one is the consistency fix of unit 2 (ADR-0154), after which all file tools agree;
- a call the undo store does **not** cover asks even in `auto` (and in `accept-edits`), with the why code `undo_uncovered` (in `ask` every structural call asks and its card's code is `mode_ask`, covered or not): `[undo].enabled = false`, a file
  over 8 MiB, a full or unavailable store (a stated reason on the card; the call itself is valid, not refused). Whether a call is covered is a
  typed fact set by the host's file capability when it prepares the call, never anything the model wrote.

That `accept-edits` and `auto` do not ask for these tools while undo covers them is the change ADR-0155 makes to ADR-0130,
whose last alternative ("auto-approve edits everywhere, with undo") rejected the idea only until an undo mechanism existed;
ADR-0155 supersedes that rationale and not the decision (`ask` stays the default and keeps a card for every write). The card
of a structural call reuses the existing card and carries one host-written row, `Undo: covered` or
`Undo: not covered (<reason>)`.

### `git_inspect` — read-only, typed git

Replaces `git_status` in the default chat grant. The model chooses from a closed set and can supply neither a flag, nor an
option, nor a revision that names a file's bytes. **This section is the canonical home of the tool's schema**;
[ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §2 decides what it
guarantees and links here instead of restating the fields, and the unit plan builds it.

**Arguments** (a strict object; validated before any process is built; no field is a risk label):

| Field | Bound |
|-------|-------|
| `op` | required: `status`, `log`, `diff` or `show` |
| `rev` | optional; one revision of at most 100 characters, or one range (two revisions joined by exactly one `..` or `...`, `log` and `diff` only, at most 203 characters). `log`: the starting point (default `HEAD`). `show`: the commit (default `HEAD`). `diff`: what to compare (absent means the working tree against the index) |
| `paths` | optional on all four operations; 1 to 32 entries, each at most 4,096 UTF-8 bytes. Each entry is a literal workspace-relative path. |
| `staged` | optional boolean, `diff` only, default `false`. When true it compares the index with `HEAD` and rejects a supplied `rev`. |
| `stat` | optional boolean, `diff` and `show` only: a change summary and no patch; default `false` |
| `maxCount` | optional integer 1 to 100, `log` only; default 20 |

An argument that does not belong to the `op`, an unknown field and any value outside its bound are refused as
`invalid_args` naming the field path.

**The revision grammar** (strict, and this page is its home). One revision is **at most 100 characters in all** (the `~` and `^`
suffixes included) and matches `^(?=.{1,100}$)[A-Za-z0-9_][A-Za-z0-9._/+-]*(?:[~^][0-9]{0,3}){0,4}$` and contains no `..`; a
range is two such revisions joined by exactly one `..` or `...` (at most 100 + 3 + 100 = 203 characters). There is no `:`, no `@`, no `{`, no whitespace or control character, no backslash and no glob
character. The host resolves each admitted endpoint to a full commit object ID before any history or patch command. A
range retains its original operator with the two resolved commit IDs. This check accepts a tag that resolves to a commit
and refuses a noncommit revision with a fixed error. Tool operands cannot select arbitrary blobs.

Each `RepoPath` is written with reviewed POSIX separators. Drive-qualified, absolute and parent paths, controls,
backslashes, colons, tildes and glob characters fail validation. A model-supplied `paths` entry must pass the physical
read floor at the admitted workspace root before any Git operation. Names returned by Git pass that same floor before
exposure. A host without the path floor or a supported Git executable makes the tool unavailable.

**Host preparation.** Use an absolute, real executable chosen from trusted absolute PATH entries outside the containing
worktree and other writable project roots. Use that same executable for preparation, enumeration and result production.
Recheck its identity before spawning. The host chooses the Git discovery ceiling at the parent of the admitted checkout
and owns the base directory and environment. The `git-readonly` profile disables optional locking, pager, hooks,
fsmonitor, external diff and text conversion, signature verification in history projections, prompts, network transports
and lazy object fetching, and operator or system Git configuration. Git's unsafe-owner check remains effective.
The selected executable's route and endpoint must stay outside admitted project roots. Each directory on the route is
checked by identity as well as by path. The profile uses an empty filesystem-monitor value to disable helper hooks across
the supported Git versions.
Git below 2.32 is unavailable for both read tools and is reported in `/doctor`. See the
[registry contract](tool-registry.md#proposed-registry-and-host-additions--mvp-5). The
[Git revision verification reference](https://git-scm.com/docs/git-rev-parse) documents commit resolution.

Before a working-tree status or diff, the host pins the checkout's local configuration files and
checks the key names using Git's own config reader with includes disabled. The affected operation
returns a fixed refusal when local configuration declares includes or external clean or process
filters. History and index-only operations remain available. The host checks the configuration
pins before native entry and after the Git child closes. See [Git config sources](https://git-scm.com/docs/git-config#FILES)
and [Git attributes and filters](https://git-scm.com/docs/gitattributes#_filter).

**Scoped output.**

1. Status uses porcelain v2, NUL records, individually listed untracked names and workspace pathspecs. Verify the Git-reported checkout against the admitted containing repository and the prefix against
   the pinned workspace. Normalize paths to workspace-relative literals, screen every path-bearing record and exclude
   any out-of-scope or protected name. Branch headers may contain ordinary untrusted branch metadata. Explicit status
   paths are checked and narrow the query. Both records survive when a staged deletion and an untracked replacement
   refer to the same admitted path. The omission count counts distinct names. [Git status format](https://git-scm.com/docs/git-status#_porcelain_format_version_2)
2. The fixed log format emits commit metadata without e-mail addresses. The pathspec limits history to the workspace
   or its admitted explicit paths. Treat commit subjects as untrusted text.
3. Diff and show first list changed names using the same read-only flags, revision endpoints and path semantics as the
   final operation. Disable rename detection on both passes. Filter each name against scope and the read floor.
   Pass the surviving names as an explicit literal list to the bounded patch or stat. If nothing passes, emit no patch
   or statistics. Verify the raw path records from the result-producing invocation before releasing its patch or stat.
   Unstaged merge conflicts can repeat a name and use two-parent raw records. Each distinct path passes the same read floor.
   Reject multiply linked working-tree files under the same read floor. A merge show uses first-parent names and
   statistics through this same filter. It reports the
   first-parent basis and omits a combined patch. The first pass handles both narrowed and unrestricted requests.
4. Refuse truncated, malformed or inconsistent path metadata with fixed text. The read tool exposes no raw metadata
   from refused or filtered records. The result reports `omittedPaths` for status, diff and show and includes the
   count in the footer when nonzero. The counter can reveal that a path was withheld. Limit patches and stats to 200
   admitted paths and apply one 30-second budget across at most five subprocesses after the cached version check. The process output, byte limits and
   ordinary untrusted-result bounding remain in force. [Git diff options](https://git-scm.com/docs/git-diff)

`status`, `diff` and `show` return the existing process result shape plus `omittedPaths`. An unknown or unavailable
target has a fixed refusal, consistent with the file-tool read floor. Command failures may expose fixed classifications.
No raw path from preparation is added to a model-visible error.

**`git_status`, hardened in place.** The legacy model schema still exposes only its operation. Frozen built-in grants
and authored agents use the same executable profile, version floor and checked status and diff output. The config-only
argument channel accepts the documented read projections (`--short` for status, `--oneline` for log, and
`--stat` or `--name-only` for diff). Any other argument receives a fixed validation refusal before dispatch. The
same typed implementation owns path enumeration and filtering for both tool IDs. Retain the process result shape for
existing admitted callers.

### `propose_note` and `recall_note`

These built-ins dispatch through separate interactive session delegates. The agent must grant each tool.
`memory: none` and `[notes].index_tokens = 0` withhold both. `[notes].capture = "off"` withholds proposal
only. Workflow nodes, delegated children, one-shot calls and non-interactive sessions have no Notes
delegates. See [Notes](../cli/notes.md#6-the-two-model-tools) for the request shapes, fixed results, capture
policy, and retention rules. Tool events carry closed summaries and empty inputs. Saved session tool
structure carries only the names and outcomes. The session exporter omits the tools.

### `use_skill` and `read_skill_file` — skills through a host delegate

Also delegate-backed and not governed (they read approved, confined files). Offered only when `[skills].enabled` is true and
the **catalog is non-empty** for the session; a project skill reaches the catalog only after the same content-hash consent as
an instruction file, so a surface with no approved skill never advertises either tool. The host delivers the text: the model
has no read authority over `.relavium/**`, and `read_file` is not the path to a skill.

```ts
z.object({ name: z.string().regex(/^[a-z0-9-]{1,64}$/) }).strict();                                              // use_skill
z.object({ name: z.string().regex(/^[a-z0-9-]{1,64}$/), path: z.string().min(1).max(256) }).strict();            // read_skill_file
```

`use_skill` takes a name only (the person's own `/skills <name> [args]` is a different door). It returns the skill's body as **one host-framed block** (front matter removed, sanitised, clipped with the loud truncation marker; the frame carries `origin="skill"`, the name, the token count and whether it was cut), so the model has it in the same turn, followed by one host line `Files in this skill folder: <relative paths, at most 30>` *(proposed — OD-U5-5)*. It records the activation as a content-free row of
the session's active set (path, hash, sequence); the frame, the line and the row are the skills reference's §5 and §6. `read_skill_file` returns one UTF-8 text file of at most **128 KiB** from
the skill's own folder; a larger file is refused, never cut, because the consent hash covers the whole file. A refusal is one fixed text per class and never says why, so a refusal is not an oracle for consent state or for the file system:

| Tool and case | Text |
|---|---|
| `use_skill` or `read_skill_file`, any failure of the name (unknown, skipped, changed, not approved, over the active-set caps) | `That skill is not available.` |
| `read_skill_file`, a path that is outside the folder, absent, sensitive, binary or not a regular file | `That file is not available.` |
| `read_skill_file`, a file over 128 KiB | `That file is larger than 128 KiB and was not read.` |

The confinement rules, the active-set caps (items and scoped rules) and the per-turn limit on `use_skill` calls are the skills reference's §5 and §6 and [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md); this page states none of them a second time.

**Neither tool executes anything.** A script a skill mentions runs only through `run_command`, and so through the ordinary
command card and class rules; a skill's `allowed-tools` is ignored with a visible warning, because a skill cannot grant a
tool. The session export drops both from a node's `tools:` as it drops `ask_user` (a workflow node has no catalog).

### `make_directory`, `move_file`, `delete_file` — file structure with an undo copy

Structural operations the model otherwise reaches only through `run_command` (a card each time, and no way back). All three
are **governed `fs_write`** tools (`effect` tier 3 like `write_file`, so journaled), hidden in `plan` and in a headless chat as
`write_file` is, and each passes every check a prepared write passes: the lexical and canonical scope, the protected-path
floor, the sensitive-read floor, the invocation path policy and the stage-inventory identity capture. They use plain
filesystem calls on already-admitted canonical paths; none publishes new bytes, so none uses the native write adapter.

```ts
z.object({ path: z.string().min(1) }).strict();                       // make_directory   (each path at most 4,096 UTF-8 bytes)
z.object({ from: z.string().min(1), to: z.string().min(1) }).strict();  // move_file
z.object({ path: z.string().min(1) }).strict();                       // delete_file
```

| Tool | Does | Refuses |
|------|------|---------|
| `make_directory` | creates the directory and any missing parents inside the scope; an existing directory is a successful no-op. Result `{ path, created }` | an existing non-directory; any floor or scope refusal; a link in the chain |
| `move_file` | moves **one regular, single-link file** on one filesystem, by creating the new name with a hard link (which fails if `to` exists) and then removing the old name; **no overwrite**; `to`'s parent must already exist. Result `{ from, to, bytes }` | `to` exists; `from` missing, a directory, a link, hard-linked or special; another device; either path protected, sensitive-read or out of scope; a volume or file system without hard links (some Windows volumes, some network shares; recoverable, with a reason) |
| `delete_file` | unlinks **one regular, single-link file**. Result `{ path, bytes }` | a directory, a link, a hard-linked or special file; missing; protected, sensitive-read or out of scope |

Files only and no recursive delete, because a directory tree has no cheap exact pre-image; no overwrite, because an
overwriting move is a delete plus a write that can half-complete. Deleting a directory is not offered, and `rmdir` through a
command keeps asking. The undo copy of a file is capped at 8 MiB: a larger file is still valid, but **not covered**, so the
call asks (the reasons a card can name are `undo store full`, `undo is off`, `undo store unavailable` and `file over 8 MiB`).
A call prepared as covered whose undo copy then cannot be kept is **not applied** and returns the recoverable text
`the operation was not applied: its undo copy could not be kept`, because the approval was given on the premise of coverage;
nothing is changed. The capture order, the store, `/undo` and the conflict rule (restore only while the file still equals
the state recorded after the operation) are ADR-0155's. The honest scope of undo is **the agent's own file tools**: a file
changed by a command is not covered.

**The model is not told that undo exists.** The three descriptions end `Prefer this to a shell command.` and say nothing about
reversal, because telling the model would invite the careless delete undo is meant to forgive.

**Refusal texts.** Every refusal names a reason and never a resolved path, and the protected-path one is the same whether or
not the target exists. The scope text is the existing `the path escapes the allowed filesystem scope`. The protected-path text
of the lexical arm (recoverable) names the called tool, in place of `write_file`'s `PROTECTED_PATH_REFUSAL`:
`<tool>: this path is protected and cannot be changed; choose a different path`. The other causes in the table above each
get one fixed sentence of the form `<tool>: <reason>` (for example `move_file: the destination already exists`); their final
wording is pinned by unit 6 *(proposed — OD-T2)*. A person's refusal on a card is the ADR-0117 `user` text and the mode refusal is the
`mode` text, both unchanged.

### Input bounds for the new tools

Added to the byte-bound table in [Tool input bounds](#tool-input-bounds) when the tools ship, under the same rule (inclusive
UTF-8 bytes, checked before policy-target construction, confirmation, effect preparation or host work):

| Argument | Maximum |
|----------|---------|
| `make_directory.path`, `move_file.from`, `move_file.to`, `delete_file.path` | 4,096 bytes each; required and non-empty |
| `git_inspect.rev` | 100 characters for one revision (203 for a range), in the revision grammar above |
| `git_inspect.paths` | 32 entries, each at most 4,096 bytes and a plain relative path |
| `git_inspect.maxCount` | 100 (default 20) |
| `propose_note.scope` | `project` or `global` |
| `propose_note.summary` | 1–120 code points, one line (transport backstop 480 UTF-16 units) |
| `propose_note.body` | 0–600 code points and 2,048 bytes, one line, optional (transport backstop 2,400) |
| `propose_note.quote` | 12–300 code points after normalisation (transport backstop 1,200) |
| `recall_note.id` | `p-` or `g-` plus 8 hex digits; exactly one of `id` and `query` |
| `recall_note.query` | 3–200 code points (transport backstop 800) |
| `use_skill.name`, `read_skill_file.name` | 64 characters, `^[a-z0-9-]{1,64}$` |
| `read_skill_file.path` | 256 characters |

### Availability in the default chat grant

The built-in chat definition grants eleven tools, including the typed Git inspector and both Notes
tools. At runtime the host admits each Notes delegate according to the [Notes reference](../cli/notes.md#6-the-two-model-tools).
Resumed definitions are recognised by the exact frozen prompt and grant, and receive the current
built-in tool additions without rewriting their saved configuration. Authored definitions retain
their declared grants. The remaining additions are gated by their owning MVP-5 units.

### Details left to the owning units' design reviews

The final field names and caps above; whether `propose_note` is journaled (its store is host-owned, deduplicated and
reviewable, so the baseline is not); the `ToolPreview` kind of a move and a deletion; the exact `core.hooksPath` value the host chooses (a path that holds no hooks, on every platform); and the final wording of the structural refusals (OD-T2). The note tools' inputs follow the
maintainer's ruling of 2026-11-29 (the model writes `summary` and `body`, the quote is the evidence); the notes reference and
ADR-0153 own the rest of their behaviour.

- **OD-T1.** The field names, caps and counts of the new tools on this page are the baseline and become final only when the owning unit's design review has confirmed them. Recommendation: keep them; a change is made here and in the unit plan in one commit.
- **OD-T2.** The final wording of the fixed refusal sentences of the three structural tools (`<tool>: <reason>`). Recommendation: one short sentence per cause, pinned by unit 6 in a test, never naming a resolved path.

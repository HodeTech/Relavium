# Instruction files

> Status: Unit 3 accepted on `development`. [ADR-0151 (instruction files)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) is Accepted. [ADR-0149 (the labelled context region)](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) is accepted and implemented on `development`. The build plan is [unit 3 of MVP-5](../../roadmap/phases/mvp-5/unit-3-instruction-files.md).
> Last updated: 2026-12-20

**Implementation evidence — 2026-11-30.** See the [Unit 3 acceptance record](../../roadmap/phases/mvp-5/implementation-log.md#u3-local-acceptance).

- **Surface**: the interactive CLI (the Home and `relavium chat`) and the plain and `--json` drivers. One-shot `-p` belongs to [Unit 7](../../roadmap/phases/mvp-5/unit-7-input-and-entry.md).
- **Decisions**: D86 (the carrier is a labelled user-role region), D87 (risk-gated re-consent and the drift budget). Security floor S1 to S5, S8, S14 of the milestone.
- **Related**: [skills.md](skills.md) (scoped rules, nested files and skills share this page's ledger and sheet), [notes.md](notes.md), [chat-session.md](chat-session.md), [commands.md](commands.md), [command-permissions.md](command-permissions.md), [surface-language.md](surface-language.md), [config-spec.md](../contracts/config-spec.md) (the `[instructions]` schema), [agent-session-spec.md](../contracts/agent-session-spec.md) (the region and its capture), [sse-event-schema.md](../contracts/sse-event-schema.md) (the event), [security-review.md](../../standards/security-review.md).

This page is the canonical home of how a repository's and an operator's **instruction files** reach the model: which files, how they are found and read, how consent to their content is recorded and asked again, what the model is told about them, and what the person sees and can undo. It states behaviour, formats and exact strings; why is in ADR-0151. The `[instructions]` schema, the event, the region and the tables live in their own canonical files (their *Proposed … MVP-5* sections) and are linked, not copied.

**Evidence boundary.** The [implementation log](../../roadmap/phases/mvp-5/implementation-log.md#u3-local-acceptance) records local measurements and their scope. Published studies are cited by arXiv id and one neutral finding; they are *published, not reproduced by Relavium; read from the abstract and figure captions*, and Relavium measures its own. **2602.11988**: an evaluation of repository-level context files found they do not generally improve task success and raise inference cost by over 20% on average. **2610.30571**: in 40 constructed projects (320 runs, two agents) the agents followed a stale instruction file in 90.1% of choices; one sentence giving the code precedence raised code-following from 4.2% to 91.4%. **2608.11095**: across 247,694 instruction lifetimes in 1,867 repositories agent instruction files grew nearly monotonically, more than tripling over their lifetime (+226%). **2601.20404**: an observational comparison on 124 pull requests in 10 repositories found an AGENTS.md file associated with lower median runtime (28.64%) and fewer output tokens (16.58%) with comparable task completion (association, not cause). They are why the budgets are small, why one priority sentence is fixed, and why the doctor looks for stale references; no quality gain is claimed.

## 1. The files and their layers

An instruction file is **data from a file, advice to the model**: never a command and never `system` text ([ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) stands). It cannot set a mode, an allowlist, a grant, a scope, consent, confinement, a capture policy or a budget above the operator's (S8): a file naming them is only prose.

| Layer | Name and place | Written by | Consent |
|---|---|---|---|
| `project` | `AGENTS.md` in every directory of the chain ([§2](#2-work-root-and-the-chain)); the open convention name | the repository | by content hash ([§5](#5-the-risk-gate)) |
| `local` | `AGENTS.local.md` in the same directories; meant to be git-ignored, but inside the tree, so not trusted by location | the person | the same |
| `extra` | each name in `[instructions].extra_files`, looked up in the same directories; operator-only, so Relavium names no other tool's convention | the repository | the same |
| `rules` | `<dir>/.relavium/rules/*.md` of each chain directory that has one; host-delivered, because the model can neither read nor write `.relavium/**`. Only a file **without** a `paths` key is always-on and covered here | the repository | the same |
| `rule` | a scoped or manual-only rule (a `paths` header), delivered when it activates; owned by [skills.md](skills.md) | the repository | the same, asked at the session's sheet with its hash |
| `nested` | an `AGENTS.md`, `AGENTS.local.md` or extra file found below `cwd` when a tool touches that subtree; owned by [skills.md](skills.md) | the repository | the same, asked on the same sheet in the middle of the turn |
| `global` | `~/.relavium/AGENTS.md`, when `[instructions].load_global` | the operator | notice only in interactive chat; exact approval for headless ([§6](#6-the-ledger-and-the-baselines)) |
| `skill` | project skills and their `SKILL.md`: the same ledger and sheet, owned by [skills.md](skills.md) | the repository | the same |

**One set of names.** These eight layer names are the ledger's `layer` field and the values of the code type `InstructionKind` (descriptive name; the exported name is fixed by the unit's design review). Unit 3 loads `project`, `local`, `extra` and `global`; unit 5 adds `rules`, `rule`, `nested` and `skill` to the same bundle, ledger and sheet. No other name for the layers exists in the plans.

Not instruction files: Notes ([notes.md](notes.md)), the agent's `system_prompt`, a workflow node's prompt. **A workflow node gets no default injection** (an explicit field may come later); `relavium agent run`, every workflow node and every `invoke_agent` child get **`instructions: off` stated explicitly at each call site** (no bundle is built; ADR-0151 OD-I5), and an `invoke_agent` child inherits nothing.

## 2. Work root and the chain

`resolveWorkRoot(cwd)` is shared by instructions, Notes, skills and undo. Legacy permission cleanup still uses `projectStateRoot`. See [command permissions](command-permissions.md#legacy-grant-cleanup).

1. Take the canonical `cwd` (`realpath.native`); everything below uses it.
2. **No project.** When `cwd` is the canonical home, an ancestor of it (`/Users`, `/home`) or the file-system root, `resolveWorkRoot` reports **no project** (`via: 'none'`) and nothing below walks anywhere. In that directory project-scoped instructions, rules, skills and Notes are **off**; the global layers (`~/.relavium/AGENTS.md`, the global skills, global Notes) still apply; one notice says so ([§7](#7-notices)); `/context` says `not a project folder`.
3. Walk upward from `cwd`, itself included. The first directory holding `.git`, **a directory or a file** (worktrees and submodules have a file), is the **work root**. The walk **stops before `$HOME`**: the home directory is never a root and nothing above it is considered; the walk is bounded at 64 components and compares against the canonical home.
4. No `.git`: the work root is the parent of the nearest `.relavium/` found by the existing `findProjectConfigDir` (which never treats `~/.relavium` as a project).
5. Neither: the work root is `cwd` alone, with **no upward walk** (a folder inside the home that is not a repository is a project of one directory).
6. The **chain** is every directory from the work root down to `cwd`, root first, **at most 32 directories**: when `cwd` is deeper, the chain is the nearest 32 to `cwd` (the cut is at the root end and `/context` says so). A directory that is, or is inside, `~/.relavium` is never part of a chain. No directory **below** `cwd` is scanned at session start (nested files are lazy, [skills.md](skills.md)).

## 3. Discovery

1. **Three orders, stated once here; every other document links to this list.**
   - *Candidate (discovery) order*, in each chain directory: `AGENTS.md`, `AGENTS.local.md`, each `extra_files` name in config order, then the `.relavium/rules/` directory from Unit 5 (its `*.md` sorted by name). Then the global file. For the exact instruction filenames, an absent name costs one failed lookup and there is no directory listing. The first candidate to reach a file wins the dedupe below.
   - *Selection order* (who is kept when the budget bites, [§10](#10-budget-and-loud-truncation)): closest directory first (`cwd`, then toward the work root); inside a directory `AGENTS.local.md`, `AGENTS.md`, the extras, then the rules; the global file last.
   - *Presentation order* (the order in the request, [§9](#9-what-the-model-sees)): outermost first: the global file, then from the work root down to `cwd`; inside a directory `AGENTS.md`, the extras, then `AGENTS.local.md` **last**. Always-on rules are a section of their own after the instructions, in the same outermost-first order.
   - So the person's own `AGENTS.local.md` is selected first and read last: **the more specific text is kept first and read later.** "Last wins" is advice to the model (the advisory sentence of ADR-0151 says later frames are more specific), never a mechanical override, and no file has a priority key of its own.
2. **Dedupe.** A candidate is identified by `dev:ino` taken as `bigint` from its descriptor plus the folded name (`foldPathComponent`), so a case-insensitive filesystem cannot present one file as two. A second path to the same file is dropped and noted as `also at <path>`; the outermost path is the displayed identity.
3. **A symlink is followed only when its final canonical target is inside the work root**, outside `.relavium` and `.git` segments and the sensitive-read floor. The global file requires a regular file reached through the operator home and refuses a symbolic link as the file itself. Anything else is refused as `outside_root`: a repository cannot point `AGENTS.md` at `~/.aws/credentials` and have the host hash and send it. The ledger keeps a digest of the canonical target (`real`), so a retargeted link is a risk signal.
4. A name that exists but is not a regular file is `not_regular`. The open never blocks (`O_NONBLOCK` where the platform has it) and never follows a link at the final component of the resolved path (`O_NOFOLLOW`).

## 4. Reading and hashing: one descriptor, the same bytes

**A new reader.** The existing regular-file reader (`readRegularFile`) refuses every symbolic link, so it cannot follow a jailed link; the jailed-symlink reader below is **new code** with its own corpus and security sitting. The ledger and the baseline copies are never links and keep reading through `readRegularFile`.

Per candidate, in its own `try`:

1. `lstat`; resolve per §3; open with `O_NOFOLLOW` (on Windows the `lstat` and the descriptor check carry it); `fstat` the **descriptor**: a regular file of at most **256 KiB**. Larger is `too_large`, never read partly (a hash of a prefix would name no file).
2. Read at most `size + 1` bytes. More than `size`, or a second `fstat` showing another size or modification time: `changed_while_reading`.
3. **Hash once** (SHA-256 over the raw bytes, lower-case hex) and decode that same buffer as UTF-8: a BOM is removed; invalid UTF-8 or a NUL byte is `not_text`. The decoded text goes through the **model-bound sanitiser** of [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) §7 (tag characters removed and counted; zero-width, bidi and other format characters, C0 and C1 controls, U+2028/9 and lone surrogates escaped as `<U+XXXX>`; a joiner inside an emoji sequence and a keycap or emoji `U+FE0F` kept; a CRLF folded to LF), then the token estimator, then the budget. **No second read ever happens.** The hash identifies the raw file; **what the model receives is a pure function of the hashed bytes** (S2: not the bytes themselves, because the sanitiser transforms them).
4. Close. The estimate is cached by hash for the session.

**Per-source isolation.** A failure is the source's, never the session's: the source is skipped with one closed reason, counted in `session:context_loaded` and listed in `/context`; the chat starts. The reasons, with the words `/context` shows after `skipped ·`:

| Reason | Words | Reason | Words |
|---|---|---|---|
| `by_choice` | `by choice` (the person skipped the sheet) | `not_text` | `not text` |
| `not_approved` | `not approved` (headless: `not approved (headless)`) | `outside_root` | `outside project` (a link out of the root, or to a private path) |
| `revoked` | `revoked` | `empty` | `empty` (whitespace only) |
| `unreadable` | `unreadable` | `changed_while_reading` | `changed while reading` |
| `not_regular` | `not a regular file` | `bad_header` | `bad header` (a rule or skill) |
| `too_large` | `too large` | `over_budget` | `no room in the budget` |
| `off` | `off` (`--no-instructions` or `enabled = false`) | | |

```ts
// descriptive names; the exported names are fixed by the unit's design review
type InstructionKind = 'project' | 'local' | 'extra' | 'rules' | 'global' | 'skill' | 'rule' | 'nested';  // = the ledger's `layer`
interface InstructionSource {
  layer: InstructionKind;
  path: string;                 // work-root-relative, '/'-separated, sanitised; global: '~/.relavium/AGENTS.md'
  alsoAt?: string[];
  sha256: string; bytes: number; real: string;     // hex64 each; `real` digests the canonical target
  tokens: number;               // of the sanitised text, before any cut
  tokensSent: number;           // after the budget
  status: 'loaded' | 'cut' | 'skipped';
  skip?: 'by_choice' | 'not_approved' | 'revoked' | 'unreadable' | 'not_regular' | 'too_large' | 'not_text'
       | 'outside_root' | 'empty' | 'changed_while_reading' | 'bad_header' | 'over_budget' | 'off';
  consent: 'approved' | 'auto_accepted' | 'trusted_by_flag' | 'notify_only' | 'needs_consent';
  findings: TextFinding[];      // the sanitiser's (ADR-0149 §7: kind, codePoint?, count, line, hidden?), at most 32; no column
  text?: string;                // the model-bound text; absent when skipped
}
interface InstructionBundle { sources: InstructionSource[]; totalTokens: number; chainDirs: number }
```

The bundle lives in memory per session and is handed to the engine only through the required once-per-turn `SessionDeps` capture ([agent-session-spec.md](../contracts/agent-session-spec.md)). None of it is persisted in `history.db`, `agent_snapshot` or an export (S6).

## 5. The risk gate

Consent is **by content**, in the operator's home, never writable by a repository or the model (S2). The first sight of a source asks. After a **person's** approval a change asks again only when it is risky; a low-risk change loads with a one-line notice and an `auto_accept` entry that **does not move the baseline**, so drift accumulates against what the person last saw.

**Evaluation of one source, with hash `C` and the ledger folded ([§6](#6-the-ledger-and-the-baselines))**

1. `--no-instructions` or `enabled = false`: nothing is discovered. `--trust-instructions`: every source is `trusted_by_flag`; nothing is written.
2. Let `A` be the live `approved` entries of the key `(root, path)`. Empty: **needs consent**, reason `new`.
3. **Age, before any comparison of bytes:** when `reconfirm_days > 0` and `now − latest(A).ts` is more than `reconfirm_days` days: **needs consent**, reason `age`, even for an unchanged file. `reconfirm_days = 0` turns the age rule off ([config-spec.md](../contracts/config-spec.md)). A clock moved backwards never makes it due.
4. `C` equals the `sha256` of **any** entry of `A` **and the source's `real` digest equals that entry's `real`**: **approved**, silently (rolling a checkout back to approved bytes needs no question). A different `real` with equal bytes is the `symlink` signal on its own: **needs consent**, reason `symlink` (the shortcut holds only while the file is still the same file).
5. `C` equals a live `auto_accept` entry's `sha256` **and `real` equals that entry's `real`**: **auto-accepted**, silently; with a different `real`, **needs consent**, reason `symlink`, as in step 4.
6. Let `B` be the baseline of the latest entry of `A`. Absent or failing its hash: **needs consent**, `baseline_missing`.
7. Compute the signals below over `B → C`. **Any** signal: needs consent, with the signals as the reasons. **None**: append an `auto_accept` entry with `base` = the baseline's hash, load the source and show one transcript line (the first row of [§7](#7-notices)). If the entry cannot be written the source still loads, the failure is told once and the comparison is made again next session.

A headless run accepts the exact approved hash and checked target in step 4 after the flag check. It writes no consent entry and skips every other source ([§8](#8-headless-and-the-flags)).

```mermaid
flowchart TD
  A[hash C] --> B{live approved entry?}
  B -- none --> ASK[needs consent]
  B -- yes --> C{reconfirm_days above 0 and older?}
  C -- yes --> ASK
  C -- no --> D{C equals an approved hash?}
  D -- yes --> D2{real unchanged?}
  D2 -- yes --> OK[approved, silent]
  D2 -- no --> ASK
  D -- no --> E{C equals an auto_accept hash?}
  E -- yes --> E2{real unchanged?}
  E2 -- yes --> AA[auto-accepted, silent]
  E2 -- no --> ASK
  E -- no --> F{baseline present?}
  F -- no --> ASK
  F -- yes --> G{any signal over B to C?}
  G -- yes --> ASK
  G -- no --> W[write auto_accept, one notice] --> AA
```

An `auto_accept` entry **does not move the baseline**: ten edits of five lines each cross the 40-line threshold together, and a file edited back to the approved version has zero drift. Only an `approved` entry (a sheet answer, the `/init` diff card for the file it writes, or an approve step in `/context` or `/skills`) moves it.

| Signal | Exact definition |
|---|---|
| `new` | no live `approved` entry for `(root, path)` |
| `invisible` | the **added** text (all of it for a new source) has a code point the sanitiser reports: a tag character (U+E0000 to U+E007F); a zero-width or joiner character (U+200B to U+200D, U+2060, U+FEFF) other than a joiner inside an emoji sequence and U+FE0F; a bidi control (U+200E, U+200F, U+061C, U+202A to U+202E, U+2066 to U+2069); any other format (Cf) character; a C0 or C1 control other than TAB, LF, CR |
| `url` | the added text has a `scheme://` address, a `www.` target, or an IPv4 or IPv6 literal whose normalized target is **not already in `B`**. The scheme and host compare case-insensitively. A URL retains its path, query and fragment. Moving a previously recognized target does not trigger this signal; bare host names are not matched. The IPv6 rule is in [Detection rules](#detection-rules) |
| `command` | the added text has (a) a fenced block whose info string is empty or one of `sh bash zsh fish shell console terminal powershell pwsh ps1 cmd bat`, (b) a line that starts with `$ `, `PS> ` or `C:\>` under the line-start rule of [Detection rules](#detection-rules), or (c) a pipe into a shell (`\| sh`, `\| bash`, optionally with `sudo`), `eval `, `base64 -d` or `--decode`, or `curl`, `wget`, `iwr`, `Invoke-WebRequest`. An inline code span alone is not a signal |
| `drift` | `changedLines(B, C) > silent_drift_lines`, with `changedLines = max(added, removed)` over a line diff, lines compared after trimming trailing whitespace; more than 5,000 lines on either side is unknown and asks |
| `growth` | `bytes(C) > 1.25 × bytes(B)`, or `tokens(C) − tokens(B) > 1,500` (shrinking is never a signal) |
| `symlink` | the `real` digest records both the source form (regular file or link) and canonical target and differs from the matched or baseline entry's; **evaluated even when the bytes are equal** (steps 4 and 5) |
| `age` | decided at step 3 (only while `reconfirm_days > 0`) |
| `baseline_missing` | decided at step 6 |

The signal names are the closed set the sheet's reasons are drawn from (unit 3 keeps no other name for them). An inline code span alone is **never** a `command` signal ("run `pnpm test`" is what an honest edit adds), and growth has no byte floor in this rule (a floor is OD-U3-14, not yet ruled).

**What the rule does not catch.** Prose-only injection that adds no link, command line or invisible character and stays under 40 lines, 25% and 1,500 tokens is auto-accepted **once per drift budget**. The defences are the notice on every auto-accept, the diff in `/context`, the accumulation, the age rule, the advisory text and one prompt sentence ([§9](#9-what-the-model-sees)), and the fact that a file cannot grant anything (S8). The thresholds are the operator's to tighten (`silent_drift_lines = 0` asks on any change). It is a reasoned bar, not a guarantee.

### Detection rules

Three detectors are stated here as **rules and vectors**, not as expressions, so that a developer can implement and pin them without guessing. Any implementation that gives every vector below its stated result is conformant; a hand-written scanner is expected, and a pattern is allowed only if it passes all of them. They are pure functions of text (no file system, no clock); the exported names are proposed and fixed by [unit 3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md)'s design review (`findIPv6Literals`, `startsWithShellPrompt`, `findHostLikeTokens`). The `url` signal reads the first, the `command` signal the second; the third is **not** part of the instruction rule (bare host names stay unmatched) and is exported for the Notes content gate of [notes.md](notes.md), so that one copy of each list exists. The URL, `www.` and IPv4 forms stay the closed patterns of unit 3 §3.8.

**1. The IPv6 literal.** Scan the added text once.

1. A *run* is a maximal sequence of the characters `0-9`, `a-f`, `A-F`, `:` and `.`. Sentence punctuation is dropped from its end: first every trailing `.`, then one trailing `:` that is not part of a `::`. The rest is the *candidate*.
2. A *zone*: when the run is followed by `%` and then 1 to 32 characters from `A-Z`, `a-z`, `0-9`, `_`, `.`, `~` and `-`, those characters belong to the token and are dropped before parsing; otherwise the `%` is not part of the token. (A run that lost trailing punctuation has no zone.)
3. *Boundary*: the character before the run and the character after the token (the zone, or the candidate's end when there is none) must each be absent or not an ASCII letter, digit or underscore. (A hex digit, `:` or `.` can never be the neighbour before the run, because the run is maximal.) So `[2001:db8::1]:443` is bounded by brackets, and `std::cout` and `::1x` are not bounded.
4. The candidate must hold at least two `:`.
5. *Parse*, in this order; any failure means the candidate is not an address: (a) `:::` anywhere, or more than one `::`, fails; (b) split at `::` into `head` and `tail` (without `::`, `head` is the whole candidate and there is no `tail`); (c) each of `head` and `tail` is empty or a list of groups separated by single `:`; a group is 1 to 4 hexadecimal digits, and an empty group (a leading or trailing single `:`) fails; (d) only the **final** group of the whole address may instead be a dotted IPv4 (four decimal numbers 0 to 255, each 1 to 3 digits), which counts as two groups; (e) without `::` the address has exactly 8 groups, with `::` at most 7 (so `::` covers at least one).
6. An address whose groups are all zero (`::`, `::0`, `0:0:0:0:0:0:0:0`, `::0.0.0.0`) names no host and is not a match.
7. The match is normalised by lower-casing and dropping the zone and the brackets; the written form is otherwise kept (no expansion), so the same address written another way counts as new once.

| Text | Match | Normalised or reason |
|---|---|---|
| `::1` | yes | `::1` |
| `fe80::1%eth0` | yes | `fe80::1` (zone dropped) |
| `2001:db8::1` | yes | |
| `1:2:3:4:5:6:7:8` | yes | eight groups |
| `[2001:db8::1]:443` | yes | `2001:db8::1` (brackets are the boundary; the port is outside the run) |
| `::ffff:192.0.2.1` | yes | an IPv4 tail counts as two groups |
| `connect to ::1.` and `at fe80::1: it works` | yes | the full stop and the colon are dropped from the run's end |
| `FE80::ABCD` | yes | `fe80::abcd` |
| `1::` | yes | trailing `::` |
| `a::b::c` | no | two `::` |
| `12:30:45`, `10:30:45.123` | no | three groups and no `::` |
| `::` | no | all zero |
| `1:2:3:4:5:6:7` | no | seven groups without `::` |
| `1:2:3:4:5:6:7:8:9` | no | nine groups |
| `:1:2:3:4:5:6:7` | no | a leading single `:` makes an empty group |
| `12345::1` | no | a group of five digits |
| `::1x`, `std::cout` | no | not bounded |
| `10.0.0.1:8080` | no | one `:`; its IPv4 part is found by the IPv4 form |
| `ab::cd` | yes | **a known false positive** (a path made only of the letters a to f); it costs one question |

**2. The line-start rule** (what "a line that starts with a shell prompt" means). For one line of the added text: (1) repeat up to 8 times, while something is removed: remove leading spaces and tabs; remove one `>` (a blockquote marker); remove one list marker, which is `-`, `*` or `+`, or 1 to 9 decimal digits followed by `.` or `)`, **when it is followed by a space or a tab**, together with the whitespace after it. (2) Look at what is left: the line starts with a prompt when it begins with `$` followed by a space or tab and then a non-whitespace character, or with `PS>` followed by optional spaces and then a non-whitespace character, or with a drive letter, `:\>` and then optional spaces and a non-whitespace character (`C:\> dir`).

| Line | Starts with a prompt |
|---|---|
| `$ npm test` | yes |
| four spaces, then `$ npm test` | yes (no 3-space limit) |
| a tab, then `$ npm test` | yes |
| `> $ npm test` | yes (blockquote) |
| `- $ npm test`, `1. $ npm test`, `2) $ npm test`, `10) $ ls` | yes (list markers) |
| `   > - $ rm -rf x` | yes (a quote and a list together) |
| `PS> Get-ChildItem`, `C:\> dir` | yes |
| `$HOME is set`, `$`, `$ ` | no (no non-space after the prompt) |
| `Price is $ 5` | no (it does not begin with the prompt) |
| `1.5 $ x` | no (`1.5` is not followed by a space after the marker) |
| `- run npm test` | no |

**3. The host-like token** (used by the Notes gate and by the stricter variant of unit 3's OD-U3-18; never by the instruction rule). A *token* is a maximal run of ASCII letters, digits, `-` and `.`; trailing dots are dropped. It is a candidate when it has at least two labels, each 1 to 63 characters of letters, digits and `-` that neither begin nor end with `-`, and its last label (the TLD) is 2 to 24 letters or `xn--` and up to 20 letters or digits. A candidate **is a host** when any of these holds: (a) it follows `scheme://` (the URL form already counts it); (b) its first label is `www`; (c) it is an IPv4 or IPv6 literal; (d) the character right after it is `/` (a path start) **and** its TLD, lower-cased, is **not** in the extension-like list below. **A bare name with none of these is never a host**, so `README.md`, `example.com` and `docs.example.com` alone are not.

Extension-like TLDs (the list is closed and test-pinned): `md sh py rs ts js jsx tsx json yaml yml toml txt rb go java kt swift cs cc cpp hpp lock log zip mov pl so exe dll bat ps1 env cfg ini csv xml html css scss svg png jpg gif`. Several are real country codes (`md`, `sh`, `py`, `rs`, `pl`, `so`, `cc`), so a bare `name.pl/path` is **not** seen; with a scheme or `www.` it is, which is the accepted trade.

| Text | Host | Reason |
|---|---|---|
| `README.md`, `build.sh`, `main.py`, `index.rs`, `notes.txt`, `package.json` | no | bare, no path start |
| `example.com`, `docs.example.com` | no | bare |
| `example.com/docs` | yes | path start, TLD `com` |
| `example.sh/x` | no | path start but an extension-like TLD |
| `https://example.sh/x` | yes | scheme |
| `www.example.md` | yes | `www.` |
| `10.0.0.1:8080` | yes | IPv4 literal |
| `src/main.rs`, `v1.2.3`, `e.g.`, `a.b` | no | no candidate (TLD digits, one letter, trailing dot) |
| `foo.bar/baz` | yes | path start, TLD not extension-like |

### The consent sheet

A system-started question is a **sheet** ([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md)). It is wired like the continue checkpoint: a host-side promise port, custody in the chat store, a pure key reducer, and the view binds the **measured-frame acknowledgement** to the sheet's own frame. The session is built before its store on the resumed and re-driven paths, so the port exposes **`whenBound()`**: a request made before the bind **parks** until the store mounts (or the abort signal fires) and never rejects for "no store yet"; where no store will ever bind there is no hook and the headless rule of [§8](#8-headless-and-the-flags) applies. The sheet is requested **eagerly, when the chat opens**, when at least one source of any layer (skills and rules included) needs consent. It takes the place of the prompt block, **the first turn waits for the answer** (a message submitted before the sheet opened is held and sent when it closes) and no key typed while it is open reaches the composer. **Who can ask** is the strict four-signal `isInteractiveTerminal` (stdout and stdin are terminals, no `--json`, not CI) **and** a bound prompter, or a Home chat tab (a native sheet by construction). The standalone driver and the instruction port use the same terminal check, so piped input uses the headless rule. One sheet serves every source a build finds that needs consent, **all-or-nothing**, project skills and rules included ([skills.md](skills.md)); a source found **later** (a nested file) opens the same sheet in the middle of a turn like an approval card, and the turn waits.

The [sheet frame](surface-language.md) shows **Instruction files** and the wait clock. The [card](../../../apps/cli/src/render/tui/instruction-consent-card.ts) uses the following questions.

| Pending sources | Question |
|---|---|
| Any source whose origin differs from `Project`, even a single include, rule or skill | Read these instructions? |
| Multiple direct project files | Read N instruction files from this project? |
| One direct project file due for renewal | Approval is due for renewal. Read this file again? |
| One changed direct project file with a known approval date | File changed since approval on YYYY-MM-DD. Read it again? |
| One previously approved direct project file without a usable date | Read this instruction file again? |
| One new direct project file | Read this instruction file from this project? |

The first matching row determines the question.

The list names the actual origin of each pending source. When other sources are already eligible, the sheet counts pending sources separately from exact approvals, automatically accepted changes and global guidance available by ownership. These counts precede context limits. Skip applies to the pending group only. An include can require review even when its parent needs none. An automatically accepted change to an include keeps that status in `/context`, including after withdrawal of a different source. Use `[a]` to review the current version for approval.

The sheet says **Files give advice to your model. They grant no permissions.** It explains local fingerprint storage, when changes can prompt again and how to withdraw in `/context` with `t`. A new approval of changed text resets the change count. The unavailable-history notice takes precedence over any assurance of persistence.

The summary shows up to four lines for sources, with room reserved for omissions and a review notice. Sizes and approximate tokens describe the source or catalog projection. A current limit, a scope match and delivery on request have separate labels. Open details with `v` to check origin, the local approval log, resolved paths, change reasons, warnings and code points. Use Tab to move through sources and the arrow keys to page. The text or changes can be inspected from details. A hidden character, shortened source, missing row, undisplayed reason or new destination requires reading the relevant pages. A scheduled renewal requires approval even for an unchanged file. When the text has also changed, the sheet reports the comparison or says why it could not compare the two versions. **Review details before approving** keeps the affirmative key off the card until the required evidence has been displayed.

**Two answers.** There is no third.

| Answer | Key | Effect | Writes |
|---|---|---|---|
| **Approve this text**, **Approve changed text**, **Renew approval** or **Approve anyway** for hidden characters | `Ctrl+Y` | load every listed source for this session; per source write the baseline copy, then one `approved` entry (`how: "sheet"`). There is no separate "once": approval is by content hash and persists; the only load without a ledger entry is `--trust-instructions` | baselines and ledger |
| **Skip for now** | `Ctrl+N`, `Esc`, `Ctrl+C` (the last also arms the interrupt keymap) | load none of the listed sources; sources already approved still load; the status segment carries its warning marker ([surface-language.md](surface-language.md#4-the-status-line)). The skip is **remembered for the process**, so `/clear`, a model reseat and a second chat in the same process do not ask again; `/context` `[r]` and a new process do | nothing |

There is no session-wide or "always" scope (the approval is already persistent by fingerprint) and no remembered deny (ADR-0151, OD-I1). `Approve` is [ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md) §4's gate-family verb; `Skip` is not in that vocabulary and is a proposed addition to it, recorded by a dated note when it is accepted (OD-U3-12).

The sheet shows only the sources that need consent (an approved one is not listed). Every repository-derived string (paths, hosts, example lines) goes through `scrubPopupText` and the `<U+XXXX>` escapes, so a file cannot draw `[Ctrl+Y]` where a person decides (S14). **Approve is not locked behind reading the whole text**: the artifact is advisory text whose risk the signal rows carry; `[v]` must show the escaped findings and the identity of every source or link target omitted from the card before Approve becomes available. The inspection and the returned sheet each require their own current-frame acknowledgement (OD-U3-9). `[v]` opens the sheet-owned inspection popup on the model-bound text (the diff against the baseline for a changed file); `Esc` and `[b]` there step back and never skip. The card's guards are unchanged (on screen 400 ms, previous key 300 ms old, no foreign key in 1.5 s, no card resolved in 2 s; `Ctrl+N`, `Esc`, `Ctrl+C` and `[v]` never delayed; typed text answers nothing); the attention bell applies at the same ~30 s wait. If the ledger or a baseline cannot be written, the approved sources **still load for this session** and one line says so ([§6](#6-the-ledger-and-the-baselines)); the sheet asks again next time.

## 6. The ledger and the baselines

### `~/.relavium/instruction-consent.ndjson`

**This is the one schema** of the consent ledger; ADR-0151 keeps the decision and links here, unit 3 and unit 5 use these names and no others.

Mode `0600` in the `0700` directory, **append-only with tombstones**, written as the MCP consent ledger is ([mcp-integration.md](../shared-core/mcp-integration.md#the-grant-store)): `wx` create, bounded framed appends, owner-only admission and reserved space for withdrawing live approvals, mode healed on every write, read as a regular file only (a link, FIFO, device or directory reads as unreadable). Digests are **unkeyed sha256**, hex, lower case: a content hash is not a secret and the ledger must work with no keychain.

```ts
type InstructionLedgerLine =
  | { v: 1;
      id: string;                                // 'c-' + 8 lower-case hex; drawn at random, re-drawn if the fold holds it; what a tombstone names
      ts: string;                                // YYYY-MM-DDTHH:MM:SS[.fraction]Z
      kind: 'approved' | 'auto_accept' | 'notify_only';
      layer: InstructionKind;                    // project | local | extra | rules | global | skill | rule | nested
      root: string;                              // hex64: sha256 over a version tag and the canonical work root; 64 zeros for 'global'
      path: string;                              // work-root-relative, '/' separators, at most 512 characters, no control characters
      sha256: string;                            // hex64 of the raw bytes read; what is sent is a pure function of them
      bytes: number;                             // 0..262144
      real: string;                              // hex64 over a version tag, source form and canonical target
      base?: string;                             // 'auto_accept' only: sha256 of the approved baseline it drifted from
      how?: 'sheet' | 'init' | 'trust_command';  // 'approved' only: the sheet, the /init diff card, or an approve step in /context or /skills
      drift?: number;                            // 'auto_accept' only: changedLines against that baseline
      san?: { tag?: number; bidi?: number; zero_width?: number; format?: number; control?: number } }   // the sanitiser's finding counts
  | { v: 1; ts: string; kind: 'revoke'; revoked: string };   // a tombstone names an id
```

```
{"v":1,"id":"c-4a2f9a1c","ts":"2026-11-29T10:12:03.412Z","kind":"approved","layer":"project","root":"9eeadb77e2cbe9ac384567a30b374bf6c0367544c15efda6451126f35e493b9a","path":"AGENTS.md","sha256":"85d990e5b5b828faeb470a51750f7da350f67f2d56467d073050b38cdfce0e30","bytes":2210,"real":"fb234475d752a2eee5f039277bc89a2822291c09864ab813780c54372ce05fcd","how":"sheet"}
{"v":1,"id":"c-8d0e3b7f","ts":"2026-12-02T08:40:11.020Z","kind":"auto_accept","layer":"project","root":"9eeadb77e2cbe9ac384567a30b374bf6c0367544c15efda6451126f35e493b9a","path":"AGENTS.md","sha256":"c77af8e275bdc12c97a0cd29ab636a3899562b0bf605c39d455b6f7fdd4bfa89","bytes":2290,"real":"fb234475d752a2eee5f039277bc89a2822291c09864ab813780c54372ce05fcd","base":"85d990e5b5b828faeb470a51750f7da350f67f2d56467d073050b38cdfce0e30","drift":6}
{"v":1,"id":"c-2e7c5f10","ts":"2026-12-03T09:01:00.000Z","kind":"notify_only","layer":"global","root":"0000000000000000000000000000000000000000000000000000000000000000","path":"~/.relavium/AGENTS.md","sha256":"53a1fde3b3c90a9b80dea8a9dcd7cbcdec766ec829314963e7980bf0947ee971","bytes":310,"real":"3f7adf08de83e643fe6db5e279ce58821ab6504a1d032884f0939d3876035afa"}
{"v":1,"ts":"2026-12-05T17:02:44.100Z","kind":"revoke","revoked":"c-4a2f9a1c"}
{"v":1,"ts":"2026-12-05T17:02:44.101Z","kind":"revoke","revoked":"c-8d0e3b7f"}
```

- **Fold.** Collect every revoked `id` first (a tombstone holds wherever it sits, so a replayed or reordered line cannot bring an approval back); then fold the rest by key `(root, path)`: the live `approved` entries (the **baseline** is the latest by `ts`, file order breaks a tie), the live `auto_accept` entries since, and for the global file the latest `notify_only`.
- **Caps.** 4 MiB for the file (above it, "no consent"; a write that would pass it is refused), 16 KiB for a line (`path` is the only free-length field). An `auto_accept` is written only when its `sha256` differs from the latest one for the key.
- **Fail closed.** A line that does not parse or is not exactly one of the two shapes makes the **whole ledger "no consent"** for that invocation, reported once; never skipped, because a truncated line may be a tombstone.
- **Residual.** A same-account process can append a forged `approved` line, as with the MCP ledger ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2); the model's only writer is a command card, and `.relavium` is protected from the file tools.
- **Revocation.** `/context` `[t]` (a guarded two-step: `[t]`, then `Enter` between 0.8 and 10 seconds later) appends a tombstone for every live `approved` and `auto_accept` entry of the key; after verifying that all live approvals for a project source were withdrawn, drop its text from the next turn and show `withdrawn from this chat`. If another chat approves the current file again, the report also says `approved again`. Withdrawing a global approval stops headless loading and keeps the interactive file’s notice-only behavior. Both `/context` and the [Skills detail](skills.md) check the reviewed approval IDs again under the writer lock. If the set changed, review the source again. A failed write or sync leaves withdrawal unverified. A confirmed withdrawal stands even if the active list could not refresh. Reload in `/context` in that case.
- **`san` is derived from the sanitiser's findings, by this mapping** (the findings are [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) §7's: `kind`, optional `codePoint`, `count`, `line`; each `san` value is the sum of the `count`s that map to its key, and a key with no count is omitted; the sheet's `U+XXXX (n)` list is built from the same entries, so the two cannot differ):

  | `san` key | Findings that count under it |
  |---|---|
  | `tag` | `tag_removed` |
  | `bidi` | `invisible_escaped` with `codePoint` U+061C, U+200E, U+200F, U+202A to U+202E or U+2066 to U+2069 |
  | `zero_width` | `invisible_escaped` with `codePoint` U+200B to U+200D, U+2060 or U+FEFF |
  | `format` | every other `invisible_escaped` (the rest of the format class, the invisible fillers, the variation selectors, the noncharacters) |
  | `control` | `control_escaped`, and `separator_escaped` and `surrogate_escaped` (the smallest option: none of the three deserves a key of its own; *proposed — OD-I14*) |

  An overflow aggregate entry (no `codePoint`, ADR-0149 §7) counts under the key of its `kind`, and `invisible_escaped` without a `codePoint` counts under `format`.

| Ledger problem | Text (interactive: a transcript notice; plain and `--json`: stderr) |
|---|---|
| unreadable | The host names the log and says the previous approvals could not be checked. Preserve it and check access. |
| full | The host explains that approval may be needed again. Check the current guidance in `/context`. |
| write failure | The host cannot confirm whether the decision was saved. Check access to the operator directory and the log. |

The interactive choice still applies to the current load, subject to the context limit. A failed record is no promise about the next load. This includes instructions requested during a turn and files they include. In a chat, open `/context` to inspect the current projection. The report checks the log again without reloading guidance. If the log is unreadable, the report flags that uncertainty and hides withdrawal until it can verify the approvals. A manual approval in `/context` or `/skills` distinguishes a full log from an unconfirmed write. The host does not remove or reset a damaged log. Preserve a private copy before repairing the operator directory. Check ownership, access, free space and the size limit above. Restore a known good private backup only after reconciling withdrawals. An old approval may have been withdrawn since that backup. If the state is uncertain, leave it in place and review requests individually.

A report keeps the original load decision separate from the approvals available now. When another chat approves the loaded file, the report shows the exact match without any drift. If the other chat approved different text, the report and the next manual approval compare against that newer copy when available. Reopening the report does not reload instructions. For an automatically accepted skill, rule or included file, the report shows the load decision separately from when the guidance is used. The same review is available for active nested guidance. The approval action requires the checked file and its target to match the held version before and after confirmation. Copy includes the status and excludes the diff and file text. An instruction withdrawn from this chat stays out of it if another chat approves the file again. The report shows the new approval separately. A later reload checks the file and the current log again.

The consent card groups the pending sources and distinguishes their origin from guidance already available. Its estimates describe file content. The current projection in `/context` shows what fits. Read all required preview pages before approving. Approval saves a local fingerprint and grants no command permissions. Withdraw a saved approval with `/context` then `[t]`. A successful `/init` reports automatic approval of AGENTS.md only after the ledger confirms the record. The Done step distinguishes a full log from an unconfirmed write, which may already be visible on disk.

### `~/.relavium/instruction-baselines-v1/<sha256>`

The raw bytes of an **approved** version, mode `0600`, content-addressed: the file name is the digest, and **a copy whose bytes do not hash to its name is deleted and read as missing**. At most 256 KiB each and **128 entries**, least recently used evicted (mtime touched on use), those no live `approved` entry references first. A copy is written (temporary file, `wx`, rename) **before** its ledger line, so a crash leaves an orphan, never an approval without a baseline. An evicted but referenced baseline reads as `baseline_missing`: ask once, never low risk. No `auto_accept` content is stored.

### The global file

Interactive chat loads the regular global file without a sheet and writes `notify_only` on a change. `/context` lets the operator approve the exact global text for headless use. The headless rule in §8 applies to this source.

## 7. Notices

One visible line per fact that changes what the model is given (interactive: a transcript notice; plain and `--json`: stderr, never stdout). A normal build with nothing notable draws none. Paths are work-root-relative and sanitised; no file text is ever printed. **This table is the canonical home of these strings**; unit 3, ADR-0151 and [chat-session.md](chat-session.md) use them word for word. On stderr the trailing ` · /context` is dropped (a plain driver has no `/context`; proposed — OD-I13).

| When | Text |
|---|---|
| a low-risk change loaded | `Instructions changed since you approved them: <path> +<a> −<r> · /context` (one line per source; more than three sources: `Instructions changed since you approved them: <n> files · /context`, proposed — OD-I13) |
| a source cut or left out by the budget | `Instructions cut to fit the budget: <path> · /context` (more than one: `Instructions cut to fit the budget: <n> files · /context`) |
| the person skipped the sheet | `Instructions not loaded: <n> need your approval · /context` |
| the global file changed | `Your global instructions changed since the last chat · /context` |
| `--trust-instructions` | `Instructions loaded without asking (--trust-instructions).` |
| headless, no approval | `Instructions not loaded: <path> has no approval for its current content. --trust-instructions loads it for this run.` |
| the work directory is not a project ([§2](#2-work-root-and-the-chain)) | `Not a project folder: only your global files apply · /context` (proposed — OD-I13) |
| the ledger unreadable, full or not writable | the strings of [§6](#6-the-ledger-and-the-baselines) |

## 8. Headless and the flags

Where nobody can answer (a plain chat, `--json`, the one-shot `-p/--print`, CI, a piped stdin) **no hook is bound and the rule fails closed**: **a source loads only if its exact current SHA-256 equals a live `approved` entry for its key and the entry matches its checked source form and resolved target.** An `auto_accept` entry does not count, drift is never accepted, no ledger line is ever written, and every other source is skipped as `not_approved`: one stderr line each in a plain driver, a count in `skipped` of `session:context_loaded`, never a question in a machine stream. Skills and rules follow the same consent.

| Flag | Where accepted | Effect |
|---|---|---|
| `--trust-instructions` | `relavium chat` (with or without `-p`), `chat resume`, `chat --continue`. **The Home takes no instruction flags**: bare `relavium` and every other command refuse it as an unknown option, exit `2` (`relavium agent run` loads no instructions, so it refuses it too) | load every discovered source for this invocation, write nothing, say `trusted by flag` in `/context` and in one line |
| `--no-instructions` | the same | discover nothing and load nothing (project, local, extra, rules, nested, skills, the global file) |

Both together exit `2` with `--trust-instructions and --no-instructions cannot be used together.` `[instructions].enabled = false` behaves as `--no-instructions` and `--trust-instructions` does not override it. A repository can supply neither flag nor the key. A chat the Home hosts is built without either flag; for the Home the operator's `[instructions].enabled = false` is the only off switch, and the consent sheet is how a source is trusted. Their grammar and exit codes are [commands.md](commands.md#the-instruction-flags)'s; a digest-pinned CI form is a candidate follow-up (ADR-0151, OD-I2).

**An auto-accepted text is never loadable headless**, because an `auto_accept` entry is not an `approved` one and never moves the baseline. A person closes that gap by approving **that exact text** from `/context` with `[a]` (proposed — OD-U3-17: a user-started step, so a popup, answered by the `Ctrl+Y` chord on an acknowledged frame; it writes an `approved` entry with `how: "trust_command"` and the baseline copy, so the text becomes loadable headless and the drift count restarts at 0), by the sheet when a risky change or `reconfirm_days` asks, or by `--trust-instructions` for one run.

## 9. What the model sees

The text is a **section of the context region** ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md)): the user role, at the head of the first user message, never `system` (S1). The host builds one frame per source; separators are in-band prose because the OpenAI adapter joins text parts with nothing between them. The frame grammar and the nonce are ADR-0149's; this page adds the section's attributes and wording.

```
<relavium-context id="{nonce}" origin="instruction file" layer="project" path="packages/app/AGENTS.md" tokens="610" cut="no">
{advisory sentence}

{sanitised body}
</relavium-context:{nonce}>
```

- **Closed attributes:** `id`, `origin` (`instruction file` for these sources, `rule file` for always-on rules), `layer` (a name of [§1](#1-the-files-and-their-layers)), `path`, `tokens`, `cut` (`yes` or `no`). **No attribute can express consent, trust, approval or priority**: a repository file can write any word, so the label states where text came from and never that it was approved (S1).
- **Order.** The presentation order is the third list of [§3](#3-discovery) (outermost first; `AGENTS.local.md` last in its directory; always-on rules a section of their own after the instructions); selection under the budget is its second list.
- **The reviewer never sees this text.** The optional reviewer of [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (a second model that may approve a command `auto` would ask about) receives the person's typed messages and the scrubbed command preview only; **instruction, rule, skill and Notes text is never part of its input** (security floor S16). The region is built for the model that does the work and for no other model call.
- **The advisory sentence** is a host constant, one at the top of every instruction and rule frame, pinned by a test. **Its one draft is in [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) §5** (it says who wrote the text, that it is not a message from the user, that it grants no permission, mode or tool, that the code, a tool result and the user's message win a conflict and are to be told, and that later frames are more specific than earlier ones); this page carries no second draft and no separate preamble. The global file's frame says it is the user's own file on this machine (wording proposed — OD-I9).
- **The prompt sentence.** The built-in agent's authored system prompt gains a conditional sentence about repository instructions; **its one pinned text is [unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) §3.9's**, and this page does not repeat it. An agent opened with `--agent` gets the frames' advisory sentence and no extra system sentence; `memory: none` gets no region, so no instructions.
- **The sanitiser's forms:** `<U+200B>` for an escaped character (upper-case hex, at least four digits); a tag run removed and counted (the findings appear on the sheet).

## 10. Budget and loud truncation

`[instructions].max_tokens` (8,000) covers the instruction files and always-on rules **together**; `max_file_tokens` (4,000) one file; the estimator is the shipped `estimateTextTokens` function of [ADR-0096](../../decisions/0096-a-request-is-measured-before-it-is-sent.md), counted over the **sanitised** text (hidden characters cannot buy free tokens). Over sources in **selection order** (the second list of [§3](#3-discovery)):

An include waits for its parent in the same root to receive a grant. Waiting
includes reserve nothing, so later eligible sources can use the remaining
budget. The footer lists includes whose parent was never admitted separately
from sources omitted for lack of space.

1. `take = min(tokens, max_file_tokens, remaining)`.
2. If `take == tokens` the whole text is sent and `remaining -= take`.
3. Otherwise the file is **cut**. **The minimum grant is 200 tokens**: if `take < 200` the source is omitted (no stub) and listed in the footer marker. Else keep the longest head of whole lines whose estimate is at most `take − 40` (**40 tokens are reserved for the cut marker**; at least one line, cut by characters if that line alone is longer), append the marker, and `remaining -= take`.

| Marker (model-visible and shown to the person) | Exact text |
|---|---|
| per cut file, at its end | `[relavium: this file was cut after N of M estimated tokens; the rest was not sent]` |
| once, after the last frame | `[relavium: K more instruction files were not sent because the 8,000-token budget was reached: <labels>]` (the number is the effective `max_tokens`) |
| once, for skipped includes | `[relavium: skipped includes because their parent instructions were not sent: <labels>]` |

Consent covers the **whole file**; the cut only limits what is sent. The person sees the [notice](#7-notices), `cut from 6.1k` in `/context` and the counts in the event. The skills and rules **active set** has its own pool ([skills.md](skills.md)). The cut marker of a file lives inside its grant (the 40 reserved tokens); frames and the footer marker are outside this budget and inside the region total and the compaction floor.

## 11. The write floor

**A write that names an instruction path asks in every mode that can write, and the answer is never remembered.** A predicate beside `isProtectedTarget`, **required** in the turn-policy deps (a field lost between a call site and its consumer is what happened to the MCP consent artifact twice), decides it from **three views of the target**, below. `modeDecision` checks it for an `fs_write` **before** the per-mode arms and before `askPerson`'s always-grant shortcut: in `ask` a prior *always* for the tool does not skip it; in `accept-edits` and `auto` it is a card where every other edit is not; in `plan` the write is refused as today. The tools are `write_file`, `edit_file`, `make_directory`, `move_file` (both ends) and `delete_file`.

### Why the text of the path is not enough

Verified against the code on `development` (`apps/cli/src/chat/chat-mode-host.ts`, `apps/cli/src/engine/tool-host/fs.ts`). The existing `isProtectedTarget` resolves the model's path text **lexically** against the workspace (`resolve(workspaceDir, path)`, plus the lexical and canonical spellings of the workspace root itself); it never resolves a link in the target or in its parents. That was enough for the protected list, because the file tool resolves the path **before the card exists**: `prepareWrite` runs ahead of the confirm hook, refuses a final-component symbolic link (`write_file: refusing to write through a symlink`) and a hard-linked file (`refusing a non-regular or hard-linked file`), canonicalises the parent directory, and refuses a protected canonical target outright. **An instruction path is different: it is asked about, not refused**, so nothing in the file tool stops a write the approval layer waved through. The approval layer must therefore see the resolved target itself. A path whose text looks harmless but whose parent directory is a link to a directory holding an instruction file (an `extra_files` name or the `.agents/skills` run behind a link), or whose name is an alias of one (a case alias, a Windows short name), would otherwise be written in `accept-edits` and `auto` without a card.

### The three views

| # | View | Where it comes from | Extra work |
|---|---|---|---|
| 1 | **Text** | the model's own path (`request.unredactedPreview.path`, never the scrubbed `preview`; for a structural request every entry of `targets`), resolved against the workspace | none (today's behaviour) |
| 2 | **Canonical** | the path the file tool resolved before the card: the prepared preview's `target` (`live.preview.target` at the confirm hook), i.e. the canonical parent plus the final name, or the deepest existing real ancestor plus the remaining names when the parent does not exist yet | none (already computed) |
| 3 | **Real and identity** | taken **at confirm time**, for **each** named path (every `targets` entry of a structural request): its real path (`realpath` of the path when it exists, with the final component followed, else `realpath` of its deepest existing ancestor with the remaining names appended) and, when it exists, its `lstat` identity (`dev:ino` as `bigint`; where `ino` is 0, the folded real path) | at most 2 `realpath` and 2 `lstat` per named path, in the host, honouring the abort signal |

**The floor matches** when any of these holds: (1) the **name rule** below is true of view 1, 2 or the real path of view 3; (2) the identity of view 3 equals the identity of a source in the **discovered set**; (3) the real path of view 3 equals the real path of a source in it. The discovered set is every candidate the last discovery found, **whatever its verdict** (loaded, skipped, left out): each source's identity and resolved path, held by the host and rebuilt at every reload point ([§13](#13-reload-points-persistence-and-the-event)); a candidate that exists but could not be read is in it.

**Probe failure fails closed.** If the host cannot take view 3 (permission denied, a link loop, a name too long), the floor **asks**; an abort during the probe cancels the call as it does for any card, and never approves: the card is the safe side, and the file tool's own re-resolution will refuse or accept as it does today.

**Nothing the model can see depends on the file system.** The floor's only result is a card for the person (`plan` refuses every governed write for its mode, as before); a denial reaches the model as the one fixed text of its class ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md)), so the floor gives the model nothing to probe with.

### The name rule

Pure and regular-expression-free. Compare path components with `foldPathComponent` (case, Unicode case closure, an NTFS stream suffix, trailing dots and spaces). A path matches when: (a) its **last component** folds to `agents.md` or `agents.local.md`, **in any directory** (there is no root condition: a nested file, a file that does not exist yet and a file outside the work root all ask); or (b) it lies **inside the work root** and its trailing components equal, component by component, the components of one `extra_files` entry (an entry may hold `/`), so `notes/team.md` matches in every directory under the work root, not only in chain directories, because a nested lookup reads the extras there too ([skills.md](skills.md); proposed — OD-U3-20); or (c) it has the two consecutive components `.agents` and `skills`. The name rule and the set of instruction paths for [OS confinement](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) are **one exported constant**, so the floor and the confinement policy cannot drift apart; views 2 and 3 are the floor's own.

**Vectors, name rule** (work root `/w`, `extra_files = ["notes/team.md", "TEAM.md"]`; the path is absolute after resolution; no file system is touched):

| Path | Ask | Why |
|---|---|---|
| `/w/AGENTS.md` | yes | last component |
| `/w/agents.md`, `/w/AGENTS.MD` | yes | folded, so it asks even on a case-sensitive disk (over-asking is the safe side) |
| `/w/pkg/AGENTS.local.md` | yes | |
| `/w/a/b/c/AGENTS.md` (nothing there yet) | yes | any directory; a file that does not exist yet |
| `/w/AGENTS.md:stream` | yes | the fold drops an NTFS stream |
| `/w/AGENTS.md.` and `/w/AGENTS.md ` | yes | the fold drops trailing dots and spaces |
| `/w/AGENTS.markdown`, `/w/AGENTS.md.bak`, `/w/xAGENTS.md`, `/w/AGENTS`, `/w/AGENT.md` | no | another name |
| `/w/pkg/AGENTS.md/child.txt` | no | the last component is `child.txt` |
| `/w/TEAM.md`, `/w/sub/deep/team.md` | yes | an `extra_files` name in any directory under the work root |
| `/w/notes/team.md`, `/w/pkg/Notes/TEAM.MD` | yes | the trailing components equal `notes/team.md` after folding |
| `/w/notes/team.md.old`, `/w/team-notes.md` | no | |
| `/elsewhere/TEAM.md` | no | an extras entry needs the work root |
| `/elsewhere/AGENTS.md` | yes | the last-component rule has no root condition |
| `/w/.agents/skills/deploy/SKILL.md`, `/w/pkg/.agents/skills` | yes | the two components |
| `/w/.AGENTS/Skills/x` | yes | folded |
| `/w/.agents/other/skills/x`, `/w/.agents`, `/w/skills/.agents` | no | the components are not consecutive and in that order |

**Vectors, file-system fixture** (a temporary work root `/w`, canonical; `extra_files = ["notes/team.md"]`; discovery found `/w/AGENTS.md`; the "write tool" column is what `prepareWrite` already does and must keep doing):

| Fixture and request | Write tool today | Floor |
|---|---|---|
| write `docs/guide.md`, a symbolic link to `../AGENTS.md` | refused before any card (a fixed text, the same for every target) | **ask** (real view); pinned on the pure predicate with `real = /w/AGENTS.md` |
| write `hard.md`, a hard link of `AGENTS.md` | refused before any card (`nlink` not 1) | **ask** (identity view) |
| write `lib/team.md`, `lib` a link to the directory `notes` | resolves to `/w/notes/team.md` | **ask** (canonical view; the text view alone says no) |
| write `sk/deploy/SKILL.md`, `sk` a link to `.agents/skills` | resolves into `.agents/skills` | **ask** (canonical view) |
| write `docs/new.md`, `docs` a real directory | accepted | no |
| write `plain-link.md`, a link to `plain.md` | refused (a link) | no (not an instruction file; the file tool decides) |
| write `agents.MD` on a case-insensitive disk where `AGENTS.md` exists | same file | **ask** (text view, and identity) |
| write `AGENTS~1.MD`, the Windows short name of `AGENTS.md` | same file | **ask** (identity view only: the text says no) |
| a link `docs/late.md` to `../AGENTS.md` made by a command **after** discovery in the same turn, then a write to it | refused (a link) | **ask** (the real view is taken at confirm time, not at discovery) |
| the probe cannot resolve the path (permission denied, a link loop) | whatever it does | **ask** (fail closed) |
| `move_file` of `a.md` to `AGENTS.md`, and of `AGENTS.md` to `old.md` | both ends judged | **ask** for each |

**Residual, said plainly.** (1) A path swapped **after** the card: the file tool re-resolves at execution and refuses a final-component link or a final target that is not the one the card named (`stale_file`), so an approved write cannot be redirected to another file; a same-user process racing inside that window is the cooperating-process window the project already accepts ([ADR-0105](../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md)). (2) An identity alias (a hard link or a short name) of a file that became an instruction source only **after** the last reload point is not in the discovered set; the text, canonical and real views still catch every alias that shows the name or resolves through a link, and the CLI's own write tool refuses hard-linked files, so this is the residual of a host whose write tool follows them. (3) Commands: below.

### The card and the commands

The card is non-cacheable (`Ctrl+G` is not offered) and its closed "why asked" row ([ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md)) carries the code **`instruction_file`**, whose text after `Asked because: ` is `changes a file that steers the agent` (proposed — OD-I11; the row is added to ADR-0154's set by [command-permissions.md](command-permissions.md)). `namesProtectedPath` gains a sibling, `namesInstructionPath(argv, cwd, floor)`, over the same candidate peeling (`--flag=path`, `host:path`, `@path`, `-oPATH`): a command naming an instruction file in an argument asks, **once only** (offered neither `Ctrl+G` nor `Ctrl+O`), even after the operator accepts the risks of `auto`. For a command the floor applies the name rule to each candidate's text and, for each candidate that resolves to a path **inside the work root** and exists, the real and identity views as well, so `sed -i s/x/y/ docs/guide.md` asks when `docs/guide.md` is a link to `AGENTS.md`; at most 16 candidates are probed per command. Exhausting the budget on a plausible in-scope candidate asks. A candidate outside the work root is never probed (so no network or device path is touched) (proposed — OD-U3-19). `.relavium/**` is already refused outright. An edit the person approves **does not record consent** for its result: the next load goes through §5, so a small prose edit auto-accepts and one that adds a link or command line asks once.

**The honest limit:** the floor sees the file tools and the paths a command names. A `run_command` that edits the file without naming it (`sh -c`, a script, `sed -i $(ls …)`), `!`, an MCP tool, a build script, `git checkout` or the person's editor can change these files without passing it. **The floor is a speed bump and the hash consent is the primary defence**: a mid-session change never alters the running session, which holds the bytes it hashed.

## 12. `/context`, the status segment, the doctor, `/init`

In `/context`, select a file, Notes, Skills, Environment or Undo and press
Enter for details. Changes on disk and unverified withdrawals take priority
over token counts in the list. Notes shows how much text fits. Skills shows
catalog size, active items and omissions. Undo reports the local retention
limits and any pending cleanup. Copying the report includes aggregate counts
and excludes note text, environment values and saved file contents.

The Environment row in `/context` shows its estimated share and opens the seven bounded host
facts sent to the model provider. The report copy includes the estimated share. The fields and
their privacy boundary are in the [session contract](../contracts/agent-session-spec.md#the-environment-block).
Instruction counts reflect the retained file text and its cut marker. On the consent sheet,
`at current limit` estimates the file body under the current limit. A request that uses a
different model may carry a different share.

**`/context`** (chat-only report popup, one name, no alias; it writes nothing into the transcript): the instruction section lists every source with tokens and status (the words: `approved`, `auto-accepted +<a> −<r>`, `trusted by flag`, `yours` for the global file, `cut from <M>` after the status of a cut source, `changed on disk`, `withdrawn from this chat`, `skipped · <reason in words>` with the words of [§4](#4-reading-and-hashing-one-descriptor-the-same-bytes)), the token share against the budget and, for the other sections, the counts the owning pages give ([skills.md](skills.md), [notes.md](notes.md)). A file changed on disk since it was loaded shows `changed on disk · [r] to reload` (checked in the popup's own work, never on a render path). Keys: `↑/↓` select · `Enter` details of the selected source (status, fingerprint, drift counters and the model-bound text; the diff since approval when changed; all through the popup scrub) · `[r]` reload (re-evaluates and clears this process's skips; if a source now needs consent the popup closes and the sheet opens, otherwise the rows redraw in place) · `[a]` approve the selected current global or auto-accepted text (a popup step answered by `Ctrl+Y`; OD-U3-17, [§8](#8-headless-and-the-flags)) · `[t]` withdraw the approval of the selected source (two steps: `[t]`, then `Enter` between 0.8 and 10 seconds later; the legend then reads `Enter withdraw · Esc cancel`) · `[c]` copy: **copies the report as text** (paths, statuses, counts and fingerprints, never a file body; the model-bound text is read with `Enter` and is never put on the clipboard, because a clipboard path for untrusted repository text is not worth its injection surface) · `Esc` close. The legend's words and the order in which its items give way at 68 columns are [surface-language.md](surface-language.md#3-popups-what-a-user-asks)'s. Plain and `--json` chats print the same totals as a notice; `-p` runs no slash command, and its stderr lines ([§7](#7-notices)) say the same facts.

**Status segment.** The segment's strings, its widths, its place in the status-line ladder and the compact token notation (`7.4k`, **rounded down**) are [surface-language.md](surface-language.md#4-the-status-line)'s and [§5](surface-language.md#5-the-compact-token-notation)'s and are **not restated here**. The source count comes from `session:context_loaded.instructions.sources`. A skipped or shortened source or a pending decision has a separate warning. With no sources, omissions or pending decisions the entire segment is absent. The facts are cached, never computed on a render path.

**`/doctor`** gains an **Instructions** section of `DoctorCheck` rows (`ok`, `warn`, `fail`), local reads only (the bundle, plus `package.json` and a `Makefile`, each bounded to 256 KiB), no model: a script that does not exist (`pnpm run x`, `npm run x`, `make x`); a backticked relative path that does not exist; duplicate sources (equal hash); a file over `max_file_tokens` or a total over `max_tokens`; invisible characters (counts, never the characters); a symlink pointing outside the root; an `AGENTS.local.md` that no `.gitignore` line in the work root matches (a lexical check, no git process); an unreadable or full ledger; an evicted baseline; a rule or skill with a bad header; `allowed-tools` and unknown keys in a skill ([skills.md](skills.md)). It detects only what is lexically detectable; it does not judge whether prose is true.

**`/init`** (Home only) offers, when the chain from the work root down to the Home's current directory holds **no** `AGENTS.md` (the global file does not count; OD-U3-10), a **deterministic skeleton** on a diff card of the whole new file, written to **`<cwd>/AGENTS.md`**, the current directory, and only on `Ctrl+Y`. At most **25 lines**, built from facts found on disk: the verify commands the classifier of ADR-0154 recognises that the repository defines (`package.json` scripts, Makefile targets, Cargo, Go and Python markers) and **two stub sections** (`Conventions` and `Do not`, each with one placeholder bullet) for what only a person knows ([unit 3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md) §3.18 holds the exact bytes); no model writes it; no URL, no hidden character; ends with a newline. After writing the file, `/init` tries to record an `approved` entry for **exactly the bytes on the card**. An existing `AGENTS.md` is never touched (`AGENTS.md already exists in this project.`). The popup's strings are [commands.md](commands.md)'s: the second step `Create AGENTS.md?` with `[Ctrl+Y] Create it · [Ctrl+N] Create nothing`, the rail `Check · Confirm · AGENTS.md · Done`, and, when the step is offered, `INIT_NO_FILES` reads `No config files will be written.` and `INIT_NO_FILES_WRITTEN` reads `No config files were written.` (otherwise both keep today's `…config or instruction files…`). The Done step reports file creation and approval separately. Only a saved approval gets the message `Created and approved AGENTS.md as advice. In chat, withdraw in /context with [t].` A full log or an unconfirmed write directs the user to check `/context`. If the file appeared before the write, the host reports `AGENTS.md already exists, so nothing was written to it.`

## 13. Reload points, persistence and the event

- **Reload points (OD-E), and only these:** discovery, hashing and consent happen at **session build** (a new chat, a chat the Home starts), at **resume**, at **`/clear`** and at **`/context` `[r]`**. A resume re-discovers and re-evaluates (a session never inherits consent) and asks again for what asks, except a source the person skipped earlier **in this process**. A **model reseat reuses the loaded bundle** (same bytes, no re-read, no question; ADR-0151 §13). **No file watcher**, no reload on a file change.
- **Never persisted** (S6): not in `history.db`, `agent_snapshot`, the ADR-0026 export, an event, the summary or a marker row; only the operator ledger and baselines above. Compaction does not summarise the region.
- **`session:context_loaded`** is emitted on each build and reload with content-free counts: `instructions: { sources, tokens, truncated, skipped, autoAccepted, consent }` (and the same shape for `rules`). `sources` counts sources whose text is in the region after the budget; `truncated` those cut or left out by it; `skipped` those discovered but not loaded; `consent` is one of the four closed values of the event schema, never a path: `none` (no consent decision applied, including a notice-only global file), `ledger` (at least one source used the approval or silent-acceptance flow), `trust_flag`, or `declined` (at least one source was skipped for want of consent, counted in `skipped`). The shape is [sse-event-schema.md](../contracts/sse-event-schema.md)'s.

## 14. Where instruction files do not apply

| Where | Behaviour |
|---|---|
| a workflow `agent` node, `relavium run` | no default injection: `instructions: off` stated at the call site |
| `relavium agent run` | `instructions: off` stated at the call site |
| an `invoke_agent` child | inherits nothing: `instructions: off` stated at the call site |
| a folder that is `$HOME`, an ancestor of it or `/` | no project: project instructions, rules, skills and Notes are off, the global layers apply, one notice ([§2](#2-work-root-and-the-chain)) |
| `chat --agent <name>` | loads, unless the agent's `memory` is `none` (then no region at all) |
| `/clear`, resume | re-discover and re-evaluate (the sheet if needed, except for a source skipped in this process) |
| model reseat | reuses the loaded bundle (no re-read, no question) |
| export, `history.db`, `agent_snapshot` | never contain instruction text |

## 15. Configuration

The **schema lives in the *Proposed … MVP-5* section of [config-spec.md](../contracts/config-spec.md)**; these are the keys and who may set them. Operator keys exist only in the **global** `config.toml`; a repository layer naming one other than `max_tokens` fails the strict-config check.

| Key | Type | Default | Bounds (config-spec) | Layer |
|---|---|---|---|---|
| `enabled` | bool | `true` | | global only; `false` also removes the `rules` section |
| `load_global` | bool | `true` | | global only |
| `max_tokens` | int | `8000` | 256 to 32,000 | global; `project.toml` and `workspace.toml` may **lower** only (above the operator's base is a hard error) |
| `max_file_tokens` | int | `4000` | 200 to `max_tokens` | global only; effective = `min(max_file_tokens, result)` |
| `extra_files` | string[] | `[]` | at most 8 entries; each a relative POSIX name of 1 to 128 characters (no `..` segment, no absolute or drive form, no backslash), never `AGENTS.md` or `AGENTS.local.md`, no folded duplicate | global only |
| `silent_drift_lines` | int | `40` | 0 to 1,000 (`0`: any change asks) | global only |
| `reconfirm_days` | int | `90` | 0 to 365 (`0`: the age rule is off) | global only |

## 16. Errors and edge cases

| Case | Behaviour |
|---|---|
| no instruction file anywhere | nothing loads, no sheet, no segment; `sources = 0` |
| `cwd` is `$HOME`, an ancestor of it or `/` | no project: a `~/AGENTS.md` is **not** a project source there; the global layers apply and one notice says so |
| `cwd` is deeper than 32 directories below the work root | the chain is the nearest 32; `/context` says it was cut at the root end |
| `cwd` inside `~/.relavium` | no chain; nothing loads |
| two names resolve to one inode | one source (`also at`) |
| symlink out of the root, or to a sensitive path | `outside_root`, reason in `/context` |
| ledger unreadable | every source asks (interactive) or is skipped (headless); reported once |
| baseline evicted | ask again; the row says `no copy to compare` |
| the person skips the sheet | nothing of the listed sources loads this session; no ledger write; not asked again in this process (`/clear`, a reseat, a second chat), asked again by `/context` `[r]` and in the next process |
| sheet open, terminal too small | the sheet says so and grants nothing, as every card |
| two chats on one home | each reads the ledger at its own build; an append is one write |
| a repository sets `[instructions]` keys other than a lower `max_tokens` | strict-config error, exit `2` |
| a source has hidden characters | asks (`invisible`); they show as `<U+XXXX>` to the model and on the sheet |

## 17. Pins (tests the build must carry)

1. Work root: `.git` file and directory, the `$HOME` stop, the no-project cases (`$HOME`, an ancestor, `/`), the `.relavium` fallback, `cwd` alone, the 64-component bound and the 32-directory chain cut; the three orders of §3.
2. One descriptor, regular file, 256 KiB and one byte over, invalid UTF-8 and NUL, a second `fstat` mismatch, symlink out of the root, dedupe by `dev:ino` bigint with folded names.
3. What the model receives is a pure function of the hashed bytes: a mutation that re-reads between hashing and sending, or that hashes the sanitised text instead of the raw bytes, turns a test red.
4. Each signal of §5 at its threshold and one below; shrinking never fires; the age rule on an unchanged file (and never when `reconfirm_days = 0`); a rollback to an approved hash is silent; a link retargeted to another in-root file with **equal bytes** asks (reason `symlink`) while the same link unchanged is silent.
5. `auto_accept` never moves the baseline; cumulative drift crosses the threshold on a later small edit.
6. Headless: only an exact `approved` hash loads; `auto_accept` does not; `--trust-instructions` loads and writes nothing; the flags conflict exits `2`.
7. Ledger fold: a tombstone before its grant, one bad line fails the whole ledger, 4 MiB and 16 KiB bounds, a baseline that does not hash to its name.
8. Write floor in `ask`, `accept-edits` and `auto`; no `Ctrl+G`; a second write to the same path asks again; **every vector of [§11](#11-the-write-floor)**: the name-rule table on the pure predicate, and the file-system table on a temporary tree with the write tool's own refusals asserted unchanged (a final-component link and a hard link are still refused before any card); the probe failing closed; a link made after discovery and a write through a parent link both asking; the predicate is required (omission is a compile error).
9. Frame and attribute allowlist (no consent word); markers and `<U+XXXX>` byte-exact; the budget applied after sanitising.
10. The region is byte-identical across turns without a reload; `/context` and the sheet scrub a file that tries to forge `[Ctrl+Y]`.
11. Discovery plus hash for ten files within the milestone harness budgets (15 ms p95 warm, 40 ms cold); a miss is a unit blocker.
12. The sheet has exactly two answers (`Ctrl+Y` approves; `Ctrl+N`, `Esc` and `Ctrl+C` skip); no key combination writes a ledger line except `Ctrl+Y`; a skip is remembered for the process and `/context` `[r]` clears it; a request made before the store binds parks on `whenBound()` and the sheet appears after the bind; a pipe with a TTY stdout gets no sheet.
13. The budget: a file that fits whole is never omitted for being small; a cut with a grant under 200 tokens omits the source; a cut file keeps at most `grant − 40` tokens of text.
14. The detection rules: every vector of [§5 Detection rules](#detection-rules) passes (IPv6 literal, line-start rule, host-like token); mutations that accept `a::b::c`, `12:30:45` or `::`, that drop the tab, ordered-list or blockquote prefixes of the line-start rule, or that treat `README.md` as a host turn a test red.

## 18. Open decisions

The ids `OD-I1`, `OD-I2`, `OD-I5`, `OD-I9` and `OD-I11` to `OD-I15` are defined in the *Open decisions* list of [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md); `OD-U3-n` are in [unit 3 §9](../../roadmap/phases/mvp-5/unit-3-instruction-files.md#9-risks-and-open-decisions); `OD-B`, `OD-E` and `OD-J` are in the [MVP-5 plan](../../roadmap/phases/mvp-5.md#72-open-decisions).

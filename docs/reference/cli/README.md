# Reference — CLI

Specs for the `relavium` command-line tool — the surface for CI/CD pipelines,
scripting, and power users. Built with commander.js + ink, it exposes both engine
entry points on **one** `packages/core` engine: `relavium chat` (the agent-first
session REPL) and `relavium run` (the workflow runner) — identical to every other
surface.

Part of [reference/](../README.md).

| File | Reference |
|------|-----------|
| [accessibility.md](accessibility.md) | Keyboard navigation, screen readers and terminal accessibility |
| [regression-harness.md](regression-harness.md) | Engine regression scenario and fixture format |
| [offline-tools.md](offline-tools.md) | Project access, isolated commands, package transfer and output review |
| [official-fixture.md](official-fixture.md) | Disconnected account catalog fixture, revision handling and withdrawal |
| [settings.md](settings.md) | Operator preferences, the installed version and environment, recovery copies for preference reset, and reversible project history archives. |
| [diagnose-mode.md](diagnose-mode.md) | Operator consent, private local recording, event file format, retention and support copies. |
| [commands.md](commands.md) | Shell commands, interactive shortcuts, provider and model management, permissions, budgeting, history and JSON output. |
| [provider-and-model-management.md](provider-and-model-management.md) | Journeys for connecting providers, choosing models, reviewing catalog changes, and recovering from errors. |
| [mcp-management.md](mcp-management.md) | MCP registration, connection checks, built-in agent grants, and CLI parity. |
| [home.md](home.md) | The bare-invocation interactive **Home** — the TTY gate, indexed management strip and openable recent sessions over `history.db`, native provider/project setup, the Home↔chat mode machine + keymap, bracketed paste, the min-terminal degrade, and the signal/exit-code lifecycle (ADR-0054 / ADR-0122). |
| [chat-session.md](chat-session.md) | The `relavium chat` agent-session REPL — entry, agent/model selection, the multi-turn loop, streaming, tool availability, the `--json` session-event stream, and exit code 4. |
| [artifact-custody.md](artifact-custody.md) | Private authoring previews, custody, qualified text/data admission and protected run recovery. |
| [surface-language.md](surface-language.md) | The interactive CLI's one surface language (MVP-11, ADR-0145 to ADR-0148): the surface classes (popup, screen, instant) and the one rule that picks one, the command registry's placements and the palette's order, the key-hint grammar and the four `Esc` classes, the glyph table with its plain forms and host-glyph sets, the sheet and popup frames and the wait clock, the money and number notations, and how to add a command or a glyph. |
| [markdown-rendering.md](markdown-rendering.md) | MVP-2 assistant markdown subset, geometry, streaming limits and verification; implemented and independently accepted on `development`. |
| [native-distribution.md](native-distribution.md) | Platform package, private runtime, launcher, installation and rehearsal. |
| [packaging.md](packaging.md) | Wave 3 finite runtime graph, installed-package consumers and Step 8 native activation accepted on `development`; the Step 9a.1 candidate build and finalizer are accepted on `development` and Step 9a.2a's private manifest and symbolication are accepted on `development` and Step 9a.2b's product map controls and `package_test` receipt are accepted on `development`; Step 9b.1's private container, isolated GnuPG runner and encrypt-once library are accepted on `development` (synthetic recipients only); Step 9b.2's ciphertext reuse, release binding receipt v1, absent production loader and scope separation are accepted on `development`; the remaining Step 9 custody and release gates remain staged. |
| [native-filesystem-metadata.md](native-filesystem-metadata.md) | Implemented and independently accepted on `development` with MVP-3 Step 2: preserve-or-refuse prepared-write metadata, native dependencies, delivery and platform boundaries (ADR-0125). Accepted ADR-0126 authorizes its dependent implementation; current corrections and fresh final-head acceptance remain open. |
| [command-permissions.md](command-permissions.md) | Chat mode approvals, Auto risk acceptance and hard stops, exact session and verify-kind grants, confinement status, the optional reviewer and `/permissions`. |
| [instruction-files.md](instruction-files.md) | Discovery and content-hash consent for repository and global instruction files, the write floor, `/context`, the `/init` skeleton, `/doctor` checks and headless behavior. |
| [notes.md](notes.md) | Project and global notes, the inbox, `/remember`, `/notes`, the model's capture and recall tools and the content and quote checks. |
| [skills.md](skills.md) | The `SKILL.md` catalog, `/skills`, `use_skill`, `read_skill_file`, scoped rules, lazy activation and content-hash consent. |
| [agent-run-fixture.md](agent-run-fixture.md) | The `relavium agent run --fixture` cassette format — a `StreamChunk[][]` JSON recording of an agent run's LLM stream, for deterministic offline replay. |

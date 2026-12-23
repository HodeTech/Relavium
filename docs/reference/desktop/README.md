# Reference — Desktop

**Planned surface.** The desktop app is a [workspace placeholder](../../project-structure.md).
The following pages describe its design.

Specs specific to the Tauri v2 desktop app — the agent-management surface, with a
workflow canvas and a co-equal conversational chat surface. The desktop app is
**not an IDE** (see [ADR-0007](../../decisions/0007-desktop-is-not-an-ide.md), refined by
[ADR-0025](../../decisions/0025-agent-surface-refines-desktop-scope.md): a chat panel is an
agent capability, while the editor / file-tree / terminal stay out of scope); these
references cover its local storage, secret handling, native plugins, and screens.

Part of [reference/](../README.md).

| File | Reference |
|------|-----------|
| [database-schema.md](../shared-core/database-schema.md) | The local SQLite (Drizzle) run-history and catalog schema. |
| [keychain-and-secrets.md](keychain-and-secrets.md) | OS keychain storage for API keys and the deferred encrypted-file design. |
| [tauri-plugins.md](tauri-plugins.md) | The Tauri v2 plugins used (fs, shell, sql, keychain, tray, global-shortcut, notification, dialog, http, clipboard). |
| [routes-and-screens.md](routes-and-screens.md) | The desktop app's screens/routes (dashboard, chat, workflows, canvas, agents, runs, settings). |

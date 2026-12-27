# Runbooks

Runbooks are **task-oriented how-tos** for operating and developing Relavium. They
answer "how do I do X?" with a concrete, ordered procedure. They differ from
[tutorials/](../tutorials/README.md) — which teach a concept by building something
end-to-end — in that a runbook assumes you already know *why* and just need the steps.

Each runbook operationalizes one or more canonical [reference](../reference/README.md)
specs and links to them rather than restating them (see
[documentation-style.md](../standards/documentation-style.md) §6).

## Runbooks

| Runbook | Task |
|---------|------|
| [local-dev-setup.md](local-dev-setup.md) | Set up the Turborepo monorepo locally: pnpm, the Tauri/Rust toolchain, and the engine-first build order. |
| [deploy-website-to-hetzner.md](deploy-website-to-hetzner.md#shared-host-and-isolated-tests) | Operate the website and its test copy. See [manual test publication](deploy-website-to-hetzner.md#publish-to-helsinki-test) for deployment and reversal. |
| [add-a-provider.md](add-a-provider.md) | End-to-end CLI provider lifecycle: register (incl. a custom OpenAI-compatible endpoint), store + verify a key, discover models, and price an unknown model. |
| [operate-the-model-catalog.md](operate-the-model-catalog.md) | Operate signed setup, verify the published provider directory and recover from catalog incidents. |
| [add-a-provider-key.md](add-a-provider-key.md) | Find the CLI key procedure and preview the planned desktop design. |
| [capture-provider-overflow.md](capture-provider-overflow.md) | Capture and review dated official-provider overflow evidence for W7 without recording credentials. |
| [troubleshoot-tool-denials.md](troubleshoot-tool-denials.md) | Interpret mode, scope and filesystem-safety refusals and inspect them without changing security metadata. |
| [verify-macos-write-metadata.md](verify-macos-write-metadata.md) | Reproduce the scoped metadata mechanisms and collect separate real-APFS host/user-interaction acceptance evidence. |
| [windows-interrupt-evidence.md](windows-interrupt-evidence.md) | Collect the manual Windows evidence that the interrupt keymap (`Ctrl+C`, `Esc`, the checkpoint card) behaves as designed on a Windows console. |
| [maintain-review-evidence.md](maintain-review-evidence.md) | Keep review records traceable and audit local storage without losing evidence. |
| [release-a-surface.md](release-a-surface.md) | Verify the CLI package and check the publication gates. Desktop and VS Code releases are planned. |
| [rehearse-native-cli.md](rehearse-native-cli.md) | Exercise installations, updates and recovery in isolation. |
| [native-delivery.md](native-delivery.md) | Configure signing custody, approvals and publication order. |
| [native-trust-status.md](native-trust-status.md) | Verify public trust and renewal deadlines. |

## Conventions

- Runbooks are written for the **current** vision: TypeScript engine, local-first
  Phase 1, no cloud dependency.
- Phase-2 (cloud/portal) steps, where they appear, are explicitly marked.
- Commands are copy-pasteable; placeholders use `<angle-brackets>`.

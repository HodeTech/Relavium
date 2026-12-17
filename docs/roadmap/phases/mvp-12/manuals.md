# MVP-12 — User manuals and website Docs

> Required at two points · Planned 2026-12-16 · [Phase acceptance](../mvp-12.md#phase-acceptance) · [Evidence record](verification.md#unit-11--review-rollout-and-closing-record)

**Update both the English and Turkish user manuals and the website Docs after Diagnose mode works. Repeat the review for every MVP-12 change after development is complete.** Unit 10.6 requires the first update. Unit 11 requires the final review before handover to MVP-10. Record separate outcomes even when both checks happen on the same revision.

The [English](../../../usermanuals/en/README.md) and [Turkish](../../../usermanuals/tr/README.md) Markdown sources in `docs/usermanuals` drive [website Docs](../../../../site/docs/index.html). Follow the [manual conventions](../../../usermanuals/README.md) and [site instructions](../../../../site/README.md#manual-and-installer). Document verified behaviour in the development build. Distinguish it from the published package. Keep proposed controls out of current user instructions until implemented.

## After Diagnose mode

**Owner** · Unit 10.6 implementer, with a reviewer who follows the draft guide on the installed candidate. Complete this work after [10.6c](diagnose-mode.md#106c--complete-settings-and-support), before signing off [Q18–Q19](verification.md#repeatable-integration-journeys).

- [ ] Add matching `reference/diagnose-mode.md` pages in both editions, with the same unique slug. Proposed titles are **Diagnose a problem and prepare a support report** and **Sorunu tanılama ve destek raporu hazırlama**. Register the actual titles in the [English](../../../usermanuals/en/reference/README.md) and [Turkish](../../../usermanuals/tr/reference/README.md) category indexes. Link the page from Settings and troubleshooting. Check the reverse links.
- [ ] Walk through one safe synthetic failure from Home and chat. Show how to find Diagnostics, inspect an existing recording while Off, choose a folder and interval, confirm scope and duration, return to the draft, recognize an unsaved event, save, stop and verify the outcome. Explain that earlier failures cannot be recovered. Check existing work before retrying any paid, destructive or uncertain operation.
- [ ] Explain which projects and commands participate, when changes take effect, expiry across restarts, default and custom locations, interval versus rotation, age and space limits, old folders and removal. State actual platform restrictions and explain local plaintext and possible external sync. Distinguish logs from user-saved reports, run history, installation checks and provider tests.
- [ ] Include examples of what is collected and excluded. Cover incomplete recordings, failed folder verification, disk full, revoked access, stop failures, unsupported files and crash limits. Explain how to inspect the relevant local file safely if the CLI cannot reopen. Never ask for credentials, an entire folder, history database or crash dump.
- [ ] Show selection of one incident, preview with optional environment details omitted, manual save, review of the exact file and removal of each copy. Use a fabricated report. State that Relavium sends nothing to support. Place the following warning beside the sharing steps in both editions and verify it in the generated site.

> Before sharing logs with technical support, check them for personal information and secrets.

> Günlük dosyalarını teknik ekiple paylaşmadan önce kişisel bilgi ya da parola, API anahtarı, özel anahtar veya erişim belirteci gibi gizli bilgiler içerip içermediklerini kontrol edin.

- [ ] Update `getting-started/settings.md`, `reference/commands.md`, `reference/privacy.md`, `reference/troubleshooting.md` and `reference/automation.md` in both languages. Cross-check `workflows/runs.md` for any suggestion that run logs are suitable for support. Align links, labels and defaults with the implemented [CLI reference](../../../reference/cli/README.md).
- [ ] Complete the [shared checks](#checks-for-both-updates). Save the bilingual source links, site preview results and reviewer evidence under 10.6d. Resolve discrepancies before closing the feature.

## After all MVP-12 development

**Owner** · Unit 11 verification lead with each unit owner. Use the final integrated revision, including late fixes, reversions and agreed deferrals. A previous feature update cannot close this step.

- [ ] Compare the actual CLI, command registry, Settings inventory, help, change log and unit results with both language trees and the generated site. Follow the matrix below as a minimum. Include any additional paths affected by the final diff. Resolve contradictions and obsolete screenshots or examples.
- [ ] Record one result per unit. Link changed EN and TR pages and the website destination, or explain why a verified internal change has no user-visible documentation impact. Remove instructions for withdrawn behaviour. Mark platform or build limitations where people encounter them.
- [ ] Repeat the [shared checks](#checks-for-both-updates) after the last corrections. Reopen the affected rows if behaviour changes again. Attach evidence to the [unit 11 closing record](verification.md#unit-11--review-rollout-and-closing-record) even if the regenerated page has no diff. Leave MVP-12 open until both checkpoints are complete.

Paths below are relative to each edition of `docs/usermanuals`. Verify the steps a reader can take and what they will observe.

| Units | Topics to verify | Minimum pages to inspect in EN and TR |
|---|---|---|
| 0 and 11 | Installation, build availability, platform differences, remaining limits and remedies | `getting-started/installation.md`, `getting-started/source.md`, `reference/troubleshooting.md` |
| 1 and 2 | Terminal appearance, motion, keyboard access, draft protection, interruption, queues and transcript status | `getting-started/settings.md`, `chat/chat.md`, `chat/context.md` |
| 3 including 3G, 3H, 3I and 3J | Activity, worker counts, ancestry, live model and effort choice, command preference, workflow discovery, dynamic planning, intervention, partial results, charges, fixed snapshots, follow-ups after completion, independent review, handoff and context loss on restart | `agents/delegation.md`, `agents/authoring.md`, `workflows/parallel.md`, `chat/permissions.md` |
| 4 | Failed writes, what was retained, delivery uncertainty and safe continuation | `chat/context.md`, `chat/sessions.md`, `workflows/runs.md`, `reference/troubleshooting.md` |
| 5 and 10.5 | First run without an account, Home, Resume navigation, removal, restoration and archive limits | `getting-started/welcome.md`, `getting-started/first-run.md`, `getting-started/home.md`, `chat/sessions.md`, `reference/privacy.md` |
| 6 | Scrolling and answering a pending decision, input gates, cancellation and consent | `workflows/approvals.md`, `chat/permissions.md`, `workflows/runs.md` |
| 7 and 8 | Web configuration, effective access, withdrawal, MCP discovery, tools and connections | `integrations/web.md`, `integrations/mcp.md`, `chat/permissions.md`, `getting-started/settings.md` |
| 9 | Human and machine output, redirection, quiet mode, exit behaviour and unchanged script contracts | `reference/commands.md`, `reference/automation.md`, `workflows/runs.md` |
| 10.1–10.4 | Settings names and availability, providers, models, mode, undo, tokens, estimates and budget checks | `getting-started/settings.md`, `providers/providers.md`, `providers/models.md`, `providers/local-models.md`, `providers/costs.md`, `chat/chat.md` |
| 10.6 | Recheck recording, privacy, support, failure and cleanup against the final build | [Every page in the feature update](#after-diagnose-mode), including the new topic and both indexes |
| 10.7a–b | [Chat names](chat-titles.md), draft-safe keys, deliberate Save and Keep, one-shot input, Actions, hidden legacy labels and refused targets, search limits, first export, process and account limits on activation, guarded suggestions, precedence, withdrawal, title token check, costs, recipient and safe rollback | `chat/sessions.md`, `chat/chat.md`, `getting-started/settings.md`, `providers/costs.md`, `reference/privacy.md`, `reference/commands.md`, `reference/troubleshooting.md` |

## Checks for both updates

1. Test instructions using isolated synthetic data on the named CLI revision. Compare actual labels, key sequences, settings, confirmations, expected outcomes and failure recovery with both editions. Check prerequisites, costs and availability. Keep examples executable and free of personal data.
2. Check matching page slugs, index order, H2 order, links and identical executable examples. The site uses English H2 anchors in both editions. Regenerate from the repository root with Python 3.10 or newer. Review the generated diff. Keep `site/docs/index.html` and the source changes together. Never maintain a second hand-edited version.
3. Run the [website checks](../../../../site/README.md#release-checks) with Chrome or Chromium available. Record the results of these commands for each checkpoint.

```sh
python3 tools/website/build-docs.py
python3 tools/website/build-docs.py --check
pnpm --filter @relavium/core... run build
node tools/website/smoke.mjs
```

4. Open the local website preview at `/docs?lang=en#diagnose-mode` and `/docs?lang=tr#diagnose-mode`. Verify navigation from Settings and troubleshooting, search by terms in each language, language switching on the same topic, the privacy warning and back links. Check small screens, keyboard navigation, English fallback and the English guide with scripts disabled. Repeat for affected topics at phase close. A successful generator check alone cannot prove these interactions.
5. Record the revision, pages, generated diff or verified unchanged result, commands and outcomes, manual checks, reviewer and remaining issues separately for **10.6d** and **11**. Website deployment and npm publication remain separate release actions.

# MVP-12 — User manuals and website Docs

> Two development checks · [Results](#unit-11-results) · [Phase acceptance](../mvp-12.md#phase-acceptance) · [Evidence record](verification.md#unit-11--review-rollout-and-closing-record)

**Update both the English and Turkish user manuals and the website Docs after Diagnose mode works. Repeat the review for every MVP-12 change after development is complete.** Unit 10.6 requires the first update. Unit 11 requires the final review before handover to MVP-10. Record separate outcomes even when both checks happen on the same revision.

The [English](../../../usermanuals/en/README.md) and [Turkish](../../../usermanuals/tr/README.md) Markdown sources in `docs/usermanuals` drive [website Docs](../../../../site/docs/index.html). Follow the [manual conventions](../../../usermanuals/README.md) and [site instructions](../../../../site/README.md#manual-and-installer). Document verified behaviour in the development build. Distinguish it from the published package. Keep proposed controls out of current user instructions until implemented.

Checked boxes below cover the development build. The installed candidate
walkthrough and release qualification have separate evidence requirements.

## After Diagnose mode

**Owner** · Unit 10.6 implementer, with a reviewer who follows the draft guide on the installed candidate. Complete this work after [10.6c](diagnose-mode.md#106c--complete-settings-and-support), before signing off [Q18–Q19](verification.md#repeatable-integration-journeys).

- [x] Add matching `reference/diagnose-mode.md` pages in both editions, with the same unique slug. The titles are **Diagnose a problem and prepare a support report** and **Sorunu tanılama ve destek raporu hazırlama**. Register the actual titles in the [English](../../../usermanuals/en/reference/README.md) and [Turkish](../../../usermanuals/tr/reference/README.md) category indexes. Link the page from Settings and troubleshooting. Check the reverse links.
- [x] Walk through one safe synthetic failure from Home and chat. Show how to find Diagnostics, inspect an existing recording while Off, choose a folder and interval, confirm scope and duration, return to the draft, recognize an unsaved event, save, stop and verify the outcome. Explain that earlier failures cannot be recovered. Check existing work before retrying any paid, destructive or uncertain operation.
- [x] Explain which projects and commands participate, when changes take effect, expiry across restarts, default and custom locations, interval versus rotation, age and space limits, old folders and removal. State actual platform restrictions and explain local plaintext and possible external sync. Distinguish logs from user-saved reports, run history, installation checks and provider tests.
- [x] Include examples of what is collected and excluded. Cover incomplete recordings, failed folder verification, disk full, revoked access, stop failures, unsupported files and crash limits. Explain how to inspect the relevant local file safely if the CLI cannot reopen. Never ask for credentials, an entire folder, history database or crash dump.
- [x] Show selection of one incident, preview with optional environment details omitted, manual save, review of the exact file and removal of each copy. Use a fabricated report. State that Relavium sends nothing to support. Place the following warning beside the sharing steps in both editions and verify it in the generated site.

> Before sharing logs with technical support, check them for personal information and secrets.

> Günlük dosyalarını teknik ekiple paylaşmadan önce kişisel bilgi ya da parola, API anahtarı, özel anahtar veya erişim belirteci gibi gizli bilgiler içerip içermediklerini kontrol edin.

- [x] Update `getting-started/settings.md`, `reference/commands.md`, `reference/privacy.md`, `reference/troubleshooting.md` and `reference/automation.md` in both languages. Cross-check `workflows/runs.md` for any suggestion that run logs are suitable for support. Align links, labels and defaults with the implemented [CLI reference](../../../reference/cli/README.md).
- [x] Complete the [shared checks](#checks-for-both-updates). Save the bilingual source links, site preview results and reviewer evidence under 10.6d. Resolve discrepancies before closing the feature.

## After all MVP-12 development

**Owner** · Unit 11 verification lead with each unit owner. Use the final integrated revision, including late fixes, reversions and agreed deferrals. A previous feature update cannot close this step.

- [x] Compare the actual CLI, command registry, Settings inventory, help, change log and unit results with both language trees and the generated site. Follow the matrix below as a minimum. Include any additional paths affected by the final diff. Resolve contradictions and obsolete screenshots or examples.
- [x] Record one result per unit. Link changed EN and TR pages and the website destination, or explain why a verified internal change has no user-visible documentation impact. Remove instructions for withdrawn behaviour. Mark platform or build limitations where people encounter them.
- [x] Repeat the [shared checks](#checks-for-both-updates) after the last corrections. Reopen the affected rows if behaviour changes again. Attach evidence to the [unit 11 closing record](verification.md#unit-11--review-rollout-and-closing-record) even if the regenerated page has no diff. Leave MVP-12 open until both checkpoints are complete.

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

## Unit 11 results

**10.6d** covered the initial [English](../../../usermanuals/en/reference/diagnose-mode.md)
and [Turkish](../../../usermanuals/tr/reference/diagnose-mode.md) topic,
the [two](../../../usermanuals/en/reference/README.md)
[indexes](../../../usermanuals/tr/reference/README.md), Settings, commands,
privacy, troubleshooting, automation and run guidance. The
[feature record](implementation-log.md#step-8b--settings-and-support-reports)
covers the build and browser checks. The installed-candidate walk-through
remains open because the complete native distribution is unavailable.

**Unit 11** covers all 30 topics in both editions on the development site.
Use the topic directory below for the two source pages and generated
destination. [Integrated results](results.md) identify the builds and
remaining limits. The two checklists above track the development
documentation. They confer no installed or release qualification.

**After the walkthrough** the [integrated checks](implementation-log.md#integrated-local-checks-on-7b851a611)
repeat the phase-wide checks on `7b851a611`. The Models guide now
distinguishes catalog references, Chat covers folded notes and workflow
receipts, and Sessions explains short local names. Settings, Sessions,
Runs and Delegation distinguish the three recovery lists and the limit
on Activity. The index below links the corresponding pages in both
languages and on the site.

**Follow-up on 2026-12-20.** Reviewed the development manuals after
the PR corrections. The Turkish costs page clarifies which provider
account owns a charge. The changes through `fc64f3fc9` update Sessions,
Permissions, MCP and Diagnose mode in both editions. They cover long
suggestion text, abbreviated command withdrawal, incomplete discovery,
repair while Off and reconnection of previous folders. The topic
directory below links both sources and the generated pages.

The local review used Python 3.13 for both generator commands above.
The regenerated HTML matched the sources (295,145 bytes). The workspace
build and Chromium smoke in Brave passed, including 18 templates, the
English and Turkish diagnostic journeys, search, language switching,
fallback, mobile navigation and the English guide without JavaScript.
The installed-candidate and participant checks remain separate.

| Unit | Result on development |
|---|---|
| 0 and 11 | Installation, source and troubleshooting distinguish the development commands, native limitations and published release. |
| 1 and 2 | Settings, chat and context explain the display, reading, keyboard, interruption and draft behaviour. |
| 3A–F | Delegation and permissions cover counts, activity, grants, negative searches, delivery and shared workflow visibility. |
| 3G–H | Chat, delegation and model guidance separate tool choice from execution authority and inherited choices from approved alternatives. |
| 3I–J | Delegation, authoring and parallel work explain discovery, live controls, review, reuse, independent work, settlement and fixed exports. |
| 4 | Chat, sessions, run history and troubleshooting explain correction, missing parents, uncertain effects and safe continuation. |
| 5 and 10.5 | Welcome, first run, Home, projects and sessions distinguish an in-memory example, a saved file and project-scoped recovery. |
| 6 | Approvals, permissions and runs cover review, refusal, waiting and returning to work. |
| 7 and 8 | Web, MCP, permissions and Settings explain current access, local program consent, withdrawal and saved discovery. |
| 9 | Commands, automation and runs cover output, redirection, failure and continuation. |
| 10.1–10.4 | Settings, providers, models, local models, costs and chat cover configured choices, practical limits, usage and budget stops. |
| 10.6 | Rechecked the feature pages and indexes. Updated how to read an interruption in recording and preserve incomplete evidence. |
| 10.7a–b | Sessions, chat, Settings, commands, costs, privacy and troubleshooting cover manual naming, search, approval, refusal, name precedence, export identity and usage. |

The existing source build, agent definition, skill and workflow syntax
pages retain their instructions. The related changes concern how to
choose or review work in chat. Their links and generated views were
checked alongside the amended pages.

| Topic | English | Turkish | Website |
|---|---|---|---|
| Build a reusable agent | [EN](../../../usermanuals/en/agents/build-an-agent.md) | [TR](../../../usermanuals/tr/agents/build-an-agent.md) | [Topic](../../../../site/docs/index.html#build-an-agent) |
| Turn a chat into a workflow | [EN](../../../usermanuals/en/agents/authoring.md) | [TR](../../../usermanuals/tr/agents/authoring.md) | [Topic](../../../../site/docs/index.html#authoring) |
| Delegate work to agents | [EN](../../../usermanuals/en/agents/delegation.md) | [TR](../../../usermanuals/tr/agents/delegation.md) | [Topic](../../../../site/docs/index.html#delegation) |
| Start a conversation | [EN](../../../usermanuals/en/chat/chat.md) | [TR](../../../usermanuals/tr/chat/chat.md) | [Topic](../../../../site/docs/index.html#chat) |
| Instructions and notes | [EN](../../../usermanuals/en/chat/context.md) | [TR](../../../usermanuals/tr/chat/context.md) | [Topic](../../../../site/docs/index.html#context) |
| Permissions and undo | [EN](../../../usermanuals/en/chat/permissions.md) | [TR](../../../usermanuals/tr/chat/permissions.md) | [Topic](../../../../site/docs/index.html#permissions) |
| Resume and manage chats | [EN](../../../usermanuals/en/chat/sessions.md) | [TR](../../../usermanuals/tr/chat/sessions.md) | [Topic](../../../../site/docs/index.html#sessions) |
| Use and create skills | [EN](../../../usermanuals/en/chat/skills.md) | [TR](../../../usermanuals/tr/chat/skills.md) | [Topic](../../../../site/docs/index.html#skills) |
| Your first workflow | [EN](../../../usermanuals/en/getting-started/first-run.md) | [TR](../../../usermanuals/tr/getting-started/first-run.md) | [Topic](../../../../site/docs/index.html#first-run) |
| Navigate Home | [EN](../../../usermanuals/en/getting-started/home.md) | [TR](../../../usermanuals/tr/getting-started/home.md) | [Topic](../../../../site/docs/index.html#home) |
| Install the CLI | [EN](../../../usermanuals/en/getting-started/installation.md) | [TR](../../../usermanuals/tr/getting-started/installation.md) | [Topic](../../../../site/docs/index.html#installation) |
| Change your settings | [EN](../../../usermanuals/en/getting-started/settings.md) | [TR](../../../usermanuals/tr/getting-started/settings.md) | [Topic](../../../../site/docs/index.html#settings) |
| Build from source | [EN](../../../usermanuals/en/getting-started/source.md) | [TR](../../../usermanuals/tr/getting-started/source.md) | [Topic](../../../../site/docs/index.html#source) |
| Meet Relavium | [EN](../../../usermanuals/en/getting-started/welcome.md) | [TR](../../../usermanuals/tr/getting-started/welcome.md) | [Topic](../../../../site/docs/index.html#welcome) |
| Connect MCP tools | [EN](../../../usermanuals/en/integrations/mcp.md) | [TR](../../../usermanuals/tr/integrations/mcp.md) | [Topic](../../../../site/docs/index.html#mcp) |
| Research the web | [EN](../../../usermanuals/en/integrations/web.md) | [TR](../../../usermanuals/tr/integrations/web.md) | [Topic](../../../../site/docs/index.html#web) |
| Costs and limits | [EN](../../../usermanuals/en/providers/costs.md) | [TR](../../../usermanuals/tr/providers/costs.md) | [Topic](../../../../site/docs/index.html#costs) |
| Use a local model | [EN](../../../usermanuals/en/providers/local-models.md) | [TR](../../../usermanuals/tr/providers/local-models.md) | [Topic](../../../../site/docs/index.html#local-models) |
| Models and catalogs | [EN](../../../usermanuals/en/providers/models.md) | [TR](../../../usermanuals/tr/providers/models.md) | [Topic](../../../../site/docs/index.html#models) |
| Connect a provider | [EN](../../../usermanuals/en/providers/providers.md) | [TR](../../../usermanuals/tr/providers/providers.md) | [Topic](../../../../site/docs/index.html#providers) |
| Scripts and CI | [EN](../../../usermanuals/en/reference/automation.md) | [TR](../../../usermanuals/tr/reference/automation.md) | [Topic](../../../../site/docs/index.html#automation) |
| Command finder | [EN](../../../usermanuals/en/reference/commands.md) | [TR](../../../usermanuals/tr/reference/commands.md) | [Topic](../../../../site/docs/index.html#commands) |
| Diagnose a problem and prepare a support report | [EN](../../../usermanuals/en/reference/diagnose-mode.md) | [TR](../../../usermanuals/tr/reference/diagnose-mode.md) | [Topic](../../../../site/docs/index.html#diagnose-mode) |
| Privacy and storage | [EN](../../../usermanuals/en/reference/privacy.md) | [TR](../../../usermanuals/tr/reference/privacy.md) | [Topic](../../../../site/docs/index.html#privacy) |
| Troubleshooting | [EN](../../../usermanuals/en/reference/troubleshooting.md) | [TR](../../../usermanuals/tr/reference/troubleshooting.md) | [Topic](../../../../site/docs/index.html#troubleshooting) |
| Pause for human approval | [EN](../../../usermanuals/en/workflows/approvals.md) | [TR](../../../usermanuals/tr/workflows/approvals.md) | [Topic](../../../../site/docs/index.html#approvals) |
| Parallel steps and branching | [EN](../../../usermanuals/en/workflows/parallel.md) | [TR](../../../usermanuals/tr/workflows/parallel.md) | [Topic](../../../../site/docs/index.html#parallel) |
| Projects and files | [EN](../../../usermanuals/en/workflows/projects.md) | [TR](../../../usermanuals/tr/workflows/projects.md) | [Topic](../../../../site/docs/index.html#projects) |
| Monitor and recover runs | [EN](../../../usermanuals/en/workflows/runs.md) | [TR](../../../usermanuals/tr/workflows/runs.md) | [Topic](../../../../site/docs/index.html#runs) |
| Write a multi-agent workflow | [EN](../../../usermanuals/en/workflows/workflows.md) | [TR](../../../usermanuals/tr/workflows/workflows.md) | [Topic](../../../../site/docs/index.html#workflows) |

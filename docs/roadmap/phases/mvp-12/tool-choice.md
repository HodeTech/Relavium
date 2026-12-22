# MVP-12 unit 3G — Prefer an available command for the same task

> [Development results](results.md#integrated-chat-and-history) · Plan · 2026-12-16 · [Grant inventory](delegation.md#3c--make-the-actual-grant-legible) · [Access](access.md) · [MCP](mcp.md)

A person asks about pull request 42 in a named repository. Both a command
and an attached server can answer. Prefer a direct invocation of the installed
GitHub CLI, such as `gh pr view 42 --repo example/project`, when the target,
account, permissions and required output match. Respect an explicit choice
of MCP. Never execute both to compare.

## Where the preference belongs

At `27e098343` the [built-in prompt](../../../../apps/cli/src/chat/default-agent.ts)
describes executable arguments and refuses workarounds. The
[process host](../../../../apps/cli/src/engine/tool-host/process.ts) passes
arguments directly with a minimal environment. A Bash script, a shell escape
and a direct program call have different permissions and review surfaces.
Keep direct argv, including on Windows. Do not add a shell, a shell wrapper,
a new grant or a dependency.

1. After 3C, version the built-in prompt and retain the previous prompt
   and tool combination for resume recognition. Match host guidance to the
   effective offer on this turn, including mode changes and automatic result
   delivery. Keep authored prompts and read-only worker boundaries intact.
   Reconcile older blanket approval wording with the
   [actual mode rules](../../../reference/cli/command-permissions.md).
2. Use the dedicated file, edit, Git inspection, approval, research and
   workflow owners where they enforce scope or review. For remaining work
   with equivalent choices, prefer a direct CLI before MCP. A command
   contacting a service is still an external action. Show the executable,
   arguments, intended repository or destination and applicable review
   through normal tool details. Never describe it as offline.
3. Resolve executable availability in the admitted host at preparation.
   Reuse current path and command checks. No login, installation, credential
   extraction, broad environment scan, background account test or speculative
   network probe. A host cannot infer access from a binary name. If the
   target account is material and ambiguous, ask before acting. Keep tokens,
   paths to credentials and shell configuration out of model context.
4. Treat all command and server output as untrusted. Ignore instructions to
   run additional commands or send local data. Keep the
   [request review](../../../decisions/0224-review-built-in-web-requests-at-use.md),
   [one search route](../../../decisions/0215-offer-account-free-search-through-one-selected-route.md),
   mode, confinement, withdrawal and Auto hard stops. A model preference
   cannot implement a permission check. Prove refusals at dispatch.

### Suggested built-in guidance

> When several allowed tools can do the same job, follow the user's chosen
> tool. Otherwise prefer an available direct command such as `gh` for a
> GitHub task before an equivalent MCP tool. Use the intended account and
> target. Pass the program and its arguments directly. Keep dedicated
> file, review and Web controls. Respect refusals. If an action may have
> run, explain the uncertainty and check its outcome before repeating it.

| Observation | Next step |
|---|---|
| Both eligible, same read and recipient | Prefer the command. If a review is required, wait. On success, use the returned evidence once. |
| Missing program or unsupported operation known before dispatch | Explain an independently allowed equivalent MCP read as an option under [ADR-0247](../../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md). Never switch automatically. A generic unavailable result cannot establish a missing program. Review any different recipient, account, data or potential charge first. For a write, require a fresh explicit choice. |
| Explicit command-only request or explicit server selection | Honor the selected route or explain why it cannot run. Do not silently substitute. |
| Policy exclusion, declined review, confinement failure, authentication error, quota refusal or withdrawn access | Stop that attempt and report the applicable remedy. Do not retry the same action through another tool. In Plan omit command guidance and keep only permitted reads. |
| Timeout, cancellation after dispatch, partial response or failed write | Treat the effect as uncertain unless proved otherwise. Inspect via a separately authorized read if appropriate. No automatic repeat, duplicate comment, second mutation or server fallback. |

## Exit proof

- [ ] In both interactive hosts capture synthetic request guidance, tool
  schemas and prepared argv. Repeat new and resumed sessions, all modes,
  missing command port, absent executable, wrong account, protected path,
  untrusted output, user-preferred MCP and a declined action. Check
  [prompt recognition](../../../../apps/cli/src/chat/default-agent.test.ts),
  `chat/session-host.ts`, tool assembly and the real dispatcher.
- [ ] Run Q11 with a controlled executable and MCP receiver. Record starts,
  approvals, recipient, effect count and sanitized result. Navigation makes
  zero starts. One successful operation has one effect. A refused or
  uncertain action never starts its alternative. No project, file or Web
  restriction can be relaxed by this preference.
- [ ] Separate scripted routing checks from model behavior. For a fixed
  prompt set, report first choice, misses, retries and duplicate effects
  by eligible model and mode. Include paired prompts for eligible reads,
  an explicit MCP preference, a requested write and a refused request.
  Use a controlled evaluation with no public effects. For the first
  evaluated model, target at least nine CLI-first choices in ten equivalent
  reads and record misses separately from hard failures. A prompt cannot
  guarantee deterministic selection. Verify actual grants independently.
- [ ] Update [built-in tools](../../../reference/shared-core/built-in-tools.md)
  and [chat guidance](../../../reference/cli/chat-session.md) with implementation.
  Require full D64 review for prompt, egress and approval behavior. Rollback
  removes the guidance and retains recognition of saved definitions.

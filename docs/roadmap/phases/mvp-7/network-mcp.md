# MVP-7 network MCP activation and withdrawal

> **2026-12-15 · [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)**
> amends the original design below. In built-in chat on the
> [standard build](qualification.md#try-the-standard-build), public page
> reads and account-free search are available on demand. Earlier project
> restrictions and registered connections retain their scope. See the
> [current mode rules](../../../reference/cli/command-permissions.md#interactive-network-actions).

> Original design with development amendments · [Production checks still open](results.md) · 2026-12-15 · [phase plan](../mvp-7.md)

```mermaid
flowchart TD
    R["Saved registration"] --> T["Review destination and test"]
    T --> L["Complete live discovery"]
    L --> D{"Profile available in this build and session?"}
    D -->|No| P["Local preview only"]
    D -->|Yes| S["Choose scope and exact tools"]
    S --> A["Confirm attachment"]
    A --> I["Ask or Accept Edits review each call"]
    A --> U["Separate TTY review of Auto subset"]
    U --> B["Interactive Auto with current risk acceptance"]
    B --> C{"Current at send?"}
    I --> C
    C -->|Yes| X["Admit once and observe outcome"]
    C -->|No| F["Refuse and refresh"]
    U --> W["Withdraw Auto only"]
    W --> I
    A --> Z["Detach and withdraw dependent decisions"]
```

## What MVP-7 takes from MVP-9

[PR #107](implementation-log.md#pr-107-merge-checkpoint-2026-12-15) delivered
permission and execution for **network [MCP](../../../glossary.md#providers--tools)
tools on the built-in chat agent**. The remaining work is [production qualification](results.md#what-remains-to-qualify).
[ADR-0193](../../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md)
is Accepted. Its [D90 condition](../../current.md#wave-gating-decisions)
still applies to production qualification. Preserve the distinction between an operator's local
management actions and a model's runtime authority.

| Already owned by MVP-9 | Complete and prove in MVP-7 |
|---|---|
| Registration editor, test, local discovery view, credential binding and the stdio attachment lifecycle | Permit exact network selection through the same actions, expose the separate unattended choice, show and revoke both decisions. |
| Authored-agent and workflow routes under their existing policies | Compose network attachments on the built-in host without widening authored grants or the workflow profile. |
| Credential, cache and synchronization fixes in [PR #106](../mvp-9/pr-106-corrections.md) | Exercise the corrected path with a mixed registry, in-flight changes and a second process. Return the evidence to [V6 and V7](../mvp-9.md#acceptance-and-evidence). |

ADR-0224 permits reviewed network attachments on the standard interactive
development build. Unavailable profiles still refuse attachment and use.
Neither a saved test nor an earlier stdio approval can enable a registration.
The [production gates](results.md#what-remains-to-qualify) remain open.

## Operator review

Start from `/mcp` on Home or either chat, or `/permissions` → `[m]`.
Use the same local projection. Preserve the current limited `[m]` view for
inspecting and withdrawing authority. For adding, testing, attaching,
provisioning or approving Auto, **Manage in /mcp** transfers to the full
flow in the same popup slot and restores the original row on return.
Keep local filtering and paging independent of
connections. Keep focus by source, registration and scope. After refresh or
conflict show what changed and make the new selection deliberate.

1. **Save or choose.** Identify the source and transport. A project
   declaration remains a proposal. Copying to the operator file needs a
   distinct name and fresh review. Never bind by display name alone.
2. **Connect.** Review the exact saved destination, any local endpoint
   exception and relevant continuation destination. Approve and provision
   credentials separately where needed. **Test connection** performs a
   bounded connection and discovery, never a tool call. Present connection,
   authentication, discovery and runtime support as separate outcomes.
3. **Attach.** Default to this verified project when available. Offer
   operator scope only for eligible operator registrations and explain
   its wider reach. Require fresh live discovery. Select no tools by
   default. List exact names with a reviewed, bounded schema summary.
   Show omitted and unsupported counts. Never preselect newly discovered
   tools. Changing selection invalidates the pending confirmation.
4. **Confirm.** Name the destination, project, chosen tools, potential
   effects and credential presence. Explain when the host may connect for
   discovery. A successful attachment becomes available at the next safe
   registry build. Existing chats distinguish **Attached** from **Ready
   in this chat**. Provide an explicit idle refresh to rebuild safely.
5. **Optionally allow Auto.** Offer a second review on a TTY after
   attachment. The chosen subset starts empty. Show exactly which tools
   can run without a card, including on queued turns, and where data can
   go. The global Auto acceptance remains separately required. Show that
   this local decision persists across restarts until withdrawn or invalidated.
   Group the chosen tools into one decision. A new chat, repeated call
   or change back to Auto does not ask again. A skipped choice leaves
   the attachment available for per-call review outside Auto.
6. **Withdraw.** Offer **Stop Auto use** and **Detach tools** separately
   from disable, remove and delete key. Name the affected scope and selected
   tools. Detach withdraws dependent unattended authority. Preserve historical
   observations. Even a stale attachment stays reachable for withdrawal.

```text
── /mcp ─────────────────────────────────────────── from Home ──
 Team docs                           Operator registration
 HTTPS   https://team.example.org/mcp
 Key     Approved for this destination
 Scope   Project A                    2 tools attached

   Tool             Ask / Accept Edits        Auto
 › lookup           Review each call          Allowed
   publish          Review each call          Off

   Review attached tools
   Stop Auto use
   Detach tools

 ↑/↓ select · Enter review · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

Surface the active mode in chat. No general “trusted
server” status. **Review required** links to the changed proof, expired
credential or unavailable permission store. A refresh cannot restore a
withdrawn choice.

Use the following sheets only for Ask and Accept Edits. In [Auto](experience.md#4-auto-without-interruptions)
run the exact authorized subset without a prompt, including a tool that
can change remote state if separately selected for Auto. Show its effects
at setup. Never infer access from a tool annotation. Exclude new tools
until selected. Keep arbitrary server text out of the approval UI.

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━ waiting 0:03 ━━
 Use Team docs · lookup
 Send to https://team.example.org/mcp · Project A
 Uses the approved server key
 Search term   Atlas 4 timeout
 This tool can send data or change remote state.
 Asked because: ask mode asks before every action
 [Ctrl+Y] Allow once · [v] inspect
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · Esc stops the turn
```

Use the same [inspection and cancellation rules](experience.md#2-review-a-request-in-the-conversation)
as Web. The local request review shows the trusted route, stable server and
tool identity, auth presence and sanitized argument projection. Label server
descriptions as untrusted. A tool name or read-only hint does not prove an
effect is harmless. Keep raw arguments and results out of management, public
previews, receipts and the decision log. Do not substitute a generic action
name when the exact identity cannot be shown.

## Search without an account

Use [Exa's public MCP endpoint](https://exa.ai/docs/get-started/exa-mcp)
for the [guided first lookup](experience.md#search-setup). Keep the
registration, connection, discovery, selection and confirmation operations
above. The Web panel supplies a prefilled proposal and return location.
Only confirmed management actions can write, connect or attach. Keep the
same verified registration identity on return. Use a dedicated project
attachment. Reuse an eligible operator registration only after inspecting
the exact destination, transport, authentication and effects on any
existing tools. Leave conflicts visible for [separate review](search.md#project-selection-and-failure-recovery).

1. Review `https://mcp.exa.ai/mcp` as a public, unauthenticated Streamable
   HTTPS route. No login parameter, account credential, payment mechanism
   or borrowed key. Keep any authenticated registration separate.
2. After explicit discovery the user selects **only** `web_search_exa`.
   Leave fetch, agent runs, prompts and all other tools outside this
   selection. Bind the guided route to the exact reviewed endpoint,
   no-auth state, tool and supported schema. If any of them changes,
   withdraw the guided status and require review. A test never searches.
3. For this guided selection expose one required `query` only on the
   existing namespaced tool. Preserve the original admitted definition
   and complete schema digest behind this narrower model view. Supply
   local task wording without the remote description's follow-up advice.
   The [observed input checks](../../../analysis/web-search-2026-12-13.md#response-shape-and-admission)
   show why ordinary discovery alone is insufficient.
   - Apply the [query limits](web-execution.md#search-dispatch). Before
     the mode decision the host copies this exact phrase into both `query` and
     `objective`, sets `numResults` to five and validates the complete
     object with the original discovered parser. Reject supplied extra
     fields. No second model request, project path, history or inferred
     purpose. Changing either string invalidates the action.
   - Bind the expanded object to inspection, permission, MCP tier-3 effect
     preparation and the original `callDiscovered` dispatch. Recheck the
     exact profile, schema and arguments at admission. Reject any alias
     or generic call that cannot prove the identical guided path. If the
     host cannot preserve the original identity, withhold the offer.

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━ waiting 0:02 ━━
 Search without an account · Exa MCP · web_search_exa
 Send to https://mcp.exa.ai/mcp
 Query and objective   Atlas 4 migration guide timeout default
 5 results requested · Limited free access · No key
 Exa receives this text twice. Results go to Provider A.
 Asked because: ask mode asks before every action
 [Ctrl+Y] Allow once · [v] inspect
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · Esc stops the turn
```

4. Preserve MCP permission, effect, cancellation and withdrawal behavior.
   Apply the [model recipient checks](web-execution.md#who-receives-the-result)
   and count this guided search against the same per-turn search allowance.
   Apply the [text budget](web-execution.md#proposed-resource-envelope)
   across [complete suggestions](search.md#preserve-useful-evidence-within-the-budget)
   and show truncation in the live call details. Raw text stays out of
   generic spill, saved history, Notes, event summaries and export.
   Show the exact MCP tool as the source. A URL in free-form MCP text is
   an unverified suggestion. Never manufacture a structured search hit,
   a host-observed page read or a batch domain grant from it.
5. A service refusal, malformed response, key request or exhausted
   allowance ends the attempt. Never try the keyed API, attach another
   tool, open a login page or run a second search to work around it.
   The user can start a new request after reviewing another route.

Keep the binding in the ordinary attachment record under a reviewed
profile revision. Selecting the same attachment through generic management
cannot weaken its limits. Independently configured general servers keep
their ordinary MCP rules and cannot inherit the free-access label.
An MCP Auto choice is separate and durable. State that lifetime explicitly
and show the same withdrawal action from either entry point.

## Implementation slices

### Complete authority and management

Extend the [target builder](../../../../apps/cli/src/mcp/attachment-target.ts),
[authority operations](../../../../apps/cli/src/mcp/attachment-authority.ts)
and [withdrawal path](../../../../apps/cli/src/mcp/attachment-records.ts)
with transport-specific proofs. Preserve the private [authority store](../../../reference/shared-core/database-schema.md#mcp-authority-store--mvp-9),
revision checks and independent local evidence. The existing storage category
for unattended permission does not by itself implement the user decision.

- Bind an attachment to registration identity, source, revision, verified
  scope, exact endpoint, applicable credential binding and the selected
  tool identities with normalized schema digests. Bind unattended permission
  to that exact attachment revision and the reviewed subset.
- Preserve project precedence. A project withdrawal, missing decision with
  a retained marker or broken proof cannot reveal a wider operator grant.
  Test a renamed or copied root, same-name collision and a restored store.
  Refuse execution when local ownership cannot be verified. Management
  should still surface a safe recovery action.
- Serialize review and mutation against the current revision. Handle a
  failure between evidence publication and the database write as **Needs
  review**. Never read an older approval back into authority. Preserve
  unrelated decisions when another operator setting changes.
- Route [shell management](../../../../apps/cli/src/commands/mcp-attachment.ts)
  and [popup actions](../../../../apps/cli/src/popups/mcp-management-session.ts)
  through the same operations. Update [registration projections](../../../../apps/cli/src/mcp/registrations.ts).
  Keep [scripted changes](../../../reference/cli/commands.md#mvp-9-mcp-commands)
  conditional. A non-TTY attach can only repeat identical existing approval.
  A scripted detach checks the exact revision. No flag creates unattended
  permission. Use the TTY management action for the independent Auto choice.
  Expose status and a revision-checked withdrawal path for automation in
  the command contract before shipping it.

### Assemble connections and tool definitions

Keep [transport and custody rules](../../../reference/shared-core/mcp-integration.md#mvp-9-credential-discovery-and-authority-contract)
in force. Every network transport, including an explicitly admitted local
endpoint, is subject to D90. Test support per transport and platform.

| Route | Qualification |
|---|---|
| Public Streamable HTTPS | Primary path. Exercise authenticated and unauthenticated calls, JSON and event streams. |
| Legacy SSE | Compatibility only. Exercise initialization and the separately approved same-origin continuation for authenticated sends. No redirect following. |
| Explicitly permitted local network endpoint | Use only the admitted local policy, without Bearer. Include the existing local WebSocket case. No implicit local exception from a project file. |
| Remote WebSocket or unsupported credential combination | Keep unavailable. Explain the supported transport. |
| Stdio | Preserve [spawn consent](../../../decisions/0084-consent-before-a-local-mcp-spawn.md) independently. A transport change requires fresh review. |

Extend the [attached client](../../../../apps/cli/src/mcp/attached-client.ts)
beyond its stdio branch. Preserve the existing live initialization at the
session boundary for eligible connections. Opening a management view,
reading cached evidence or binding a text-only model cannot start a network
tool session. Skip network initialization for the built-in agent in Plan.
In Auto connect only servers with effective unattended approval.
If authentication expires, stop the affected operation. Never open a login,
request a key or start setup in the middle of a turn. A server request for
[human input](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)
is separate from tool approval. Do not advertise support for an unavailable
interaction, fabricate a reply or treat Auto as a user's response. Use the
supported refusal path and preserve unknown outcomes after send.
A transition that newly requires a connection uses
an explicit safe registry rebuild before exposure. Never defer initialization
to a model's first call.

Apply live checks before each new built-in initialization, credential send,
rediscovery, continuation and reconnect. A pending build can lose authority
while waiting for a key or a dial. A withdrawal or a move to Plan stops new
setup traffic for that capability as well as calls. Dispose the stale client
and retain cleanup ownership. A separately confirmed management test follows
its own authorization.

Use bounded, complete discovery for new registry assembly. The
[protocol's tool listing and change notifications](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
inform the refresh cases. The [discovery contract](../../../reference/shared-core/mcp-integration.md#discovery-cache-and-registry-boundaries)
governs cache scope, expiry and live invalidation. A cache can paint the
last successful listing with its age. It cannot attest to current permission.
Withhold an affected server after an incomplete live result. Retire changed,
missing or refused tools independently after a complete result. Keep
unchanged approved tools usable where proof remains valid. An unannounced
change can remain unknown until notification, refresh, reconnect, expiry or
refusal. Do not promise continuous knowledge of the server.

Compose stdio and network tools without collisions. Keep calls bound to
their original connection, immutable tool definition and admitted schema.
A failed new attachment should leave unaffected chat work available with a
visible explanation. Existing authored startup failure semantics remain
unchanged.

### Dispatch and revocation

The [manager](../../../../packages/mcp/src/manager.ts) installs a network
check for authenticated discovery and distinguishes `callDiscovered` from
generic `call`. The [SDK owner](../../../../packages/mcp/src/sdk-work.ts)
must compose identity, credential and attachment checks. Replacing a hook
would drop part of that proof. Keep SDK types in `@relavium/mcp`.

1. Before building a model request, determine the effective mode and
   currently approved tools. Check that the provider can receive them.
   If an already prepared advertisement becomes stale, refuse provider
   entry and rebuild at a safe boundary. Never edit a measured request
   after its budget decision.
2. For a dynamic name, alias or `mcp_call`, resolve through the same
   admitted map and validate arguments against the bound definition.
   Authenticated servers still reject generic `mcp_call`. Do not add a
   generic grant to the built-in agent. Reject absent, ambiguous and retired
   entries even if a stale model request named them.
3. After the mode decision and preparation, check registration, exact binding,
   scope, attachment, selected schema, mode and unattended decision when
   applicable. Recheck under the operator claim through native send
   admission, including unauthenticated connections. Release before
   awaiting a remote reply. A server without that capability cannot qualify.
4. Keep [credential custody](../../../reference/desktop/keychain-and-secrets.md#mcp-network-bearer-custody--mvp-9)
   at the approved transport boundary. Preserve protected-response checks,
   diagnostics restrictions, bounds and cancellation. Do not install a
   search key, LLM provider key or generic HTTP header source.
5. Settle according to [cancellation and outcomes](../../../reference/shared-core/mcp-integration.md#cancellation-and-outcomes).
   Distinguish **Not sent**, **Sent · stopped waiting**, **Confirmed** and
   **Outcome unknown**. Preserve the existing effect journal and recovery
   route. Closing a connection does not establish that a remote change
   failed. Suppress automatic retry. A late reply cannot reopen a turn.
   See the protocol's [transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
   and [cancellation guidance](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation).

| Change | Immediate outcome | Next usable action |
|---|---|---|
| Withdraw Auto only | Fence further unattended sends. Interactive attachment remains. | Switch to Ask or separately authorize a subset again. |
| Detach or remove | Fence new calls including aliases and withdraw dependent unattended decisions. | Review a fresh attachment. Removing does not delete the key. |
| Disable, change route, rotate or withdraw key | Make affected proof unusable. Re-enable does not restore unattended access. | Recheck destination, binding and tools. |
| Listing changed during review | Invalidate affected requests and stale prepared advertisements. | Refresh at the next safe boundary and review changed tools. |
| Connection lost after send | Keep uncertainty visible. Do not claim rollback. | Inspect the remote outcome before deciding whether to repeat. |

## One acceptance journey

In a fresh project add an HTTPS fixture from Home, test it and show that
the agent still has neither fixture tool. Attach **lookup** and **publish** in project
scope. Ask to look up a guide, deny once and allow the next deliberate
request. In Auto show neither tool initially. In management, approve
only **lookup** for Auto. Run it twice without a prompt.
Check the actual next provider request and server call. Keep **publish**
absent. Resume with the same authority and then change projects.

From another process withdraw the Auto decision between preparation and
native admission. Observe zero new tool sends. Repeat after native admission
and preserve the actual or unknown outcome. Change the lookup schema, rotate
the key, restore a local snapshot, and confirm none can reinstate the old
permission. Finally detach, edit and remove through normal management while
a stdio fixture and an authored agent retain their independent behavior.
Repeat through both chat hosts and the supported shell operations. Return
these results to the [combined evidence matrix](qualification.md#integration-matrix).

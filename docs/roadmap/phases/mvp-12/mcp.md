# MVP-12 unit 8 — Find a server, inspect its tools and control access

> [Development results](results.md#entry-decisions-and-shell) · Plan · [Phase](../mvp-12.md) · [Permissions](access.md) · [Current MCP contract](../../../reference/shared-core/mcp-integration.md)

**Success means a person can answer “Which tools did this server offer, which did I allow here, and which can run without asking?”** They can do this after a test, again after reopening, and after disabling or removing access. They can see the difference between a server with no tools and one that has never been checked.

Share the [3G command preference](tool-choice.md) fixtures with this
unit. Registering a server never forces its use. Opening a tool browser
must start neither the program nor an equivalent command. Test the
operator's explicit server choice and withdrawal with both options present.

## 8.1 Evidence and first page

The current [manager](../../../../apps/cli/src/popups/mcp-management-session.ts) can add, edit, test, provision, attach, withdraw and remove. The check result and connection report show a count. The [attachment editor](../../../../apps/cli/src/popups/mcp-attachment-editor.ts) can show live names during a grant. [Saved attachments](../../../../apps/cli/src/mcp/attachment-records.ts) contain selected identities. The [discovery cache](../../../../apps/cli/src/mcp/discovery-cache.ts) keeps digests for a complete check. None alone is a browsable record of the last complete list. Never reverse a digest, infer discovery from approved tools or require a fresh connection just to inspect.

Use the shared Home and chat popup. Keep the active row stable by registration source, identity and revision. Use a short source label and one state per row. Place the full scope, transport, last complete check, key status and next meaningful action in the selected detail. Text sketches show the content within the unit 1 frame.

```text
  MCP servers                              3 servers · This device
    Add server
  > Docs                      Project       12 tools · 2 attached
    Build                     Operator       Needs a key
    Metrics                   Operator       Disabled

  Docs · HTTPS · Checked 8 min ago
  2 attached here · 1 allowed in Auto

  Up/Down select · Enter open · [r] reload list · Esc back
```

- Start on a recent valid selection or the first server. Empty starts on **Add server** with **What is MCP?** explaining that a server offers tools to a chat. No working model catalog is required. Show **Reload local records** separately from **Test connection**. When no search text has been entered, `r` acts only in navigation mode.
- Search by literal name, source and transport across the bounded local registration inventory **before** pagination in [management-view.ts](../../../../apps/cli/src/mcp/management-view.ts). Keep page reads of costly details bounded. Show match count or “More available” if not exhaustive, and clear filter before leaving. No network, spawn, credential value read or model call. Stable identity beats index on refresh, including duplicate names across scopes.
- A selected server opens **Tools**, **Connection**, **Access** and **Manage**. Put **Test connection** adjacent to Tools. A saved count is explicitly dated. Keep **Attach tools**, **Allow in Auto**, **Stop Auto**, **Detach**, key actions, **Disable** and **Remove** discoverable by name under Access or Manage. Rows unavailable by policy explain why. Never put a destructive item first or auto-focus it after removal.

## 8.2 Connect deliberately

Aim for five main steps on the common public HTTPS path. Count actual visible steps. Do not count a required consent as part of a hidden transition. A branch announces its own position and returns to its invoking control.

| Step | What the user does | Implementation and refusal |
|---|---|---|
| 1 · Type | Choose **HTTPS server**, **Local program**, **Legacy SSE** or **Local WebSocket**. Explain process start versus data transfer. | Reuse the transport choices and eligibility checks of [the registration editor](../../../../apps/cli/src/popups/mcp-registration-editor.ts). Never detect transport by probing. |
| 2 · Name | Give a distinct local name. Show where it will be saved. | Detect duplicates, normalized namespace collisions and reserved names, including disabled entries. Preserve input. No silent rename. |
| 3 · Destination | Enter an approved endpoint or executable with arguments and environment references. | Label executable and arguments separately. No shell string expansion. Keep the separate local destination review. Show the resolved target or why unavailable. Never accept an inline secret. |
| 4 · Options | Leave **No credential** and **Default timeout** or choose a named reference and edit the timeout in place. | Show actual default when known, units, validation and existing value on edit. A blank edit keeps its prior meaning. Masked secret provisioning, separate SSE POST binding and local environment references retain dedicated steps. |
| 5 · Review and save | Read exact source, scope, destination, auth source, timeout, config rewrite and affected decisions. | Page everything necessary. Bind confirmation to the current version. Cancel changes nothing. Conflict regenerates review from current facts and safe inputs. No spawn, test or attachment on save. |

**Saved · No tools checked yet** leads to **Review connection test** or **Done**. No automatic test. Use the already approved local spawn or destination process as applicable. Name any earlier approval that is still valid. Explain a connection test may start a process or send a bound credential, lists tools and runs none. Show **Connecting**, **Reading tools**, cancellation and one final outcome. Separate transport, authentication, discovery, local admission and availability to this chat. Expose **View tools** immediately after discovery, including zero results. Reuse `mcp/test-connection.ts` and `connection-review.ts`. A test returning after cancellation or a new edit may never replace a newer result.

## 8.3 Tools as a read-only browser

```text
  Docs / Tools                            Last check · 8 min ago
  All 12    Attached 2    Auto 1    Needs review 1

  > search_docs                      Attached here · Auto allowed
    read_guide                       Attached here · Ask
    list_versions                    Available to attach
    find_legacy                      Changed · Review

  Find a documentation page.                Server description
  Enter details · [f] filter · Esc back
```

The example assumes current, eligible network decisions. A different mode or a local program needs the actual policy label. **Attached** is a saved selection. **Available now** also requires a qualified live tool, current scope, approved model recipients and current mode. Only show “Ask” when a call would ask. If a projection cannot prove effective availability say **Check when connecting**. Counters are derived from the filtered, validated set with a distinct total. Do not add the overlapping counts.

1. Use **All**, **Attached**, **Auto** and **Needs review** as named filters with a reachable list action. Search locally by verified display name or admitted ID, with a clearable query. Group identical labels by source and a short host-issued ordinal. In a narrow row, prioritize an action-blocking state and expose the full identity in details. No hotkey from a text field can toggle access. Arrow keys move, paging preserves filter, Escape clears search then returns.
2. Enter opens read-only **Tool details**. Show full safe name, server/source, exact scope, freshness, attachment and Auto facts, availability reason and changed/retired evidence. Separate server-supplied text visually and label it. A fresh in-memory check may show a bounded sanitized description and parameter names, required/optional and safe types from the admitted schema. Omit examples, defaults, opaque payloads, values and raw schemas. On reopen explain **Check again to view descriptions and inputs** where absent. Never infer harmlessness from a name or a server hint. No run button.
3. Offer **Review attachment** as a separate action. Pass only the selected identity as a navigation hint. A fresh approved discovery and explicit tool selection are required. No tick from browsing. Show existing choices separately when changing a subset, preserve selection across pages, display exactly what will be added and removed, and confirm over the complete set. Review a new or changed tool individually. A cached row, tool count or prior search capability cannot grant access.
4. Do not conflate skipped, unsupported, changed and removed. If only totals survive admission, show **Some tools unavailable** with safe reasons and counts when known. Unsupported names may appear only in a bounded live diagnostic if safely representable. A stale previous selection absent from the new inventory remains in **Access** with **No longer listed** and withdrawal. It never appears as an eligible current tool.

### Minimum data needed to reopen

Add a separate optional private display index beside the unchanged digest-only v1 record. Bind each identifier to the exact matching digest and observation. Specify the new index first in the [discovery contract](../../../reference/shared-core/mcp-integration.md#discovery-cache-and-registry-boundaries). Use a versioned bounded projection captured from the same validated complete live discovery as the digests. Keep at most an admitted, scrubbed name and ID beside the existing identity evidence. No arbitrary description, input or output content on disk. Reuse current connection partition, revision, observation ordering, TTL, size, count and cleanup limits. Cross-version coexistence must respect the aggregate budget. A missing, unsafe or colliding display value gets an opaque row and a reason. No lossy string is ever an action ID.

- Preserve the complete-check rule, including protocol, original input schema admission, page completion and tool identity. Current [MCP discovery guidance](https://modelcontextprotocol.io/specification/latest/server/tools) allows changing, paginated and empty lists. Use only the negotiated features of the pinned client. A change signal invalidates availability under the current rules. Never refetch because a list is visible.
- Revalidate on read. Old digest-only records can still show a dated count and **Check to see names**. No silent migration by connecting. A failed, partial, superseded or oversized refresh may retain an earlier complete observation only while its proof remains valid. Record the latest check separately without extending expiry. Contradictory identity evidence invalidates the old view. Publish names and admitted IDs under the same ordered claim as the digest, and recheck the exact winning generation on read. A successful write alone cannot prove it still owns the display. If it cannot be safely retained show **Available this time only**. A changed partition, missing proof, corrupt or expired record gets no prior names. Retain independent withdrawal through the actual authority store.
- Keep the display projection internal to the TUI. Do not change shell output, the attachment token, tool mapper or dispatch inputs to support browsing. Host-owned geometry and glyphs, chord neutralization, secret filtering and Unicode cell bounds apply to every value including filters and labels. Never allow a tool description to supply an action, status or access assertion. Check that a second project or operator, a renamed server and a copied registration cannot read the old view through a broken partition.

## 8.4 Access and removal

| Action | Must be visible before confirming | Afterward |
|---|---|---|
| Attach | Destination, source, **This project** or eligible operator scope, fresh chosen names and rejected tools, pending eligibility. | Report saved and effective separately. A running registry does not silently expand. Offer the [idle refresh](access.md) when possible. |
| Use in Auto | Separate TTY choice from eligible attached network tools, none preselected. Show recipients, charge or side effect, global Auto acceptance and exact subset. | State **Off**, **Paused**, **Needs review** or **Allowed** from fresh evidence. Never reuse a general MCP permission for guided Search. Preserve distinct local spawn and authored policies. |
| Stop Auto / Detach | Which scope, which tools, what stays and what a running call may still do. | Stop Auto leaves applicable interactive access. Detach removes that selection and invalidates dependent unattended authority. Show the resulting project precedence. |
| Edit, copy, rotate | Previous and new target, source and affected bindings. Copy from project to a new operator name. Never modify an authored definition here. | Invalidate affected proofs. Recheck connection and scope before enabling. No automatic credential transfer, including a change to a local endpoint. |
| Disable / enable | Exact registration, dependent Search and tool access, name reservation. | Disabled is reversible. Enable cannot revive retired decisions by itself. A duplicate stays a conflict until actually resolved. |
| Remove | Exact registration, affected projects if provable, attached scopes, running effects, retained credentials, history and recovery. Default **Keep server**. | Withdraw applicable access, remove only the selected writable declaration, retire related cached display data. No deletion of credentials by implication. Offer a separate reviewed key action at the appropriate point, explaining shared references. No claim of undo. |
| Credential withdrawal or cleanup | Exact name and scope only, potential shared use and distinction between binding and stored value. | Keep cleanup pending distinct from success. Re-read once. Do not retry an uncertain mutation. |

Reuse [ADR-0193](../../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md), [MVP-7 network admission](../mvp-7/network-mcp.md) and the [current credential rules](../../../reference/desktop/keychain-and-secrets.md). A change on a guided Search registration must show its effect on Search and retain a return path there. Keep disable and removal available for unambiguous legacy entries even if repair blocks every expansive operation. A same-file duplicate cannot be fixed by guessing. Show the owning layer and the supported repair path.

### Withdraw remembered local program consent

Expose **Local program approvals** under **This device** in Permissions and as a link from the server's Access view. Include approvals for authored declarations even if the original registration is gone. The [existing consent store](../../../../apps/cli/src/engine/mcp-consent.ts) has an `appendRevocation` operation with tests and no production caller at the baseline. Follow [ADR-0084](../../../decisions/0084-consent-before-a-local-mcp-spawn.md) for declaration identity and log custody. Do not infer the grant from a server name.

1. List the effective folded approvals by safe program label, date and fingerprint, explicitly labelling truncated or unavailable comparison data. Allow inspection without resolving an executable, reading credential values, starting a program or repeating discovery. Show no raw arguments or environment. A display collision requires exact fingerprint review.
2. Review **Forget approval on this device** with **Keep approval** selected. Name the impact on every matching declaration, including other projects. The action affects future checks. It does not stop a running process, remove a registration or revoke a separate invocation flag. Preserve the independent tool access controls.
3. Re-read the exact current grant and reject changed evidence. Append one revocation for the full digest, refold and confirm absence. Report a concurrent reapproval or unknown state honestly. Do not rewrite the log, silently clear other grants or promise success on a full or unreadable store. Preserve the established fail-closed behaviour. Address the registered withdrawal follow-up with implementation evidence.
4. Test two artifacts sharing a declaration, a changed argument, an unrelated digest, cross-process reapproval, read failures, interrupted append and a second identical request after a successful withdrawal. Prove the next interactive use asks again and the unapproved unattended use refuses before spawning. Update [local server consent](../../../reference/cli/commands.md#local-mcp-servers-need-consent) with the working route.

### Errors and measurable exit

Replace the solitary Retry loop. Distinguish unreadable local records, invalid config, ambiguous names, missing executable, refused spawn, locked credential, unsupported transport, stale proof, timed out test, partial discovery and unknown publication. Provide **Retry local read**, **Edit**, **Choose another name**, **Review key**, **Inspect last check** or **Open diagnostics** only when possible. A network retry always starts a new explicit review. Preserve Close. A successful config save followed by failed setup says exactly that.

- [ ] From each host complete add → test → browse → attach one of twelve → allow one in qualified Auto → stop Auto → detach → disable → enable → edit → remove. Reopen after each transition. Verify list and detail, Permissions and the unchanged shell projection against saved and effective facts. Include authored and guided conflicts.
- [ ] With controlled stdio and HTTPS servers count process starts, connection checks, discovery pages, credentials accessed and tool calls separately. Walk all local pages and reopen in a fresh process with **zero** traffic. Test zero, one, many pages, beyond the existing registration page, a 300-server list, duplicate names, mixed admissibility and cache expiry. Confirm an expected positive call only after normal runtime admission.
- [ ] Race late discovery, key change, schema drift, operator/project override, disable, replacement and removal against another terminal. Test pre-send refusal, after-send uncertainty and failed cleanup. Exercise offline, unsupported, locked and stale paths without losing the ability to restrict access.
- [ ] Extend `management-view`, `mcp-management`, `mcp-registration-editor`, `registration-review`, `network-permission` and both chat host fixtures. Add a cache upgrade/downgrade suite and interaction tests for Tools. Inspect screen, logs, machine output and disk with synthetic names, secrets and long multilingual descriptions. Compare cold and warm render time independently of discovery. Run both independent rounds and the separate D64 sitting before updating [MCP management](../../../reference/cli/mcp-management.md).

# Provider and model management

- **Status**: Implemented on `development` under [MVP-9](../../roadmap/phases/mvp-9.md). The shipped roster is available offline. Stable signed setup updates are manual under [ADR-0229](../../decisions/0229-publish-signed-setup-metadata-on-request.md).
- **Related**: [Home](home.md), [surface language](surface-language.md), [accessibility](accessibility.md), [settings](settings.md), [provider and model resolution](../shared-core/provider-and-model-resolution.md), [signed catalog](../shared-core/signed-model-catalog.md).

## Entry points

The [Home setup popup](home.md#first-run-onboarding-wizard-25g-s8) offers
a local sample before asking for credentials. With no active connection,
`/providers` also offers the sample above the connection groups.
Home and chat share the `/models` picker and use the same connection
and model facts. `/settings` opens the operator’s catalog and model
preferences. `/doctor` shows diagnostics
and opens the relevant in-app recovery. Shell and script uses share the same
operations through the [command reference](commands.md#mvp-9-provider-model-and-catalog-commands).

| Where the user starts | What they can do | What returns to the caller |
|---|---|---|
| First run | [Run a local sample](home.md#try-a-sample-workflow), review a detected key source, add a provider from the catalog, connect a local server, open other connection options or skip. | The sample leaves setup preferences unchanged. Setup reports which choices were saved. |
| `/providers` on the Home | Review connection health. Add, test, change key, rebind, refresh this account's models, inspect availability and price scope, disable, remove, or export. | Updated provider state and a concrete action. In chat, the active model changes through the chooser at a safe boundary. |
| `/models` on the Home | Search, filter, favorite, hide, alias, inspect, select a default or use for the next chat. Add a manual ID through `/providers` on an operator-defined connection. | The chosen scope and model. Existing run/session state remains inspectable. |
| `/models` in a chat | Choose this chat's model and see history/context implications before reseat. | A switch at a safe boundary, a change to future chats or the original selection if cancelled. |
| `/settings → Catalog` | Read local status. Signed operations require a qualified trust profile. | The installed or retained generation and a concise reason. |
| Shell/CI | Script validation, explicit update, qualification, checkout-independent model refs or diagnostics. | Existing machine contract plus versioned, content-free diagnostics for new invocations. |

The [Models list](../../decisions/0255-keep-compact-chat-views-separate-from-execution.md)
shows the model or alias, provider and compact context window. Repeated
identities and named routes keep a qualified label. The selected row
shows price status below the list. `Credit billing unverified` means
the provider bills in credits and the route still needs verification.
Check its tariff, credit limit and usage reporting in the model details. `current` marks the active choice.
`Context unknown` means no numeric window is available. `(catalog)`
precedes a reviewed reference for that provider, route and model when
the effective window is unknown. The `(catalog)` value is for display
only. It does not set runtime capacity, output limits, pricing or
eligibility. For built-in providers the picker verifies published limits
only for the default route at the matching official endpoint. An equal
native ceiling cannot verify a named deployment. Suppress official
figures on custom and unchecked native destinations. The [publisher comparison](../../roadmap/phases/mvp-12/implementation-log.md#maintainer-walkthrough-on-2026-12-19)
records the source versions and missing fields.

Model details identify the connection, tool and streaming support, price
basis and current reasoning effort. Declared support describes the route.
Verified tools require evidence. A catalog tool round trip
can qualify tools on a previously approved public connection when the model,
recipient, authentication and request profile match. The existing connection
and credential stay in place. Tool grants, mode, spending rules and approval
checks still apply to each action. If no supported effort control is known,
chat uses the provider's default. In an active chat, `/doctor` reports the
connection capabilities separately from [reviewer eligibility](../contracts/config-spec.md#reviewer).
Use **Session model** under `/settings` to review on the selected chat
connection, including catalog and local connections. A repository choice or
an unconfirmed connection leaves the approval decision with the operator.

After a connection recovers or its tool qualification changes, reopen the
exact current model in `/models`. Review any update offered for **This chat**.
To renew an unchanged binding, choose **Reconnect this chat** when available.
Keeping the current choice alone leaves the session in place.

### Quick connection checks

On the Home and in interactive chat, the quick `/doctor` popup reads
native keychain availability asynchronously when supported. Checks
waiting to start for the same account and binding can share one
presence query within that display service. The popup rechecks the
binding before showing the result. If a query times out, its row can
remain unchecked while other providers show current results. Use
`r` to check again after a change outside Relavium.

The result contains status only. It cannot authorize a model call.
Reviewer identity, deep diagnostics and the actual send still use their
own checks. They can take additional time.

## Connect a provider

```mermaid
flowchart LR
  A["First run or Add provider"] --> B["Catalog, URL, local runtime or file"]
  B --> C["Review resolved route and key source"]
  C -->|Built-in| D["Save key with access unchecked"]
  D --> K["Done · Close"]
  K -->|Reopen account in /providers| E["Optional · Test a model · may incur charges"]
  K --> F["Return or choose a model in /models"]
  E --> G["Inspect the outcome and any charge"]
  G --> F
  C -->|Custom| H["Review and approve the connection"]
  H --> I["Enter required credentials and review model availability"]
  I -->|Ready| F
  I -->|Needs attention| J["Repair or keep inactive"]
  J -->|Repair| C
```

1. **Choose a connection.** Use **Add from catalog** for hosted providers
   or **Connect a local server** for a model on this device. **Other
   connection options** includes a custom HTTPS address and file import.
   If Home found an environment key, choose **Review source** on the
   matching connection. The prompt names the variable and destination.
   **Not now** has initial focus and leaves the key disabled. To approve,
   move to the affirmative row and confirm. Relavium does not copy the key.
2. **Review.** Show resolved origin, meaningful route path or tenant, auth source,
   provider provenance, billing class and any terms with source and date. A file
   preview shows what the operator is granting. The confirmation is tied to the
   exact route used by the subsequent request. Request only the input the chosen
   provider needs.
3. **Verify.** A masked prompt reuses the native private input owner.
   Saving or replacing a built-in key leaves access unchecked. Use
   **Refresh account models** for a supported listing. Choose **Test a model**
   separately to send a potentially paid generation. A saved key can remain
   untested. The guarded interactive `/doctor --deep`
   check requires confirmation. Its noninteractive form skips generation.
   [Shell verification](commands.md#relavium-provider) has a separate batch
   preview. Diagnostic history retains uncertain checks across restarts.
   Report account authentication, model availability, synthetic generation and
   usage evidence as separate facts. If pricing policy bars a synthetic request,
   report the evidence collected and offer the applicable price or account
   action.
4. **Finish.** Built-in setup ends with **Close**. An existing default
   stays selected. Home can save the starter as a default only if setup
   began with no usable connection and no saved default. It checks again
   before writing so a default saved in the meantime takes precedence.
   Reopen the account in `/providers` for an optional test or use `/models`
   to change the selection. A custom draft can remain inactive with a repair action.
   Writing a secret alone does not mark the draft ready.

System questions use the existing sheet and chord grammar. The user-opened flow
stays a centered popup with the existing input, resize, keyboard ownership and
return focus contracts. Keep useful UI drawn while a test runs. Both cancellation
and terminal resize clear sensitive input when ownership or display evidence
is lost. Test results from a previous popup lifecycle cannot change its new
selection or publish credentials. The [minimum terminal size](home.md#minimum-terminal-size)
also applies to private fields in the inline renderer.

### Catalog directory and manual connection

`/providers` puts **Connected** first with saved credentials and reviewed
keyless local servers. The status identifies how each connection is set
up or how many routes it has. **Choose a model for new chats** and
**Refresh account models** are available inside a connected account. The
refresh stays in that account and Esc returns to its actions. **Needs attention**
surfaces saved connections and credential sources that need review or repair.
**Manage saved connections** also gives access to disabled connections and
removals awaiting keychain cleanup. **Add from catalog** offers hosted providers that are available to
connect. To update a connected catalog provider, open it from **Connected**
and choose **Review catalog update** when a new definition is available.
The menu displays these groups using
the local registry without a provider request. Titled dividers mark the
groups and stay out of keyboard selection.

Search the catalog by name or ID. The up and down arrows move across page
boundaries. Providers with a qualified chat option appear first. **Account
setup · chat verification pending** identifies a provider that can be
configured while its models await chat qualification. Display-only
entries say **Setup pending**. The shipped directory works offline. **Other connection
options → Refresh the public catalog** explicitly reads the configured host.
The default [public directory](https://catalog.relavium.ai/catalog/providers.json)
provides display data only. A failed request keeps the local list.
For a signed setup update, use [Signed catalog](#catalog-health-and-change-review)
in `/settings catalog`. **Refresh account models** checks the selected account
and leaves both catalogs in place.
Pressing `Esc` during destination review returns to the catalog with the
search and selected provider preserved.

The catalog supplies provider definitions, model declarations and named routes.
Before the signed profile is provisioned, the build includes setup proposals
produced from reviewed publisher curation for the published directory. These
proposals stage catalog-managed drafts in the local registry. The public directory supplies display names
and counts. The four built-in providers use their native setup and adapters
after selection from the catalog. A native save leaves access unchecked.
Choose **Test a model** for a separate, potentially paid generation.
The official OpenAI check uses Chat Completions with a 16-token output
cap. A failed check describes the tested model and connection only.
The host reports a possible charge when it cannot confirm delivery.
**Diagnostic usage** lists unresolved checks first and offers older
pages. Use [`provider checks`](commands.md#relavium-provider) to read
the same local history in a shell. A matching unresolved check appears before another test, including
in the shell and the interactive doctor's confirmation. A provisioned signed profile supplies
current offers and withdrawals. **Review catalog setup** opens the saved
provider's setup flow. The selected signed publication or the packaged
publisher roster supplies exact model IDs for catalog provider connections.
Account discovery checks access to those IDs. Catalog descriptions,
wire settings, capabilities, prices, reasoning and cache policies have
their own evidence and review. The account list does not extend the
roster. A saved catalog identity stays catalog-managed if a later publication omits it.
Current catalog rows can appear on an existing connection before its saved
definition is reviewed again. Starting new work still requires a qualified
binding. Use a separately registered custom or local connection to maintain
operator-defined models. Use `/models` to choose a model or apply local
visibility and preference changes.

Choose a provider and, if offered, the model group for your account. Review
the supplied destination. For keychain storage enter the API key in the
masked field. Where reviewed key storage is unavailable, including Windows,
Home offers **Review source** for authenticated HTTPS connections.
Set the [generated variable](../shared-core/provider-and-model-resolution.md#binding-identity-and-credential-selection)
in the launching environment, reopen Relavium and choose **Approve environment key**.
This authorization is specific to the reviewed destination. The route appears
in the picker only while its credential is available. Catalog-based tool
qualification requires an interactive catalog connection with keychain
custody. An environment binding does not supply that evidence. An account
check runs when the route declares a model-listing endpoint. The final screen
reports whether the key was saved or the account was checked. The check
counts only declared models accessible to that credential. The result shows
how many models are ready for chat under the current policy. A complete
account check can mark a catalog model unavailable while retaining its row. **Choose a model
for new chats** appears after a completed account check when a model meets the
protocol, streaming, limits and active spending policy of the reviewed route.
`/models` shows outstanding requirements for unavailable models. Without a
financial cap or strict pricing policy, a qualified connection can send
requests whose charges Relavium cannot verify. The connection summary and
the model details show that provider billing terms apply. Budgeted use of
credit-priced routes requires a qualified tariff, usage profile and applicable
credit cap. A confirmed credit or quota refusal keeps the conversation open
and offers recovery options. When the request outcome is ambiguous, check
the provider before sending again. See [billing admission](../shared-core/provider-and-model-resolution.md#budget-and-billing-admission).

In `/models`, **Refresh the list** checks connected accounts that expose an
approved model-list endpoint. The heading shows the latest completed check,
and providers without a listing endpoint are identified separately. On a
reviewed keychain or keyless loopback connection, a complete response is
saved against the exact connection and binding revision. Environment-source
checks apply only to the current invocation. If a subsequent check fails, the last complete list
remains available and the picker shows which connection needs attention.
Reviewed connections order checks by their start within each binding.
An earlier result cannot replace a later completed inventory. A superseded
shell refresh points to the newer list. A previous filtered inventory only
covers the models declared on the approved route when it was collected.

Native keychain checks retain the latest completed check for the local
binding, including an empty list or a list containing only user-priced IDs.
A first built-in key save and a rotation both mark the registration
pending before updating the OS keychain. A pending change cannot authorize
discovery or generation. Changing the endpoint or starting a key replacement
invalidates prior evidence. If publication was interrupted, reconnect with
the intended credential and refresh the account list. Environment credentials
keep their observations within the invocation. A new process cannot infer
a default from a previous environment account. An exact, visible historical
ID can still be requested manually with an explicit provider and environment
credential. This does not establish that the current account lists it.

A published name cannot turn an existing operator definition into a
catalog connection. To keep both under separate IDs, or if the connection
reports an origin conflict, assign the private definition a new ID. In **Providers**, export the definition, change its ID, import it and
review the new destination. For older registrations with uncertain catalog
ownership, review catalog setup and approve the new revision before use.
The built-in adapters can confirm model IDs they have seen. An omitted ID
on a built-in connection has unverified access. Catalog metadata and route
approval come from the catalog and connection review.

Available models open **Effort & scope**. An unavailable model opens a
read-only availability report. This report distinguishes missing support,
an account that did not list the model, and a newer catalog definition that
needs review. The account listing result and streaming qualification appear
as separate facts. On the Home, Enter on an availability report that needs
a catalog update opens the existing review directly. Save the revised
definition, confirm the destination, and enter the API key again if prompted
to bind it to this approval. The picker rechecks
the exact model before opening review. If the model is ready, it opens
**Effort & scope**. After a successful review it returns to the same model
and opens that form. The operator confirms the selection there.
Newer smaller catalog limits or a changed wire profile also require review;
an older local retirement remains binding. A previously saved selection
does not bypass the current [catalog qualification](../shared-core/signed-model-catalog.md#wire-payloads-and-bounds).
The **Providers** shortcut for other connection problems opens the matching
connection and returns to the model list with its filter and selection intact.

Open **Account usage** on a connected route to inspect provider-reported
limits. Select **Refresh account usage** to query a supported account.
EVREN reports its credit balance in CR and its remaining daily tokens and
UTC reset separately. An observation shows when it was checked and becomes
stale after one minute. A failed refresh leaves the last reading visible
for the current binding. Missing fields show **Unavailable**. The provider
decides whether to accept each request, including when the most recent
observation shows zero credits or tokens. Opening or sending a chat makes
no account-usage request.

Escape from the key field returns to destination review. A rejected key offers
**Replace API key** and **Remove API key**. Restore access to the OS keychain
before retrying a local custody failure. **Finish later** keeps the connection
for a future check. Selecting a saved catalog connection allows a check with
its current key or a deliberate replacement. An updated catalog definition
requires a new review. An applicable signed withdrawal stops approval, credential storage
and account discovery for the affected catalog connection. An intervening change to the key or connection requires
another review before using the changed state. A native connection can select
a published model through its existing qualified adapter. A published route
or quoted tariff describes its own protocol and destination. The native
adapter's cost path keeps its configured admission basis.

Under **Other connection options**, choose **Use a custom HTTPS address** to
enter an API address and choose the connection type described by its setup
guide. Relavium assigns the local connection ID from your display name.
Choose **Import a provider definition** for a reviewed TOML or YAML file.

### Local server wizard

**Connect a local server** checks a short, fixed list of local default
addresses on demand, in parallel. The first check establishes whether a
port responds. Select a known runtime and press Enter at the address field
to use its displayed default. Type another loopback API address to use an
alternate port or path. **Enter a different local API address** requires an
address from the runtime's server settings. A responding port can belong to
a different service. Confirm **List installed models** to read the selected
API's model list, or enter a model manually. The wizard sends no key or
prompt while listing local models. Use a keyless API bound to a loopback
address for this wizard.

On an existing keyless local connection, **Add a model** offers the model
list when the approved route supports discovery. Select an installed model
or enter an exact ID manually. A discovery result alone does not enable
generation. The model's local execution, limits and capabilities are reviewed
before saving the connection revision.

Choose the exact model ID and confirm that it runs on this device without
upstream charges. Some local runtimes also list cloud-backed models, which
need an approved metered provider route. Supply context and output limits when the
server omits them. Use the configured context window and output cap from
the running server. If the list is unavailable, start the runtime, enable
its compatible API and load a chat model, or use the manual model option.
Relavium generates the connection ID from the display name. When the server
leaves streaming support unspecified, confirm the model supports streamed
chat completions. The destination review identifies each model declared to run
on the device without upstream charges. Adding another model calls for its own
decision. You can keep its billing unverified while preparing the definition.
After the destination review, choose a model for new chats. Route approval and
saving the default have their own confirmations. If you leave the destination
review, select the draft under **Needs attention**. Repeating the same local
setup reuses its saved draft.

### Connection state and focus

The coordinator owns a connection flow id, candidate revision, current
screen, focused item id, pending operation and last durable result. Host
operations return typed evidence and a durable disposition. The frame owns
only transient input. Key text remains in the masked input owner and outside
both the coordinator's general-purpose state and accessibility messages.

| Screen or action | Transition and focus |
|---|---|
| Choose source | Enter picks the highlighted source. Search or resize keeps the highlighted provider id. Escape restores the invoking row/action or the Home prompt on first run. A missing saved id picks the first available action in stable display order. |
| Edit definition | Validate fields as they are completed and focus the first invalid field on continue. Carry safe text through back and resize. Recompute the preview and retire its approval challenge when any effective route field, policy revision or imported file bytes change. |
| Review and confirm | Focus the destination summary before the consent action. Only the explicit confirm action proceeds to masked input or a no-key test. Back returns to the last edited field. A simultaneous edit or revoked policy returns to review with the changed fact. |
| Key entry and checking | The key prompt owns Enter and Escape. After submission show a usable summary and wait indicator. Cancel pending discovery or probe at its ownership boundary. On decline focus the action that repairs the observed error. If input ownership was lost, re-enter the key. |
| Save and finish | Show the pending action until its outcome is known. The built-in completion step focuses **Close**. On conflict re-read the committed projection and preserve the proposed safe fields for review. |
| Return | For a draft or a cancelled flow, restore the original focus and model selection. An already committed connection appears when the provider view is reopened. A known committed change always gets a single confirmation message. |

Cancel/back and resize send explicit coordinator events. Every asynchronous
completion carries the flow id, operation id and candidate revision. Apply a
completion only when all three match the active request. Late results may
update the correctly scoped durable store when the host has already committed.
The next local read reflects that commit. They never move focus or replace input
in a newer frame.

In `/providers`, **Disable provider** stops new requests on all of its routes
and keeps its credentials. **Enable provider** requires at least one current
review. Every request checks its route approval and credential binding before
dispatch.

Removal defaults to **Keep connection** or **Keep key**. Check the
connection and affected routes, plus any references shown for the global
default and next chat. A reference can be unknown. Removal leaves settings,
environment variables and history intact. A model that relied on a removed
binding may stop working. Reconnecting requires fresh setup.

Choose **Remove connection and keys** to remove a catalog connection from
model selection and clear all its saved keys, including keys for former
routes. The guarded prompt captures the current connection and key
revisions. If they change before confirmation, reopen the connection and
review it again. Removal retains past runs. For imported routes, the
registry archives the connection and revokes its local bindings together
before cleaning up the OS keychain. If the keychain cannot finish cleanup,
the connection remains inactive and **Finish removing saved keys** is
available with the saved connections. A catalog entry with unfinished
cleanup offers to complete it before starting setup.

The built-in connection action has the same confirmation and removes the
keychain account entry and the registered connection. The account-level
custody claim covers first-party changes across CLI profiles. The shared
key is removed for this OS account and the connection is archived in the
current profile. Environment
variables are user-owned and may still supply access. If removal changes
the API address held by a running Home, reopen Relavium before entering a
new key for that provider.

Use **Remove API key** to clear one portable route's binding while keeping
the connection. **Keep key** returns to the action that opened confirmation.
Choose the removed provider again from **Add from catalog** to review and
approve a fresh revision of the same catalog identity. Enter a new API key.
To reconnect a removed **operator import**, read its replacement version with
`relavium provider explain <id>`, then run
`relavium provider import <file> --replace <revision:sha256>`.
This creates a fresh revision of the same local identity. Review the route
again with `provider rebind` and supply any required key. An import without
the exact version leaves the removed record unchanged.

### Terminal sketches

The examples show content hierarchy at 80×24 using the existing frames and status
tokens.

```text
 Providers                                         from Home
 ───────────────────────────────────────────────────────────
 Search providers…
 › OpenAI          Connected · 8 available
   Example AI      Needs key · api.example.com
   Team gateway    Review address change
   Add provider…
 ───────────────────────────────────────────────────────────
 ↑↓ move   Enter details   Esc close
```

```text
 Add provider                                      Connection
 ───────────────────────────────────────────────────────────
 Example AI
 Destination    https://api.example.com/v1
 Key source     OS keychain
 Pricing        Metered · catalog estimate
 Check          Account model list only
 ───────────────────────────────────────────────────────────
 Review destination and credential source   Esc back
```

```text
 Models                                              in Chat
 ───────────────────────────────────────────────────────────
 Search models…                         Available · Favorites
 › Example Small       Example AI · Current · Tools
   Example Large       Example AI · Ready   · Tools · Vision
   Example Preview     Example AI · Price pending
   View unavailable models…
 ───────────────────────────────────────────────────────────
 ↑↓ move   Enter details   Esc close
```

Enter opens the focused connection’s actions or the selected model’s
scope or availability view. The sketches illustrate content hierarchy.
Use the action label on the current screen to confirm a change. A
generation check has its own disclosure and can incur charges.

## Search accounts

The standard interactive development build supports search accounts
with the default operator file. [Production qualification](../../roadmap/phases/mvp-7/results.md)
remains open. A search key belongs to a separate [keychain service](../desktop/keychain-and-secrets.md#entry-naming).
It cannot supply a model provider, change the default model or enable
a project. Saving the masked value does not test it. **Test key** asks
before sending one fixed phrase and may spend credits. If the attempt
is unresolved, check the account before repeating it. Selecting a key
for [project Search](chat-session.md#interactive-web-access) is a separate
action. Review the affected project count before replacing or removing
a key. Replacement requires a fresh choice in each project.

After **Permission store changed**, a fresh account has its own
[review and test history](../shared-core/database-schema.md#mcp-authority-store--mvp-9).
Earlier keys stay inaccessible. Check prior charges with Exa. To remove
the separate key, use **Remove key** while this store is active.
Restoring or replacing the permissions file can leave the separate key
in the OS keychain without access through this menu.

## Model picker and preferences

For a published built-in, model details and human-readable listings distinguish
the **native API** used by the built-in adapter from the **catalog route**.
A route in the catalog does not switch the adapter. `models explain` works
offline and labels the destination unchecked. Its official-endpoint guidance
is conditional. For models with different local and published limits,
the extra `Built-in snapshot` line identifies the bounds shipped in this
binary. A model retained for compatibility can appear here even when
absent from the picker. See [model inspection](commands.md#mvp-9-provider-model-and-catalog-commands)
for the version 1 source and route rules.

On the official OpenAI Chat Completions connection, `gpt-6.1-terra` remains
usable for text-only authored requests. The built-in chat advertises tools
even on a greeting. Its picker shows the restriction before applying a choice,
suggests a connected tool-capable alternative when verified and explains an
empty result otherwise. The same check applies to new-chat defaults in
`/providers` and to both scopes of `relavium models default`. A tool-free authored session can select the model for
`This chat` without writing a default. A local tool declaration alone
does not qualify a suggested alternative. Tool calls [require Responses](https://developers.openai.com/api/docs/models/gpt-6.1-terra).
A tool request skips that candidate locally. If there is no usable authorized
fallback, choose a tool-capable model in `/models`. A custom endpoint has its
own capabilities. Changing reasoning effort cannot change the API.

**Refresh account models** asks an approved endpoint for its account
listing. **Choose a default model** records the specific reviewed deployment
for new chats. **Import a provider definition** accepts additional profiles
and named routes within the available runtime support.

**Use a custom HTTPS address** accepts
Chat Completions or Responses over HTTPS. To add a new model to an
operator-defined provider, open its route, choose **Add model by ID**
and enter the exact ID plus
the model's context and output limits. Confirm streaming support for chat.
The shell `models add` accepts `--streaming` when the endpoint supports it.
For an existing model with incorrect limits, edit an exported definition
and use **Import an updated definition** to replace the saved draft after
confirmation. Built-in and catalog-managed providers use their published
rosters. See the [connection runbook](../../runbooks/add-a-provider.md#check-availability-and-price-before-use). A resulting revision requires fresh route
review and, for keychain routes, a new key binding before dispatch. **Export
definition** writes a portable TOML or YAML file at a fresh path.

An approved custom route keeps its own key binding and account observations.
Recheck the focused deployment on confirmation. A changed destination,
connection, availability, limit, effective control or rate requires a fresh
decision. A display name, favorite marker or renewed observation timestamp
alone leaves the choice intact. Search and navigation use local projections.
Only a current admission can dispatch a request.

**Tools (declared)** filters by a declared feature. **Show models with verified tools**
requires evidence for this connection's actual protocol. A text-only selection
does not qualify. An unqualified model name shared across connections requires
a choice even when a filter hides one of them.

If the account changes, waiting messages stay local. Use **Reconnect this chat**
on an exact active model to deliberately start a fresh binding. Before
confirming a default, check the scope and recipient. A changed operator
or project default requires another review. A successful listing under one
account does not establish access for another. Recheck after editing the OS
keychain outside Relavium, especially after restarting the CLI.

For repeated model names or aliases, the picker includes the provider and,
when present, route. The selection stays tied to that connection across
filtering and inspection. `Enter` opens scope review for a selectable model
or details for a hidden or unavailable one. In scope review, `i` shows
model details. Check the availability, account listing and check time
when present. A failed local reread can leave the last known list on
screen with the filter and selection intact. Reopen `/models` to retry.

Before applying **This chat**, review the recipient and the starting mode.
The replacement checks the configured starting mode again. A chat in Plan
can reopen in Auto when the startup setting and its current acceptance allow
that. The new recipient can receive partial history, including
messages, sent files and short tool receipts. Session approvals reset.
When both connections use the same model ID, the completion notice
includes the providers and routes so you can see which one is active.
Web, MCP and specialist eligibility are rechecked. Waiting messages stay
paused. When changing providers with a choice of scope, the form initially
selects **New chats**. Choose **This chat** explicitly to switch the live
conversation. See [model switches in chat](chat-session.md#model-reseat-models).

Search by provider, model ID, display name or local alias. The picker uses
the current local view and can refresh stale account listings in the
background. The refresh row checks supported connections. Filter by
provider, route, availability, effort, capabilities or price. To connect
a new provider, open **Add from catalog** in `/providers`. Esc steps back
through the picker to the original input.

A filter or account refresh does not select a deployment. If a connection
needs repair, the Home’s **Providers** action opens that provider, including
a built-in provider with no key. Returning restores the query and the
selected row when still present. Recheck the result before applying it.

Use **Models**, **Favorites**, or **Hidden** to change the picker view. In the
scope panel, `m` opens the model actions, including details, favorite, visibility
and alias. The shortcut keys `f`, `h` and `a` reach those preferences directly. An empty alias clears the local label. The upstream model ID
stays available in details and automation. Preferences belong to the exact
provider, route and model, so changing one deployment leaves its alternatives
alone. **Favorites** and **Hidden** can show saved preferences for disconnected
providers. A hidden favorite remains in the Hidden view. An old alias can
still reserve its name. To clear an exact saved preference for a deployment
that has disappeared, use [the shell cleanup commands](commands.md#mvp-9-provider-model-and-catalog-commands).

A saved key can outlive a model's eligibility or the selection of a default.
Home directs the operator to `/models` when a connection is available and
a chat model still needs to be chosen, including on keyless local servers. The picker identifies when a spending policy
needs a verified rate. Replacing a working key cannot establish a price.
See [choosing a model without a price](#choosing-a-model-without-a-price).

**New chats** sets the operator default. **This project** keeps the default
in local operator storage for the current project, identified by its canonical
path and directory identity. **Next chat only** applies to the next successful
fresh chat opened from this Home and is consumed when that chat opens. These
choices affect new chats. Selecting **This project** while the project
inherits its default creates an explicit override even if the model
matches. Keeping an identical explicit project default writes nothing.
Run `relavium models default inherit --scope project`
to remove the local project override. Choose **This chat** to change the active
conversation. A model switch must be saved before the host reports success.
Returning to the effective Home selection and pressing Enter with the
initial scope and unchanged effort does not write the operator default.
When a different setting is in effect, **Keep current** leaves both saved
defaults untouched. Select **New chats** to explicitly promote the effective
choice to the operator default, even if the model has no effort control.
A built-in default must support chat tools. A reviewed custom connection
can start a text-only chat. If the chat has a cost cap or requires
strict pricing, a reviewed deployment must also have a verified USD price.
**Provider default** means no explicit effort is in force. An explicit
**off** stays selected where supported. **Keep current** preserves implicit
effort. Changing the default saves the displayed tier when available.

## Choosing a model without a price

A personal chat with an approved, authenticated catalog connection can use
the provider's own billing rules. **Cost unverified** means the provider
may charge you. A missing price never counts as zero. The picker can show
an observed price even if the account, currency, service class or time
window prevents Relavium from verifying that rate for this chat.

1. From Home open `/providers` and choose the connected provider. Use
   **Review catalog update** if offered. An update to the recipient or
   credential requires review. **Refresh account models** checks the
   models your current account can see.
2. Open `/models`, select the exact model and review the scope. The
   confirmation identifies unconfirmed streaming or tool support before
   you save a new default. A supported interactive attempt can proceed
   without a paid test. Account denials, withdrawals and tool permissions
   still apply.
3. In a chat use `/effort` to choose a supported level. For EVREN,
   DeepSeek Flash, GLM and Qwen Flash Next support forwarding. Gemma
   offers a switch and Qwen VL has no reasoning control. For the current
   provider mappings and tariff detail run
   `relavium models explain evren/deepseek-v4.1-flash`.

A published input or output type describes the provider. The chat composer
accepts text. A provider accepting video, for example, does not create a
video upload action. Automatic cache handling stays with the provider.
A cached-input count requires a provider usage report.

A specialist started with `delegate_task` can use the same model and
connection without separate setup. [Workers](../contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth)
can incur additional charges. Monetary limits apply before each request.
The host checks [worker token limits](../contracts/delegation-io.md#limits)
between turns. If you change the key during a chat,
reconnect in `/models` before starting a worker on the new account.
A saved agent that uses a different connection still needs a model
qualified for that use.

Inline and saved workflow agents can use these capabilities on their
[own approved connection](../shared-core/provider-and-model-resolution.md#ordered-entries-and-saved-choices).
A workflow may use a different account from the chat. Each agent and fallback
must have an eligible route. The inline run shares the chat's spending limit.

When a reviewed model lacks a numeric output maximum, the adapter bounds the request locally. A shorthand context label cannot
support an exact monetary reservation. A USD budget or strict price
policy still requires a usable USD tariff and numeric bounds. A credit
cap requires applicable native-credit evidence. See
[pricing an approved route](commands.md#pricing-an-approved-route).

## Catalog health and change review

Open `/settings`, choose **Catalog**, then **Signed catalog**. The initial
view reads local state. A new home offers status, **Check for updates**
and **Import signed bundle**. Review the HTTPS server and network disclosure,
press Enter and confirm with Ctrl+Y. A changed destination requires fresh
confirmation. The shipped list works offline. Signed updates preserve local
pricing. The update action verifies and installs a signed generation. **Review changes** and **Verify local
catalog** read local files. Use the full manifest digest to pin a locally
available generation. Export needs a fresh file path. A newer installation
can coexist with a pin. Review the active generation before clearing a pin.
See [signed catalog commands](commands.md#signed-catalog-commands) for the
reported evidence and [the publication contract](../shared-core/signed-model-catalog.md)
for activation requirements.

## Error and recovery language

| Situation | Status and next action |
|---|---|
| OS keychain unavailable | Unlock the OS keychain, then choose the connection again. |
| Missing or rejected key | Enter a key in the masked field or review an eligible environment source. |
| Interrupted key change | Replace the key to reconnect before discovery or generation. |
| Address or route approval changed | `Review address change` with old and new destination summaries, `Review` and `Keep existing route` where applicable. |
| No model list, stale cache, or authorization scope | Keep the last good account list. Distinguish an omitted model from a failed refresh. Manual additions require an operator-defined route. |
| Unsupported feature, endpoint, protocol or profile | Explain the unsupported capability at its action. Offer a compatible model, route or client upgrade where supported. |
| Unpriced, stale or incomplete rate | `Price unknown`, `Price pending` or `Price too old for this run`. Offer `Inspect estimate`, `Set verified price`, `Choose model` or `Update catalog` as permitted. |
| Provider terms, 429, credit exhausted or outcome unknown | `Open provider terms`, `Retry after …`, `Choose model` or `Check request status` when supported. Confirm legal actions at the provider. Treat an unknown outcome as needing review before repeat. |
| Invalid or old signed generation on a qualified build | `Catalog update rejected · using generation …`. Offer a redacted inspection and one deliberate recovery action. |

Messages name in-app actions in the TUI. Script diagnostics include a stable
cause and an actionable command where applicable. Use existing notation for
money and dates and announce important changes once through the accessible
renderer. External labels, ids, links and errors pass the terminal display
boundary. Diagnostics carry bounded, content-free facts.

## Responsiveness and validation

Use a prepared local index keyed by catalog generation and overlay
revision. Build or replace it away from keyboard handling and publish it
as an immutable projection. Keep the latest complete projection while
building the next. Normalize display text once for search and compare the
original id for exact resolution. Render viewport rows plus a bounded
overscan. Coalesce obsolete search terms before doing work and apply the
result only if the query, overlay revision and view still match. A popup
open, row selection, resize or shortcut can use the already prepared index
while background tasks are slow or unavailable.

Cache and refresh by provider/credential route identity, deduplicate concurrent
requests, bound global concurrency and keep the progress of unaffected providers
visible. Use one stable live progress region per task. Repeated retries update
that region without stealing focus or announcing each frame. Diagnostics
read stored observations until the user requests a live check. The
[MVP-9 evidence protocol](../../roadmap/phases/mvp-9.md#acceptance-and-evidence)
owns latency and accessibility qualification.

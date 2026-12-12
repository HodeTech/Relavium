# Provider and model management

- **Status**: Implemented on `development` under [MVP-9](../../roadmap/phases/mvp-9.md). The plan records production catalog qualification.
- **Related**: [Home](home.md), [surface language](surface-language.md), [accessibility](accessibility.md), [settings](settings.md), [provider and model resolution](../shared-core/provider-and-model-resolution.md), [signed catalog](../shared-core/signed-model-catalog.md).

## Entry points

The Home opens the existing provider setup frame on first run when a usable
connection is missing. `/providers` manages connections from the Home. The Home
and interactive chat share the `/models` picker and use the same connection
and model facts. `/settings`
opens the operator's catalog and model preferences. `/doctor` shows diagnostics
and opens the relevant in-app recovery. Shell and script uses share the same
operations through the [command reference](commands.md#mvp-9-provider-model-and-catalog-commands).

| Where the user starts | What they can do | What returns to the caller |
|---|---|---|
| First run | Pick a curated provider, add a known URL, import a reviewed file or skip. Local runtime setup is an explicit entry. | A ready connection and chosen model, an inactive draft, or a skipped state with a recoverable entry on the Home. |
| `/providers` on the Home | Review connection health. Add, test, change key, rebind, refresh this account's models, inspect availability and price scope, disable, remove, or export. | Updated provider state and a concrete action. In chat, the active model changes through the chooser at a safe boundary. |
| `/models` on the Home | Search, filter, favorite, hide, alias, inspect, add a model manually, select a default or use for the next chat. | The chosen scope and model. Existing run/session state remains inspectable. |
| `/models` in a chat | Choose this chat's model and see history/context implications before reseat. | An announced model change after the current turn, or the original selection when cancelled or refused. |
| `/settings → Catalog` | Status, update, changes, freshness policy, explicit pin/import, restore and export choices. `/doctor` gives a short route back to these actions. | The installed or retained generation and a concise reason. |
| Shell/CI | Script validation, explicit update, qualification, checkout-independent model refs or diagnostics. | Existing machine contract plus versioned, content-free diagnostics for new invocations. |

In model details, streaming and tool calling are shown as verified,
unsupported or unverified for the exact connection. A catalog tool round trip
can qualify tools on a previously approved public connection when the model,
recipient, authentication and request profile match. The existing connection
and credential stay in place. Tool grants, mode, spending rules and approval
checks still apply to each action. When no reasoning effort tier is verified,
chat uses the provider's default. In an active chat, `/doctor` reports the
connection capabilities separately from reviewer eligibility.

If a connection recovers or its tool qualification changes while a chat is
open, select the current model again in `/models` and apply it to **This
chat**. Relavium reopens the session on the same connection and carries
the conversation forward.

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

1. **Choose.** Present connected and action-required providers first. Keep an
   explicit searchable catalog action for curated providers, a custom URL action
   and an import action. Curated providers can autofill connection shape and
   recommend one chat model. A highlight never starts a request.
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
   action. An extended adapter test is a deliberate follow-up action with
   its own stated bounds.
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
selection or publish credentials. Inline and small terminal alternatives
reach the same actions, including escape and recovery.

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

The catalog supplies provider definitions, model declarations and named routes.
Before the signed profile is provisioned, the build includes setup proposals
produced from reviewed publisher curation for the published directory. These
proposals stage operator drafts. The public directory supplies display names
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

Choose a provider and, if offered, the model group for your account. Review the
supplied destination and enter the API key in the masked field. An account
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
reviewed connection, a complete response is saved against the exact connection
and credential revision. If a subsequent check fails, the last complete list
remains available and the picker shows which connection needs attention.
Reviewed connections order checks by their start within each binding.
An earlier result cannot replace a later completed inventory. A superseded
shell refresh points to the newer list. A previous filtered inventory only
covers the models declared on the approved route when it was collected.

Native keychain checks retain the latest completed check for the local
binding, including an empty list or a list containing only user-priced IDs.
Changing the endpoint or starting a key replacement invalidates that
evidence. If publication was interrupted, confirm the active credential
again before relying on saved account checks. Environment credentials
keep their observations within the invocation. A new process cannot infer
a default from a previous environment account. An exact, visible historical
ID can still be requested manually with an explicit provider and environment
credential. This does not establish that the current account lists it.

A private connection that shares a catalog ID needs a separate provider
ID. In **Providers**, export the definition, change its ID, import it and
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
requires a new review. A signed withdrawal stops approval, credential storage
and account discovery. An intervening change to the key or connection requires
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
 Check          Account and one short request with a test prompt
 ───────────────────────────────────────────────────────────
 Ctrl+Y test   Ctrl+N cancel   Esc back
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

Use the existing popup conventions to move between filter and action rows. Enter
opens details for the focused provider or model. The details actions retain
the candidate identity if discovery updates the list. Show a single primary
repair action for a blocked row, with further operations in the detail view. The
connection sketch shows the data an approval sheet discloses when the system
needs authorization for a new external recipient. It uses the sheet frame and
wait clock specified by the surface language.

## Model picker and preferences

For a published built-in, model details and human-readable listings distinguish
the **native API** used by the built-in adapter from the **catalog route**.
A route in the catalog does not switch the adapter. `models explain` works
offline and labels the destination unchecked. Its official-endpoint guidance
is conditional. The version 1 JSON record keeps its existing fields.

On the official OpenAI Chat Completions connection, `gpt-6.1-terra` remains
usable for text-only authored requests. The built-in chat advertises tools
even on a greeting. Its picker shows the restriction before applying a choice,
suggests a connected tool-capable alternative when verified and explains an
empty result otherwise. The same check applies to new-chat defaults in
`/providers`. A tool-free authored session can select the model for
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
Chat Completions or Responses over HTTPS. To add an unlisted model, open its
provider and route, choose **Add model by ID**, and enter the exact ID plus
the model's context and output limits. Confirm streaming support for chat.
The shell `models add` accepts `--streaming` when the endpoint supports it.
**Import an updated definition** replaces
a saved draft after confirmation. A resulting revision requires fresh route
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

The model picker distinguishes matching upstream IDs on different routes.
An active chat keeps its reviewed destination fingerprint over restart and
uses the new destination only after the operator selects it again.

- Open from the prepared local projection on the current or default model. Keep
  focus by provider-qualified identity through refresh or filter, with a stable
  nearest-row fallback when it disappears. The first frame is usable with cached
  results. Provider fetch and public catalog fetch have separate actions and
  independent status. A skipped automatic refresh keeps the current rows and
  filter.
- Search display name, exact model id, provider and alias. Exact qualified matches
  rank first, followed by visible favorites, recent and stable local ranking.
  Provide discoverable filters by provider, availability, reasoning, tools,
  vision and pricing class. The default **Models** view shows the configured
  connections' models, including rows that still need verification. To discover
  an unconnected provider, use **Add from catalog** in `/providers`.
- Model details show exact reference, approved route, account availability,
  limits, features, verified/estimated/unknown price and its date, source,
  lifecycle and why an action is disabled. Use compact facts on a row and
  the detail pane for evidence. Label unsupported and unverified separately.
- Allow hiding, favoriting, renaming a local alias, listing recent, adding a
  manual id and restoring hidden entries. Keep favorites when a model is
  temporarily unavailable. A retired model or unsupported protocol returns
  the applicable history/explanation and replacement path. Catalog-only
  models present a connect action.
- Make scope explicit and display its origin. One-shot flags apply to that
  invocation. Resumed sessions keep their stored selection. Explicit chat
  reseat changes the live session after an eligible boundary. Authored
  workflow and fallback references resolve as authored. Project and user
  defaults follow their documented precedence for new work. Choosing a model
  inside a chat offers `Use in this chat` and, separately, `Set default` with
  the destination scope. Reviewer selection uses the same browser with its
  own disabled reasons and eligibility rules.
- For a provider or price edit that can invalidate execution, retain the old
  active route evidence or suspend it under the [approval lifecycle](../shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle).
  A hide/remove confirmation tells the user how dependent defaults, workflows
  and stored sessions will behave. Disabling a connection and deleting its
  credential are separate actions. Both preserve past runs.

Give the picker stable row keys even when the same model is available on
multiple approved routes. An exact model match with several eligible routes
opens the route choices. Mark the current selection, default and hover/focus
independently. Enter opens the scoped action when the highlighted row needs
connection, price review or route selection. Escape closes the most recent
chooser and returns to the originating input. Clearing a filter resets
visible results and keeps focus when its row remains. Preserve hidden
favorites in preference state and show them in the deliberate hidden view.
For no matching results, offer `Clear filters`. For an empty connected
account, direct the operator to **Refresh account models** or **Add model by id**
from the provider's options in `/providers`. The model list's refresh updates
built-in model lists. On a fresh offline Home, **Add from catalog** offers the
bundled catalog.

Use **Models**, **Favorites**, or **Hidden** to change the picker view. In the
scope panel, `m` opens the model actions, including details, favorite, visibility
and alias. The shortcut keys `f`, `h` and `a` reach those preferences directly. An empty alias clears the local label. The upstream model ID
stays available in details and automation. Preferences belong to the exact
provider, route and model, so changing one deployment leaves its alternatives
alone. **Favorites** and **Hidden** can show saved preferences for disconnected
providers. A hidden favorite remains in the Hidden view.

A saved key can outlive a model's eligibility or the selection of a default.
Home directs the operator to `/models` when a reviewed connection has a saved
key and a chat model still needs to be chosen. The picker identifies connected
credit-billed models that require tariff and usage verification. Their key
does not need to be entered again to resolve that status.

**New chats** sets the operator default. **This project** keeps the default
in local operator storage for the current project, identified by its canonical
path and directory identity. **Next chat only** applies to the next successful
fresh chat opened from this Home and is consumed when that chat opens. These
choices affect new chats. Choose **Use in this chat** to change the active one.

## Catalog health and change review

Open `/settings`, choose **Catalog**, then choose **Signed catalog**. The
initial view reads local state. With a configured publisher, choose
**Check for updates** to verify and install a signed generation. **Review
changes** and **Verify local catalog** work with local files. Use the full
manifest digest to pin a generation and a fresh file path to export it. On
builds without a signing profile, the view shows the shipped model list and
its offline status.

Use one short visible line when freshness affects work. Details show source,
generation, age, verification state, last attempt and reason, and pending changes.
Present price increase, pending decline, new model, retirement and required route
review as distinct changes. When a price affects a current or saved model, show
estimated impact with unit and route attribution. `/models` displays the effective
price. Catalog details explain rejected or pending revisions and offer `Review changes`.

Opening the Home, popup or doctor reads local facts. Show `Checking for updates…`
alongside usable data when background work is running. Preserve the previous
selection and latest accepted generation when a refresh fails. For a catalog
error, detail offers `Try update again` or `Import verified bundle`. The pin
flow explains age, effects and revocation. The
[network disclosure](../shared-core/signed-model-catalog.md#network-privacy-and-performance)
names the request, host and off switch.

### Catalog sketch

```text
 Catalog                                             from Settings
 ───────────────────────────────────────────────────────────────
 stable · Verified · checked 3 h ago
 + 2 models   ·   1 price increase   ·   1 price pending
 › Review changes
   Update catalog     Import verified bundle
 ───────────────────────────────────────────────────────────────
 ↑↓ move   Enter open   Esc back
```

## Error and recovery language

| Situation | Status and next action |
|---|---|
| Wrong key, locked keychain, or missing credential | `Key not accepted` or `Keychain unavailable` with `Replace key`, `Unlock and retry` or the documented operator source. |
| Address or route approval changed | `Review address change` with old and new destination summaries, `Review` and `Keep existing route` where applicable. |
| No model list, stale cache, or authorization scope | Show the last good model list or `Add model by id`. Mark known account absence separately from a failed refresh. |
| Unsupported feature, endpoint, protocol or profile | Explain the unsupported capability at its action. Offer a compatible model, route or client upgrade where supported. |
| Unpriced, stale or incomplete rate | `Price unknown`, `Price pending` or `Price too old for this run`. Offer `Inspect estimate`, `Set verified price`, `Choose model` or `Update catalog` as permitted. |
| Provider terms, 429, credit exhausted or outcome unknown | `Open provider terms`, `Retry after …`, `Choose model` or `Check request status` when supported. Confirm legal actions at the provider. Treat an unknown outcome as needing review before repeat. |
| Invalid or old signed generation | `Catalog update rejected · using generation …`. Offer a redacted inspection and one deliberate recovery action. |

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

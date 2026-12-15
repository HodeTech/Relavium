# Connect a provider in Relavium CLI

Open Home and enter `/providers`. Use **Add from catalog** to find a provider by name or ID, **Connect a local server** for a server running on this device, and **Manage saved connections** to revisit an existing account. **Other connection options** contains public catalog refresh, custom HTTPS addresses and TOML or YAML import.

- A built-in connection provides its official API route. Select it and follow the prompt for the key.
- A connection-ready catalog entry supplies the address and API protocol. Review the destination, add the key and check the account models when the endpoint supports listing. An entry marked **Setup pending** can be revisited after catalog approval. A reviewed definition can be imported separately when you already have one.
- The local wizard looks for compatible servers on known loopback ports. Pick the running service or enter the loopback API base shown in its settings. Approve reading the installed model list or enter the model ID yourself. Supply context and output limits when the server omits them. Confirm on-device execution and absence of upstream charges for the selected model before treating it as unmetered.

Open a configured provider at the top of `/providers` and choose **Remove connection and keys** to disconnect and clear saved keys. The confirmation preserves run history. If keychain cleanup is pending, open **Manage saved connections → Finish removing saved keys**. Reconnect a built-in or catalog provider through **Add from catalog**. To restore an operator import, [replace the archived revision](../reference/cli/provider-and-model-management.md#connection-state-and-focus) and review the route again.

In the connection menu, use **Refresh account models** to see what your account lists. Verify the route, model, limits and displayed price in `/models` before choosing a default or switching a conversation. For the full UI and recovery paths, see [Provider and model management](../reference/cli/provider-and-model-management.md).

## Connect from the shell

For an official built-in connection, use the masked key prompt in Home or
pipe a key from a private environment into the shell command. On a system
without CLI keychain support, use an approved
[environment source](../reference/contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2) instead.

```bash
printf '%s' "$OPENAI_API_KEY" | relavium provider set-key openai
```

Saving or replacing the key leaves access unchecked. If the update was
interrupted, finish setup in `/providers` before using the connection.
To check a single account's model list, open `/providers`, choose the
account and select **Refresh account models**. The shell command
`relavium models refresh --providers` checks all supported connected accounts.
The optional `relavium provider test openai` sends a generation request that
can incur charges, even with a custom `--base-url`. Inspect prior checks
with `relavium provider checks`.
If delivery is uncertain, check the provider's usage history before trying
again. Use `relavium provider remove-key openai` to remove just the key.

The following example uses a custom HTTPS API with streaming chat and
account discovery. Replace the URL, model ID and limits with documented
values. Review the exact destination during `provider rebind`. For this
example choose OS keychain storage, then enter the key at the masked prompt.

```bash
relavium provider add my-api --base-url https://api.example.test/v1 \
  --protocol openai-chat --auth-mode bearer
relavium models add my-api/Team/Chat --context-tokens 32768 \
  --max-output-tokens 4096 --streaming
relavium provider rebind my-api
relavium provider set-key my-api
relavium provider refresh my-api
relavium models explain my-api/Team/Chat
```

For an environment binding, including on Windows, provide
`RELAVIUM_PROVIDER_MY_API_API_KEY` to the process, approve that source
during review and skip `provider set-key`. For named routes use
`--route <id>` and the [route-specific variable](../reference/shared-core/provider-and-model-resolution.md#binding-identity-and-credential-selection)
shown during review.

`relavium provider add <id>` stages a connection-ready catalog offer from
the shipped directory. [Signed updates](../reference/cli/commands.md#signed-catalog-commands)
are unavailable in this build. To stage your own definition, run
`relavium provider validate <file>` followed by `relavium provider import <file>`.
Review the destination after every revision.

For a keyless local API, use its literal loopback base URL with `--auth-mode none`. Add `--local-execution` to `models add` only for the exact model that executes on the machine without upstream charges. After `provider rebind` you can run `provider refresh` if the API provides a model listing. Use `--streaming` for models with verified streamed chat support.

Keys enter an approved connection through a masked prompt or the bounded stdin interface. To rotate or remove a custom route's key, use `relavium provider set-key <id> --route <route>` or `relavium provider remove-key <id> --route <route>`. For private headless binding policies, command forms and output, see [Provider, model and catalog commands](../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands).

## Check availability and price before use

| If you see | Next action |
|---|---|
| `Needs review` | Inspect the route with `provider explain`. Review its destination with `provider rebind` or the connection menu. |
| A missing key | Choose the reviewed credential source and enter or replace the key. A keyless loopback route uses the review that explicitly selected no credential. |
| A missing built-in model or unknown limits | Check `models explain <provider/model>` and **Refresh account models** for that account. A listing cannot supply missing published limits. Choose another eligible published model if needed. |
| An unavailable catalog model | Check the published roster, route and account in `/providers`. Choose **Review catalog update** if offered. Listing another ID on the account does not add it to the roster. |
| A missing operator-defined model | If discovery is supported, check the exact ID with `provider refresh <id>`. Use `models add` as above for a **new** ID on that operator-defined route. Verify both positive token limits. Maximum output cannot exceed context. Review the revised route and reconnect. |
| Incorrect or missing limits on an existing operator-defined model | [Replace the saved definition](#correct-an-existing-model) and recheck the model. |
| Cost unverified or context size unverified | An eligible [personal chat](../reference/cli/provider-and-model-management.md#choosing-a-model-without-a-price) can proceed under the provider’s billing terms. Review the model in `models explain`. A provider may charge for the request. |
| A spending policy requires a verified rate | Check the account, currency, numeric request bounds and effective dates. Use the [built-in USD flags](../reference/cli/commands.md#relavium-models) for a built-in override. For an approved deployment, [preview its rate file and apply the reviewed revision](../reference/cli/commands.md#pricing-an-approved-route). |
| A withdrawn route | Choose a supported route. A provider or route withdrawal remains in force while the bundle is unavailable. |

For a separately registered ID such as `my-api`, `provider test my-api`
checks account discovery. A text probe is a separate `provider probe`
operation with its own spending admission. See [test behavior by ID](../reference/cli/commands.md#relavium-provider)
for built-in IDs and [route economics](../reference/shared-core/provider-and-model-resolution.md#billing-record-and-arithmetic)
for rate records, approved overrides and evidence of no charge.

## Correct an existing model

For an operator-defined provider, export the current revision to a new file.
Record the `replaceVersion` from `provider explain` before making changes.

```bash
relavium provider explain my-api --json
relavium provider export my-api --output ./updated.toml
```

Edit the model's [limits](../reference/shared-core/provider-and-model-resolution.md#working-definition-examples).
Set the shell variable `replaceVersion` to the recorded `revision:sha256`
value. Validate before replacing the draft. If the version changed during
the edit, review the intervening changes and start with a fresh export.

```bash
relavium provider validate ./updated.toml
relavium provider import ./updated.toml --replace "$replaceVersion"
relavium provider rebind my-api
relavium provider set-key my-api
relavium models explain my-api/Team/Chat
```

Use `provider set-key` only for a keychain binding. Repeat the review for
each named route you use. Refresh account access separately where supported.
Built-in and catalog-managed rosters cannot be edited this way. To manage
your own declarations for a compatible API, register an independent custom ID.

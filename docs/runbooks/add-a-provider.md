# Connect a provider in Relavium CLI

Open Home and enter `/providers`. Use **Add from catalog** to find a provider by name or ID, **Connect a local server** for a server running on this device, and **Manage saved connections** to revisit an existing account. **Other connection options** contains public catalog refresh, custom HTTPS addresses and TOML or YAML import.

- A built-in connection provides its official API route. Select it and follow the prompt for the key.
- A connection-ready catalog entry supplies the address and API protocol. Review the destination, add the key and check the account models when the endpoint supports listing. An entry marked **Setup pending** can be revisited after catalog approval. A reviewed definition can be imported separately when you already have one.
- The local wizard looks for compatible servers on known loopback ports. Pick the running service or enter the loopback API base shown in its settings. Approve reading the installed model list or enter the model ID yourself. Supply context and output limits when the server omits them. Confirm on-device execution and absence of upstream charges for the selected model before treating it as unmetered.

Open a configured provider at the top of `/providers` and choose **Remove connection and keys** to disconnect and clear saved keys. The confirmation preserves run history. If keychain cleanup is pending, open **Manage saved connections → Finish removing saved keys**. Choose the provider from **Add from catalog** to set it up again.

In the connection menu, use **Refresh account models** to see what your account lists. Verify the route, model, limits and displayed price in `/models` before choosing a default or switching a conversation. For the full UI and recovery paths, see [Provider and model management](../reference/cli/provider-and-model-management.md).

## Connect from the shell

For an official built-in connection, use the masked key prompt in Home or pipe a key to the shell command.

```bash
printf '%s' "$OPENAI_API_KEY" | relavium provider set-key openai
```

To check a single account's model list, open `/providers`, choose the
account and select **Refresh account models**. The shell command
`relavium models refresh --providers` checks all supported connected accounts.
The optional `relavium provider test openai` sends a generation request that
can incur charges, even with a custom `--base-url`. Inspect prior checks
with `relavium provider checks`.
If delivery is uncertain, check the provider's usage history before trying
again. Use `relavium provider remove-key openai` to remove just the key.

The following example uses a custom public API. Replace the example URL, model ID and limits with documented values for your endpoint.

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

With an installed signed offer, `relavium provider add <id>` stages the offered definition. Use `relavium provider validate <file>` followed by `relavium provider import <file>` to stage your own definition. A definition revision needs route review. Use `--route <id>` on route-aware commands when working with a named route.

For a keyless local API, use its literal loopback base URL with `--auth-mode none`. Add `--local-execution` to `models add` only for the exact model that executes on the machine without upstream charges. After `provider rebind` you can run `provider refresh` if the API provides a model listing. Use `--streaming` for models with verified streamed chat support.

Keys enter an approved connection through a masked prompt or the bounded stdin interface. To rotate or remove a custom route's key, use `relavium provider set-key <id> --route <route>` or `relavium provider remove-key <id> --route <route>`. For private headless binding policies, command forms and output, see [Provider, model and catalog commands](../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands).

## Check availability and price before use

| If you see | Next action |
|---|---|
| `Needs review` | Inspect the route with `provider explain`. Review its destination with `provider rebind` or the connection menu. |
| A missing key | Choose the reviewed credential source and enter or replace the key. A keyless loopback route uses the review that explicitly selected no credential. |
| A missing model or limits | Open the account list with `provider refresh`, then add the exact chat model and verified limits. Use `models explain` to confirm the local declaration. |
| `Pricing evidence required` | Check `catalog status` for the signed generation. For a reviewed custom deployment, obtain its exact account rate and use `models pricing --rate-file` with the model, provider and route. |
| A withdrawn route | Choose a supported route. A provider or route withdrawal remains in force while the bundle is unavailable. |

For a separately registered ID such as `my-api`, `provider test my-api`
checks account discovery. A text probe is a separate `provider probe`
operation with its own spending admission. See [test behavior by ID](../reference/cli/commands.md#relavium-provider)
for built-in IDs and [route economics](../reference/shared-core/provider-and-model-resolution.md#billing-record-and-arithmetic)
for rate records, approved overrides and evidence of no charge.

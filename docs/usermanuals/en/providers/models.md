# Models and catalogs

Choose a model for the task and the account that will pay for it. A model name in a directory alone tells you little about account access, context limits, streaming or tool support.

## Pick the scope

1. Open `/models` from Home. Search by name or exact ID. Inspect the provider, account, API route, limits, tool support and price status.
2. Choose the next chat or a default when offered. Check whether the change applies to your user or this project. A project default can override your personal choice.
3. In a conversation, select **This chat** to switch the active model. Read the history and context notice first. Earlier content may reach a new provider. Wait for the change to be confirmed.

Switch with an empty idle prompt. Send or remove any attached reports first. After an account change, select the exact model and use **Reconnect this chat** when offered. A matching name alone cannot establish the same account. Check [worker permissions](../agents/delegation.md) separately.

An authored agent can specify its own model. Check `/agent` before assuming that a new default changed an existing session. Favorites, aliases and hiding models organize the list. They grant no access.

Compare model, provider and context size (`ctx`) in the list. Select a row to see price status. `(catalog)` before a number marks a catalog reference when the connection's own window is unknown. This number is for comparison only. It cannot set the connection’s capacity, determine the price or make the model eligible for a task. Check **Model details** before planning a large request. `Context unknown` means there is no number to show.

## Understand missing models

- **Absent from the picker** — Check hidden items and **Needs attention** in `/providers`. Refresh the connected account. A listing may still lack evidence of tool support for built-in chat.
- **Unavailable for this task** — Compare the required capabilities with this exact route. A model that accepts text can still be unsuitable for tool calls.
- **Cost unverified** — The provider can charge. Review [costs and limits](costs.md) before continuing.
- **Credit billing unverified** — The provider charges in credits. Chat requires a verified rate, credit limit and usage reporting.

## Refresh deliberately

On Home open the connected account in `/providers`. Where supported, **Refresh account models** contacts the provider to list the models for that account.

For setup information, open `/settings catalog` and select **Signed catalog**. The bundled list works offline. To use **Check for updates**, review the server and network disclosure, press Enter and confirm with Ctrl+Y. Inspect **Review changes** before accepting any changed destinations. Updating the catalog does not grant account access or establish prices.

See [model selection](../../../reference/cli/provider-and-model-management.md) and the [signed catalog](../../../reference/shared-core/signed-model-catalog.md).

## From the shell

Replace the uppercase names with exact IDs from your connection. Local inspection does not prove the endpoint works.

```bash
relavium models explain MODEL_ID --provider PROVIDER_ID
relavium catalog status --json
relavium catalog verify
```

Use `relavium models refresh` for account listings. Use `relavium catalog update` for signed updates and `relavium catalog diff` to inspect differences. To clear the project default, run `relavium models default inherit --scope project` in that project.

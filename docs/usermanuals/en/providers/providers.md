# Connect a provider

A provider receives model requests. Use an account you control or [connect a local server](local-models.md). Your provider can charge for calls. A keyless workflow needs neither option.

If setup finds a key, choose **Review source** to check where it comes from before connecting. Choose **Not now** to leave it unused and [try a local example](../getting-started/first-run.md).

## Add a hosted account

1. Open `relavium`, then `/providers` from Home. Choose **Add from catalog** and search for the provider you use. For a first chat, prefer a supported connection with a chat model.
2. Check the destination, route, credential source and billing information. Confirm that the origin and account match the service you intended. Cancel if a custom address is unfamiliar.
3. Enter the API key in the masked field when requested. Built-in setup can finish with **Close** while access is still unchecked.
4. Reopen the connection under **Connected**. Use **Refresh account models** when supported. This contacts the provider to list available models. **Test a model** sends a separate request that may cost money.
5. Use `/models` to [pick a model](models.md). Check the status line and send a short [test message](../chat/chat.md).

## Change or remove access

In `/providers` reopen the account to replace its key or disable the provider. Review affected models first. Revoke it at the provider if it was exposed. Check for environment credentials too.

A custom connection needs separate destination review. An imported draft can stay inactive until binding and credential requirements are met. See [provider management](../../../reference/cli/provider-and-model-management.md).

## From the shell

For a fresh built-in Anthropic connection, if your secret manager already supplied `ANTHROPIC_API_KEY` in this shell, pipe it to standard input. Turn off shell tracing first. The variable here is read by your shell.

```bash
relavium provider add anthropic
printf '%s\n' "$ANTHROPIC_API_KEY" | relavium provider set-key anthropic
```

Check the local registration and previous checks without requesting a paid test.

```bash
relavium provider list
relavium provider checks
relavium models
```

The OS keychain stores the key. If the keychain is unavailable, repair or unlock it. Keep the key out of prompts, configuration files and command arguments.

Before importing a custom provider, replace `FILE` with its path and run `relavium provider validate FILE`. To remove the local key for the built-in Anthropic connection use `relavium provider remove-key anthropic`.

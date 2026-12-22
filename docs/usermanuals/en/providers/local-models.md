# Use a local model

Start a compatible local runtime such as Ollama, LM Studio or llama.cpp. Download or load a chat model there first. Enable its compatible API on a loopback address. The local setup wizard expects a keyless server.

## Connect to the running server

1. In Home open `/providers` and choose **Connect a local server**. Select the runtime. Use its suggested address only if it matches your server settings. For a different port or API path, enter the actual loopback API address.
2. Confirm **List installed models**. A responding port alone does not identify the service. Listing sends no key or chat prompt. If discovery fails, confirm the runtime is running and enter the exact model ID manually if needed.
3. Select a model that really runs on this computer. Check for cloud-backed entries in the same list. Supply the configured context and output limits if missing. Verify streaming and tool support before claiming them.
4. Review and save the destination. In `/models` select the model for new chats. If setup was interrupted, reopen **Needs attention**.

## Check what runs locally

Ask for a one-sentence summary of a public sentence. Check the model shown on the status line and your runtime's request log. If text works but tools fail, check support on that particular model and route.

[Optional model titles](../chat/sessions.md) require a separate eligible connection review. A local address alone cannot establish that a request is free.

The model location is only one part of data flow. Web tools, network MCP, a remote reviewer and other agents can use other services. Review [permissions](../chat/permissions.md) before opening private content.

See the [local server wizard](../../../reference/cli/provider-and-model-management.md).

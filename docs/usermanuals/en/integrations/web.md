# Research the web

Use the built-in agent in an interactive chat with a tool-capable model. The standard development build supports search and public page reads. Production qualification is still open. Starting with `--config` disables these built-in features.

## Read a page or search

Open `/permissions` and press `w` for **Web access**. Inspect **Read pages** and **Search the web** for this project. Each has its own switch. Existing restrictions can still apply. Choose only what you need.

> Read https://relavium.ai/ and tell me which examples are simulated. Separate what the page actually says from your interpretation.

Read the request card before approving. The destination receives the page path and query. The reader uses public HTTPS, follows no redirects and can return only an excerpt. If you have no URL, ask for a search first. A search hit alone is insufficient evidence that a page was read. Check the actual call in `/details`.

## Choose a search account

The default search route uses account-free Exa MCP. The search service receives the query. To use your own Exa account open `/permissions`, then `w`, then `s`. Choose **With my search key** and **Save key**. Use the masked field. **Use in this project** needs separate confirmation. Testing and searching can consume credits.

## Limit requests

Ask, Plan and Accept Edits show individual request cards for eligible built-in research. With version 6 risk acceptance, Auto can make routine requests without a prompt. Flagged requests may still ask. Avoid private text, tokens and internal URLs.

Use `/settings limits` for separate per-turn search and page counts. Off means no count cap. Reopen the chat or use **Refresh tools** in `/permissions` when offered. A sent request counts even if it fails. To stop access, switch it off in Web access.

See [interactive Web access](../../../reference/cli/chat-session.md) and [MCP tools](mcp.md).

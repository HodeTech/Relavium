# Research the web

Use the built-in agent in an interactive chat with a tool-capable model. The standard development build supports search and public page reads. Production qualification is still open. Starting with `--config` disables these built-in features.

## Read a page or search

Use `/settings web` or `/permissions` then `w`. Press `s` for search and `p` for page reads. Check the project, device allowance, account and actual availability. A selected service may still need attention.

> Read https://relavium.ai/ and tell me which examples are simulated. Separate what the page actually says from your interpretation.

Read the request card before approving. The destination receives the page path and query. The reader uses public HTTPS, follows no redirects and can return only an excerpt. If you have no URL, ask for a search first. A search hit alone is insufficient evidence that a page was read. Check the actual call in `/details`.

## Choose a search account

Search sends your query to one Exa route. There is no automatic switch after failure. The default uses Exa MCP without an account. For your own account choose **With my search key** → **Save key**. Review, press Enter then Ctrl+Y and use the masked field. Testing is optional and can cost credits. To enable it choose **Use in this project** and confirm separately. Choosing **Without an account** keeps the saved key.

## If Settings says “Permission store changed”

Relavium could not verify the file holding your earlier permissions. No search was sent. To make a fresh choice in the current project, open `/settings web`, press `s` and select **Without an account**. Read the entire review, press Enter, then Ctrl+Y. Choose **Turn off search** to block new searches instead.

This choice only restores account-free search. Saved keys, attached MCP tools and page reads remain unavailable while the file cannot be verified. Use **Refresh tools** if offered or open a new built-in chat, then ask again. Relavium does not resend your earlier message.

## Limit requests

Ask, Plan and Accept Edits show individual request cards for eligible built-in research. With version 6 risk acceptance, Auto can make routine requests without a prompt. Flagged requests may still ask. Avoid private text, tokens and internal URLs.

In `/settings limits` set separate per-turn search and page counts. Off removes that count limit. A sent request counts even if it fails. Turn off search and page reads separately in Web access. Sent calls may finish. To reload tools, reopen chat or use `/permissions` then `t` and Enter when available between turns. Refreshing can end session grants.

See [interactive Web access](../../../reference/cli/chat-session.md) and [MCP tools](mcp.md).

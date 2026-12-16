# Connect MCP tools

Model Context Protocol (MCP) servers expose tools to an agent. Registering a server, testing it and allowing selected tools in chat are separate decisions. Start with a read-only tool from a source you trust.

## Register a server

1. Open `/mcp` from Home or chat. The list shows saved state without starting a process or connecting. Choose **Add MCP server**.
2. For a local program choose stdio and review the executable, arguments and environment references. A test may start that program with your account's privileges.
3. For a remote server prefer Streamable HTTP over public HTTPS. Verify the full URL. If needed, use a named Bearer credential and the masked secret field. Keep credentials out of URLs. Supported local endpoints require separate approval.
4. Review the scope and configuration change. Save and select **Test connection** to inspect live discovery. Check the actual tool names and inputs.

## Attach and verify

Choose **Attach to built-in chat agent**. Select the project and exact tools you need. Confirm the destination and list. Start a fresh chat, ask for a small read and inspect `/details`. A successful connection test alone gives the agent no tool access.

Unattended network tools in Auto require a separate choice and can change remote data. In `/permissions` press `m` to review MCP access. Withdraw Auto access or detach the tools when finished. Disabling, removing a registration and deleting a credential have different effects. New tools or changed schemas can require another review.

## From the shell

The example URL is a placeholder for a dry run. Use your own registered `SERVER` and discovered `TOOL_ID` for the last two commands in an interactive terminal.

```bash
relavium mcp list
relavium mcp add docs-demo --transport http --url https://docs.example.com/mcp --dry-run
relavium mcp test SERVER
relavium mcp attach SERVER --scope project --tool TOOL_ID
```

Built-in network attachments need the standard development build without `--config`. See [MCP management](../../../reference/cli/mcp-management.md) for transport restrictions and [automation](../reference/automation.md) for unattended use.

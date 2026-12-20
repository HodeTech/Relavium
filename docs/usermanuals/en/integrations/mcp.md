# Connect MCP tools

Model Context Protocol (MCP) servers expose tools to an agent. Registering a server, testing it and allowing selected tools in chat are separate decisions. Start with a read-only tool from a source you trust.

## Register a server

1. Open `/mcp` from Home or chat. The list shows saved state without starting a process or connecting. Choose **Add MCP server**.
2. For a local program choose stdio and review the executable, arguments and environment references. A test may start that program with your account's privileges.
3. For a remote server prefer Streamable HTTP over public HTTPS. Verify the full URL. If needed, use a named Bearer credential and the masked secret field. Keep credentials out of URLs. Supported local endpoints require separate approval.
4. Check scope and save. Use **Review connection test** when offered or choose **Test connection** on the server. Read the launch details. A local program approval with Ctrl+Y can persist on this device across projects. Ctrl+N refuses. Esc cancels this start.

## Attach and verify

Open **Tools** or **View tools** after testing. Browsing saved results works offline. Check the date, especially after a failed test. A partial result can omit tools. If an older check may still appear elsewhere, run **Test connection** again before relying on the list. Open a tool with Enter to compare its scope, saved attachment and actual permission. If it says **Needs review**, inspect the current description and inputs. Choose **Attach tools to built-in chat**, check the project and select every tool to keep. Review the attachment. Start a fresh chat and inspect a small read in `/details`.

Auto use of network tools needs separate approval and can change remote data. Open `/permissions`, press `m` and choose **Manage in /mcp**. **Stop Auto use** leaves the attachment. **Detach tools** blocks future use through that attachment. Disabling, removing the registration and deleting a credential are separate. To withdraw a local launch approval, use **This device** → **Local program approvals**, open the entry and choose **Forget approval on this device**. Check the exact program and confirm. This affects future matching starts across projects.

## From the shell

The example URL is a placeholder for a dry run. Use your own registered `SERVER` and discovered `TOOL_ID` for the last two commands in an interactive terminal.

```bash
relavium mcp list
relavium mcp add docs-demo --transport http --url https://docs.example.com/mcp --dry-run
relavium mcp test SERVER
relavium mcp attach SERVER --scope project --tool TOOL_ID
```

Built-in network attachments need the standard development build without `--config`. See [MCP management](../../../reference/cli/mcp-management.md) for transport restrictions and [automation](../reference/automation.md) for unattended use.

import type { McpRegistrationRestrictedError } from '../config/write.js';

/** Keep the committed outcome and recovery action visible at the popup floor. */
export function mcpRestrictionNotice(error: McpRegistrationRestrictedError) {
  return error.autoWithdrawn
    ? 'Save failed. Auto off. Tools ' + error.attachmentDisposition + '. See /mcp.'
    : 'Save failed. MCP access ' + error.attachmentDisposition + '. Review /mcp.';
}

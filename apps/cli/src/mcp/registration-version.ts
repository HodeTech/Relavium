import { randomUUID } from 'node:crypto';

import { canonicalJson, type McpServerRegistration } from '@relavium/shared';

import { publishMcpAttachmentAnchor, readMcpAttachmentAnchor } from './attachment-anchor.js';
import { mcpDigest } from './authority-store.js';

const subjectFor = (name: string) => mcpDigest(['mcp-operator-registration-v1', name]);

/** A typed local edit changes only the reviewed registration, even across config reserialization. */
export function operatorMcpRegistrationVersion(
  home: string,
  registration: McpServerRegistration,
  readMarker = (subject: string) => readMcpAttachmentAnchor(home, subject),
): string {
  return mcpDigest([
    canonicalJson(registration),
    readMarker(subjectFor(registration.name)) ?? null,
  ]);
}

/** A removed name retains its marker so re-adding identical fields cannot revive authority. */
export function advanceOperatorMcpRegistration(
  home: string,
  name: string,
  verify: () => void,
): void {
  const subject = subjectFor(name);
  publishMcpAttachmentAnchor(home, subject, mcpDigest([subject, randomUUID()]), verify);
}

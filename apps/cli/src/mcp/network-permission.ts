import { autoSubject } from './attachment-records.js';
import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { inspectMcpAttachment } from './attachment-authority.js';
import {
  currentMcpAttachmentTarget,
  GUIDED_SEARCH_TOOL,
  mcpAttachmentSubject,
  type McpAttachmentScope,
  type NetworkAttachmentTarget,
} from './attachment-target.js';
import {
  permissionConflict,
  permissionDigest,
  readPermission,
  replacePermission,
} from './anchored-permission.js';
import type { McpRegistrationContext } from './registrations.js';
import { mcpToolRetirements } from './tool-retirement.js';

/** Network attachments can follow a chat across provider changes and
 * fallback routes. Keep the complete ASCII name inside the common tool
 * limit, including its server namespace. Truncation would alias tools. */
export function compatibleNetworkId(id: string): boolean {
  return id.length <= 64;
}

export function networkAttachment(target: NetworkAttachmentTarget) {
  if (!currentMcpAttachmentTarget(target)) return undefined;
  const { context, name, scope, subject, registrationRevision, proof } = target;
  const row = inspectMcpAttachment(context, name, scope);
  if (
    !row ||
    row.state !== 'approved' ||
    !row.current ||
    row.subject !== subject ||
    row.payload.networkPurpose !== target.network.purpose ||
    row.payload.proof !== proof ||
    row.payload.registrationRevision !== registrationRevision
  )
    return undefined;
  if (
    target.network.purpose === 'guided-search' &&
    (row.payload.tools.length !== 1 ||
      row.payload.tools[0]?.name !== GUIDED_SEARCH_TOOL ||
      row.payload.tools[0].schema !== target.network.guidedSchema)
  )
    return undefined;
  return row;
}

/** A tombstone or broken project proof is still a project choice.
 * Operator management remains available even while shadowed. */
export function effectiveNetworkAttachment(target: NetworkAttachmentTarget) {
  if (
    target.scope === 'operator' &&
    inspectMcpAttachment(target.context, target.name, 'project', target.network.projectIdentity) !==
      undefined
  )
    return undefined;
  return networkAttachment(target);
}

export function networkAutoPermission(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
) {
  const subject = mcpAttachmentSubject(context, name, scope);
  if (!subject) return permissionConflict();
  return networkAutoForSubject(resolveHomeDir(context), subject);
}

export function networkAutoForSubject(home: string, subject: string) {
  return readPermission(home, autoSubject(permissionDigest.parse(subject)));
}

/** The operator is reviewing the subset for one attachment and one model plan.
 * Merely selecting Auto in the conversation does not invoke this operation. */
export function prepareNetworkAuto(
  target: NetworkAttachmentTarget,
  revision: string,
  recipientPlan: { readonly proof: string; readonly current: () => boolean },
  tty: { readonly isTTY?: boolean },
) {
  const { context, subject } = target;
  const home = resolveHomeDir(context);
  const key = autoSubject(subject);
  const original = readPermission(home, key);
  const recipients = permissionDigest.parse(recipientPlan.proof);
  const tools = () => {
    const row = networkAttachment(target);
    if (tty.isTTY !== true || !recipientPlan.current() || !row || row.token !== revision)
      return permissionConflict();
    const retired = new Set(mcpToolRetirements(context, row).read());
    return row.payload.tools.filter(
      (tool) => compatibleNetworkId(tool.id) && !retired.has(tool.id),
    );
  };
  const offered = Object.freeze(tools().map((tool) => tool.id));
  return Object.freeze({
    offered,
    review(ids: readonly string[]) {
      if (
        !ids.length ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !offered.includes(id))
      )
        return permissionConflict();
      const selected = Object.freeze([...ids]);
      return Object.freeze({
        selected,
        publish(assertCurrent: () => void) {
          return withMcpOperatorClaim(home, (verify) => {
            assertCurrent();
            const fresh = tools();
            if (selected.some((id) => !fresh.some((tool) => tool.id === id)))
              return permissionConflict();
            return replacePermission(
              home,
              key,
              original.version,
              { attachment: revision, recipients, ids: [...selected] },
              verify,
            );
          });
        },
      });
    },
  });
}

/** Restrictive action. Neither a working server nor a usable key is required. */
export function withdrawNetworkAuto(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
  expected: string,
  assertCurrent: () => void,
): string {
  const home = resolveHomeDir(context);
  const subject = mcpAttachmentSubject(context, name, scope);
  if (!subject) return permissionConflict();
  return withMcpOperatorClaim(home, (verify) => {
    assertCurrent();
    if (mcpAttachmentSubject(context, name, scope) !== subject) return permissionConflict();
    return replacePermission(home, autoSubject(subject), expected, null, verify);
  });
}

/** Do not retain the database handle across network work. The revision checks
 * can narrow the caller's live discovery map but cannot supply a tool on their own. */
export function permittedNetworkTools(
  target: NetworkAttachmentTarget,
  attachment: string,
  auto?: { readonly version: string; readonly recipients: string },
): readonly string[] {
  const row = effectiveNetworkAttachment(target);
  if (!row || row.token !== attachment) return [];
  let subset: Set<string> | undefined;
  if (auto) {
    const permission = networkAutoPermission(target.context, target.name, target.scope);
    if (
      permission.version !== auto.version ||
      permission.value?.attachment !== attachment ||
      permission.value.recipients !== auto.recipients
    )
      return [];
    subset = new Set(permission.value.ids);
  }
  const retired = new Set(mcpToolRetirements(target.context, row).read());
  return row.payload.tools
    .map((tool) => tool.id)
    .filter((id) => compatibleNetworkId(id) && !retired.has(id) && (!subset || subset.has(id)));
}

import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  ProviderBindingPolicyV1Schema,
  type ProviderRouteApprovalAuthority,
} from '@relavium/shared/provider-definition';
import { parse } from 'smol-toml';

import { isAtOrBelowPolicyRoot, resolveWorkRoot } from '../config/work-root.js';
import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import {
  assertStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';

type PolicyAuthority = Extract<ProviderRouteApprovalAuthority, { kind: 'policy' }>;
export type BindingPolicyResult =
  | { readonly kind: 'accepted'; readonly authority: PolicyAuthority }
  | {
      readonly kind:
        | 'binding_policy_invalid'
        | 'binding_policy_mismatch'
        | 'binding_policy_expired'
        | 'binding_policy_unsupported';
    };

export interface ExpectedPolicyBinding {
  readonly provider: string;
  readonly route: string;
  readonly routeKey: string;
  readonly definitionSha256: string;
}

function ownerPolicyBytes(home: string, cwd: string, filename: string): Uint8Array | undefined {
  const physicalHome = realpathSync.native(home);
  const requested = resolve(cwd, filename);
  if (extname(requested).toLowerCase() !== '.toml') return undefined;
  const lexicalHome = resolve(home);
  const homeBase = isAtOrBelowPolicyRoot(lexicalHome, requested) ? lexicalHome : physicalHome;
  if (!isAtOrBelowPolicyRoot(homeBase, requested)) return undefined;
  const relativePath = relative(homeBase, requested);
  if (isAbsolute(relativePath) || relativePath.split(sep)[0] === '..') return undefined;
  const pathname = join(physicalHome, relativePath);
  const working = resolveWorkRoot(cwd, home);
  const policyWork = resolveWorkRoot(dirname(pathname), home);
  if (
    (working.via !== 'none' && isAtOrBelowPolicyRoot(working.root, pathname)) ||
    policyWork.via === 'git' ||
    policyWork.via === 'relavium'
  )
    return undefined;

  const parents = [physicalHome];
  for (const part of relative(physicalHome, dirname(pathname)).split(sep).filter(Boolean)) {
    parents.push(join(parents.at(-1) ?? physicalHome, part));
  }
  if (parents.length > 32) return undefined;
  const opened = parents.map(
    (path): InstructionStateDirectory => ({
      path,
      stat: lstatSync(path, { bigint: true }),
      allowReadable: true,
    }),
  );
  const metadata = checkedPermissionStateSync();
  const verify = (parent: InstructionStateDirectory): void => {
    if (metadata === undefined) assertStateDirectory(parent);
    else syncStateDirectory(parent, (fd, path) => metadata(fd, path, false));
  };
  for (const parent of opened) verify(parent);
  const folder = opened.at(-1);
  if (folder === undefined) return undefined;
  const data = withStateFile(folder, basename(pathname), 'read', (file) => {
    metadata?.(file.fd, file.path, false);
    const data = readStateFile(file, 64 * 1024).bytes;
    metadata?.(file.fd, file.path, false);
    return data;
  });
  for (const parent of opened) verify(parent);
  return data;
}

/** Read one explicitly selected owner-only TOML file without resolving a credential. */
export function inspectProviderBindingPolicy(
  home: string,
  cwd: string,
  filename: string,
  expected: ExpectedPolicyBinding,
  now: number,
): BindingPolicyResult {
  if (process.platform === 'win32') return { kind: 'binding_policy_unsupported' };
  let bytes: Uint8Array | undefined;
  let data: unknown;
  try {
    bytes = ownerPolicyBytes(home, cwd, filename);
    if (bytes === undefined) return { kind: 'binding_policy_invalid' };
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    data = parse(text, { maxDepth: 8 });
  } catch {
    return { kind: 'binding_policy_invalid' };
  }
  const parsed = ProviderBindingPolicyV1Schema.safeParse(data);
  if (!parsed.success) return { kind: 'binding_policy_invalid' };
  const binding = parsed.data.bindings.find(
    ({ provider, route }) => provider === expected.provider && route === expected.route,
  );
  if (
    binding === undefined ||
    binding.route_key !== expected.routeKey ||
    binding.definition_sha256 !== expected.definitionSha256 ||
    !binding.allow_operations.includes('bind')
  )
    return { kind: 'binding_policy_mismatch' };
  const expiresAt = Date.parse(binding.expires_at);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now)
    return { kind: 'binding_policy_expired' };
  return {
    kind: 'accepted',
    authority: {
      kind: 'policy',
      credentialSource: binding.credential_source,
      policySha256: createHash('sha256').update(bytes).digest('hex'),
      expiresAt,
      operations: binding.allow_operations,
      ...(binding.credit_cap === undefined ? {} : { creditCap: binding.credit_cap }),
      ...(binding.non_metered_billing === undefined
        ? {}
        : { nonMeteredBilling: binding.non_metered_billing }),
      ...(binding.unpriced_grant === undefined ? {} : { unpricedGrant: binding.unpriced_grant }),
      ...(binding.intranet_addresses === undefined
        ? {}
        : { intranetAddresses: binding.intranet_addresses }),
    },
  };
}

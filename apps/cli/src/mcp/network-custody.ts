import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  McpAuthorityDatabaseError,
  SafeEgressError,
  type HopRequest,
  type McpAuthorityDatabase,
} from '@relavium/db';
import {
  canonicalJson,
  GlobalConfigSchema,
  ProjectConfigSchema,
  permitsMcpNetworkBearer,
} from '@relavium/shared';
import { z } from 'zod';

import {
  loadRepositoryConfig,
  parseConfigRevision,
  readConfigRevision,
  resolveHomeDir,
} from '../config/load.js';
import { projectModelKey } from '../config/project-model-default.js';
import { globalConfigPath, withMcpOperatorClaim } from '../config/write.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import {
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';

const accountId = z.string().uuid();
const destinationSchema = z
  .object({
    fingerprint: z.string().length(64),
    endpoint: z.string().url(),
    secretName: z.string().min(1).max(64),
    continuationPath: z.string().min(1).max(1024).optional(),
  })
  .strict();
const credentialSchema = z
  .object({
    destinationRevision: z.number().int().positive(),
    fingerprint: z.string().length(64),
    currentId: accountId,
  })
  .strict();

const cleanupSchema = z.object({ ids: z.array(accountId).max(16) }).strict();

type Destination = z.infer<typeof destinationSchema>;

export interface McpNetworkTarget extends Destination {
  readonly subject: string;
  readonly name: string;
  readonly source: 'operator' | 'workspace' | 'project';
  readonly transport: 'http' | 'sse';
  readonly configFile?: string;
}

export interface McpNetworkCredentialState {
  readonly destinationApproved: boolean;
  readonly revision: number;
  readonly ready: boolean;
  readonly cleanupPending: boolean;
  readonly continuationPath?: string;
}

type KeychainFactory = (service: string) => KeychainStore;

export class McpNetworkCustodyError extends Error {
  constructor(
    readonly reason:
      | 'binding_required'
      | 'binding_changed'
      | 'binding_ambiguous'
      | 'credential_unavailable'
      | 'credential_invalid',
  ) {
    super('MCP network credential requires review.');
    this.name = 'McpNetworkCustodyError';
  }
}

function custodyKeychain(identity: string, factory: KeychainFactory): KeychainStore {
  return factory('relavium.mcp.network.' + identity);
}

function account(id: string): string {
  return 'mcp-secret:network:' + id;
}

/** Authority inside the native service cannot be rolled back by restoring a SQLite file. */
function activeAccount(target: McpNetworkTarget): string {
  return 'mcp-control:network:' + target.subject;
}

const WITHDRAWN = 'withdrawn';

function publishActiveAccount(keys: KeychainStore, target: McpNetworkTarget, id: string): void {
  const control = activeAccount(target);
  keys.set(control, id);
  if (keys.get(control) !== id) throw new McpNetworkCustodyError('credential_unavailable');
}

function validBearer(value: string | null): value is string {
  return value !== null && value.length <= 8192 && /^[A-Za-z0-9._~+/-]+=*$/u.test(value);
}

function destinationSubject(target: McpNetworkTarget) {
  return { kind: 'destination' as const, subject: target.subject, schema: destinationSchema };
}

function credentialSubject(target: McpNetworkTarget) {
  return { kind: 'credential' as const, subject: target.subject, schema: credentialSchema };
}

function cleanupSubject(target: McpNetworkTarget) {
  return {
    kind: 'credential' as const,
    subject: mcpDigest([target.subject, 'cleanup']),
    schema: cleanupSchema,
  };
}

function bindingSubject(source: string, project: string | undefined, name: string) {
  return mcpDigest(['mcp-bearer-v1', source, project ?? null, name]);
}

export function mcpCredentialRevision(subject: string, revision: number): string {
  return mcpDigest(['mcp-credential-revision-v1', subject, revision]);
}

export function approvedMcpSsePath(value: string, endpoint: string): string | undefined {
  if (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@/-]{0,1023}$/u.test(value) || value.startsWith('//'))
    return undefined;
  const url = new URL(value, endpoint);
  return url.pathname === value ? value : undefined;
}

export function readMcpNetworkTarget(
  context: McpRegistrationContext,
  name: string,
  selection?: LocalMcpRegistration,
): McpNetworkTarget | undefined {
  if (context.configPath !== undefined) return undefined;
  const home = resolveHomeDir(context);
  const found =
    selection ??
    readMcpRegistrations(context).find(({ registration }) => registration.name === name);
  if (found === undefined || found.source === 'operator-alternate') return undefined;
  const { registration, source } = found;
  if (
    registration.auth === undefined ||
    (registration.transport !== 'http' && registration.transport !== 'sse') ||
    registration.disabled === true ||
    registration.url === undefined ||
    !permitsMcpNetworkBearer(
      registration.transport,
      registration.url,
      registration.allow_local_endpoint,
    )
  )
    return undefined;
  const projectIdentity = source === 'operator' ? undefined : projectModelKey(context.cwd, home);
  const project = source === 'operator' ? undefined : loadRepositoryConfig(context.cwd, home);
  if (
    source !== 'operator' &&
    (projectIdentity === undefined || project?.projectConfigDir === undefined)
  )
    return undefined;
  const file =
    source === 'operator'
      ? globalConfigPath(home)
      : join(
          project?.projectConfigDir ?? home,
          source === 'workspace' ? 'workspace.toml' : 'project.toml',
        );
  const config = readConfigRevision(file, false, true);
  if (config === undefined) return undefined;
  const parsed =
    source === 'operator'
      ? parseConfigRevision(file, GlobalConfigSchema, config)
      : parseConfigRevision(file, ProjectConfigSchema, config, { projectLayer: true, home });
  const exact = parsed.mcp_servers?.find((row) => row.name === name);
  if (exact === undefined || canonicalJson(exact) !== canonicalJson(registration)) return undefined;
  const endpoint = new URL(registration.url).href;
  // The approval must be able to display the complete authenticated destination.
  if (/[?#]/u.test(endpoint)) return undefined;
  const subject = bindingSubject(source, projectIdentity, name);
  const { dev, ino } = config.stat;
  const fingerprint = mcpDigest([
    subject,
    file,
    String(dev),
    String(ino),
    String(config.stat.ctimeNs),
    mcpDigest([config.bytes.toString('base64')]),
    canonicalJson(registration),
    endpoint,
  ]);
  return {
    subject,
    name,
    source,
    transport: registration.transport,
    configFile: file,
    fingerprint,
    endpoint,
    secretName: registration.auth.secret,
  };
}

/** A removed or disabled registration can still have explicitly withdrawable custody. */
export function readMcpWithdrawalTarget(
  context: McpRegistrationContext,
  name: string,
  secretName: string,
  scope?: McpNetworkTarget['source'],
): McpNetworkTarget | undefined {
  if (context.configPath !== undefined) return undefined;
  const home = resolveHomeDir(context);
  const project = projectModelKey(context.cwd, home);
  return withLocalMcpAuthority(home, false, (store) => {
    const scopes: readonly McpNetworkTarget['source'][] =
      project === undefined ? ['operator'] : ['operator', 'workspace', 'project'];
    const choices = scopes.flatMap((source) => {
      if (scope !== undefined && source !== scope) return [];
      const subject = bindingSubject(source, source === 'operator' ? undefined : project, name);
      const destination = store.read({ kind: 'destination', subject, schema: destinationSchema });
      if (destination?.payload.secretName !== secretName) return [];
      const target = {
        ...destination.payload,
        subject,
        source,
        name,
        transport:
          destination.payload.continuationPath === undefined ? ('http' as const) : ('sse' as const),
      };
      const credential = store.read(credentialSubject(target));
      const pending = (store.read(cleanupSubject(target))?.payload.ids.length ?? 0) > 0;
      return credential?.state === 'approved' || pending ? [target] : [];
    });
    if (choices.length > 1) throw new McpNetworkCustodyError('binding_ambiguous');
    return choices.length === 1 ? choices[0] : undefined;
  });
}

function assertTarget(context: McpRegistrationContext, target: McpNetworkTarget): void {
  const current = readMcpNetworkTarget(context, target.name);
  if (current?.fingerprint !== target.fingerprint || current.subject !== target.subject)
    throw new McpNetworkCustodyError('binding_changed');
}

export function inspectMcpNetworkCredential(
  home: string,
  target: McpNetworkTarget,
): McpNetworkCredentialState {
  return (
    withLocalMcpAuthority(home, false, (store) => {
      const destination = store.read(destinationSubject(target));
      const credential = store.read(credentialSubject(target));
      const destinationApproved =
        destination?.state === 'approved' && destination.payload.fingerprint === target.fingerprint;
      return {
        destinationApproved,
        revision: credential?.revision ?? 0,
        cleanupPending: (store.read(cleanupSubject(target))?.payload.ids.length ?? 0) > 0,
        ...(destinationApproved && destination.payload.continuationPath !== undefined
          ? { continuationPath: destination.payload.continuationPath }
          : {}),
        ready:
          destinationApproved &&
          credential?.state === 'approved' &&
          credential.payload.fingerprint === target.fingerprint &&
          credential.payload.destinationRevision === destination?.revision,
      };
    }) ?? { destinationApproved: false, revision: 0, ready: false, cleanupPending: false }
  );
}

/** An explicit local review approves a destination. An imported reference cannot call this by itself. */
export function approveMcpNetworkDestination(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  continuationPath?: string,
): void {
  if (
    continuationPath !== undefined &&
    (target.transport !== 'sse' ||
      approvedMcpSsePath(continuationPath, target.endpoint) !== continuationPath)
  )
    throw new McpNetworkCustodyError('binding_required');
  const home = resolveHomeDir(context);
  withMcpOperatorClaim(
    home,
    (verify) =>
      withLocalMcpAuthority(home, true, (store) => {
        const subject = destinationSubject(target);
        const previous = store.read(subject);
        verify();
        assertTarget(context, target);
        if (
          previous?.state === 'approved' &&
          previous.payload.fingerprint === target.fingerprint &&
          previous.payload.continuationPath === continuationPath
        )
          return;
        store.append(subject, previous?.revision ?? 0, {
          state: 'approved',
          payload: {
            fingerprint: target.fingerprint,
            endpoint: target.endpoint,
            secretName: target.secretName,
            ...(continuationPath === undefined ? {} : { continuationPath }),
          },
          recordedAt: Date.now(),
        });
      }),
    true,
  );
}

/** Retry only accounts recorded as owned by this binding, and never delete the active account. */
function collectRetired(
  store: McpAuthorityDatabase,
  target: McpNetworkTarget,
  keys: KeychainStore,
  verify: () => void,
): readonly string[] {
  const subject = cleanupSubject(target);
  const intent = store.read(subject);
  if (intent === undefined || intent.payload.ids.length === 0) return [];
  const credential = store.read(credentialSubject(target));
  const active = credential?.state === 'approved' ? credential.payload.currentId : undefined;
  const pending: string[] = [];
  for (const id of intent.payload.ids) {
    if (id === active) continue;
    verify();
    // Recheck the physical store before releasing custody over each retired account.
    store.read(subject);
    try {
      keys.delete(account(id));
    } catch {
      pending.push(id);
    }
  }
  store.append(subject, intent.revision, {
    state: pending.length === 0 ? 'withdrawn' : 'pending',
    payload: { ids: pending },
    recordedAt: Date.now(),
  });
  return pending;
}

export function provisionMcpNetworkCredential(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  value: string,
  expected: number,
  assertAdmitting: () => void,
  factory: KeychainFactory = createOsKeychainStore,
  continuationPath?: string,
): { readonly revision: number; readonly cleanupPending: boolean } {
  if (!validBearer(value)) throw new McpNetworkCustodyError('credential_invalid');
  const home = resolveHomeDir(context);
  const operation = withMcpOperatorClaim(home, (verify) =>
    withLocalMcpAuthority(
      home,
      true,
      (store, identity) => {
        const admit = () => {
          assertAdmitting();
          verify();
          assertTarget(context, target);
        };
        admit();
        const destination = store.read(destinationSubject(target));
        if (
          destination?.state !== 'approved' ||
          destination.payload.fingerprint !== target.fingerprint ||
          destination.payload.continuationPath !== continuationPath
        )
          throw new McpNetworkCustodyError('binding_required');
        const subject = credentialSubject(target);
        const previous = store.read(subject);
        if ((previous?.revision ?? 0) !== expected) throw new McpAuthorityDatabaseError('conflict');
        const keys = custodyKeychain(identity, factory);
        const pending = collectRetired(store, target, keys, admit);
        const currentId = randomUUID();
        const ids = [
          ...new Set([
            ...pending,
            ...(previous?.state === 'approved' ? [previous.payload.currentId] : []),
            currentId,
          ]),
        ];
        if (ids.length > 16 || keys.get(account(currentId)) !== null)
          throw new McpNetworkCustodyError('credential_unavailable');
        const intent = cleanupSubject(target);
        store.append(intent, store.read(intent)?.revision ?? 0, {
          state: 'pending',
          payload: { ids },
          recordedAt: Date.now(),
        });
        admit();
        keys.set(account(currentId), value);
        if (keys.get(account(currentId)) !== value)
          throw new McpNetworkCustodyError('credential_unavailable');
        admit();
        // A fault between the native marker and DB commit leaves the binding inactive. A restored
        // DB can never select a credential other than the one in the current native marker.
        publishActiveAccount(keys, target, currentId);
        const revision = store.append(subject, previous?.revision ?? 0, {
          state: 'approved',
          payload: {
            currentId,
            fingerprint: target.fingerprint,
            destinationRevision: destination.revision,
          },
          recordedAt: Date.now(),
        });
        // A best-effort retirement cannot replace the committed outcome.
        try {
          const cleanupPending = collectRetired(store, target, keys, verify).length > 0;
          return { revision, cleanupPending };
        } catch {
          return { revision, cleanupPending: true };
        }
      },
      true,
    ),
  );
  if (operation === undefined) throw new McpAuthorityDatabaseError('unavailable');
  return operation;
}

export function withdrawMcpNetworkCredential(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  expected: number,
  assertAdmitting: () => void,
  factory: KeychainFactory = createOsKeychainStore,
): { readonly revision: number; readonly cleanupPending: boolean } {
  const home = resolveHomeDir(context);
  const result = withMcpOperatorClaim(home, (verify) =>
    withLocalMcpAuthority(
      home,
      true,
      (store, identity) => {
        assertAdmitting();
        verify();
        const subject = credentialSubject(target);
        const destination = store.read(destinationSubject(target));
        if (
          destination?.payload.fingerprint !== target.fingerprint ||
          destination.payload.secretName !== target.secretName
        )
          throw new McpAuthorityDatabaseError('conflict');
        const credential = store.read(subject);
        if ((credential?.revision ?? 0) !== expected)
          throw new McpAuthorityDatabaseError('conflict');
        let revision = expected;
        const intent = cleanupSubject(target);
        const previous = store.read(intent);
        const keys = custodyKeychain(identity, factory);
        const ids = [
          ...new Set([
            ...(previous?.payload.ids ?? []),
            ...(credential === undefined ? [] : [credential.payload.currentId]),
          ]),
        ];
        if (credential?.state === 'approved' || (credential === undefined && ids.length > 0)) {
          store.append(intent, previous?.revision ?? 0, {
            state: 'pending',
            payload: { ids },
            recordedAt: Date.now(),
          });
          assertAdmitting();
          verify();
          publishActiveAccount(keys, target, WITHDRAWN);
          if (credential !== undefined) {
            revision = store.append(subject, expected, {
              state: 'withdrawn',
              payload: credential.payload,
              recordedAt: Date.now(),
            });
          }
        }
        try {
          const cleanupPending = collectRetired(store, target, keys, verify).length > 0;
          return { revision, cleanupPending };
        } catch {
          return { revision, cleanupPending: true };
        }
      },
      true,
    ),
  );
  if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
  return result;
}

export interface McpBearerHopAuthorization {
  start<T>(
    request: HopRequest,
    signal: AbortSignal,
    send: (request: HopRequest) => Promise<T>,
  ): Promise<T>;
}

/** Admit the exact native HTTPS hop before exposing any value to the transport. */
export function mcpNetworkAuthorization(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  credentialRevision: number,
  factory: KeychainFactory = createOsKeychainStore,
): McpBearerHopAuthorization {
  function refused() {
    return new SafeEgressError('insecure_url', 'MCP credential authority could not be verified.');
  }
  return {
    start(request, signal, send) {
      signal.throwIfAborted();
      const url = new URL(request.url);
      if (request.scheme !== 'https' || url.origin !== new URL(target.endpoint).origin)
        throw refused();
      const home = resolveHomeDir(context);
      try {
        const result = withMcpOperatorClaim(home, (verify) =>
          withLocalMcpAuthority(
            home,
            true,
            (store, identity) =>
              store.admit(() => {
                const destination = store.read(destinationSubject(target));
                const credential = store.read(credentialSubject(target));
                if (
                  destination?.state !== 'approved' ||
                  credential?.state !== 'approved' ||
                  credential.revision !== credentialRevision ||
                  destination.payload.fingerprint !== target.fingerprint ||
                  credential.payload.fingerprint !== target.fingerprint ||
                  credential.payload.destinationRevision !== destination.revision
                )
                  throw refused();
                const continuation = destination.payload.continuationPath;
                if (
                  url.href !== target.endpoint &&
                  (target.transport !== 'sse' ||
                    request.method !== 'POST' ||
                    continuation === undefined ||
                    approvedMcpSsePath(continuation, target.endpoint) !== url.pathname)
                )
                  throw refused();
                assertTarget(context, target);
                const keys = custodyKeychain(identity, factory);
                if (keys.get(activeAccount(target)) !== credential.payload.currentId)
                  throw refused();
                const value = keys.get(account(credential.payload.currentId));
                if (!validBearer(value)) throw refused();
                verify();
                assertTarget(context, target);
                signal.throwIfAborted();
                return send({
                  ...request,
                  headers: { ...request.headers, authorization: `Bearer ${value}` },
                });
              }),
            true,
          ),
        );
        if (result === undefined) throw refused();
        return result;
      } catch {
        throw refused();
      }
    },
  };
}

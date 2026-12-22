import { classified } from '../diagnostics/source.js';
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
  type McpServerRegistration,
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
import { publishMcpAttachmentAnchor, readMcpAttachmentAnchor } from './attachment-anchor.js';
import {
  mcpResponseCredentialCheck,
  type McpResponseCredentialCheck,
} from './protected-response.js';
import { bindingSubject, destinationSchema, credentialSchema } from './network-records.js';
import { operatorMcpRegistrationVersion } from './registration-version.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import { reviewableMcpBearerEndpoint } from './endpoint.js';
import {
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';

const accountId = z.string().uuid();
const cleanupSchema = z
  .object({
    decisionId: accountId.optional(),
    ids: z.array(accountId).max(16),
    intentDestination: destinationSchema.optional(),
  })
  .strict();

type Destination = z.infer<typeof destinationSchema>;

export interface McpNetworkTarget extends Omit<Destination, 'decisionId'> {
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
  readonly bindingVersion: string;
  readonly mutationVersion: string;
  readonly continuationPath?: string;
}

type KeychainFactory = (service: string) => KeychainStore;

export class McpNetworkCustodyError extends Error {
  readonly reason:
    | 'binding_required'
    | 'binding_changed'
    | 'binding_ambiguous'
    | 'credential_unavailable'
    | 'credential_invalid';

  constructor(reason: McpNetworkCustodyError['reason']) {
    super('MCP network credential requires review.');
    this.name = 'McpNetworkCustodyError';
    this.reason = reason;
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
  if (keys.get(control) !== id)
    throw classified('credential_failed', new McpNetworkCustodyError('credential_unavailable'));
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

function cleanupSubject(target: Pick<McpNetworkTarget, 'subject'>) {
  return {
    kind: 'credential' as const,
    subject: mcpDigest([target.subject, 'cleanup']),
    schema: cleanupSchema,
  };
}

export function approvedMcpSsePath(value: string, endpoint: string): string | undefined {
  if (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@/-]{0,1023}$/u.test(value) || value.startsWith('//'))
    return undefined;
  const url = new URL(value, endpoint);
  return url.pathname === value ? value : undefined;
}

function createNetworkTargetReader(context: McpRegistrationContext) {
  const home = resolveHomeDir(context);
  const files = new Map<
    string,
    {
      readonly stat: string;
      readonly rows: ReadonlyMap<string, McpServerRegistration>;
    }
  >();
  let project: { readonly id: string | undefined; readonly dir: string | undefined } | undefined;
  return (name: string, selection?: LocalMcpRegistration): McpNetworkTarget | undefined => {
    if (context.configPath !== undefined) return undefined;
    const found =
      selection ??
      readMcpRegistrations(context).find(({ registration }) => registration.name === name);
    if (found === undefined || found.source === 'operator-alternate') return undefined;
    const { registration, source } = found;
    if (
      registration.auth === undefined ||
      (registration.transport !== 'http' && registration.transport !== 'sse') ||
      registration.disabled === true
    )
      return undefined;
    const endpoint = reviewableMcpBearerEndpoint(
      registration.transport,
      registration.url,
      registration.allow_local_endpoint,
    );
    if (endpoint === undefined) return undefined;
    if (source !== 'operator' && project === undefined)
      project = {
        id: projectModelKey(context.cwd, home),
        dir: loadRepositoryConfig(context.cwd, home).projectConfigDir,
      };
    const projectIdentity = source === 'operator' ? undefined : project?.id;
    if (source !== 'operator' && (projectIdentity === undefined || project?.dir === undefined))
      return undefined;
    const file =
      source === 'operator'
        ? globalConfigPath(home)
        : join(project?.dir ?? home, source === 'workspace' ? 'workspace.toml' : 'project.toml');
    let snapshot = files.get(file);
    if (snapshot === undefined) {
      const config = readConfigRevision(file, false, true);
      if (config === undefined) return undefined;
      const parsed =
        source === 'operator'
          ? parseConfigRevision(file, GlobalConfigSchema, config)
          : parseConfigRevision(file, ProjectConfigSchema, config, { projectLayer: true, home });
      const { dev, ino, ctimeNs } = config.stat;
      snapshot = {
        stat: mcpDigest([
          String(dev),
          String(ino),
          String(ctimeNs),
          config.bytes.toString('base64'),
        ]),
        rows: new Map((parsed.mcp_servers ?? []).map((row) => [row.name, row])),
      };
      files.set(file, snapshot);
    }
    const exact = snapshot.rows.get(name);
    if (exact === undefined || canonicalJson(exact) !== canonicalJson(registration))
      return undefined;
    const subject = bindingSubject(source, projectIdentity, name);
    const fingerprint =
      source === 'operator'
        ? mcpDigest([subject, operatorMcpRegistrationVersion(home, exact), endpoint])
        : mcpDigest([subject, file, snapshot.stat, canonicalJson(registration), endpoint]);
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
  };
}

export function readMcpNetworkTarget(
  context: McpRegistrationContext,
  name: string,
  selection?: LocalMcpRegistration,
): McpNetworkTarget | undefined {
  return createNetworkTargetReader(context)(name, selection);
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
      if (scope !== undefined && scope !== source) return [];
      const target = withdrawalTarget(store, name, secretName, source, project);
      return target === undefined ? [] : [target];
    });
    if (choices.length > 1) throw new McpNetworkCustodyError('binding_ambiguous');
    return choices[0];
  });
}

function withdrawalTarget(
  store: McpAuthorityDatabase,
  name: string,
  secretName: string,
  source: McpNetworkTarget['source'],
  project: string | undefined,
): McpNetworkTarget | undefined {
  const subject = bindingSubject(source, source === 'operator' ? undefined : project, name);
  const destination = store.read({ kind: 'destination', subject, schema: destinationSchema });
  const pending = store.read(cleanupSubject({ subject }));
  const payload = destination?.payload ?? pending?.payload.intentDestination;
  if (payload?.secretName !== secretName) return undefined;
  const target: McpNetworkTarget = {
    ...payload,
    subject,
    source,
    name,
    transport: payload.continuationPath === undefined ? 'http' : 'sse',
  };
  const credential = store.read(credentialSubject(target));
  const cleanupPending = (pending?.payload.ids.length ?? 0) > 0;
  return credential?.state === 'approved' || cleanupPending ? target : undefined;
}

function assertTarget(context: McpRegistrationContext, target: McpNetworkTarget): void {
  const current = readMcpNetworkTarget(context, target.name);
  if (current?.fingerprint !== target.fingerprint || current.subject !== target.subject)
    throw new McpNetworkCustodyError('binding_changed');
}

function custodyAnchor(target: McpNetworkTarget): string {
  return mcpDigest(['mcp-network-custody-control-v1', target.subject]);
}

function advanceCustodyAnchor(
  home: string,
  target: McpNetworkTarget,
  decisionId: string,
  verify: () => void,
): void {
  const anchor = custodyAnchor(target);
  publishMcpAttachmentAnchor(home, anchor, mcpDigest([anchor, decisionId]), verify);
}

function readBinding(
  home: string,
  store: McpAuthorityDatabase | undefined,
  target: McpNetworkTarget,
) {
  const destination = store?.read(destinationSubject(target));
  const credential = store?.read(credentialSubject(target));
  const cleanup = store?.read(cleanupSubject(target));
  const anchorSubject = custodyAnchor(target);
  const anchor = readMcpAttachmentAnchor(home, anchorSubject);
  const active =
    credential !== undefined && anchor === mcpDigest([anchorSubject, credential.payload.currentId]);
  const bindingVersion = mcpDigest([
    'mcp-network-binding-v1',
    target.subject,
    destination ?? null,
    credential ?? null,
    anchor ?? null,
  ]);
  const mutationVersion = mcpDigest([
    'mcp-network-mutation-v1',
    target.fingerprint,
    bindingVersion,
    cleanup ?? null,
  ]);
  return { destination, credential, cleanup, bindingVersion, mutationVersion, active };
}

function bindingStatus(
  home: string,
  store: McpAuthorityDatabase | undefined,
  target: McpNetworkTarget,
): McpNetworkCredentialState {
  const { destination, credential, cleanup, bindingVersion, mutationVersion, active } = readBinding(
    home,
    store,
    target,
  );
  const destinationApproved =
    destination?.state === 'approved' && destination.payload.fingerprint === target.fingerprint;
  return {
    destinationApproved,
    revision: credential?.revision ?? 0,
    cleanupPending: (cleanup?.payload.ids.length ?? 0) > 0,
    bindingVersion,
    mutationVersion,
    ...(destinationApproved && destination.payload.continuationPath !== undefined
      ? { continuationPath: destination.payload.continuationPath }
      : {}),
    ready:
      active &&
      destinationApproved &&
      credential?.state === 'approved' &&
      credential.payload.fingerprint === target.fingerprint &&
      credential.payload.destinationRevision === destination?.revision,
  };
}

export function inspectMcpNetworkCredential(
  home: string,
  target: McpNetworkTarget,
): McpNetworkCredentialState {
  return (
    withLocalMcpAuthority(home, false, (store) => bindingStatus(home, store, target)) ??
    bindingStatus(home, undefined, target)
  );
}

export function readMcpNetworkManagement(
  context: McpRegistrationContext,
  rows: readonly LocalMcpRegistration[],
) {
  const home = resolveHomeDir(context);
  const read = createNetworkTargetReader(context);
  const authenticated = rows.filter(({ registration }) => registration.auth !== undefined);
  const decisions = new Map<
    LocalMcpRegistration,
    {
      phase: string;
      revision?: string;
      cleanupPending?: true;
      credential?: McpNetworkCredentialState;
    }
  >();
  if (authenticated.length === 0) return decisions;
  const project = projectModelKey(context.cwd, home);
  const projectEnabled = context.configPath === undefined;
  const inspect = (store?: McpAuthorityDatabase) => {
    for (const row of authenticated) {
      const { registration, source } = row;
      const secret = registration.auth?.secret;
      if (secret === undefined) continue;
      try {
        const target = read(registration.name, row);
        const prior =
          target ??
          (store === undefined || source === 'operator-alternate' || !projectEnabled
            ? undefined
            : withdrawalTarget(store, registration.name, secret, source, project));
        const binding = prior === undefined ? undefined : bindingStatus(home, store, prior);
        decisions.set(row, {
          ...(target && binding?.ready ? { credential: binding } : {}),
          phase:
            target === undefined || binding?.destinationApproved !== true
              ? 'binding_required'
              : binding.ready
                ? 'provisioned'
                : 'secret_required',
          ...(binding?.cleanupPending === true ? { cleanupPending: true as const } : {}),
          ...(binding === undefined || (binding.revision === 0 && !binding.cleanupPending)
            ? {}
            : { revision: binding.mutationVersion }),
        });
      } catch {
        decisions.set(row, { phase: 'custody_unavailable' });
      }
    }
    return true;
  };
  try {
    if (withLocalMcpAuthority(home, false, inspect) === undefined) inspect();
  } catch {
    for (const row of authenticated) decisions.set(row, { phase: 'custody_unavailable' });
  }
  return decisions;
}

function checkContinuation(target: McpNetworkTarget, continuationPath: string | undefined): void {
  if (
    continuationPath !== undefined &&
    (target.transport !== 'sse' ||
      approvedMcpSsePath(continuationPath, target.endpoint) !== continuationPath)
  )
    throw new McpNetworkCustodyError('binding_required');
}

function newDestination(
  target: McpNetworkTarget,
  continuationPath: string | undefined,
): Destination {
  return {
    decisionId: randomUUID(),
    fingerprint: target.fingerprint,
    endpoint: target.endpoint,
    secretName: target.secretName,
    ...(continuationPath === undefined ? {} : { continuationPath }),
  };
}

/** Provisioning may consume previously established destination authority. */
export function approveMcpNetworkDestination(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  expected: string,
  continuationPath?: string,
): void {
  checkContinuation(target, continuationPath);
  const home = resolveHomeDir(context);
  withMcpOperatorClaim(
    home,
    (verify) =>
      withLocalMcpAuthority(home, true, (store) => {
        const current = readBinding(home, store, target);
        verify();
        assertTarget(context, target);
        if (current.mutationVersion !== expected) throw new McpAuthorityDatabaseError('conflict');
        if (
          current.destination?.state === 'approved' &&
          current.destination.payload.fingerprint === target.fingerprint &&
          current.destination.payload.continuationPath === continuationPath
        )
          return;
        const payload = newDestination(target, continuationPath);
        advanceCustodyAnchor(home, target, payload.decisionId, verify);
        store.append(destinationSubject(target), current.destination?.revision ?? 0, {
          state: 'approved',
          payload,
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
  const nativeActive = keys.get(activeAccount(target));
  const pending: string[] = [];
  for (const id of intent.payload.ids) {
    if (id === active) continue;
    if (id === nativeActive) {
      pending.push(id);
      continue;
    }
    verify();
    // Recheck the physical store before releasing custody over each retired account.
    const current = store.read(subject);
    if (
      current?.revision !== intent.revision ||
      current.payload.decisionId !== intent.payload.decisionId ||
      !current.payload.ids.includes(id)
    )
      throw new McpAuthorityDatabaseError('conflict');
    try {
      keys.delete(account(id));
    } catch {
      pending.push(id);
    }
  }
  store.append(subject, intent.revision, {
    state: pending.length === 0 ? 'withdrawn' : 'pending',
    payload: {
      decisionId: randomUUID(),
      ids: pending,
      ...(pending.length > 0 && intent.payload.intentDestination !== undefined
        ? { intentDestination: intent.payload.intentDestination }
        : {}),
    },
    recordedAt: Date.now(),
  });
  return pending;
}

export function provisionMcpNetworkCredential(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  value: string,
  expected: string,
  assertAdmitting: () => void,
  factory: KeychainFactory = createOsKeychainStore,
  approval?: { readonly continuationPath?: string },
): McpNetworkCredentialState {
  if (!validBearer(value)) throw new McpNetworkCustodyError('credential_invalid');
  checkContinuation(target, approval?.continuationPath);
  const home = resolveHomeDir(context);
  const operation = withMcpOperatorClaim(
    home,
    (verify) =>
      withLocalMcpAuthority(home, true, (store, identity) => {
        const admit = () => {
          assertAdmitting();
          verify();
          assertTarget(context, target);
        };
        admit();
        const current = readBinding(home, store, target);
        if (current.mutationVersion !== expected) throw new McpAuthorityDatabaseError('conflict');
        const { destination, credential: previous } = current;
        const continuation =
          approval === undefined
            ? destination?.payload.continuationPath
            : approval.continuationPath;
        const retainDestination =
          destination?.state === 'approved' &&
          destination.payload.fingerprint === target.fingerprint &&
          destination.payload.continuationPath === continuation;
        if (!retainDestination && approval === undefined)
          throw new McpNetworkCustodyError('binding_required');
        const preparedDestination = retainDestination
          ? destination.payload
          : newDestination(target, continuation);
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
          payload: { decisionId: randomUUID(), ids, intentDestination: preparedDestination },
          recordedAt: Date.now(),
        });
        admit();
        keys.set(account(currentId), value);
        if (keys.get(account(currentId)) !== value)
          throw classified(
            'credential_failed',
            new McpNetworkCustodyError('credential_unavailable'),
          );
        admit();
        // The external marker precedes the atomic change to both database decisions. A partial publication
        // disarms the old binding and its durable intent still owns each possibly written account.
        advanceCustodyAnchor(home, target, currentId, admit);
        publishActiveAccount(keys, target, currentId);
        store.admit(() => {
          const destinationRevision = retainDestination
            ? destination.revision
            : store.append(destinationSubject(target), destination?.revision ?? 0, {
                state: 'approved',
                payload: preparedDestination,
                recordedAt: Date.now(),
              });
          store.append(credentialSubject(target), previous?.revision ?? 0, {
            state: 'approved',
            payload: { currentId, fingerprint: target.fingerprint, destinationRevision },
            recordedAt: Date.now(),
          });
        });
        const committed = bindingStatus(home, store, target);
        try {
          collectRetired(store, target, keys, verify);
          return bindingStatus(home, store, target);
        } catch {
          return { ...committed, cleanupPending: true };
        }
      }),
    true,
  );
  if (operation === undefined) throw new McpAuthorityDatabaseError('unavailable');
  return operation;
}

export function withdrawMcpNetworkCredential(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  expected: string,
  assertAdmitting: () => void,
  factory: KeychainFactory = createOsKeychainStore,
): McpNetworkCredentialState {
  const home = resolveHomeDir(context);
  const result = withMcpOperatorClaim(home, (verify) =>
    withLocalMcpAuthority(
      home,
      true,
      (store, identity) => {
        assertAdmitting();
        verify();
        const subject = credentialSubject(target);
        const {
          destination,
          credential,
          cleanup: previous,
          mutationVersion,
        } = readBinding(home, store, target);
        const retiring = destination?.payload ?? previous?.payload.intentDestination;
        if (
          retiring?.fingerprint !== target.fingerprint ||
          retiring.secretName !== target.secretName
        )
          throw new McpAuthorityDatabaseError('conflict');
        if (mutationVersion !== expected) throw new McpAuthorityDatabaseError('conflict');
        const intent = cleanupSubject(target);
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
            payload: { decisionId: randomUUID(), ids, intentDestination: retiring },
            recordedAt: Date.now(),
          });
          assertAdmitting();
          verify();
          advanceCustodyAnchor(home, target, randomUUID(), verify);
          publishActiveAccount(keys, target, WITHDRAWN);
          if (credential !== undefined) {
            store.append(subject, credential.revision, {
              state: 'withdrawn',
              payload: credential.payload,
              recordedAt: Date.now(),
            });
          }
        }
        const committed = bindingStatus(home, store, target);
        try {
          collectRetired(store, target, keys, verify);
          return bindingStatus(home, store, target);
        } catch {
          return { ...committed, cleanupPending: true };
        }
      },
      true,
    ),
  );
  if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
  return result;
}

/** Resolve authority for an explicit authored registration reference from the current operator store. */
export function authorizeRegisteredMcpBearer(
  context: McpRegistrationContext,
  declarations: readonly McpServerRegistration[],
) {
  const home = resolveHomeDir(context);
  const current = readMcpRegistrations(context);
  const targetReader = createNetworkTargetReader(context);
  const captured = new Map(declarations.map((row) => [row.name, row]));
  const rows = new Map(current.map((row) => [row.registration.name, row]));
  return (ref: {
    readonly registrationName?: string | undefined;
    readonly auth?: McpServerRegistration['auth'] | undefined;
    readonly url?: string | undefined;
    readonly transport?: string | undefined;
  }): McpBearerHopAuthorization | undefined => {
    const name = ref.registrationName;
    if (name === undefined || ref.auth === undefined || ref.url === undefined) return undefined;
    const declaration = captured.get(name);
    const row = rows.get(name);
    if (
      declaration === undefined ||
      row === undefined ||
      canonicalJson(declaration) !== canonicalJson(row.registration) ||
      declaration.auth?.secret !== ref.auth.secret ||
      declaration.transport !== ref.transport ||
      declaration.url !== ref.url
    )
      return undefined;
    const target = targetReader(name, row);
    if (target === undefined) return undefined;
    const binding = inspectMcpNetworkCredential(home, target);
    return binding.ready
      ? mcpNetworkAuthorization(context, target, binding.bindingVersion)
      : undefined;
  };
}

export interface McpBearerHopAuthorization {
  /** A non-secret witness used to restrict an already frozen workflow. */
  readonly bindingVersion: string;
  start<T>(
    request: HopRequest,
    signal: AbortSignal,
    send: (request: HopRequest, containsCredential: McpResponseCredentialCheck) => Promise<T>,
    assertCurrent?: () => void,
  ): Promise<T>;
}

/** Admit the exact native HTTPS hop before exposing any value to the transport. */
export function mcpNetworkAuthorization(
  context: McpRegistrationContext,
  target: McpNetworkTarget,
  credentialVersion: string,
  factory: KeychainFactory = createOsKeychainStore,
): McpBearerHopAuthorization {
  function refused() {
    return new SafeEgressError('insecure_url', 'MCP credential authority could not be verified.');
  }
  let dispatchedCredential: string | undefined;
  return {
    bindingVersion: credentialVersion,
    start(request, signal, send, assertCurrent) {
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
                const { destination, credential, bindingVersion, active } = readBinding(
                  home,
                  store,
                  target,
                );
                if (
                  !active ||
                  destination?.state !== 'approved' ||
                  credential?.state !== 'approved' ||
                  bindingVersion !== credentialVersion ||
                  destination.payload.fingerprint !== target.fingerprint ||
                  credential.payload.fingerprint !== target.fingerprint ||
                  credential.payload.destinationRevision !== destination.revision
                )
                  throw refused();
                const continuation = destination.payload.continuationPath;
                if (
                  target.transport === 'sse' &&
                  request.method === 'POST' &&
                  continuation !== undefined
                    ? approvedMcpSsePath(continuation, target.endpoint) !== url.pathname
                    : url.href !== target.endpoint
                )
                  throw refused();
                assertTarget(context, target);
                assertCurrent?.();
                signal.throwIfAborted();
                const keys = custodyKeychain(identity, factory);
                if (keys.get(activeAccount(target)) !== credential.payload.currentId)
                  throw refused();
                const value = keys.get(account(credential.payload.currentId));
                if (
                  !validBearer(value) ||
                  (dispatchedCredential !== undefined && dispatchedCredential !== value)
                )
                  throw refused();
                verify();
                assertTarget(context, target);
                signal.throwIfAborted();
                dispatchedCredential = value;
                return send(
                  {
                    ...request,
                    headers: { ...request.headers, authorization: `Bearer ${value}` },
                  },
                  mcpResponseCredentialCheck(value),
                );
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

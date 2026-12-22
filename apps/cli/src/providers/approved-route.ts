import { classified, incident } from '../diagnostics/source.js';
import { routeEnvironmentName } from './route-credential.js';
import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  createSignedCatalogTrustReader,
  isOwnedStorageFailure,
  openReadOnlyClient,
  openExistingRegistryWriter,
  SafeEgressError,
  SignedCatalogStateError,
  type Db,
  type TxDb,
} from '@relavium/db';
import { canonicalJson } from '@relavium/shared';
import {
  createProviderDraftStore,
  inspectProviderConnectionSnapshot,
  inspectProviderDraftSnapshot,
  type ProviderDraft,
  ProviderDraftStorageError,
  withProviderDispatchAdmission,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import {
  providerRouteCoordinates,
  providerRouteDiscovery,
  type ProviderDefinitionV1,
  type ProviderRouteCoordinates,
} from '@relavium/shared/provider-definition';

import {
  catalogRouteScope,
  installedCatalogAuthority,
  isWithdrawn,
} from './catalog-route-scope.js';
import { readCatalogWithdrawals } from '../engine/signed-catalog/catalog-install.js';
import {
  catalogChannelProfile,
  type CatalogChannelProfile,
} from '../engine/signed-catalog/catalog-profile.js';
import { CatalogWireError } from '../engine/signed-catalog/wire-json.js';
import {
  keychainAccount,
  KeychainUnavailableError,
  type KeychainStore,
} from '../secrets/keychain.js';
import { CLI_VERSION } from '../version.js';
import { approvalRegistryState } from './approval-registry.js';
import { inspectProviderBindingPolicy } from './binding-policy.js';
import { containsProviderCredentialText } from './definition-text-safety.js';
import {
  hasSupportedKeyStorage,
  providerKeyRegistryScope,
  sameRegistry,
} from './draft-registry.js';
import { prepareProviderRouteReview } from './route-preview.js';

type Operation = 'discover' | 'probe' | 'generate';
type ApprovalFailure =
  | 'registry_unavailable'
  | 'route_changed'
  | 'provider_inactive'
  | 'route_withdrawn'
  | 'model_retired'
  | 'route_not_approved'
  | 'policy_required'
  | 'policy_changed'
  | 'operation_refused'
  | 'credential_missing'
  | 'keychain_unavailable'
  | 'destination_unsupported';

interface RouteAdmission {
  readonly home: string;
  readonly directory: string;
  readonly cwd: string;
  readonly provider: string;
  readonly route: string;
  readonly operation: Operation;
  readonly policyFile?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

interface AdmissionDeps {
  readonly keychain?: (service: string) => KeychainStore;
  readonly now?: () => number;
  readonly catalogProfile?: CatalogChannelProfile;
}

export class ProviderRouteAdmissionError extends SafeEgressError {
  readonly reason: ApprovalFailure;

  constructor(reason: ApprovalFailure) {
    super('insecure_url', 'The provider route could not be authorized.');
    this.reason = reason;
  }
}

export interface AdmittedProviderRoute {
  readonly operation: Operation;
  readonly route: ProviderRouteCoordinates;
  readonly definition: ProviderDefinitionV1;
  readonly catalogManaged?: boolean;
  readonly origin?: ProviderDraft['origin'];
  readonly discovery: ProviderDefinitionV1['discovery'];
  readonly limits: ProviderDefinitionV1['limits'];
  readonly providerUuid: string;
  readonly lifecycleRevision?: number;
  readonly draftRevision: number;
  readonly definitionSha256: string;
  readonly routeKey: string;
  readonly approvalRevision: number;
  readonly keyBindingRevision: number | undefined;
  readonly credentialSource: ProviderRouteApproval['authority']['credentialSource'];
  readonly policyAuthority?: Extract<ProviderRouteApproval['authority'], { kind: 'policy' }>;
  readonly intranetAddresses?: readonly string[];
  readonly assertCurrent: (signal: AbortSignal) => void;
  /** Verify the account sampled for generation without exposing its credential. */
  readonly assertAccountCurrent?: () => 'pending' | 'observed';
  readonly assertSnapshot: (transaction: TxDb, signal: AbortSignal) => void;
  readonly startConnection: <T>(
    signal: AbortSignal,
    start: () => Promise<T>,
    assertDeployment?: (transaction: TxDb, writer?: Db) => void,
  ) => Promise<T>;
  readonly readCredential?: (signal: AbortSignal) => Promise<string | undefined>;
}

function fail(reason: ApprovalFailure): never {
  throw new ProviderRouteAdmissionError(reason);
}

function assertPolicy(input: RouteAdmission, approval: ProviderRouteApproval, now: () => number) {
  if (approval.authority.kind === 'interactive') {
    if (input.policyFile !== undefined) fail('policy_changed');
    return;
  }
  if (!approval.authority.operations.includes(input.operation)) fail('operation_refused');
  if (input.policyFile === undefined) fail('policy_required');
  const current = inspectProviderBindingPolicy(
    input.home,
    input.cwd,
    input.policyFile,
    {
      provider: input.provider,
      route: input.route,
      routeKey: approval.routeKey,
      definitionSha256: approval.definitionSha256,
    },
    now(),
  );
  if (
    current.kind !== 'accepted' ||
    current.authority.policySha256 !== approval.authority.policySha256 ||
    current.authority.credentialSource !== approval.authority.credentialSource ||
    current.authority.expiresAt <= now() ||
    !current.authority.operations.includes(input.operation)
  )
    fail('policy_changed');
}

/** The retained provider/route decision survives a missing selected catalog object. */
export function assertProviderRouteCatalogTrust(
  db: Db | TxDb,
  input: Pick<RouteAdmission, 'directory' | 'provider' | 'route'> & { readonly model?: string },
  profile: CatalogChannelProfile | undefined,
  now: () => number,
  signal: AbortSignal,
): void {
  try {
    const saved = inspectProviderDraftSnapshot(db, input.provider);
    const scope = catalogRouteScope(db, input.provider, input.route, saved?.draft, () =>
      installedCatalogAuthority(db, input.directory, now(), signal, false, profile),
    );
    if (
      scope.kind === 'blocked' ||
      isWithdrawn(scope.authority, input.provider, input.route, input.model)
    )
      fail('route_withdrawn');
    if (scope.kind === 'conflict') fail('route_not_approved');
  } catch (error) {
    if (
      error instanceof CatalogWireError ||
      error instanceof SignedCatalogStateError ||
      isOwnedStorageFailure(error)
    )
      fail('registry_unavailable');
    throw error;
  }
}

/** Read the same retained withdrawals for a connection browser or dispatch. */
export function readProviderRouteWithdrawals(
  db: Db | TxDb,
  directory: string,
  profile: CatalogChannelProfile | undefined,
  now: () => number,
  signal: AbortSignal,
) {
  if (profile === undefined) return [];
  try {
    return readCatalogWithdrawals({
      directory: join(directory, 'catalog-objects'),
      store: createSignedCatalogTrustReader(db),
      policy: {
        ...profile,
        clientVersion: profile.clientVersion ?? CLI_VERSION,
      },
      now,
      signal,
    });
  } catch (error) {
    if (
      error instanceof CatalogWireError ||
      error instanceof SignedCatalogStateError ||
      isOwnedStorageFailure(error)
    )
      fail('registry_unavailable');
    throw error;
  }
}

/** Capture a recipient and privately recheck its current approval and key binding at every hop. */
export function admitProviderRoute(
  input: RouteAdmission,
  deps: AdmissionDeps = {},
): AdmittedProviderRoute {
  const directory = input.directory;
  const registry = approvalRegistryState(directory);
  if (registry.kind !== 'regular') fail('registry_unavailable');
  const scope = providerKeyRegistryScope(registry);
  if (scope === undefined) fail('registry_unavailable');
  const now = deps.now ?? Date.now;
  const profile = deps.catalogProfile ?? catalogChannelProfile('stable');
  const assertTrust = (db: Db | TxDb, signal: AbortSignal): void =>
    assertProviderRouteCatalogTrust(db, input, profile, now, signal);
  const assertRegistry = () => {
    const current = approvalRegistryState(directory);
    if (
      current.kind !== 'regular' ||
      !sameRegistry(registry, current) ||
      providerKeyRegistryScope(current) !== scope
    )
      fail('route_changed');
  };
  const readSnapshot = (signal = new AbortController().signal) => {
    assertRegistry();
    try {
      const opened = openReadOnlyClient(join(directory, 'history.db'));
      try {
        assertRegistry();
        assertTrust(opened.db, signal);
        const snapshot = createProviderDraftStore(opened.db).inspectForConnection(
          input.provider,
          input.route,
          scope,
        );
        assertRegistry();
        return snapshot;
      } finally {
        opened.sqlite.close();
      }
    } catch (error) {
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        fail('registry_unavailable');
      throw error;
    }
  };

  const snapshot = readSnapshot();
  if (snapshot !== undefined && snapshot.lifecycle.state !== 'enabled') fail('provider_inactive');
  const draft = snapshot?.draft;
  const approval = snapshot?.approval;
  const providerUuid = snapshot?.providerUuid;
  if (
    providerUuid === undefined ||
    snapshot === undefined ||
    draft === undefined ||
    approval === undefined ||
    snapshot.catalogConflict === true ||
    approval.draftRevision !== draft.revision ||
    approval.definitionSha256 !== draft.definitionSha256 ||
    containsProviderCredentialText(draft.definition)
  )
    fail('route_not_approved');
  const preview = prepareProviderRouteReview(draft.definition, input.route);
  const route = providerRouteCoordinates(draft.definition, input.route);
  if (preview === undefined || route === undefined || preview.routeKey !== approval.routeKey)
    fail('route_not_approved');
  const intranetAddresses =
    approval.authority.kind === 'policy' ? approval.authority.intranetAddresses : undefined;
  if (
    (route.scheme === 'http' && route.authMode !== 'none') ||
    (preview.destination === 'private' && intranetAddresses === undefined) ||
    (intranetAddresses !== undefined && (route.loopback || route.scheme !== 'https'))
  )
    fail('destination_unsupported');
  const source = approval.authority.credentialSource;
  if (source === 'none' ? !route.loopback || route.authMode !== 'none' : route.authMode === 'none')
    fail('route_not_approved');
  const binding = snapshot.keyBinding;
  if (source === 'keychain' && !hasSupportedKeyStorage(directory)) {
    incident('credential_failed');
    fail('keychain_unavailable');
  }
  if (source === 'keychain' && binding === undefined) fail('credential_missing');
  assertPolicy(input, approval, now);
  const authority = canonicalJson(approval.authority);
  const environmentName = routeEnvironmentName(input.provider, input.route, approval.routeKey);
  const assertMatch = (current: ReturnType<typeof readSnapshot>, signal: AbortSignal): void => {
    signal.throwIfAborted();
    if (
      current === undefined ||
      current.lifecycle.state !== 'enabled' ||
      current.lifecycle.revision !== snapshot.lifecycle.revision ||
      current.providerUuid !== providerUuid ||
      current.draft.revision !== draft.revision ||
      current.catalogConflict === true ||
      current.draft.origin !== draft.origin ||
      current.draft.catalogManaged !== draft.catalogManaged ||
      current.draft.definitionSha256 !== draft.definitionSha256 ||
      current.approval?.revision !== approval.revision ||
      current.approval.routeKey !== approval.routeKey ||
      canonicalJson(current.approval.authority) !== authority ||
      current.keyBinding?.id !== binding?.id ||
      current.keyBinding?.revision !== binding?.revision
    )
      fail('route_changed');
    assertPolicy(input, current.approval, now);
    signal.throwIfAborted();
  };
  const assertCurrent = (signal: AbortSignal) => {
    signal.throwIfAborted();
    // Evict this cached adapter on the next selection. A pinned chat keeps its stopped adapter.
    if (invalidated) fail('route_changed');
    assertMatch(readSnapshot(signal), signal);
    // An environment account can change without advancing any database revision.
    if (input.operation === 'discover' && source === 'environment' && proof !== undefined)
      checkedCredential();
  };
  const assertSnapshot = (transaction: TxDb, signal: AbortSignal) => {
    signal.throwIfAborted();
    assertRegistry();
    assertTrust(transaction, signal);
    assertMatch(
      inspectProviderConnectionSnapshot(transaction, input.provider, input.route, scope),
      signal,
    );
    assertRegistry();
  };
  // Keep only a process-local witness for the account used by this connection.
  // External edits can replace a key without advancing the registry revision.
  const salt = randomBytes(32);
  let proof: string | undefined;
  let invalidated = false;
  let sample: (() => string | null | undefined) | undefined;
  const checkedCredential = () => {
    if (invalidated) fail('route_changed');
    const value = sample?.();
    if (value === null || value === undefined || value === '') fail('credential_missing');
    const observed = createHmac('sha256', salt).update(value).digest('hex');
    if (proof !== undefined && observed !== proof) {
      invalidated = true;
      fail('route_changed');
    }
    proof = observed;
    return value;
  };
  const startConnection = <T>(
    signal: AbortSignal,
    start: () => Promise<T>,
    assertDeployment?: (transaction: TxDb, writer?: Db) => void,
  ): Promise<T> => {
    signal.throwIfAborted();
    assertRegistry();
    let started: Promise<T> | undefined;
    try {
      const writer = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        // Return a box so the short SQLite transaction never owns asynchronous completion.
        return withProviderDispatchAdmission(writer.db, (tx) => {
          assertSnapshot(tx, signal);
          assertDeployment?.(tx, writer.db);
          if (proof !== undefined) checkedCredential();
          signal.throwIfAborted();
          started = start();
          return { started };
        }).started;
      } finally {
        writer.sqlite.close();
      }
    } catch (error) {
      void started?.catch(() => undefined);
      if (error instanceof KeychainUnavailableError) {
        classified('credential_failed', error);
        fail('keychain_unavailable');
      }
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        fail('registry_unavailable');
      throw error;
    }
  };
  const readCredential = async (signal: AbortSignal) => {
    if (source === 'environment') {
      signal.throwIfAborted();
      sample = () => input.env[environmentName];
      return checkedCredential();
    }
    if (binding === undefined) fail('credential_missing');
    try {
      const makeKeychain =
        deps.keychain ?? (await import('../secrets/os-keychain.js')).createOsKeychainStore;
      assertCurrent(signal);
      sample = () =>
        makeKeychain(`relavium-provider-${scope}`).get(keychainAccount(input.provider, binding.id));
      return checkedCredential();
    } catch (error) {
      if (error instanceof KeychainUnavailableError) {
        classified('credential_failed', error);
        fail('keychain_unavailable');
      }
      throw error;
    }
  };
  const declared =
    input.route === 'default'
      ? draft.definition
      : draft.definition.routes?.find(({ id }) => id === input.route);
  return {
    operation: input.operation,
    route,
    definition: draft.definition,
    catalogManaged: draft.origin === 'catalog',
    origin: draft.origin,
    discovery: providerRouteDiscovery(draft.definition, route.route),
    limits: declared?.limits,
    providerUuid,
    lifecycleRevision: snapshot.lifecycle.revision,
    draftRevision: draft.revision,
    definitionSha256: draft.definitionSha256,
    routeKey: approval.routeKey,
    approvalRevision: approval.revision,
    keyBindingRevision: binding?.revision,
    credentialSource: source,
    ...(approval.authority.kind === 'policy' ? { policyAuthority: approval.authority } : {}),
    ...(intranetAddresses === undefined
      ? {}
      : { intranetAddresses: Object.freeze([...intranetAddresses]) }),
    assertCurrent,
    assertSnapshot,
    startConnection,
    ...(source === 'none'
      ? {}
      : {
          readCredential,
          assertAccountCurrent: () => {
            if (proof === undefined) return 'pending';
            checkedCredential();
            return 'observed';
          },
        }),
  };
}

import { createHash } from 'node:crypto';
import { RelaviumError, type CatalogAdmissionVersion } from '@relavium/shared';

/** Persisted-only host metadata (ADR-0195), never an authored declaration or a grant. */
export interface RunAuthorityPathIdentity {
  readonly path: string;
  readonly dev: string;
  readonly ino: string;
}

export interface RunPrivateAuthorityBinding {
  readonly version: 1;
  readonly source: RunAuthorityPathIdentity & {
    readonly kind: 'private' | 'generated' | 'library';
    readonly digest: string;
    readonly storeRoot?: RunAuthorityPathIdentity;
  };
  /** SHA-256 of the exact effective definition JSON persisted in the same run row. */
  readonly definitionDigest: string;
  readonly workspace: RunAuthorityPathIdentity;
  readonly project?: RunAuthorityPathIdentity;
  readonly fsScope: 'sandboxed';
  readonly tools: readonly string[];
  readonly roots: readonly RunAuthorityPathIdentity[];
  readonly routes: readonly {
    readonly provider: string;
    readonly model: string;
    readonly endpointKind: 'official' | 'custom';
    /** Opaque SHA-256 identity; never the URL, credential or account secret. */
    readonly endpointIdentity: string;
  }[];
}

export interface PrivateRunOwner {
  readonly runId: string;
  readonly ownerSessionId: string;
  readonly artifactId: string;
}

export function privateInvocationDigest(authority: string, inputs: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify([authority, inputs]))
    .digest('hex');
}

export interface RunCatalogAdmission {
  readonly privateOwner?: PrivateRunOwner;
  readonly version: CatalogAdmissionVersion;
  /** Exact frozen effective graph already admitted by the host. */
  readonly definitionJson: string;
  readonly privateAuthority?: RunPrivateAuthorityBinding;
}

export class RunAdmissionContractError extends RelaviumError {
  override readonly name = 'RunAdmissionContractError';
  readonly code = 'run_admission_contract' as const;
}

const MAX_PATH_CHARS = 4096;
const MAX_BINDING_CHARS = 256 * 1024;
const MAX_BINDING_ITEMS = 512;

function boundedText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= max && !/\p{Cc}/u.test(value)
  );
}

function digest(value: unknown): boolean {
  return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}

function identityNumber(value: unknown): boolean {
  return typeof value === 'string' && /^-?(?:0|[1-9]\d{0,19})$/u.test(value);
}

function boundedArray(value: readonly unknown[]): boolean {
  return Array.isArray(value) && value.length <= MAX_BINDING_ITEMS;
}

/** A strict key boundary: do not persist surplus fields from an accidentally expanded host object. */
function onlyKeys(value: unknown, keys: readonly string[]): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

function validIdentity(value: RunAuthorityPathIdentity): boolean {
  return (
    onlyKeys(value, ['path', 'dev', 'ino']) &&
    boundedText(value.path, MAX_PATH_CHARS) &&
    identityNumber(value.dev) &&
    identityNumber(value.ino)
  );
}

function identity(value: RunAuthorityPathIdentity): RunAuthorityPathIdentity {
  return { path: value.path, dev: value.dev, ino: value.ino };
}

function validSource(value: RunPrivateAuthorityBinding['source']): boolean {
  return (
    onlyKeys(value, ['path', 'dev', 'ino', 'kind', 'digest', 'storeRoot']) &&
    validIdentity(identity(value)) &&
    (value.kind === 'private' || value.kind === 'generated' || value.kind === 'library') &&
    digest(value.digest) &&
    (value.storeRoot === undefined || validIdentity(value.storeRoot))
  );
}

/** Own the checked JSON immediately, rather than trusting a host object still mutable after arming. */
export function encodePrivateAuthorityBinding(
  binding: RunPrivateAuthorityBinding,
  definitionJson: string,
  projectRoot: string | undefined,
): string {
  if (
    !onlyKeys(binding, [
      'version',
      'source',
      'definitionDigest',
      'workspace',
      'project',
      'fsScope',
      'tools',
      'roots',
      'routes',
    ]) ||
    binding.version !== 1 ||
    !validSource(binding.source) ||
    binding.definitionDigest !==
      createHash('sha256').update(definitionJson, 'utf8').digest('hex') ||
    !validIdentity(binding.workspace) ||
    binding.workspace.path !== projectRoot ||
    (binding.project !== undefined && !validIdentity(binding.project)) ||
    binding.fsScope !== 'sandboxed' ||
    !boundedArray(binding.tools) ||
    !Array.from(binding.tools).every((tool) => boundedText(tool, 512)) ||
    !boundedArray(binding.roots) ||
    !Array.from(binding.roots).every(validIdentity) ||
    !boundedArray(binding.routes) ||
    !Array.from(binding.routes).every(
      (route) =>
        onlyKeys(route, ['provider', 'model', 'endpointKind', 'endpointIdentity']) &&
        boundedText(route.provider, 64) &&
        /^[a-z0-9_-]+$/u.test(route.provider) &&
        boundedText(route.model, 512) &&
        (route.endpointKind === 'official' || route.endpointKind === 'custom') &&
        digest(route.endpointIdentity),
    )
  )
    throw new RunAdmissionContractError(
      'The private run authority binding is invalid. Review the run again.',
    );

  const source = binding.source;
  const owned: RunPrivateAuthorityBinding = {
    version: 1,
    source: {
      ...identity(source),
      kind: source.kind,
      digest: source.digest,
      ...(source.storeRoot === undefined ? {} : { storeRoot: identity(source.storeRoot) }),
    },
    definitionDigest: binding.definitionDigest,
    workspace: identity(binding.workspace),
    ...(binding.project === undefined ? {} : { project: identity(binding.project) }),
    fsScope: 'sandboxed',
    tools: [...binding.tools],
    roots: binding.roots.map(identity),
    routes: binding.routes.map(({ provider, model, endpointKind, endpointIdentity }) => ({
      provider,
      model,
      endpointKind,
      endpointIdentity,
    })),
  };
  const json = JSON.stringify(owned);
  if (json.length > MAX_BINDING_CHARS)
    throw new RunAdmissionContractError(
      'The private run authority binding exceeds its size limit.',
    );
  return json;
}

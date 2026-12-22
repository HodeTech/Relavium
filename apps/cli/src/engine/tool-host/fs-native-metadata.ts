import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AbortSignalLike } from '@relavium/shared';

import { HostDeniedError } from './errors.js';
import { FS_NATIVE_LOADER_SHA256 } from './fs-native-loader-integrity.js';
import { isWithinFsRoot } from './fs-policy.js';

declare const __RELAVIUM_CLI_NATIVE_PACKAGED__: boolean;
const packaged =
  typeof __RELAVIUM_CLI_NATIVE_PACKAGED__ !== 'undefined' && __RELAVIUM_CLI_NATIVE_PACKAGED__;
/** Pure host-derived locations; resolving them never loads the addon or accesses disk. */
const sourceRuntimeRoot = fileURLToPath(
  new URL(
    packaged ? '../native/fs-metadata/runtime/' : '../../../native/fs-metadata/runtime/',
    import.meta.url,
  ),
);
const packagedRuntimeRoot = fileURLToPath(
  new URL(packaged ? './native-fs/' : '../../../dist/native-fs/', import.meta.url),
);
export const nativeMetadataRuntimeRoot = packaged ? packagedRuntimeRoot : sourceRuntimeRoot;
export const nativeMetadataRuntimeRoots: readonly string[] = Object.freeze([
  sourceRuntimeRoot,
  packagedRuntimeRoot,
]);

export interface NativeRuntimeWriteFloor {
  assertPath(path: string): void;
}

/** Capture the generated asset root only for an actual model-selected write. */
export async function captureNativeRuntimeWriteFloor(): Promise<NativeRuntimeWriteFloor> {
  const roots = (
    await Promise.all(
      nativeMetadataRuntimeRoots.map(async (root): Promise<string[]> => {
        const lexical = resolve(root);
        try {
          return [lexical, await realpath(lexical)];
        } catch (error) {
          if (
            !(
              typeof error === 'object' &&
              error !== null &&
              'code' in error &&
              error.code === 'ENOENT'
            )
          )
            throw new HostDeniedError('filesystem metadata protection is unavailable');
          return [lexical];
        }
      }),
    )
  ).flat();
  return Object.freeze({
    assertPath(path: string): void {
      const target = resolve(path);
      if (roots.some((root) => isWithinFsRoot(root, target)))
        throw new HostDeniedError('filesystem metadata runtime is protected');
    },
  });
}

/** The fixed first-party protocol identifies the loaded native component. */
interface NativeMetadataProtocol {
  diagnoseMarked?(fd: number): boolean;
  protocolVersion(): unknown;
  linuxOverlayEntryHasNoAttributes?: (fd: number) => unknown;
  linuxOverlayBookkeepingAttributesSupported?: (fd: number, role: number) => unknown;
  macosManagedAdmissionVersion?: () => unknown;
  applyMacosManagedWorkloadProfile?: (profile: string, parameters: readonly string[]) => unknown;
  macosTestRuntimeArchitecture?: () => unknown;
  moveMacosTestRuntime?: (
    parent: string,
    temporary: string,
    expected: string,
    publish: boolean,
  ) => boolean;
  checkMacosNodeRuntime?: (
    executable: string,
    image: string,
    remainingMs: number,
  ) => Promise<unknown>;
  checkMacosImageBacking?: (fd: number, pid: number) => Promise<unknown>;
  openMacosManagedAdmission?: (request: MacosManagedAdmissionRequest) => Promise<unknown>;
  recheckMacosManagedAdmission?: (handle: unknown) => unknown;
  checkMacosManagedInputs?: (handle: unknown, phase: number, remainingMs?: number) => unknown;
  readMacosManagedOutputs?: (handle: unknown, remainingMs: number) => Promise<unknown>;
  prepareMacosManagedLaunch?: (
    handle: unknown,
    cwd: string,
    executable: string,
    node: boolean,
    remainingMs: number,
  ) => Promise<unknown>;
  recheckMacosManagedLaunch?: (handle: unknown, remainingMs: number) => Promise<unknown>;
  verifyMacosManagedWorkload?: (
    handle: unknown,
    pid: number,
    remainingMs: number,
  ) => Promise<unknown>;
  releaseMacosManagedLaunch?: (handle: unknown) => unknown;
  clearMacosManagedView?: (
    handle: unknown,
    scratchOnly: boolean,
    recoveryStep?: number,
  ) => Promise<unknown>;
  checkMacosManagedExistingWrite?: (
    prepared: unknown,
    parent: string,
    target: string,
  ) => Promise<unknown>;
  checkMacosManagedNewWrite?: (
    prepared: unknown,
    parent: string,
    mode: number,
    mask: number | undefined,
  ) => Promise<unknown>;
  releaseMacosManagedAdmission?: (handle: unknown) => unknown;
  claimMacosProjectDirectory?: (directory: string, expectedIdentity?: string) => Promise<unknown>;
  recheckMacosProjectDirectory?: (handle: unknown) => Promise<unknown>;
  releaseMacosProjectDirectory?: (handle: unknown) => unknown;
  supportsMacosManagedTeardown?: () => unknown;
  supportsMacosManagedCheckout?: () => unknown;
  openMacosManagedMountRoute?: (
    lease: unknown,
    request: MacosManagedMountRouteRequest,
  ) => Promise<unknown>;
  checkMacosManagedMountRoute?: (handle: unknown, unmounted: boolean) => Promise<unknown>;
  releaseMacosManagedMountRoute?: (handle: unknown) => unknown;
  openMacosManagedTeardown?: (
    lease: unknown,
    route: unknown,
    request: MacosManagedTeardownRequest,
  ) => Promise<unknown>;
  stepMacosManagedTeardown?: (handle: unknown, eject: boolean) => Promise<unknown>;
  prepareMacosManagedCheckout?: (
    handle: unknown,
    request: MacosManagedCheckoutRequest,
    cancel: unknown,
  ) => Promise<unknown>;
  publishMacosManagedCheckout?: (
    handle: unknown,
    proof: MacosManagedCheckoutPreparation,
    recoveryOperation: string | undefined,
    cancel: unknown,
  ) => Promise<unknown>;
  createWriteCancellation?: () => unknown;
  cancelWrite?: (cancellation: unknown) => void;
  checkMacosTeardownDeviceBindings?: (
    handle: unknown,
    devices: readonly string[],
  ) => Promise<unknown>;
  releaseMacosManagedTeardown?: (handle: unknown) => unknown;
  retireMacosManagedCheckoutChild?: (handle: unknown) => Promise<unknown>;
  readMacosManagedTeardownIdentity?: (handle: unknown) => unknown;
  readMacosManagedBoot?: () => unknown;
  macosManagedMediaAbsent?: (
    identity: string,
    owner: string,
    priorBootOnly: boolean,
  ) => Promise<unknown>;
  macosManagedDevicesAbsent?: (devices: readonly string[]) => Promise<unknown>;
  syncPrivateUndoDescriptor?(fd: number, path: string, flush?: boolean): Promise<unknown>;
  syncPermissionStateNow?(fd: number, path: string, flush: boolean): void;
}

let syncPermissionStateNow: NativeMetadataProtocol['syncPermissionStateNow'];
let permissionStatePreparation: Promise<void> | undefined;

/** Prepare the fixed adapter for permission admission or owned-state recovery. */
export function preparePermissionState(): Promise<void> | undefined {
  if (process.platform !== 'darwin' || syncPermissionStateNow !== undefined) return undefined;
  permissionStatePreparation ??= loadNativeMetadataProtocol()
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      permissionStatePreparation = undefined;
    });
  return permissionStatePreparation;
}

export function checkedPermissionStateSync(): typeof syncPermissionStateNow {
  if (process.platform === 'darwin' && syncPermissionStateNow === undefined)
    throw new HostDeniedError('filesystem metadata protection is unavailable');
  return syncPermissionStateNow;
}

function isNativeMetadataProtocol(value: unknown): value is NativeMetadataProtocol {
  return (
    typeof value === 'object' &&
    value !== null &&
    'protocolVersion' in value &&
    typeof value.protocolVersion === 'function'
  );
}

async function verifyLoader(): Promise<void> {
  const path = join(nativeMetadataRuntimeRoot, 'loader.cjs');
  const observed = await lstat(path, { bigint: true });
  if (
    !observed.isFile() ||
    observed.isSymbolicLink() ||
    observed.size < 1n ||
    observed.size > 65536n
  )
    throw new HostDeniedError('filesystem metadata protection is unavailable');
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK,
  );
  try {
    const before = await file.stat({ bigint: true });
    if (
      !before.isFile() ||
      before.dev !== observed.dev ||
      before.ino !== observed.ino ||
      before.size !== observed.size ||
      before.mtimeNs !== observed.mtimeNs ||
      before.ctimeNs !== observed.ctimeNs
    )
      throw new HostDeniedError('filesystem metadata protection is unavailable');
    const data = Buffer.alloc(65537);
    const { bytesRead } = await file.read(data, 0, data.length, 0);
    const after = await file.stat({ bigint: true });
    const current = await lstat(path, { bigint: true });
    if (
      BigInt(bytesRead) !== before.size ||
      !after.isFile() ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      current.dev !== before.dev ||
      current.ino !== before.ino ||
      !current.isFile() ||
      current.isSymbolicLink() ||
      current.size !== before.size ||
      current.mtimeNs !== before.mtimeNs ||
      current.ctimeNs !== before.ctimeNs ||
      createHash('sha256').update(data.subarray(0, bytesRead)).digest('hex') !==
        FS_NATIVE_LOADER_SHA256
    )
      throw new HostDeniedError('filesystem metadata protection is unavailable');
  } finally {
    await file.close();
  }
}

let marker: Promise<NativeMetadataProtocol['diagnoseMarked']> | undefined;

/** A denial-only fact on the already open inode. Retain this check when
 * recording is Off, including aliases in the otherwise unjailed tier. */
export async function diagnosticObject(
  fd: number,
  privateOrAliased: boolean,
): Promise<false | 'private' | 'unverified'> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return false;
  try {
    marker ??= loadNativeMetadataProtocol().then((addon) => addon.diagnoseMarked?.bind(addon));
    const check = await marker;
    if (check === undefined) return privateOrAliased ? 'unverified' : false;
    return check(fd) === false ? false : 'private';
  } catch {
    return privateOrAliased ? 'unverified' : false;
  }
}

/** Load the fixed native asset for permission state or an admitted prepared-write operation. */
export async function loadNativeMetadataProtocol(): Promise<NativeMetadataProtocol> {
  try {
    await verifyLoader();
    const { loadFsMetadataAddon } = await import('../../../native/fs-metadata/runtime/loader.cjs');
    const addon = loadFsMetadataAddon();
    if (!isNativeMetadataProtocol(addon) || addon.protocolVersion() !== 1) {
      throw new HostDeniedError('filesystem metadata protection is unavailable');
    }
    if (typeof addon.syncPermissionStateNow === 'function')
      syncPermissionStateNow = addon.syncPermissionStateNow.bind(addon);
    return addon;
  } catch {
    // Native errors may contain library paths or metadata and never cross the host boundary.
    throw new HostDeniedError('filesystem metadata protection is unavailable');
  }
}

const linuxBookkeepingRole = { root: 0, directory: 1, replacement: 2 } as const;

export interface LinuxOverlayInspection {
  readonly entry: (fd: number) => boolean;
  readonly bookkeeping: (fd: number, role: keyof typeof linuxBookkeepingRole) => boolean;
}

/** Linux confinement owns the checked descriptor. Older assets leave inspection unavailable. */
export async function loadLinuxOverlayInspection(): Promise<LinuxOverlayInspection | undefined> {
  if (process.platform !== 'linux') return undefined;
  const addon = await loadNativeMetadataProtocol();
  const entry = addon.linuxOverlayEntryHasNoAttributes;
  const bookkeeping = addon.linuxOverlayBookkeepingAttributesSupported;
  if (typeof entry !== 'function' || typeof bookkeeping !== 'function') return undefined;
  return {
    entry: (fd) => entry.call(addon, fd) === true,
    bookkeeping: (fd, role) => bookkeeping.call(addon, fd, linuxBookkeepingRole[role]) === true,
  };
}

export interface MacosManagedAdmissionRequest {
  readonly imagePath: string;
  readonly mountPath: string;
  readonly mountedDevice: string;
  readonly imageIdentity: string;
  readonly mountIdentity: string;
  readonly checkout: string;
  readonly view: string;
  readonly liveProject?: {
    readonly root: string;
    readonly identity: string;
    readonly paths: readonly string[];
  };
  readonly recovery?: { readonly anchor: string; readonly tree: string; readonly scratch: string };
  readonly protectedPaths: readonly string[];
}

export interface MacosManagedAdmission {
  recheck(): Promise<boolean>;
  prepareInputs(deadline?: number): Promise<boolean>;
  recheckInputs(scope: 'source-and-view' | 'source', deadline?: number): Promise<boolean>;
  readOutputs(deadline: number, signal?: AbortSignalLike): Promise<readonly MacosManagedOutput[]>;
  prepareLaunch(
    cwd: string,
    executable: string,
    node: boolean,
    deadline: number,
  ): Promise<MacosManagedLaunchReceipt>;
  recheckLaunch(deadline: number): Promise<boolean>;
  verifyWorkload(pid: number, deadline: number): Promise<string | undefined>;
  releaseLaunch(): void;
  clearView(scope: 'scratch' | 'entire' | 'recovery-contents' | 'empty-anchor'): Promise<void>;
  release(): Promise<void>;
}

export interface MacosManagedLaunchReceipt {
  readonly cwd: string;
  readonly scratch: string;
  readonly executable: string;
}

function isMacosManagedLaunchReceipt(value: unknown): value is MacosManagedLaunchReceipt {
  return (
    typeof value === 'object' &&
    value !== null &&
    'cwd' in value &&
    typeof value.cwd === 'string' &&
    'scratch' in value &&
    typeof value.scratch === 'string' &&
    'executable' in value &&
    typeof value.executable === 'string'
  );
}

export interface MacosManagedOutput {
  readonly path: string;
  readonly contents: string;
  readonly parent: string;
  readonly mode: number;
  readonly output: string;
  readonly target?: string | undefined;
}

function isMacosManagedOutput(value: unknown): value is MacosManagedOutput {
  return (
    typeof value === 'object' &&
    value !== null &&
    'path' in value &&
    typeof value.path === 'string' &&
    'contents' in value &&
    typeof value.contents === 'string' &&
    'parent' in value &&
    typeof value.parent === 'string' &&
    'mode' in value &&
    typeof value.mode === 'number' &&
    Number.isInteger(value.mode) &&
    value.mode >= 0 &&
    value.mode <= 0o777 &&
    'output' in value &&
    typeof value.output === 'string' &&
    (!('target' in value) || value.target === undefined || typeof value.target === 'string')
  );
}

export interface MacosProjectDirectoryLease {
  recheck(): Promise<boolean>;
  readonly openMountRoute?: (
    request: MacosManagedMountRouteRequest,
  ) => Promise<MacosManagedMountRoute>;
  readonly attachmentBoot?: string;
  readonly supportsCheckout?: boolean;
  readonly devicesAbsent?: (devices: readonly string[]) => Promise<boolean>;
  readonly mediaAbsent?: (
    identity: string,
    owner: string,
    priorBootOnly?: boolean,
  ) => Promise<boolean>;
  release(): Promise<void>;
}

export interface MacosManagedMountRouteRequest {
  readonly path: string;
  readonly parentIdentity: string;
  readonly directoryIdentity: string;
}

export interface MacosManagedMountRoute {
  recheck(phase: 'mounted' | 'unmounted'): Promise<boolean>;
  openTeardown(request: MacosManagedTeardownRequest): Promise<MacosManagedTeardown>;
  release(): void;
}

export interface MacosManagedTeardownRequest {
  readonly mountPath: string;
  readonly mountIdentity: string;
  readonly mountedDevice: string;
  readonly wholeDisk: string;
  readonly imageIdentity: string;
  readonly imagePid: number;
  readonly backingOwner: string;
}

export interface MacosManagedTeardown {
  readonly media: string;
  ownsDeviceBindings(devices: readonly string[]): Promise<boolean>;
  run(phase: 'unmount' | 'eject'): Promise<'unmounted' | 'ejected' | 'busy' | 'uncertain'>;
  retireCheckoutChild(): Promise<void>;
  prepareCheckout(
    request: MacosManagedCheckoutRequest,
    signal: AbortSignal,
  ): Promise<MacosManagedCheckoutPreparation>;
  publishCheckout(
    proof: MacosManagedCheckoutPreparation,
    signal: AbortSignal,
    recoveryOperation?: string,
  ): Promise<string>;
  release(): void;
}

export class MacosCheckoutChildUnconfirmed extends HostDeniedError {
  constructor() {
    super('The managed checkout is waiting for its Git process to stop.');
  }
}

interface MacosManagedCheckoutPreparation {
  readonly identity: string;
  readonly digest: string;
}

interface MacosManagedCheckoutRequest {
  readonly privateVolumeOnly?: true;
  readonly source: string;
  readonly sourceIdentity?: string;
  readonly revision: string;
  readonly imageSizeMib?: number;
  readonly operation: string;
  readonly git: string;
  readonly gitIdentity: string;
}

function macosTeardownPort(
  addon: NativeMetadataProtocol,
  lease: unknown,
): Pick<
  MacosProjectDirectoryLease,
  'openMountRoute' | 'attachmentBoot' | 'mediaAbsent' | 'devicesAbsent' | 'supportsCheckout'
> {
  const open = addon.openMacosManagedTeardown;
  const openRoute = addon.openMacosManagedMountRoute;
  const checkRoute = addon.checkMacosManagedMountRoute;
  const releaseRoute = addon.releaseMacosManagedMountRoute;
  const step = addon.stepMacosManagedTeardown;
  const prepareCheckout = addon.prepareMacosManagedCheckout;
  const publishCheckout = addon.publishMacosManagedCheckout;
  const createCancellation = addon.createWriteCancellation;
  const cancel = addon.cancelWrite;
  const release = addon.releaseMacosManagedTeardown;
  const retire = addon.retireMacosManagedCheckoutChild;
  const supported = addon.supportsMacosManagedTeardown;
  const supportsCheckout = addon.supportsMacosManagedCheckout;
  const identity = addon.readMacosManagedTeardownIdentity;
  const devices = addon.checkMacosTeardownDeviceBindings;
  const readBoot = addon.readMacosManagedBoot;
  const absent = addon.macosManagedMediaAbsent;
  const namesAbsent = addon.macosManagedDevicesAbsent;
  if (
    typeof open !== 'function' ||
    typeof openRoute !== 'function' ||
    typeof checkRoute !== 'function' ||
    typeof releaseRoute !== 'function' ||
    typeof step !== 'function' ||
    typeof prepareCheckout !== 'function' ||
    typeof publishCheckout !== 'function' ||
    typeof createCancellation !== 'function' ||
    typeof cancel !== 'function' ||
    typeof release !== 'function' ||
    typeof retire !== 'function' ||
    typeof supported !== 'function' ||
    typeof supportsCheckout !== 'function' ||
    typeof identity !== 'function' ||
    typeof devices !== 'function' ||
    typeof readBoot !== 'function' ||
    typeof absent !== 'function' ||
    typeof namesAbsent !== 'function'
  )
    return {};
  let attachmentBoot: unknown;
  let checkoutSupported: boolean;
  try {
    if (supported.call(addon) !== true) return {};
    checkoutSupported = supportsCheckout.call(addon) === true;
    attachmentBoot = readBoot.call(addon);
    if (
      typeof attachmentBoot !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(attachmentBoot)
    )
      return {};
  } catch {
    return {};
  }
  const failed = () => new HostDeniedError('managed macOS project teardown is unavailable');
  const validIdentity = (value: string) =>
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?::\d{1,20}){3}$/iu.test(value);
  const validNames = (paths: readonly string[]) =>
    paths.length > 0 &&
    paths.length <= 32 &&
    paths.every(
      (path) => /^\/dev\/disk[0-9]{1,10}(?:s[0-9]{1,10})*$/u.test(path) && path.length <= 64,
    );
  const checkout = async (run: (token: unknown) => Promise<unknown>, signal: AbortSignal) => {
    signal.throwIfAborted();
    const token = createCancellation.call(addon);
    const stop = () => cancel.call(addon, token);
    signal.addEventListener('abort', stop, { once: true });
    try {
      signal.throwIfAborted();
      return await run(token);
    } catch {
      signal.throwIfAborted();
      throw new HostDeniedError('the macOS checkout could not be verified');
    } finally {
      signal.removeEventListener('abort', stop);
    }
  };
  const openTeardown = async (
    route: unknown,
    request: MacosManagedTeardownRequest,
  ): Promise<MacosManagedTeardown> => {
    const handle = await open.call(addon, lease, route, request).catch(() => {
      throw failed();
    });
    const media = identity.call(addon, handle);
    if (typeof media !== 'string' || !validIdentity(media)) {
      release.call(addon, handle);
      throw failed();
    }
    return {
      media,
      async retireCheckoutChild() {
        if ((await retire.call(addon, handle).catch(() => undefined)) !== true)
          throw new MacosCheckoutChildUnconfirmed();
      },
      async prepareCheckout(request, signal) {
        const proof = await checkout(
          (token) => prepareCheckout.call(addon, handle, request, token),
          signal,
        );
        if (
          typeof proof !== 'object' ||
          proof === null ||
          !('identity' in proof) ||
          typeof proof.identity !== 'string' ||
          !/^\d{1,20}:-?\d{1,30}$/u.test(proof.identity) ||
          !('digest' in proof) ||
          typeof proof.digest !== 'string' ||
          !/^[a-f0-9]{64}$/u.test(proof.digest)
        )
          throw failed();
        return { identity: proof.identity, digest: proof.digest };
      },
      async publishCheckout(proof, signal, recoveryOperation) {
        const result = await checkout(
          (token) => publishCheckout.call(addon, handle, proof, recoveryOperation, token),
          signal,
        );
        if (result !== proof.identity) throw failed();
        return proof.identity;
      },
      async ownsDeviceBindings(paths) {
        return (
          validNames(paths) &&
          (await devices.call(addon, handle, paths).catch(() => false)) === true
        );
      },
      async run(phase) {
        const result = await step.call(addon, handle, phase === 'eject').catch(() => {
          throw failed();
        });
        if (result === 'busy' || result === 'uncertain') return result;
        if (phase === 'unmount' && result === 'unmounted') return result;
        if (phase === 'eject' && result === 'ejected') return result;
        throw failed();
      },
      release() {
        if (release.call(addon, handle) !== true) throw failed();
      },
    };
  };
  return {
    attachmentBoot,
    supportsCheckout: checkoutSupported,
    async openMountRoute(request) {
      const route = await openRoute.call(addon, lease, request).catch(() => {
        throw failed();
      });
      let pending:
        | { readonly phase: 'mounted' | 'unmounted'; readonly check: Promise<boolean> }
        | undefined;
      return {
        recheck(phase) {
          if (pending !== undefined)
            return pending.phase === phase ? pending.check : Promise.resolve(false);
          const check = checkRoute
            .call(addon, route, phase === 'unmounted')
            .then(
              (valid) => valid === true,
              () => false,
            )
            .finally(() => {
              pending = undefined;
            });
          pending = { phase, check };
          return check;
        },
        openTeardown: (request) => openTeardown(route, request),
        release() {
          if (releaseRoute.call(addon, route) !== true) throw failed();
        },
      };
    },
    async devicesAbsent(paths) {
      return (
        validNames(paths) && (await namesAbsent.call(addon, paths).catch(() => false)) === true
      );
    },
    async mediaAbsent(value, owner, priorBootOnly = false) {
      return (
        validIdentity(value) &&
        (await absent.call(addon, value, owner, priorBootOnly).catch(() => false)) === true
      );
    },
  };
}

const MACOS_MANAGED_ADMISSION_VERSION = 21;

/** An incomplete native artifact cannot start the managed attachment operation. */
export async function macosImageBackingObserver(): Promise<
  ((fd: number, pid: number) => Promise<string | undefined>) | undefined
> {
  if (process.platform !== 'darwin') return undefined;
  try {
    const addon = await loadNativeMetadataProtocol();
    if (
      typeof addon.macosManagedAdmissionVersion !== 'function' ||
      addon.macosManagedAdmissionVersion() !== MACOS_MANAGED_ADMISSION_VERSION ||
      typeof addon.checkMacosImageBacking !== 'function' ||
      typeof addon.openMacosManagedAdmission !== 'function' ||
      typeof addon.recheckMacosManagedAdmission !== 'function' ||
      typeof addon.checkMacosManagedInputs !== 'function' ||
      typeof addon.releaseMacosManagedAdmission !== 'function'
    )
      return undefined;
    const observe = addon.checkMacosImageBacking.bind(addon);
    return async (fd, pid) => {
      const proof = await observe(fd, pid);
      return typeof proof === 'string' && /^\d{1,10}:\d{1,20}:\d{1,6}$/u.test(proof)
        ? proof
        : undefined;
    };
  } catch {
    return undefined;
  }
}

/** Own the verified project directory before the host opens enrollment records or an image. */
export async function claimMacosProjectDirectory(
  directory: string,
  expectedIdentity?: string,
): Promise<MacosProjectDirectoryLease | undefined> {
  if (process.platform !== 'darwin') return undefined;
  const unavailable = () => new HostDeniedError('managed macOS project custody is unavailable');
  try {
    if (directory.length > 4096 || Buffer.byteLength(directory) > 4096) throw unavailable();
    const addon = await loadNativeMetadataProtocol();
    if (
      typeof addon.macosManagedAdmissionVersion !== 'function' ||
      addon.macosManagedAdmissionVersion() !== MACOS_MANAGED_ADMISSION_VERSION
    )
      return undefined;
    const claim = addon.claimMacosProjectDirectory;
    const recheck = addon.recheckMacosProjectDirectory;
    const release = addon.releaseMacosProjectDirectory;
    if (
      typeof claim !== 'function' ||
      typeof recheck !== 'function' ||
      typeof release !== 'function'
    )
      return undefined;
    if (expectedIdentity !== undefined && expectedIdentity.length > 100) throw unavailable();
    const handle = await claim.call(addon, directory, expectedIdentity);
    const teardown = macosTeardownPort(addon, handle);
    let pending: Promise<boolean> | undefined;
    let disposal: Promise<void> | undefined;
    let closing = false;
    let valid = true;
    return {
      ...teardown,
      recheck() {
        if (closing || !valid) return Promise.resolve(false);
        pending ??= Promise.resolve()
          .then(async () => (await recheck.call(addon, handle)) === true)
          .catch(() => false)
          .then((verified) => {
            valid = verified;
            return verified && !closing;
          })
          .finally(() => {
            pending = undefined;
          });
        return pending;
      },
      release() {
        closing = true;
        disposal ??= Promise.resolve(pending)
          .then(() => {
            if (release.call(addon, handle) !== true) throw unavailable();
          })
          .catch(() => {
            disposal = undefined;
            throw unavailable();
          });
        return disposal;
      },
    };
  } catch {
    throw unavailable();
  }
}

const macosInputPhase = { prepare: 0, 'source-and-view': 1, source: 2 } as const;
type MacosCheck = 'routes' | keyof typeof macosInputPhase;

function boundedMacosAdmissionRequest(request: MacosManagedAdmissionRequest): boolean {
  const bounded = (value: string, limit: number) =>
    value.length > 0 && value.length <= limit && Buffer.byteLength(value) <= limit;
  return (
    (request.liveProject === undefined ||
      (request.recovery === undefined &&
        bounded(request.liveProject.root, 4096) &&
        bounded(request.liveProject.identity, 100) &&
        request.liveProject.paths.length <= 8192 &&
        request.liveProject.paths.every((path) => bounded(path, 4096)))) &&
    request.protectedPaths.length > 0 &&
    request.protectedPaths.length <= 128 &&
    bounded(request.mountedDevice, 64) &&
    bounded(request.imageIdentity, 100) &&
    bounded(request.mountIdentity, 100) &&
    (request.recovery === undefined ||
      [request.recovery.anchor, request.recovery.tree, request.recovery.scratch].every((value) =>
        /^\d{1,20}:-?\d{1,30}$/u.test(value),
      )) &&
    [request.imagePath, request.mountPath, request.checkout, request.view].every((path) =>
      bounded(path, 4096),
    ) &&
    request.protectedPaths.every((path) => bounded(path, 4096))
  );
}

/** Open only after the host has checked the owned image and the OS attachment. */
export async function openMacosManagedAdmission(
  request: MacosManagedAdmissionRequest,
): Promise<MacosManagedAdmission | undefined> {
  if (process.platform !== 'darwin') return undefined;
  const unavailable = () => new HostDeniedError('managed macOS project admission is unavailable');
  try {
    const addon = await loadNativeMetadataProtocol();
    if (
      typeof addon.macosManagedAdmissionVersion !== 'function' ||
      addon.macosManagedAdmissionVersion() !== MACOS_MANAGED_ADMISSION_VERSION
    )
      return undefined;
    const open = addon.openMacosManagedAdmission;
    const recheck = addon.recheckMacosManagedAdmission;
    const checkInputs = addon.checkMacosManagedInputs;
    const readOutputs = addon.readMacosManagedOutputs;
    const prepareLaunch = addon.prepareMacosManagedLaunch;
    const recheckLaunch = addon.recheckMacosManagedLaunch;
    const verifyWorkload = addon.verifyMacosManagedWorkload;
    const releaseLaunch = addon.releaseMacosManagedLaunch;
    const clearView = addon.clearMacosManagedView;
    const release = addon.releaseMacosManagedAdmission;
    if (
      typeof open !== 'function' ||
      typeof recheck !== 'function' ||
      typeof checkInputs !== 'function' ||
      typeof readOutputs !== 'function' ||
      typeof prepareLaunch !== 'function' ||
      typeof recheckLaunch !== 'function' ||
      typeof verifyWorkload !== 'function' ||
      typeof releaseLaunch !== 'function' ||
      typeof clearView !== 'function' ||
      typeof addon.checkMacosManagedExistingWrite !== 'function' ||
      typeof addon.checkMacosManagedNewWrite !== 'function' ||
      typeof release !== 'function'
    )
      return undefined;
    if (!boundedMacosAdmissionRequest(request)) throw unavailable();
    const handle = await open.call(addon, request);
    let pending: { check: MacosCheck; deadline?: number; result: Promise<boolean> } | undefined;
    let pendingOutputs: Promise<readonly MacosManagedOutput[]> | undefined;
    let pendingLaunch: Promise<MacosManagedLaunchReceipt> | undefined;
    let launchCheck: Promise<unknown> | undefined;
    let clearing: Promise<void> | undefined;
    let disposal: Promise<void> | undefined;
    let closing = false;
    let valid = true;
    const verify = async (check: MacosCheck, deadline?: number) => {
      let verified: boolean;
      try {
        const remaining =
          deadline === undefined
            ? undefined
            : Math.min(3000, Math.floor(deadline - performance.now()));
        if (remaining !== undefined && !(remaining >= 1)) return false;
        verified =
          (await (check === 'routes'
            ? recheck.call(addon, handle)
            : checkInputs.call(addon, handle, macosInputPhase[check], remaining))) === true;
      } catch {
        verified = false;
      }
      if (check === 'routes' && !verified) valid = false;
      return verified && !closing && (deadline === undefined || performance.now() < deadline);
    };
    const run = (check: MacosCheck, deadline?: number) => {
      if (
        closing ||
        !valid ||
        pendingOutputs !== undefined ||
        pendingLaunch !== undefined ||
        launchCheck !== undefined ||
        clearing !== undefined
      )
        return Promise.resolve(false);
      if (pending !== undefined)
        return pending.check === check && pending.deadline === deadline
          ? pending.result
          : Promise.resolve(false);
      const result = verify(check, deadline).finally(() => {
        pending = undefined;
      });
      pending = { check, ...(deadline === undefined ? {} : { deadline }), result };
      return result;
    };
    const checkLaunch = (deadline: number, observe: (remainingMs: number) => Promise<unknown>) => {
      const remainingMs = Math.min(3000, Math.floor(deadline - performance.now()));
      if (
        closing ||
        !valid ||
        pending !== undefined ||
        pendingOutputs !== undefined ||
        pendingLaunch !== undefined ||
        launchCheck !== undefined ||
        clearing !== undefined ||
        !(remainingMs >= 1)
      )
        return Promise.resolve(undefined);
      const result = observe(remainingMs)
        .then((verified) => (!closing && performance.now() < deadline ? verified : undefined))
        .finally(() => {
          launchCheck = undefined;
        });
      launchCheck = result;
      return result;
    };
    return {
      recheck: () => run('routes'),
      prepareInputs: (deadline) => run('prepare', deadline),
      recheckInputs: (scope, deadline) => run(scope, deadline),
      readOutputs(deadline, signal) {
        const remainingMs = Math.min(3000, Math.floor(deadline - performance.now()));
        if (
          closing ||
          !valid ||
          pending !== undefined ||
          pendingOutputs !== undefined ||
          pendingLaunch !== undefined ||
          launchCheck !== undefined ||
          clearing !== undefined ||
          signal?.aborted === true ||
          !(remainingMs >= 1)
        )
          return Promise.reject(unavailable());
        const result = readOutputs
          .call(addon, handle, remainingMs)
          .then((outputs) => {
            if (
              closing ||
              signal?.aborted === true ||
              performance.now() >= deadline ||
              !Array.isArray(outputs) ||
              !outputs.every(isMacosManagedOutput)
            )
              throw unavailable();
            return outputs;
          })
          .finally(() => {
            pendingOutputs = undefined;
          });
        pendingOutputs = result;
        return result;
      },
      prepareLaunch(cwd, executable, node, deadline) {
        const remainingMs = Math.min(3000, Math.floor(deadline - performance.now()));
        if (
          closing ||
          !valid ||
          pending !== undefined ||
          pendingOutputs !== undefined ||
          pendingLaunch !== undefined ||
          launchCheck !== undefined ||
          clearing !== undefined ||
          !(remainingMs >= 1)
        )
          return Promise.reject(unavailable());
        const result = prepareLaunch
          .call(addon, handle, cwd, executable, node, remainingMs)
          .then((receipt) => {
            if (closing || !isMacosManagedLaunchReceipt(receipt)) throw unavailable();
            return receipt;
          })
          .finally(() => {
            pendingLaunch = undefined;
          });
        pendingLaunch = result;
        return result;
      },
      recheckLaunch: (deadline) =>
        checkLaunch(deadline, (remaining) => recheckLaunch.call(addon, handle, remaining)).then(
          (verified) => verified === true,
        ),
      async verifyWorkload(pid, deadline) {
        if (!Number.isInteger(pid) || pid < 2 || pid > 0x7fffffff) return undefined;
        const stamp = await checkLaunch(deadline, (remaining) =>
          verifyWorkload.call(addon, handle, pid, remaining),
        );
        if (
          typeof stamp !== 'string' ||
          !stamp.startsWith(`${String(pid)}:`) ||
          !/^\d{1,10}:\d{1,20}:\d{1,6}$/u.test(stamp)
        )
          return undefined;
        return stamp;
      },
      releaseLaunch() {
        if (releaseLaunch.call(addon, handle) !== true) throw unavailable();
      },
      clearView(scope) {
        if (
          closing ||
          !valid ||
          pending !== undefined ||
          pendingOutputs !== undefined ||
          pendingLaunch !== undefined ||
          launchCheck !== undefined ||
          clearing !== undefined
        )
          return Promise.reject(unavailable());
        const result = clearView
          .call(
            addon,
            handle,
            scope === 'scratch',
            scope === 'recovery-contents' ? 1 : scope === 'empty-anchor' ? 2 : undefined,
          )
          .then((cleared) => {
            if (cleared !== true) throw unavailable();
          })
          .finally(() => {
            clearing = undefined;
          });
        clearing = result;
        return result;
      },
      release() {
        closing = true;
        disposal ??= Promise.allSettled([
          pending?.result,
          pendingOutputs,
          pendingLaunch,
          launchCheck,
          clearing,
        ])
          .then(() => {
            if (release.call(addon, handle) !== true) throw unavailable();
          })
          .catch(() => {
            disposal = undefined;
            throw unavailable();
          });
        return disposal;
      },
    };
  } catch {
    throw unavailable();
  }
}

/** Host-private opaque handles; callers own every returned native promise until it settles. */
export interface NativeMetadataWriteAdapter extends NativeMetadataProtocol {
  requiresCreationMaskProbe(): unknown;
  createWriteCancellation(): unknown;
  cancelWrite(cancellation: unknown): void;
  recoverMetadataStaging(home: string, cancellation: unknown): Promise<unknown>;
  prepareExistingMetadata(
    path: string,
    append: boolean,
    mask: number | undefined,
  ): Promise<unknown>;
  existingMetadataIdentity(prepared: unknown): Promise<unknown>;
  releaseExistingMetadata(prepared: unknown): Promise<unknown>;
  prepareNewMetadata(path: string, mask: number | undefined): Promise<unknown>;
  preparePrivateNewMetadata?(
    path: string,
    mask: number | undefined,
    parentDevice: string,
    parentInode: string,
  ): Promise<unknown>;
  recheckNewMetadata(prepared: unknown, mask: number | undefined): Promise<unknown>;
  releaseNewMetadata(prepared: unknown): Promise<unknown>;
  stageExistingMetadata(
    prepared: unknown,
    home: string,
    before: Buffer,
    after: Buffer,
    nonce: string,
    mask: number | undefined,
    cancellation: unknown,
  ): Promise<unknown>;
  stageNewMetadata(
    prepared: unknown,
    home: string,
    after: Buffer,
    nonce: string,
    mask: number | undefined,
    cancellation: unknown,
  ): Promise<unknown>;
  publishMetadata(
    stage: unknown,
    mask: number | undefined,
    cancellation: unknown,
  ): Promise<unknown>;
  releaseMetadataStage(stage: unknown): Promise<unknown>;
  verifyUndoRestoreProfile?(stage: unknown, profile: NativeUndoMetadataProfile): Promise<unknown>;
}

export interface NativeUndoMetadataProfile {
  readonly uid: number;
  readonly gid: number;
  readonly mode: number;
}

export function readNativeUndoMetadataProfile(
  value: unknown,
): NativeUndoMetadataProfile | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (
    !('uid' in value) ||
    typeof value.uid !== 'number' ||
    !Number.isInteger(value.uid) ||
    value.uid < 0 ||
    value.uid > 0xffffffff ||
    !('gid' in value) ||
    typeof value.gid !== 'number' ||
    !Number.isInteger(value.gid) ||
    value.gid < 0 ||
    value.gid > 0xffffffff ||
    !('mode' in value) ||
    typeof value.mode !== 'number' ||
    !Number.isInteger(value.mode) ||
    value.mode < 0 ||
    value.mode > 0o777
  )
    return undefined;
  return { uid: value.uid, gid: value.gid, mode: value.mode };
}

export interface NativeStructuralParent {
  readonly path: string;
  readonly dev: string;
  readonly ino: string;
  readonly birthNs: string;
}

export interface NativeStructuralObject {
  readonly dev: string;
  readonly ino: string;
  readonly birthNs: string;
  readonly size: string;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
}

export interface NativeStructuralTarget {
  readonly parent: NativeStructuralParent;
  readonly name: string;
  readonly caseOnly: boolean;
}

export interface NativeSkillPublicationEntry {
  readonly parts: readonly string[];
  readonly expected: NativeStructuralObject;
  readonly directory: boolean;
}

export interface NativeSkillManifestPublication {
  readonly expected: NativeStructuralObject;
  readonly entries: readonly NativeSkillPublicationEntry[];
}

export interface NativeStructuralAdapter extends NativeMetadataWriteAdapter {
  prepareSkillNewMetadata?(
    path: string,
    mask: number | undefined,
    parent: Omit<NativeStructuralParent, 'path'>,
    executable: boolean,
  ): Promise<unknown>;
  publishSkillManifest?(
    stage: unknown,
    mask: number | undefined,
    cancellation: unknown,
    skill: NativeSkillManifestPublication,
  ): Promise<unknown>;
  publishSkillDirectory?(
    parent: NativeStructuralParent,
    stage: string,
    expected: NativeStructuralObject,
    target: string,
    entries: readonly NativeSkillPublicationEntry[],
    cancellation: unknown,
  ): Promise<unknown>;
  makeCheckedDirectory?(
    parent: NativeStructuralParent,
    component: string,
    mask: number | undefined,
    cancellation: unknown,
  ): Promise<unknown>;
  applyStructuralChange(
    parent: NativeStructuralParent,
    source: string,
    expected: NativeStructuralObject,
    before: Buffer | undefined,
    destination: NativeStructuralTarget | undefined,
    directory: boolean,
    cancellation: unknown,
    profile?: NativeUndoMetadataProfile,
    mask?: number,
  ): Promise<unknown>;
  undoDeleteProfile?(
    parent: NativeStructuralParent,
    source: string,
    expected: NativeStructuralObject,
    mask: number | undefined,
  ): Promise<unknown>;
}

export function supportsStructuralChanges(
  adapter: NativeMetadataWriteAdapter,
): adapter is NativeStructuralAdapter {
  return 'applyStructuralChange' in adapter && typeof adapter.applyStructuralChange === 'function';
}

function isNativeMetadataWriteAdapter(value: unknown): value is NativeMetadataWriteAdapter {
  return (
    isNativeMetadataProtocol(value) &&
    'requiresCreationMaskProbe' in value &&
    typeof value.requiresCreationMaskProbe === 'function' &&
    'createWriteCancellation' in value &&
    typeof value.createWriteCancellation === 'function' &&
    'cancelWrite' in value &&
    typeof value.cancelWrite === 'function' &&
    'recoverMetadataStaging' in value &&
    typeof value.recoverMetadataStaging === 'function' &&
    'prepareExistingMetadata' in value &&
    typeof value.prepareExistingMetadata === 'function' &&
    'existingMetadataIdentity' in value &&
    typeof value.existingMetadataIdentity === 'function' &&
    'releaseExistingMetadata' in value &&
    typeof value.releaseExistingMetadata === 'function' &&
    'prepareNewMetadata' in value &&
    typeof value.prepareNewMetadata === 'function' &&
    'recheckNewMetadata' in value &&
    typeof value.recheckNewMetadata === 'function' &&
    'releaseNewMetadata' in value &&
    typeof value.releaseNewMetadata === 'function' &&
    'stageExistingMetadata' in value &&
    typeof value.stageExistingMetadata === 'function' &&
    'stageNewMetadata' in value &&
    typeof value.stageNewMetadata === 'function' &&
    'publishMetadata' in value &&
    typeof value.publishMetadata === 'function' &&
    'releaseMetadataStage' in value &&
    typeof value.releaseMetadataStage === 'function'
  );
}

/** Resolves the fixed asset only; this does not itself authorize enabling a profile. */
export async function loadNativeMetadataWriteAdapter(): Promise<NativeMetadataWriteAdapter> {
  const adapter = await loadNativeMetadataProtocol();
  if (!isNativeMetadataWriteAdapter(adapter)) {
    throw new HostDeniedError('filesystem metadata protection is unavailable');
  }
  return adapter;
}

import { loadNativeMetadataProtocol } from '../engine/tool-host/fs-native-metadata.js';

export interface ClockSample {
  readonly wall: number;
  readonly elapsed: number;
}
export interface ManagedEntry {
  readonly id: string;
  readonly bytes: number;
  readonly body: Buffer;
}
export interface FolderView {
  readonly id: string;
  readonly names: readonly string[];
}
export interface Publication {
  readonly target: boolean;
  readonly name: string;
  readonly prior: string;
  readonly stage: string;
  readonly identity: string;
  readonly grant: string;
  readonly body: Buffer;
  readonly earliest: number;
  readonly deadline: number;
  readonly elapsedLimit: number;
}
declare const token: unique symbol;
export interface Guard {
  readonly [token]: 'guard';
}
export interface Claim {
  readonly [token]: 'claim';
}

/** Synchronous methods run only in the isolated child. No filesystem value
 * or external handle belongs in the parent, business events or reports. */
export interface DiagnosticNative {
  diagnoseBegin(home: string, init: boolean): Guard;
  diagnoseEnd(guard: Guard): void;
  diagnoseParent(path: string): string;
  diagnoseDestination(path: string): string;
  diagnoseAttach(guard: Guard, path: string, parent: string, init: boolean): void;
  diagnoseInspect(guard: Guard, target: boolean): FolderView;
  diagnoseRead(guard: Guard, target: boolean, name: string, contents: boolean): ManagedEntry | null;
  diagnoseReserve(guard: Guard, target: boolean, name: string): string;
  diagnoseClaim(guard: Guard, name: string, id: string): Claim;
  diagnoseRelease(claim: Claim): void;
  diagnoseRemove(guard: Guard, target: boolean, name: string, id: string): void;
  diagnoseProbe(guard: Guard, name: string, id: string): void;
  diagnoseClock(): ClockSample;
  diagnoseCommit(guard: Guard, op: Publication): void;
  diagnoseConfirm(guard: Guard, target: boolean, name: string, id: string): void;
}
const methods: Record<keyof DiagnosticNative, true> = {
  diagnoseBegin: true,
  diagnoseEnd: true,
  diagnoseParent: true,
  diagnoseDestination: true,
  diagnoseAttach: true,
  diagnoseInspect: true,
  diagnoseRead: true,
  diagnoseReserve: true,
  diagnoseClaim: true,
  diagnoseRelease: true,
  diagnoseRemove: true,
  diagnoseProbe: true,
  diagnoseClock: true,
  diagnoseCommit: true,
  diagnoseConfirm: true,
};
function supported(value: unknown): value is DiagnosticNative {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(methods).every(
      (name) => typeof Object.getOwnPropertyDescriptor(value, name)?.value === 'function',
    )
  );
}
export async function diagnosticNative(): Promise<DiagnosticNative> {
  const protocol = await loadNativeMetadataProtocol();
  if (!supported(protocol)) throw new Error('Private diagnostic storage unavailable');
  return protocol;
}

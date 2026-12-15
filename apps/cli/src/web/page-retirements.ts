import { fsyncSync } from 'node:fs';
import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import {
  instructionStateChild,
  instructionStateDirectory,
  syncStateDirectory,
  withStateFile,
} from '../instructions/owned-state.js';
import { permissionConflict } from '../mcp/anchored-permission.js';
import { mcpDigest } from '../mcp/authority-store.js';

// A failed launch has no owner to retry a blocked removal. Record only
// negative evidence, never a replacement decision or a host name. These
// empty markers are idempotent and independent of the operator claim.
// All grants, changes of generation and admissions still take that claim.
function directory(home: string, create: boolean) {
  const check = checkedPermissionStateSync();
  const operator = instructionStateDirectory(home, create, undefined, undefined, (fd, path) =>
    check?.(fd, path, false),
  );
  if (!operator) return undefined;
  const folder = instructionStateChild(operator, 'page-retirements-v1', create);
  if (create) syncStateDirectory(operator);
  return folder;
}
const marker = (generation: string) => mcpDigest(['retired-page-generation', generation]);

export function retiredPages(home: string, hosts: Record<string, string>) {
  const folder = directory(home, false);
  if (!folder) return hosts;
  const retained = { ...hosts };
  for (const [digest, generation] of Object.entries(hosts)) {
    if (withStateFile(folder, marker(generation), 'read', () => true)) delete retained[digest];
  }
  return retained;
}

export function recordRetirements(home: string, removed: readonly string[]) {
  if (!removed.length) return;
  const folder = directory(home, true);
  if (!folder) return permissionConflict();
  for (const generation of removed) {
    withStateFile(folder, marker(generation), 'append', ({ fd, path }) => {
      checkedPermissionStateSync()?.(fd, path, false);
      fsyncSync(fd);
    });
  }
  syncStateDirectory(folder);
}

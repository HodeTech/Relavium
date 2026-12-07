import { randomUUID } from 'node:crypto';
import { lstatSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { McpAuthorityDatabaseError } from '@relavium/db';

import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import {
  appendStateFile,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
} from '../instructions/owned-state.js';

const HEX = /^[0-9a-f]{64}$/u;

function folder(home: string, create: boolean) {
  const check = checkedPermissionStateSync();
  const operator = instructionStateDirectory(home, create, undefined, undefined, (fd, path) =>
    check?.(fd, path, false),
  );
  return operator === undefined
    ? undefined
    : instructionStateChild(operator, 'mcp-attachment-anchors-v1', create);
}

/** A restored authority database cannot assert a different attachment from this independently owned marker. */
export function readMcpAttachmentAnchor(home: string, subject: string): string | undefined {
  if (!HEX.test(subject)) return undefined;
  try {
    const directory = folder(home, false);
    if (directory === undefined) return undefined;
    return withStateFile(directory, subject, 'read', (file) => {
      checkedPermissionStateSync()?.(file.fd, file.path, false);
      const value = Buffer.from(readStateFile(file, 64).bytes).toString('utf8');
      return HEX.test(value) ? value : undefined;
    });
  } catch {
    return undefined;
  }
}

/** Publish before the new decision while holding the operator claim. A partial write can only disarm. */
export function publishMcpAttachmentAnchor(
  home: string,
  subject: string,
  digest: string,
  verify: () => void,
): void {
  if (!HEX.test(subject) || !HEX.test(digest)) throw new McpAuthorityDatabaseError('unavailable');
  const directory = folder(home, true);
  if (directory === undefined) throw new McpAuthorityDatabaseError('unavailable');
  const name = '.pending-' + randomUUID();
  const published = withStateFile(directory, name, 'new', (file) => {
    let renamed = false;
    try {
      checkedPermissionStateSync()?.(file.fd, file.path, false);
      const info = appendStateFile(file, file.stat, [Buffer.from(digest, 'ascii')]);
      verify();
      assertStateFilePath(directory, file.path, info);
      renameSync(file.path, join(directory.path, subject));
      renamed = true;
      syncStateDirectory(directory);
      return true;
    } finally {
      if (!renamed) {
        const current = lstatSync(file.path, { bigint: true, throwIfNoEntry: false });
        if (current?.dev === file.stat.dev && current.ino === file.stat.ino) unlinkSync(file.path);
      }
    }
  });
  if (published !== true || readMcpAttachmentAnchor(home, subject) !== digest)
    throw new McpAuthorityDatabaseError('unavailable');
}

import { createHash, randomUUID } from 'node:crypto';
import { fstatSync, lstatSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { McpAuthorityDatabaseError } from '@relavium/db';

import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import {
  appendStateFile,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  sameStateFileSnapshot,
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
  return mcpAttachmentAnchorReader(home)(subject);
}

/** Pin the owned marker directory once for a local projection across registrations. */
export function mcpAttachmentAnchorReader(home: string, allowMalformedDecision = false) {
  const directory = folder(home, false);
  return (subject: string): string | undefined => {
    if (!HEX.test(subject) || directory === undefined) return undefined;
    return withStateFile(directory, subject, 'read', (file) => {
      checkedPermissionStateSync()?.(file.fd, file.path, false);
      if (allowMalformedDecision && file.stat.size > 64n) {
        // The owned-state reader has verified the open descriptor and pathname.
        // A larger file can never be a proof. Bind withdrawal to this exact
        // file snapshot without allocating or reading an attacker-sized value.
        const stat = file.stat;
        const current = assertStateFilePath(directory, file.path, stat);
        if (
          !sameStateFileSnapshot(stat, current) ||
          !sameStateFileSnapshot(stat, fstatSync(file.fd, { bigint: true }))
        )
          throw new McpAuthorityDatabaseError('unavailable');
        const revision = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
        return 'oversize-' + createHash('sha256').update(revision).digest('hex');
      }
      const bytes = Buffer.from(readStateFile(file, 64).bytes);
      const value = bytes.toString('utf8');
      if (HEX.test(value)) return value;
      // Preserve a distinct revision for a malformed, verified private
      // decision file. Neither missing state nor a valid proof can match it.
      if (allowMalformedDecision)
        return 'invalid-' + createHash('sha256').update(bytes).digest('hex');
      throw new McpAuthorityDatabaseError('unavailable');
    });
  };
}

export function readMcpDecisionAnchor(home: string, subject: string) {
  return mcpAttachmentAnchorReader(home, true)(subject);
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

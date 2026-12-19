import { propagateFailure } from '../diagnostics/source.js';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createTitleAuthority, openTitleDatabase, titleDatabase, type Db } from '@relavium/db';
import { canonicalJson, type ChatTitleActivation } from '@relavium/shared';
import type { TitleRecipient } from '../providers/route-spending.js';
import { titleEntry } from '../process/title-entry.js';

const started = randomUUID();
function unavailable(stale = false): never {
  const error = new Error('Automatic chat titles unavailable.');
  throw stale ? propagateFailure(error) : error;
}
function identity(file: string) {
  const path = resolve(file);
  const directory = realpathSync.native(dirname(path));
  const current = lstatSync(path, { throwIfNoEntry: false });
  if (current && (!current.isFile() || current.nlink !== 1)) return unavailable();
  // Resolve the leaf too. Case and normalization aliases of one existing
  // operator file must see and withdraw exactly the same grant.
  const canonical = current ? realpathSync.native(path) : join(directory, basename(path));
  if (current) {
    const verified = lstatSync(canonical);
    if (
      !verified.isFile() ||
      verified.nlink !== 1 ||
      verified.dev !== current.dev ||
      verified.ino !== current.ino
    )
      return unavailable();
  }
  // Config saves replace the inode. Its canonical operator target, independent
  // of the project and recovery copies, remains constant across such saves.
  return createHash('sha256')
    .update(canonicalJson(['title-operator-v1', canonical]))
    .digest('hex');
}

export type TitleOperator = ReturnType<typeof titleOperator>;
export function titleOperator(db: Db, path: string, recipient: () => TitleRecipient | undefined) {
  function use<T>(
    operation: (authority: ReturnType<typeof createTitleAuthority>, operator: string) => T,
  ) {
    const pin = titleDatabase(db);
    const uid = process.getuid?.();
    if (!titleEntry() || uid === undefined || basename(pin.path) !== 'history.db')
      return unavailable();
    for (const file of [pin.path, dirname(pin.path)]) {
      const stat = lstatSync(file);
      if (stat.uid !== uid || (stat.mode & 0o077) !== 0) return unavailable();
    }
    const client = openTitleDatabase(pin);
    try {
      return operation(createTitleAuthority(client.db), identity(path));
    } finally {
      client.sqlite.close();
    }
  }
  function read() {
    return use((authority, operator) => {
      const activation = authority.read(operator);
      let target: TitleRecipient | undefined;
      try {
        const live = recipient();
        if (live)
          target = Object.freeze({ ...live, deployment: Object.freeze({ ...live.deployment }) });
      } catch {
        /* Withdrawal is independent of the old connection. */
      }
      const grant = activation?.grant;
      const enabled =
        !!target &&
        grant?.process === started &&
        grant.connection === target.connection &&
        canonicalJson(grant.deployment) === canonicalJson(target.deployment);
      return {
        operator,
        process: started,
        target,
        enabled,
        active: !!grant,
        generation: activation?.generation ?? null,
      };
    });
  }
  function change(before: ReturnType<typeof read>, enable: boolean) {
    const now = read();
    if (
      before.operator !== now.operator ||
      before.generation !== now.generation ||
      (enable &&
        (!before.target ||
          !now.target ||
          canonicalJson(before.target) !== canonicalJson(now.target)))
    )
      return unavailable(true);
    const grant: ChatTitleActivation['grant'] =
      enable && now.target
        ? { process: started, connection: now.target.connection, deployment: now.target.deployment }
        : null;
    return use((authority, operator) => {
      if (operator !== now.operator) return unavailable(true);
      return authority.replace(before.generation, { operator, grant });
    });
  }
  function matches(generation: string | null, expected?: string) {
    try {
      return use(
        (authority, operator) =>
          (expected === undefined || operator === expected) &&
          (authority.read(operator)?.generation ?? null) === generation,
      );
    } catch {
      return false;
    }
  }
  const unsupported =
    !process.getuid || !titleEntry()
      ? 'Model titles unavailable on this host. Use /rename locally.'
      : undefined;
  return { read, change, matches, ...(unsupported ? { unsupported } : {}) };
}

export function freshTitleGeneration(
  db: Db,
  path: string,
  recipient: (() => TitleRecipient | undefined) | undefined,
) {
  try {
    if (!recipient) return;
    const status = titleOperator(db, path, recipient).read();
    return status.enabled ? (status.generation ?? undefined) : undefined;
  } catch {
    return undefined;
  }
}

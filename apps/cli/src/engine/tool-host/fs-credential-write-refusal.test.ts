/**
 * A write whose path text names a credential or secret store returns to the model, for every file tool that writes (ADR-0174 §3.6, ADR-0117):
 * the same fixed text whether or not the target exists, decided on the path text alone, named after the tool that was called. What only
 * resolution reveals (a link into a store) stays fatal, and an ordinary path is not touched by any of it.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNodeFsCapability, FsScopeDeniedError, protectedPathRefusal } from './fs.js';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-credential-write-')));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function host() {
  const fs = createNodeFsCapability({
    operatorHomeDir: root,
    tier: 'sandboxed',
    workspaceDir: root,
    readOnly: false,
    structuralOperations: true,
  });
  if (fs.prepareWrite === undefined || fs.prepareStructural === undefined)
    throw new Error('The fixture has no prepared writes.');
  return { write: fs.prepareWrite.bind(fs), structural: fs.prepareStructural.bind(fs) };
}

async function refusalOf(attempt: Promise<unknown>): Promise<FsScopeDeniedError> {
  const error: unknown = await attempt.then(
    () => undefined,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(FsScopeDeniedError);
  return error as FsScopeDeniedError;
}

const CREDENTIAL_PATHS = ['.env', '.env.local', '.aws/credentials', '.ssh/id_rsa', '.npmrc'];

describe('every file tool that writes refuses a credential path named by its text, and the model is told', () => {
  it.each(CREDENTIAL_PATHS)('write_file and edit_file: %s', async (path) => {
    const { write } = host();
    const created = await refusalOf(write({ kind: 'write', path, content: 'x', createDirs: true }));
    expect(created.recoverable).toBe(true);
    expect(created.protectedWrite).toBe(true);
    expect(created.message).toBe(protectedPathRefusal('write_file'));
    const edited = await refusalOf(write({ kind: 'edit', path, oldString: 'a', newString: 'b' }));
    expect(edited.recoverable).toBe(true);
    expect(edited.message).toBe(protectedPathRefusal('edit_file'));
    expect(existsSync(join(root, path))).toBe(false);
  });

  it.each(CREDENTIAL_PATHS)(
    'make_directory, delete_file and both ends of move_file: %s',
    async (path) => {
      const { structural } = host();
      await writeFile(join(root, 'plain.txt'), 'x');
      const made = await refusalOf(structural({ kind: 'mkdir', path }));
      expect(made.message).toBe(protectedPathRefusal('make_directory'));
      const deleted = await refusalOf(structural({ kind: 'delete', path }));
      expect(deleted.message).toBe(protectedPathRefusal('delete_file'));
      const into = await refusalOf(structural({ kind: 'move', from: 'plain.txt', to: path }));
      expect(into.message).toBe(protectedPathRefusal('move_file'));
      const out = await refusalOf(structural({ kind: 'move', from: path, to: 'other.txt' }));
      expect(out.message).toBe(protectedPathRefusal('move_file'));
      for (const refusal of [made, deleted, into, out]) expect(refusal.recoverable).toBe(true);
      expect(existsSync(join(root, path))).toBe(false);
      expect(existsSync(join(root, 'other.txt'))).toBe(false);
    },
  );

  it('says the same words whether or not the target exists, and never names the store or the target', async () => {
    const { write } = host();
    const missing = await refusalOf(write({ kind: 'write', path: '.env', content: 'x' }));
    await writeFile(join(root, '.env'), 'SECRET=1');
    const existing = await refusalOf(write({ kind: 'write', path: '.env', content: 'x' }));
    expect(existing.message).toBe(missing.message);
    expect(existing.recoverable).toBe(missing.recoverable);
    expect(missing.message).not.toMatch(/\.env|credential|secret|\.aws|\.ssh/iu);
  });

  it('the protected lexical arm and the credential arm say one text', async () => {
    const { write } = host();
    const lexical = await refusalOf(write({ kind: 'write', path: '.git/config', content: 'x' }));
    const credential = await refusalOf(write({ kind: 'write', path: '.env', content: 'x' }));
    expect(credential.message).toBe(lexical.message);
  });

  it('the operator skill store is not a credential path: a write there stays fatal, whatever the file is called', async () => {
    const operator = join(root, 'operator');
    const store = join(operator, '.agents', 'skills', 'fixture');
    await mkdir(store, { recursive: true });
    const fs = createNodeFsCapability({
      operatorHomeDir: operator,
      tier: 'full',
      workspaceDir: root,
      readOnly: false,
      structuralOperations: true,
    });
    if (fs.prepareWrite === undefined) throw new Error('The fixture has no prepared writes.');
    for (const name of ['notes.md', '.env']) {
      const refusal = await refusalOf(
        fs.prepareWrite({ kind: 'write', path: join(store, name), content: 'x' }),
      );
      expect(refusal.recoverable, name).toBe(false);
      expect(refusal.message, name).not.toBe(protectedPathRefusal('write_file'));
      expect(existsSync(join(store, name)), name).toBe(false);
    }
  });

  it('control: an ordinary path is prepared as before', async () => {
    const { write, structural } = host();
    const prepared = await write({ kind: 'write', path: 'notes.txt', content: 'x' });
    await prepared.release();
    const directory = await structural({ kind: 'mkdir', path: 'docs' });
    await directory.release?.();
  });

  it.skipIf(process.platform === 'win32')(
    'a link into a credential store, which only resolution reveals, stays fatal',
    async () => {
      await mkdir(join(root, '.aws'));
      await symlink(join(root, '.aws'), join(root, 'innocent'), 'dir');
      const { write } = host();
      const error = await refusalOf(
        write({ kind: 'write', path: 'innocent/credentials', content: 'x' }),
      );
      expect(error.recoverable).toBe(false);
      expect(error.message).not.toBe(protectedPathRefusal('write_file'));
    },
  );
});

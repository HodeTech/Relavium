// Disposable post-smoke entry. Keep the native writer blocked through parent death.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';

if (process.send) {
  assert.equal(process.env.RELAVIUM_NATIVE_SESSION_FD, undefined);
  process.send('ready');
  const deadline = Date.now() + 15_000;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  while (!existsSync('release-writer') && Date.now() < deadline) Atomics.wait(wait, 0, 0, 20);
} else {
  await import('../../apps/cli/src/engine/fixtures/usage-coverage-crash-register.mjs');
  const { registerTitleEntry, DIAGNOSTIC_CHILD, TITLE_CHILD } =
    await import('../../apps/cli/src/process/title-entry.ts');
  const { forkWriter } = await import('../../apps/cli/src/process/writer-fork.ts');
  const fd = process.env.RELAVIUM_NATIVE_SESSION_FD;
  registerTitleEntry(process.argv[1]);
  assert.equal(process.env.RELAVIUM_NATIVE_SESSION_FD, undefined);
  // An ordinary subprocess may reuse the descriptor number, but never the lease.
  execFileSync(process.execPath, [
    '-e',
    `const fs=require("node:fs");
     const lock=fs.statSync(process.argv[2], {bigint:true});
     let f;
     try { f=fs.fstatSync(Number(process.argv[1]), {bigint:true}); } catch {}
     if (f && f.dev === lock.dev && f.ino === lock.ino) process.exit(1);`,
    fd,
    process.env.HOME + '/.local/share/relavium-native/sessions',
  ]);
  const child = forkWriter(process.argv[2] === 'title' ? TITLE_CHILD : DIAGNOSTIC_CHILD, 'test');
  child.once('message', (message) => process.stdout.write(message + '\n'));
}

// A child process for the ADR-0073 / #99 two-process migration race (migrate-lock.e2e.test.ts). It opens a
// FRESH, UNMIGRATED `history.db` via the BUILT `@relavium/db`. Only the migrate barrier runs migrations. Two children
// starting together exercise the real cross-process race a single Node process cannot reproduce: drizzle's
// migrator decides what to apply in a `SELECT` outside its own transaction, so without the lock both children
// conclude the full set is pending, one commits, and the other dies on a duplicate `CREATE TABLE`.
//
// Each child reports READY at the selected barrier. Both must receive GO before attempting the race.
//
// argv: [node, thisFile, <abs path to @relavium/db dist index.js>, <shared db path>, open|migrate]
/* global process -- a Node child-process fixture (not TS source); it uses only this Node global. */
const [, , distPath, dbPath, barrier] = process.argv;

async function waitForBoth() {
  process.stdout.write('READY\n');
  let instruction = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) instruction += chunk;
  if (instruction !== 'GO\n') throw new Error('Expected migration race release.');
}

let client;
try {
  // test-harness mechanism: the child cannot use vitest's source resolution, so it imports the BUILT
  // @relavium/db by an argv-provided abs path. Not a seam bypass — @relavium/db carries no provider SDK.
  // eslint-disable-next-line no-restricted-syntax
  const { createClient, runMigrations } = await import(distPath);
  if (barrier === 'open') await waitForBoth();
  client = createClient(dbPath);
  if (barrier === 'migrate') {
    await waitForBoth();
    // The path engages the cross-process lock. The open-only race runs no migrations.
    runMigrations(client.db, { dbPath: client.path });
  }
  process.stdout.write('OK');
} finally {
  client?.sqlite.close();
}

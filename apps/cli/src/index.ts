#!/usr/bin/env node
import { DIAGNOSTIC_CHILD, TITLE_CHILD, registerTitleEntry } from './process/title-entry.js';
import { processIo } from './process/io.js';
import { startNativeCli } from './process/native-bootstrap.js';
import { terminalRendererPreparation } from './process/terminal-renderer.js';
import { setTerminalTitle } from './process/terminal-title.js';

if (process.argv[2] === DIAGNOSTIC_CHILD) {
  process.exitCode = 2;
  if (
    process.argv.length === 3 &&
    process.connected &&
    process.send &&
    process.execArgv.length === 0 &&
    process.env['RELAVIUM_DIAGNOSTIC_PARENT'] === String(process.ppid) &&
    /^[0-9a-f]{32}$/u.test(process.env['RELAVIUM_DIAGNOSTIC_CHANNEL'] ?? '')
  ) {
    try {
      process.exitCode = await (await import('./run.js')).runDiagnosticWorker();
    } catch {
      process.exitCode = 1;
    }
  }
  if (process.connected) process.disconnect();
} else if (process.argv[2] === TITLE_CHILD) {
  process.exitCode = 2;
  if (
    process.argv.length === 3 &&
    process.connected &&
    process.send &&
    process.execArgv.length === 0 &&
    process.env['RELAVIUM_TITLE_PARENT'] === String(process.ppid) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      process.env['RELAVIUM_TITLE_CHANNEL'] ?? '',
    )
  ) {
    try {
      process.exitCode = await (await import('./run.js')).runTitleAccountant();
    } catch {
      process.exitCode = 1;
    }
  }
  if (process.connected) process.disconnect();
} else {
  registerTitleEntry(import.meta.filename);
  const io = processIo();
  // The coordinator owns exitCode, including late background failures; never overwrite it after completion.
  await startNativeCli(process.argv, {
    ...io,
    prepareRenderer: terminalRendererPreparation(process.env, undefined, () =>
      setTerminalTitle(io, process),
    ),
  }).finished;
}

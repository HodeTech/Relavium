import { mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readDiagnosticLine, type DiagnosticSite } from '@relavium/shared';
import { DiagnosticController } from './controller.js';
import { diagnosticNative } from './native.js';
import { DiagnosticService } from './service.js';
import { duringCommand, type Slot } from './source.js';

export const recordingSupported = process.platform === 'darwin' || process.platform === 'linux';

/** Exercise a producer inside an invocation, including intake, canonical
 * serialization, private publication and an independent read after close. */
export const recordingCase: (name: string, work: () => Promise<void>) => void =
  it.runIf(recordingSupported);
export async function verifyRecording(
  expected: DiagnosticSite[],
  work: () => Promise<void> | void,
  slot: Slot = {},
) {
  const native = await diagnosticNative();
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'private-evidence-'));
  const service = new DiagnosticService(native, home);
  const current = new DiagnosticController(() => ({
    send: (request) => Promise.resolve(service.run(request)),
    close: () => Promise.resolve(service.close()),
  }));
  try {
    const before = await current.request({ kind: 'state' });
    if (before.kind !== 'view') throw new Error('missing fixture');
    const { settings, revision } = before.state;
    const review = await current.request({ kind: 'prepare', revision, settings, change: 'start' });
    if (review.kind !== 'review') throw new Error('missing review');
    const applied = await current.request({ kind: 'confirm', ticket: review.ticket });
    if (applied.kind !== 'view' || !applied.state.active) throw new Error('missing authority');
    slot.current = current;
    await duringCommand(slot, work);
    await current.drain();
    const files = readdirSync(settings.folder);
    const events = [];
    for (const file of files) {
      const text = readFileSync(join(settings.folder, file), 'utf8');
      expect(/sentinel|PRIVATE_|https?:\/\//iu.test(file + text)).toBe(false);
      expect((file + text).includes('\u001b')).toBe(false);
      if (!file.endsWith('.jsonl')) continue;
      expect(text.endsWith('\n')).toBe(true);
      for (const line of text.slice(0, -1).split('\n')) {
        const value = readDiagnosticLine(line);
        if (!value) throw new Error('noncanonical incident');
        events.push(value);
      }
    }
    expect(events.map((e) => e.site)).toEqual(expected);
    expect(current.health().saved).toBe(expected.length);
    return events;
  } finally {
    delete slot.current;
    await current.drain();
    service.close();
    rmSync(home, { recursive: true, force: true });
  }
}

/** Retain the original cross-platform assertions where a native recording is unsupported. */
export async function withRecordingCheck(
  expected: DiagnosticSite[],
  work: () => void | Promise<void>,
) {
  if (recordingSupported) await verifyRecording(expected, work);
  else await work();
}

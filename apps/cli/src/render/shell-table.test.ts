import { describe, it, expect } from 'vitest';
import { captureIo, OwnedTtyOutput } from '../test-support.js';
import { shellProgress } from '../process/terminal-display.js';
import { displayWidth } from './tui/viewport.js';
import { shellTable } from './shell-table.js';
import { runContinuation, runHeadline } from './run-result.js';
import { formatRunOutputs } from './run-outputs.js';

function screen(width: number) {
  const record = captureIo({ TERM: 'xterm', COLUMNS: String(width) });
  return { ...record, io: { ...record.io, stdoutIsTty: true, stdinIsTty: true } };
}

describe('shell reports', () => {
  it.each([40, 80, 100])('keeps complete rows in display cells at %i columns', (width) => {
    for (const total of [0, 1, 25, 26, 243]) {
      const { io, out, err } = screen(width);
      const row = shellTable(io, [
        ['Run', 36],
        ['Project', 18],
        ['Allowance', 16],
      ]);
      const money = '$0.00000001';
      const ids = Array.from(
        { length: total },
        (_, i) => 'work-' + String(i).padStart(4, '0') + (i === 25 ? '-' + 'x'.repeat(75) : ''),
      );
      for (const [i, id] of ids.entries()) row([id, i % 2 ? 'Café' : '予算\u001b[2J\n', money]);
      const lines = out().trimEnd().split('\n');
      expect(out().includes('\u001b')).toBe(false);
      expect(err()).toBe('');
      expect(out().split(money).length - 1).toBe(total);
      expect(out().match(/work-[0-9]+(?:-x+)?/gu) ?? []).toEqual(ids);
      if (!total) expect(out()).toBe('');
      else if (width >= 80) {
        const header = lines[0] ?? '';
        for (const line of lines.filter((line) => line.includes(money) && line.includes('work-')))
          expect(displayWidth(line.split(money)[0] ?? '')).toBe(
            displayWidth(header.split('Allowance')[0] ?? ''),
          );
      } else expect(out()).toContain('Allowance  ' + money);
    }
  });
  it('announces each destination once on the interactive error stream', () => {
    const policy = {
      cwd: '.',
      configPath: undefined,
      color: false,
      json: false,
      verbosity: 'normal' as const,
    };
    const { io, err, out } = screen(80);
    const redirected = new OwnedTtyOutput();
    redirected.isTTY = false;
    for (const fn of [
      shellProgress({ ...io, nativeStderr: redirected }, policy),
      shellProgress(io, { ...policy, verbosity: 'quiet' }),
      shellProgress(io, { ...policy, json: true }),
      shellProgress({ ...io, env: { ...io.env, CI: 'true' } }, policy),
      shellProgress({ ...io, stdoutIsTty: false }, policy),
      shellProgress({ ...io, stdinIsTty: false }, policy),
      shellProgress({ ...io, env: { TERM: 'dumb' } }, policy),
    ])
      fn('catalog');
    expect(err()).toBe('');
    const progress = shellProgress(io, policy);
    progress('catalog');
    progress('accounts');
    progress('accounts');
    progress('catalog');
    expect(err().match(/connected providers/gu)).toHaveLength(1);
    expect(err().match(/models\.dev/gu)).toHaveLength(1);
    expect(err().trimEnd().split('\n')).toHaveLength(2);
    expect(out()).toBe('');
  });
  it('only offers confirmed pending gates, with exact spend and no default decision', () => {
    const ids = Array.from({ length: 11 }, (_, i) => 'gate-' + String(i));
    const end = { outcome: 'paused' as const, pausedGateIds: ids };
    const notices = ids.map((gateId) => ({
      runId: 'run',
      nodeId: 'job',
      gateId,
      gateType: 'input' as const,
    }));
    const head = runHeadline(end);
    expect(head).toContain('gate-7');
    expect(head).not.toContain('gate-8');
    const gate = { runId: 'run', nodeId: 'job', gateId: 'gate-0' };
    const lines = runContinuation(
      'run',
      end,
      [{ ...gate, allowance: { kind: 'amount', microcents: 123456 } }, ...notices.slice(1)],
      true,
    ).join('\n');
    expect(lines).toContain('3 more gates');
    expect(lines).toContain('$0.00123456');
    expect(lines).toContain('--approve-amount 123456 or --abort');
    expect(lines).toContain('--input');
    expect(lines).not.toMatch(/`relavium (?:gate|budget)/u);
    expect(runContinuation('run', undefined, notices, true)).toHaveLength(1);
    expect(runContinuation('run', { ...end, dispatchBlocked: true }, notices, true)).toHaveLength(
      1,
    );
  });
  it('keeps the full output remedy independent of an uncopyable run ID', () => {
    const rows = formatRunOutputs({ text: 'x'.repeat(9000) }, '', 'words with spaces').join('\n');
    expect(rows).toContain('--json');
    expect(rows).not.toContain('words with spaces');
  });
});

import '../render/tui/force-color.js';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, describe, vi } from 'vitest';
import { DiagnosticService } from '../diagnostics/service.js';
import { DiagnosticController } from '../diagnostics/controller.js';
import { diagnosticNative } from '../diagnostics/native.js';
import { reportText } from '../diagnostics/report.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from '../render/tui/surface-matrix/chat-host.js';
import { KEYS, mountHome, type HomeMount } from '../render/tui/surface-matrix/home-host.js';
import { operatorSettingsPortFor } from '../render/tui/surface-matrix/settings-fixture.js';
import { liveTerminal } from '../render/tui/surface-matrix/live-terminal.js';
import { FLOOR_VARIANTS } from '../render/tui/surface-matrix/variants.js';
import { currentStep } from './popup-reducer.js';
import { warning } from './diagnostics-view.js';

type Mount = HomeMount | ChatMount;
function checkWarning(m: Mount) {
  const words = m.frame().join(' ').replace(/\s+/gu, ' ');
  // The background is visible outside the centred panel on each line.
  const start = words.indexOf('Before sharing');
  expect(start).toBeGreaterThanOrEqual(0);
  const text = words.slice(start);
  const pieces = warning.split(' ');
  let found = false;
  for (let i = 1; i < pieces.length; i++) {
    if (text.startsWith(pieces.slice(0, i).join(' ')) && text.includes(pieces.slice(i).join(' ')))
      found = true;
  }
  expect(found).toBe(true);
  expect(words).toContain('Esc');
}
function armed(m: Mount) {
  const frame = m.popupFrame();
  return frame !== undefined && currentStep(frame).state.chordArmed === true;
}

describe.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'Diagnostics through mounted terminals',
  () => {
    for (const surface of ['home', 'home-chat', 'standalone-chat'] as const) {
      for (const variant of FLOOR_VARIANTS) {
        it(
          surface +
            ' ' +
            variant.renderer +
            ' ' +
            variant.size.cols +
            ' color=' +
            String(variant.color),
          async () => {
            const home = mkdtempSync(join(realpathSync(tmpdir()), 'terminal-diagnostics-'));
            const service = new DiagnosticService(await diagnosticNative(), home);
            const controller = new DiagnosticController(() => ({
              close: () => Promise.resolve(service.close()),
              send: (input) => Promise.resolve(service.run(input)),
            }));
            const operator = {
              ...operatorSettingsPortFor(),
              diagnostics: () => Promise.resolve({ controller, home, format: reportText }),
            };
            const settings = { surface, operator, announce: () => {} };
            let skipped = 0;
            const terminal = liveTerminal(variant.size.cols, variant.size.rows);
            const real = performance.now.bind(performance);
            const clock = vi.spyOn(performance, 'now').mockImplementation(() => real() + skipped);
            async function press(target: Mount, bytes: string) {
              await target.settle();
              skipped += 2600;
              target.key(bytes);
              await target.settle();
              await target.settle();
            }
            const m: Mount =
              surface === 'home'
                ? mountHome(variant, { ...terminal.setup, deps: { operatorSettings: operator } })
                : surface === 'home-chat'
                  ? await mountHostedChat(variant, { settings, hosted: { home: terminal.setup } })
                  : mountStandaloneChat(variant, { settings });
            try {
              await press(m, 'kept-z');
              await press(m, KEYS.left);
              await press(m, '\u0010');
              expect(await m.until(() => m.popupFrame()?.spec.id === 'operator-settings')).toBe(
                true,
              );
              await press(m, '/');
              await press(m, 'diagnose');
              await press(m, KEYS.enter);
              expect(await m.until(() => m.text().includes('Diagnose mode'))).toBe(true);
              checkWarning(m);
              await press(m, KEYS.enter);
              expect(await m.until(() => m.text().includes('Start Diagnose mode'))).toBe(true);
              checkWarning(m);
              await press(m, KEYS.pageDown);
              checkWarning(m);
              await press(m, KEYS.enter);
              expect(armed(m)).toBe(true);
              checkWarning(m);
              if (!variant.color && variant.size.cols === 100) {
                terminal.resize(m, { cols: 60, rows: 18 });
                await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBeUndefined());
                await press(m, KEYS.ctrlY);
                expect(controller.health().active).toBe(false);
                terminal.resize(m, variant.size);
                await press(m, 'x');
                expect(m.text()).toContain('kept-xz');
                return;
              }
              if (!variant.color) {
                terminal.resize(m, { cols: variant.size.cols + 5, rows: variant.size.rows });
                await m.settle();
                expect(armed(m)).toBe(false);
                await press(m, KEYS.ctrlY);
                expect(controller.health().active).toBe(false);
              } else {
                await press(m, KEYS.ctrlY);
                expect(await m.until(() => controller.health().active)).toBe(true);
                checkWarning(m);
              }
              if (m.popupFrame()?.stepIndex !== 0) {
                await press(m, KEYS.escape);
                await vi.waitFor(() => expect(m.popupFrame()?.stepIndex).toBe(0));
              }
              await press(m, KEYS.escape);
              await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('operator-settings'));
              await vi.waitFor(() => expect(m.text()).toContain('diagnose'));
              await press(m, KEYS.escape);
              await vi.waitFor(() => expect(m.text()).not.toContain('diagnose'));
              if (m.popupFrame()?.stepIndex === 1) {
                await press(m, KEYS.escape);
                await vi.waitFor(() => expect(m.popupFrame()?.stepIndex).toBe(0));
              }
              if (m.popupFrame()) await press(m, KEYS.escape);
              await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBeUndefined());
              await press(m, 'x');
              expect(m.text()).toContain('kept-xz');
            } finally {
              clock.mockRestore();
              m.unmount();
              await controller.drain();
              service.close();
              rmSync(home, { recursive: true, force: true });
            }
          },
          15000,
        );
      }
    }
  },
);

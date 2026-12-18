import './force-color.js';

import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';

import { withoutStyles } from './harness-util.js';
import { HomeView } from './home-view.js';
import { tagStyles } from './legend-golden/frames.js';

/**
 * The keyless call to action is the accent colour and not dim (MVP-11 Step 2.4, ADR-0146 §5): it must not read like a footnote. The hint
 * under the prompt uses bold keys and full-contrast verbs. `./force-color.js` comes first so that chalk emits the sequences the frame is read from.
 */
const CYAN = '\x1b[36m';
const DIM = '\x1b[2m';
const LINE = 'No provider key yet · Enter connect · /providers';

function rowOf(color: boolean, needle: string): string {
  const view = render(
    <HomeView
      snapshot={{
        failedRuns: [],
        recentSessions: [],
        recentRuns: [],
        recentAgents: [],
        unreadableRuns: [],
        totals: { attention: 0, sessions: 0, runs: 0 },
        isEmpty: true,
      }}
      editor={{ text: '', cursor: 0 }}
      nowMs={0}
      cols={80}
      rows={24}
      color={color}
      keyless
    />,
  );
  const frame = view.lastFrame() ?? '';
  view.unmount();
  const row = frame.split('\n').find((line) => withoutStyles(line).includes(needle));
  if (row === undefined) throw new Error(`no row with "${needle}" in:\n${frame}`);
  return row;
}

describe('the keyless line colour', () => {
  it('is cyan, the accent, and not dim, with colour on', () => {
    const row = rowOf(true, LINE);
    expect(row).toContain(`${CYAN}${LINE}`);
    expect(row).not.toContain(DIM);
  });

  it('is plain words with colour off: no colour and no dim sequence', () => {
    const line = 'No provider key yet | Enter connect | /providers';
    const row = rowOf(false, line);
    expect(row).toContain(line);
    expect(row).not.toContain(CYAN);
    expect(row).not.toContain(DIM);
  });

  it.each([true, false])(
    'draws the keys in bold and their verbs at full contrast (colour=%s)',
    (color) => {
      const hint = rowOf(color, 'Enter connect a provider');
      const separator = color ? ' · ' : ' | ';
      expect(withoutStyles(hint).trim()).toBe(
        ['Enter connect a provider', '[/] commands', '[Ctrl+C] exit (twice)'].join(separator),
      );
      expect(tagStyles(hint).trim()).toBe(
        [
          '⟦bold: Enter⟧ connect a provider',
          '⟦bold: [/]⟧ commands',
          '⟦bold: [Ctrl+C]⟧ exit (twice)',
        ].join(separator),
      );
      expect(hint).not.toContain(DIM);
      expect(hint).not.toContain(CYAN);
    },
  );
});

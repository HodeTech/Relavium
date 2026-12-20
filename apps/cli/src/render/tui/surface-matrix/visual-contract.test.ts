import '../force-color.js';

import { describe, expect, it, vi } from 'vitest';

import { ALL_SURFACES } from './all-surfaces.js';
import { withSurface } from './cells.js';
import { KEYS } from './home-host.js';
import { baselineCellsOf } from './popup-fixture.js';
import { checkPaint, type PaintExpectation } from './properties.js';
import { observe, problemsOf, describeFrame } from './run-cell.js';
import { ScreenEmulator } from './terminal.js';
import { BELOW_FLOOR, FLOOR_VARIANTS, variantName, type Variant } from './variants.js';

function surface(id: string) {
  const entry = ALL_SURFACES.find((item) => item.id === id);
  if (!entry) throw new Error('Missing matrix surface ' + id);
  return entry;
}

function decision(
  text: string,
  verb: string,
  foreground?: PaintExpectation['foreground'],
): PaintExpectation {
  return { text, verb, foreground };
}

const allow = decision('[Ctrl+Y]', 'Allow once', '32');
const deny = decision('[Ctrl+N]', 'Deny', '31');
const selected: PaintExpectation = { text: 'alpha.ts', selection: 'ordinary' };

const witnesses: Readonly<Record<string, readonly PaintExpectation[]>> = {
  'home.empty-keyed': [],
  'home.strip-focus-parked': [{ text: 'approval', selection: 'attention', foreground: '33' }],
  'home.popup': [decision('Esc', 'close')],
  'home.gate-card': [decision('[Ctrl+Y]', 'Approve', '32'), decision('[Ctrl+N]', 'Reject', '31')],
  'home.budget-card': [decision('[Ctrl+Y]', 'Approve', '32'), decision('[Ctrl+N]', 'Abort', '31')],
  'home.mcp-consent-card': [decision('[Ctrl+N]', 'Refuse, and start nothing', '31')],
  'home.exit-guard': [decision('Esc / [Ctrl+C] / [Ctrl+N]', 'stay')],
  'home.native-popup-chord': [decision('Esc', 'denies', '33')],
  'home.run-launch': [decision('Esc', 'back')],
  'chat.idle': [],
  'chat.web-review': [deny],
  'chat.approval-file-edit': [allow, deny],
  'standalone-chat.approval-command': [allow, deny],
  'chat.full-view': [deny, decision('[Ctrl+C]', 'stops the turn', '33')],
  'chat.model-review': [decision('Enter', 'review'), decision('Esc', 'cancel')],
  'standalone-chat.project-review': [decision('Esc', 'cancel')],
  'chat.instruction-consent': [
    decision('[Ctrl+Y]', 'Approve this text', '32'),
    decision('[Ctrl+N]', 'Skip for now', '31'),
  ],
  'standalone-chat.question-card': [selected, decision('Esc / [Ctrl+C]', 'stops the turn', '33')],
  'chat.continue-checkpoint': [
    decision('[Ctrl+Y]', 'Continue', '32'),
    decision('[Ctrl+N]', 'Stop here', '31'),
  ],
};

const extraSizes = [
  { cols: 82, rows: 24 },
  { cols: 87, rows: 24 },
  { cols: 99, rows: 30 },
  { cols: 120, rows: 40 },
  { cols: 200, rows: 50 },
];
// Keep every baseline cell. Exercise each extra boundary once in each renderer,
// alternating colour so both renderers see plain and styled output.
const boundaryCells: Variant[] = extraSizes.flatMap((size, index) => [
  { renderer: 'alt', color: index % 2 === 0, size },
  { renderer: 'inline', color: index % 2 !== 0, size },
]);
const floorCells: Variant[] = [
  { renderer: 'alt', color: false, size: BELOW_FLOOR },
  { renderer: 'inline', color: false, size: BELOW_FLOOR },
];

async function check(id: string, variant: Variant, paints: readonly PaintExpectation[]) {
  const entry = surface(id);
  await withSurface(entry, variant, {}, (mount) => {
    const result = observe(entry, mount);
    expect(problemsOf(entry, result), describeFrame(result)).toEqual([]);
    const cells = mount.cells();
    for (const paint of paints)
      expect(checkPaint(cells, variant.color, paint), describeFrame(result)).toEqual([]);
  });
}

it('counts one independent announcement write and never excuses extra live rows', async () => {
  const entry = surface('chat.full-view');
  await withSurface(
    entry,
    { renderer: 'inline', color: false, size: { cols: 80, rows: 24 } },
    {},
    (mount) => {
      const original = observe(entry, mount);
      expect(original.violations).toEqual([]);
      const chunks = mount.stdout.chunks;
      const line = chunks.find((chunk) => chunk.includes('Approval needed - waiting since'));
      if (!line) throw new Error('No approval announcement');
      for (const writes of [chunks.filter((chunk) => chunk !== line), [...chunks, line]]) {
        const result = observe(entry, { ...mount, stdout: { chunks: writes } });
        expect(result.violations.map((item) => item.property)).toContain('surface-shown');
        expect(result.violations.map((item) => item.property)).toContain('height');
      }
      const taller = observe(entry, { ...mount, frame: () => [...mount.frame(), 'extra'] });
      expect(taller.violations.map((item) => item.property)).toContain('height');
    },
  );
});

describe.each(Object.entries(witnesses))('%s visual contract', (id, paints) => {
  it.each(
    [...FLOOR_VARIANTS, ...boundaryCells].map((variant) => ({
      variant,
      name: variantName(variant),
    })),
  )('$name', async ({ variant }) => {
    await check(id, variant, paints);
  });
  it.each(floorCells)('below the floor in $renderer', async (variant) => {
    await check(id, variant, []);
  });
});

const success: PaintExpectation = { text: 'Created the project directories', foreground: '32' };
const failure: PaintExpectation = {
  text: 'Project initialization did not complete.',
  foreground: '31',
};

it.each(FLOOR_VARIANTS)(
  'keeps the two native outcomes distinct on $renderer color=$color $size.cols',
  async (variant) => {
    await check('home.init-done', variant, [success]);
    await check('home.init-done-failed', variant, [failure]);
  },
);

describe.each(['chat.popup-rich', 'standalone-chat.popup-rich', 'home.popup-selected-row'])(
  '%s restores the backdrop',
  (id) => {
    it.each([true, false])('including all cell styles, colour %s', async (color) => {
      const variant: Variant = { renderer: 'alt', color, size: { cols: 80, rows: 24 } };
      await withSurface(surface(id), variant, {}, async (mount) => {
        const before = baselineCellsOf(mount);
        expect(before?.length).toBeGreaterThan(0);
        expect(mount.popups.getSnapshot().open).toBe(true);
        expect(mount.cells()).not.toEqual(before);
        mount.key(KEYS.escape);
        await vi.waitFor(() => expect(mount.popups.getSnapshot().open).toBe(false));
        await mount.settle();
        expect(mount.cells()).toEqual(before);
      });
    });
  },
);

describe('the style check rejects damaged decision and outcome cells', () => {
  const esc = String.fromCharCode(27);
  const screen = (bytes: string) => {
    const terminal = new ScreenEmulator();
    terminal.feed(bytes.replaceAll('~', esc));
    return terminal.cells();
  };
  it('requires a whole key and its visible, readable verb after repaint', () => {
    const valid = '~[1;31m[Ctrl+N]~[0m Deny';
    expect(checkPaint(screen(valid), true, deny)).toEqual([]);
    for (const wrong of [
      '~[1;31m[Ctrl+~[2mN]~[0m Deny',
      '~[1;31m[Ctrl+N]~[0m',
      '~[1;31m[Ctrl+N]~[0;2m Deny',
      '~[1;31m[Ctrl+N]~[0m\nDeny',
    ])
      expect(checkPaint(screen(valid + '\r~[2K' + wrong), true, deny)).toHaveLength(1);
  });
  it('rejects a failure in the success role', () => {
    expect(checkPaint(screen('~[31m' + failure.text), true, failure)).toEqual([]);
    expect(checkPaint(screen('~[32m' + failure.text), true, failure)).toHaveLength(1);
  });
  it('rejects a single plain cell in a monochrome selection', () => {
    expect(checkPaint(screen('~[1;7malpha.ts'), false, selected)).toEqual([]);
    expect(checkPaint(screen('~[1;7malpha.t~[27ms'), false, selected)).toHaveLength(1);
  });
});

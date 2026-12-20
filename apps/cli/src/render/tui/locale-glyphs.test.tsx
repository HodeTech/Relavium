import './force-color.js';
import { Box } from 'ink';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from 'ink-testing-library';

import { DiagnosticController } from '../../diagnostics/controller.js';
import { captureIo } from '../../test-support.js';
import { stripTerminalControls } from '../sanitize.js';
import { createSurfaceDisplay } from '../surface-display.js';
import { chatGrid } from './chat-grid.js';
import { ChatView } from './chat-ink.js';
import { emptyEditor } from './chat-input.js';
import { transcriptDocument, transcriptRows, transcriptSelectionText } from './chat-projection.js';
import { createChatStore } from './chat-store.js';
import { CheckpointCardHost } from './checkpoint-card-view.js';
import { withDiagnosticStatus } from './diagnostic-status.js';
import { StatusRow } from './home-landing.js';
import { PromptEditor } from './prompt-view.js';
import { InstructionConsentHost } from './instruction-consent-view.js';
import { instructionRequest, reviewRequest } from './surface-matrix/instruction-fixture.js';
import { waitFor } from './harness-util.js';
import { INITIAL_SCROLL } from './scroll.js';
import { FULLSCREEN_TRANSCRIPT_BOUND, type TranscriptEntry } from './session-view-model.js';
import { mountInk } from './surface-matrix/mount.js';
import { paintRoot } from './text.js';
import { groupToolCalls, NO_EXPANDED_GROUPS } from './tool-groups.js';

afterEach(cleanup);

function displayForC(alternate: boolean) {
  const display = createSurfaceDisplay(captureIo({ TERM: 'xterm', LC_ALL: 'C' }).io, {
    color: true,
  });
  display.start({ altScreen: alternate, mouse: false, copyOnSelect: false });
  return display;
}

const tool = (id: string): TranscriptEntry => ({
  role: 'tools',
  text: '',
  calls: [{ id, toolId: 'read_file', resolved: true, success: true }],
});

it('separates both wrap caches by glyph form and copies what the coloured surface drew', () => {
  const transcript = [tool('one')];
  const grid = chatGrid(80);
  const unicode = () => transcriptRows(transcript, grid, true)[0]?.text;
  expect(unicode()).toContain('✓ completed');
  expect(transcriptRows(transcript, grid, true, undefined, undefined, true)[0]?.text).toContain(
    'ok completed',
  );
  expect(unicode()).toContain('✓ completed');
  const range = { start: { line: 0, column: 0 }, end: { line: 0, column: 60 } };
  expect(transcriptSelectionText(transcript, grid, range, true, undefined, true)).toContain(
    'ok completed',
  );
  expect(transcriptDocument(transcript)).toContain('✓ completed');
  const groups = groupToolCalls([tool('one'), tool('two')], NO_EXPANDED_GROUPS);
  expect(transcriptRows(groups, grid, true)[0]?.text).toContain('2 tool calls · ');
  expect(transcriptRows(groups, grid, true, undefined, undefined, true)[0]?.text).toContain(
    '2 tool calls | ',
  );
  expect(transcriptRows(groups, grid)[0]?.text).toContain('2 tool calls | ');
});

it.each([true, false])(
  'keeps settled tools plain with colour in the C locale (alternate %s)',
  async (alternate) => {
    const store = createChatStore(true, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    const state = { ...store.getSnapshot().state, transcript: [tool('one')] };
    const capture = render(
      paintRoot(
        <Box flexDirection="column" {...(alternate ? { height: 24 } : {})}>
          <ChatView
            state={state}
            tick={0}
            nowMs={0}
            color
            editor={emptyEditor()}
            running={false}
            mode="ask"
            reasoningVisible={false}
            columns={80}
            viewport={
              alternate
                ? { rows: 24, cols: 80, scroll: INITIAL_SCROLL, onMeasure: () => {} }
                : undefined
            }
          />
        </Box>,
        displayForC(alternate),
      ),
    );
    const text = () =>
      stripTerminalControls(alternate ? (capture.lastFrame() ?? '') : capture.frames.join('\n'));
    await waitFor(() => text().includes('completed'));
    expect(text()).toContain('read_file ok completed');
    expect(text()).not.toContain('✓');
  },
);

it.each([
  { locale: 'C', color: true },
  { locale: 'C.UTF-8', color: false },
  { locale: 'C.UTF-8', color: true },
])(
  'keeps the title cut in the selected form ($locale, colour $color)',
  async ({ locale, color }) => {
    const display = createSurfaceDisplay(captureIo({ TERM: 'xterm', LC_ALL: locale }).io, {
      color,
    });
    display.start({ altScreen: true, mouse: false, copyOnSelect: false });
    const store = createChatStore(color, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    const first = 'a'.repeat(41);
    const transcript: TranscriptEntry[] = [{ role: 'user', text: first }];
    const capture = render(
      paintRoot(
        <Box flexDirection="column" height={24}>
          <ChatView
            state={{ ...store.getSnapshot().state, transcript }}
            tick={0}
            nowMs={0}
            color={color}
            editor={emptyEditor()}
            running={false}
            mode="ask"
            reasoningVisible={false}
            columns={80}
            viewport={{ rows: 24, cols: 80, scroll: INITIAL_SCROLL, onMeasure: () => {} }}
          />
        </Box>,
        display,
      ),
    );
    const lines = () => stripTerminalControls(capture.lastFrame() ?? '').split('\n');
    await waitFor(() => lines().some((line) => line.includes(first)));
    const mark = color && locale !== 'C' ? '…' : '...';
    expect(lines()[0]).toContain('a'.repeat(39) + mark);
  },
);

it('uses plain rules and key separators on a colour-capable checkpoint in the C locale', async () => {
  const store = createChatStore(true, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
  const answer = store.requestCheckpoint({ rounds: 32, interval: 32 });
  const size = { cols: 80, rows: 24 };
  const mount = mountInk(
    paintRoot(
      <CheckpointCardHost store={store} size={size} color hasCustody={() => true} />,
      displayForC(true),
    ),
    { renderer: 'alt', color: true, size },
  );
  try {
    await mount.settle();
    const frame = mount.frame().join('\n');
    expect(frame).toContain('Checkpoint');
    expect(frame).toContain('===');
    expect(frame).toContain(' | ');
    expect(frame).not.toMatch(/[━·]/u);
  } finally {
    store.handleReviewInput('', { escape: true });
    await answer;
    mount.unmount();
  }
});

it('adapts summary separators and token labels only on screen while keeping model text intact', () => {
  const transcript: TranscriptEntry[] = [
    {
      role: 'assistant',
      text: 'Their ↑ · ↓',
      summary: {
        stopReason: 'error',
        errorCode: 'provider_auth',
        tokensUsed: { input: 1, output: 2 },
      },
    },
  ];
  const rows = transcriptRows(transcript, chatGrid(80), true, undefined, undefined, true);
  expect(rows[0]?.text).toBe('Their ↑ · ↓');
  expect(rows[1]?.text).toBe('error: provider_auth | 1 in 2 out');
  expect(rows[2]?.text).toMatch(/^-> Provider authentication/u);
  expect(transcriptDocument(transcript)).toContain('error: provider_auth · ↑1 ↓2');
});

it.each([true, false])(
  'keeps consent and both review sheets plain at 80 columns (colour %s)',
  async (color) => {
    const size = { cols: 80, rows: 24 };
    for (const kind of ['instruction-consent', 'model-review', 'project-review'] as const) {
      const store = createChatStore(color, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
      const controller = new AbortController();
      const request = kind === 'instruction-consent' ? instructionRequest() : reviewRequest(kind);
      const answer = store
        .requestInstructionConsent(request, controller.signal)
        .catch(() => undefined);
      const card = (
        <InstructionConsentHost store={store} size={size} color={color} hasCustody={() => true} />
      );
      const mount = mountInk(color ? paintRoot(card, displayForC(true)) : card, {
        renderer: 'alt',
        color,
        size,
      });
      try {
        await mount.settle();
        const frame = mount.frame().join('\n');
        expect(frame).toContain(' | ');
        expect(frame).not.toMatch(/[·↑↓←→]/u);
        if (kind === 'instruction-consent') expect(frame).toContain('Skip for now');
        else expect(frame).toContain('Left/Right page');
        if (kind === 'model-review') {
          expect(frame).toContain('Up/Down model');
          expect(frame).toContain('PgUp/PgDn jump');
          expect(frame).toContain('Esc cancel');
        }
      } finally {
        controller.abort();
        await answer;
        mount.unmount();
      }
    }
  },
);

it('keeps a keyless diagnostics label and overflow markers plain under a coloured C locale', () => {
  const current = new DiagnosticController(() => {
    throw new Error('Unexpected diagnostic connection');
  });
  vi.spyOn(current, 'status').mockReturnValue('Diagnostics on');
  const capture = render(
    paintRoot(
      withDiagnosticStatus(
        <Box flexDirection="column">
          <StatusRow color cols={80} status={{ kind: 'keyless', line: 'Connect a provider' }} />
          <PromptEditor
            color
            editor={{ text: 'first\nsecond\nthird\nfourth\nfifth', cursor: 0 }}
            maxRows={3}
          />
        </Box>,
        { current },
      ),
      displayForC(true),
    ),
  );
  const frame = stripTerminalControls(capture.lastFrame() ?? '');
  expect(frame).toContain('Diagnostics on | Connect a provider');
  expect(frame).toContain('3 more');
  expect(frame).not.toMatch(/[·▼▲]/u);
});

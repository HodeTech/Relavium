import './force-color.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { REVIEWER_NOTICES } from '../../chat/reviewer-port.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';
import { chatGrid } from './chat-grid.js';
import { transcriptDocument, transcriptRows, transcriptScrollGeometry } from './chat-projection.js';
import type { TranscriptEntry } from './session-view-model.js';
import {
  groupToolCalls,
  noteMode,
  NO_EXPANDED_GROUPS,
  sameSelectionAnchor,
  selectionStillPinned,
} from './tool-groups.js';
import type { DisplayLine } from './viewport.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from './surface-matrix/chat-host.js';
import type { Variant } from './surface-matrix/variants.js';

const tool = (id: number, success = true): TranscriptEntry => ({
  role: 'tools',
  text: '',
  calls: [{ id: `call-${id}`, toolId: 'read_file', resolved: true, success }],
});

describe('tool-call presentation', () => {
  it('collapses a contiguous block, preserves real notice identities, and keeps the original document intact', () => {
    const notice: TranscriptEntry = { role: 'notice', text: 'Important host notice' };
    const transcript = [
      ...Array.from({ length: 25 }, (_, i) => tool(i, i !== 6)),
      notice,
      tool(25),
      { role: 'assistant', text: 'Final answer' } satisfies TranscriptEntry,
    ];
    const grid = chatGrid(100);
    const grouped = groupToolCalls(transcript, NO_EXPANDED_GROUPS);
    expect(grouped[3]).toBe(notice);
    const rows = transcriptRows(grouped, grid);
    expect(rows[0]?.text).toContain('6 tool calls');
    expect(rows[1]?.text).toContain('failed');
    expect(rows[2]?.text).toContain('18 tool calls');
    expect(rows.filter((row) => row.action?.kind === 'tool-group')).toHaveLength(2);
    expect(rows.filter((row) => row.text.includes('read_file'))).toHaveLength(2);
    expect(transcriptDocument(transcript).match(/read_file/gu)).toHaveLength(26);
    const id = rows[0]?.action?.id;
    if (id === undefined) throw new Error('Disclosure row not present');
    const second = rows[2]?.action?.id;
    if (!second || second === id) throw new Error('Missing second disclosure');
    const expanded = groupToolCalls(transcript, new Set([id, second]));
    expect(
      transcriptRows(expanded, grid).filter((row) => row.text.includes('read_file')),
    ).toHaveLength(26);
  });

  it('keeps equal-sized group labels tied to distinct calls on the same frame', () => {
    const history = [tool(1), tool(2), tool(3, false), tool(4), tool(5)];
    const projected = groupToolCalls(history, NO_EXPANDED_GROUPS);
    const rows = transcriptRows(projected, chatGrid(80));
    expect(rows[0]?.text).toBe(rows[2]?.text);
    expect(rows[0]?.action?.id).not.toBe(rows[2]?.action?.id);
    expect(rows[2]?.toolOrigin?.[0]?.id).toBe('call-4');
    expect(rows[1]?.text).toContain('failed');
  });

  it('keeps the whole wrapped disclosure clickable', () => {
    const rows = transcriptRows(
      groupToolCalls([tool(0), tool(1)], NO_EXPANDED_GROUPS),
      chatGrid(26),
    );
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every((row) => row.action?.kind === 'tool-group')).toBe(true);
    expect(new Set(rows.map((row) => row.action?.id)).size).toBe(1);
  });

  it('invalidates a changed interior row but keeps an append below the selection', () => {
    const line = (text: string): DisplayLine => ({ text, style: 'notice' });
    const pinned = [line('start'), line('middle'), line('end')];
    expect(
      selectionStillPinned(pinned, [line('start'), line('middle changed'), line('end')], 0, 2),
    ).toBe(false);
    expect(selectionStillPinned(pinned, [...pinned, line('appended')], 0, 2)).toBe(true);
    expect(selectionStillPinned([], [line('new')], 0, 0)).toBe(true);
    expect(selectionStillPinned(pinned, [line('start')], 0, 2)).toBe(false);
  });

  it('rejects two identical-looking groups after the underlying calls changed', () => {
    const group = () =>
      transcriptRows(groupToolCalls([tool(1), tool(2)], NO_EXPANDED_GROUPS), chatGrid(80));
    const before = group(),
      after = group();
    expect(before[0]?.text).toBe(after[0]?.text);
    expect(selectionStillPinned(before, after, 0, 0)).toBe(false);
  });

  it('refuses a drag anchor replaced by a newly collapsed tool group', () => {
    const grid = chatGrid(100);
    const before = transcriptRows(groupToolCalls([tool(0)], NO_EXPANDED_GROUPS), grid);
    const after = transcriptRows(groupToolCalls([tool(0), tool(1)], NO_EXPANDED_GROUPS), grid);
    expect(sameSelectionAnchor(before[0], after[0])).toBe(false);
    expect(sameSelectionAnchor(after[0], after[0])).toBe(true);
  });

  it('does not rebuild wrapped history during repeated scrolling; invalidates on width or disclosure changes', () => {
    const history = Array.from(
      { length: 1000 },
      (_, i): TranscriptEntry =>
        i % 2 === 0
          ? { role: 'assistant', text: `## Answer ${i}\nA descriptive paragraph.` }
          : tool(i),
    );
    const presented = groupToolCalls(history, NO_EXPANDED_GROUPS);
    const grid = chatGrid(100);
    const rows = transcriptRows(presented, grid);
    for (let i = 0; i < 100; i += 1) {
      expect(groupToolCalls(history, NO_EXPANDED_GROUPS)).toBe(presented);
      expect(transcriptScrollGeometry(presented, grid, 20).totalLines).toBe(rows.length);
      expect(transcriptRows(presented, grid)).toBe(rows);
    }
    expect(transcriptRows(presented, chatGrid(80))).not.toBe(rows);
  });
});

describe('interactive tool groups in both chat hosts', () => {
  const variant: Variant = { renderer: 'alt', color: false, size: { cols: 100, rows: 30 } };
  let chat: ChatMount | undefined;
  afterEach(() => {
    chat?.unmount();
    chat = undefined;
  });

  it.each(['hosted', 'standalone'] as const)(
    '%s: one clickable heading keeps all 38 nested receipts, even during updates',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount({ ...variant, size: { cols: 80, rows: 24 } });
      chat = m;
      const event = (i: number, status: 'started' | 'completed') =>
        m.store.observeNested({
          parent: 'branch-' + String(Math.ceil(i / 2)),
          name: 'leaf-' + String(i),
          status,
        });
      for (let i = 1; i <= 19; i++) event(i, 'started');
      for (let i = 1; i < 19; i++) event(i, 'completed');
      const click = async () => {
        const row = m.frame().findIndex((line) => line.includes('Nested agents')) + 1;
        expect(row).toBeGreaterThan(0);
        m.key(`\x1b[<0;21;${row}M`);
        await m.settle();
        m.key(`\x1b[<0;21;${row}m`);
        await m.settle();
      };
      await vi.waitFor(() =>
        expect(m.text()).toContain('19 started | 18 completed | Click to expand'),
      );
      expect(m.text()).toMatch(/^agent +Nested agents/mu);
      expect(m.text()).not.toContain('leaf-');
      await click();
      await vi.waitFor(() => expect(m.text()).toContain('Started | branch-1 / leaf-1'));
      expect(m.text()).toContain('Click to collapse');
      event(19, 'completed');
      await vi.waitFor(() => expect(m.text()).toContain('19 started | 19 completed'));
      await click();
      await vi.waitFor(() => expect(m.text()).not.toContain('leaf-'));
      expect(m.text()).toContain('Click to expand');
      expect(m.store.getSnapshot().state.transcript[0]?.text.split('\n')).toHaveLength(38);
    },
  );

  it.each(['hosted', 'standalone'] as const)(
    '%s: inline scrollback points to a keyboard list that reaches the last nested receipt',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount({ ...variant, renderer: 'inline', size: { cols: 80, rows: 24 } });
      chat = m;
      for (let i = 1; i <= 38; i++)
        m.store.observeNested({
          parent: i === 38 ? '君'.repeat(60) + 'COND' : 'branch',
          name: i === 38 ? '君'.repeat(60) + 'END' : 'leaf-' + String(i),
          status: 'started',
        });
      await vi.waitFor(() => expect(m.text()).toContain('Agent activity | /activity | /details'));
      expect(m.text()).not.toContain('leaf-');
      m.store.openDetails();
      await vi.waitFor(() => expect(m.text()).toContain('[t] Expand'));
      m.key('t');
      await vi.waitFor(() => expect(m.text()).toContain('[t] Collapse'));
      expect(m.text()).toContain('branch / leaf-1');
      m.key('\x1b[F');
      await vi.waitFor(() => expect(m.text()).toContain('END'));
      expect(m.text()).toContain('COND');
      expect(m.text()).toContain('[t] Collapse');
      m.key('t');
      await vi.waitFor(() => expect(m.text()).toContain('[t] Expand'));
      expect(m.text()).not.toContain('leaf-1');
    },
  );

  it.each(['alt', 'inline'] as const)(
    '%s: paints both the agent label and the entire receipt in the same muted ink as a note',
    async (renderer) => {
      const m = mountStandaloneChat(
        { ...variant, renderer, size: { cols: 80, rows: 24 }, color: true },
        {
          seed: {
            initialRestore: true,
            transcript: [{ role: 'assistant', text: 'Starting both teams.' }],
          },
        },
      );
      chat = m;
      m.store.notice('Workspace context sent · /cost', undefined, { informational: true });
      for (const workerId of ['1', '2']) {
        const callId = 'session-tool:2:' + workerId;
        const toolId = 'delegate_task';
        m.store.applyToolLiveEvent({ phase: 'started', callId, toolId });
        expect(
          m.store.observeLaunch(callId, { status: 'accepted', workerId, omitted: false }),
        ).toBe(true);
        m.store.applyToolLiveEvent({ phase: 'completed', callId, toolId, outcome: 'success' });
      }
      m.store.observeNested({ parent: 'branch-1', name: 'leaf-1', status: 'started' });
      m.store.observeNested({ parent: 'branch-1', status: 'refused', atCapacity: true });
      m.store.notice('Worker result: 2', undefined, { agentActivity: true });
      await vi.waitFor(() => expect(m.text()).toContain('Worker result: 2'));
      const inspect = (phrase: string) => {
        const row = m.frame().findIndex((line) => line.includes(phrase));
        const ink = m.cells()[row]?.filter((cell) => cell.char.trim() !== '');
        expect(ink?.length).toBeGreaterThan(5);
        expect(
          ink?.every(({ style }) => style.fg === '90' && style.dim && !style.bold),
          phrase,
        ).toBe(true);
      };
      const reply = m.frame().findIndex((line) => line.includes('Starting both teams.'));
      const first = m.cells()[reply]?.find((cell) => cell.char === 'S');
      expect(first?.style.dim).toBe(false);
      inspect('Workspace context sent');
      inspect('Started 2 workers');
      inspect(renderer === 'alt' ? 'Nested agents' : '/details when idle');
      inspect('Child request refused');
      inspect('Worker result: 2');
      if (renderer === 'alt') {
        const receipt = m.store
          .getSnapshot()
          .state.transcript.find((item) => item.role === 'notice' && item.nested);
        if (receipt?.role !== 'notice' || !receipt.disclosure)
          throw new Error('Missing nested receipt');
        m.store.toggleToolGroup(receipt.disclosure.id);
        await vi.waitFor(() => expect(m.text()).toContain('leaf-1'));
        inspect('leaf-1');
      }
    },
  );

  it.each(['hosted', 'standalone'] as const)(
    '%s: signals a new event in the same group without moving a paused reader',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount(variant, {
        seed: {
          transcript: Array.from({ length: 60 }, (_, i) => ({
            role: 'notice' as const,
            text: 'History row ' + String(i),
          })),
        },
      });
      chat = m;
      const pair = { parent: 'lead', name: 'child' };
      m.store.observeNested({ ...pair, status: 'started' });
      await vi.waitFor(() => expect(m.text()).toContain('Nested agents'));
      m.key('\x1b[5~');
      await vi.waitFor(() => expect(m.text()).not.toContain('Nested agents'));
      const position = () => m.frame().find((row) => row.includes('History row'));
      const before = position();
      expect(before).toBeDefined();
      expect(m.text()).not.toContain('New messages below');
      m.store.observeNested({ ...pair, status: 'completed' });
      await vi.waitFor(() => expect(m.text()).toContain('New messages below'));
      expect(position()).toBe(before);
      m.key('\x1b[1;5F');
      await vi.waitFor(() => expect(m.text()).toContain('1 completed'));
      expect(m.text()).not.toContain('New messages below');
    },
  );

  it('only marks host agent events, and leaves a refusal visible between disclosures', async () => {
    const m = await mountHostedChat({ ...variant, color: true });
    chat = m;
    m.store.notice('Worker 1 completed');
    m.store.observeNested({ parent: 'lead-5', name: 'leaf', status: 'started' });
    m.store.observeNested({ parent: 'lead-5', status: 'refused', atCapacity: false });
    m.store.observeNested({ parent: 'lead-5', name: 'leaf', status: 'completed' });
    m.store.notice('Worker result: 1', undefined, { agentActivity: true });
    await vi.waitFor(() => expect(m.text()).toMatch(/^agent +Worker result: 1/mu));
    expect(m.text()).toMatch(/^note +Worker 1 completed/mu);
    expect(m.text()).toMatch(/^agent +Child request refused · lead-5/mu);
    expect(m.text().match(/^agent +Nested agents/gmu)).toHaveLength(2);
    expect(m.text()).not.toContain('leaf');
  });

  it.each(['hosted', 'standalone'] as const)(
    '%s: each live note is a single gray row with its own click target and readable original',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount(
        { ...variant, color: true, size: { cols: 80, rows: 24 } },
        { seed: { transcript: [{ role: 'user', text: 'selam nasılsın?' }] } },
      );
      chat = m;
      m.store.notice(
        REVIEWER_NOTICES.startOn,
        undefined,
        'Reviewer on · Extra call may approve in error',
      );
      m.store.notice('Workspace context sent · /cost', undefined, 'Workspace context sent');
      m.store.notice(REVIEWER_NOTICES.firstApproval);
      await vi.waitFor(() => expect(m.text()).toContain('A command is running'));
      const at = (phrase: string) => m.frame().findIndex((row) => row.includes(phrase));
      const first = at('Reviewer on');
      expect(m.frame()[first - 1]).toContain('selam nasılsın?');
      expect(at('Workspace context sent')).toBe(first + 1);
      expect(at('A command is running')).toBe(first + 2);
      expect(m.frame()[first]).toContain('Click to expand');
      expect(m.frame()[first + 1]?.trim()).toMatch(/^note +Workspace context sent · \/cost$/u);
      expect(m.text()).not.toContain('[+]');
      for (const row of [first, first + 1]) {
        const ink = m.cells()[row]?.filter((cell) => cell.char.trim() !== '');
        expect(
          ink?.every((cell) => cell.style.fg === '90' && cell.style.dim && !cell.style.bold),
        ).toBe(true);
      }
      expect(m.text()).not.toContain('separate model request');
      const click = async (phrase: string) => {
        const row = at(phrase) + 1;
        expect(row).toBeGreaterThan(0);
        m.key(`\x1b[<0;55;${row}M`);
        await m.settle();
        m.key(`\x1b[<0;55;${row}m`);
        await m.settle();
      };
      await click('Reviewer on');
      await vi.waitFor(() => expect(m.text()).toContain('separate model request'));
      expect(m.text()).toContain('Click to collapse');
      expect(m.text()).not.toContain('[-]');
      await click('Reviewer on');
      await vi.waitFor(() => expect(m.text()).not.toContain('separate model request'));
      await click('Workspace context sent');
      expect(m.text().match(/Workspace context sent/gu)).toHaveLength(1);
      expect(m.text()).not.toContain('Click to collapse');
      for (let i = 0; i < 25; i++) m.store.appendUser('Message ' + i);
      await vi.waitFor(() => expect(m.text()).toContain('Message 24'));
      expect(m.text()).not.toContain('New messages below');
    },
  );

  it.each(['hosted', 'standalone'] as const)(
    '%s: closing an overflowing note at the tail resumes following, while an earlier reader stays anchored',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount({ ...variant, size: { cols: 80, rows: 24 } });
      chat = m;
      m.store.notice(
        REVIEWER_NOTICES.startOn,
        undefined,
        'Reviewer on · Extra call may approve in error',
      );
      m.store.notice('Workspace context sent · /cost', undefined, 'Workspace context sent');
      m.store.notice(
        'Context auto-compacted to fit the window. The summary used 158 tokens and retained the last turn.',
        undefined,
        'Context auto-compacted',
      );
      for (let i = 2; i < 13; i++) m.store.notice('Tail ' + i);
      const click = async (label: string) => {
        await vi.waitFor(() => expect(m.text()).toContain(label));
        const row = m.frame().findIndex((line) => line.includes(label)) + 1;
        m.key(`\x1b[<0;10;${row}M`);
        await m.settle();
        m.key(`\x1b[<0;10;${row}m`);
        await m.settle();
      };
      await click('Reviewer on');
      await vi.waitFor(() => expect(m.text()).toContain('separate model request'));
      expect(m.text()).not.toContain('Tail 12');
      await click('Context auto-compacted');
      await vi.waitFor(() => expect(m.text()).toContain('The summary used 158'));
      await click('Context auto-compacted');
      await vi.waitFor(() => expect(m.text()).not.toContain('The summary used 158'));
      await click('Click to collapse');
      await vi.waitFor(() => expect(m.text()).toContain('Tail 12'));
      for (let i = 13; i < 32; i++) m.store.notice('Tail ' + i);
      await vi.waitFor(() => expect(m.text()).toContain('Tail 31'));
      m.key('\x1b[5~');
      await m.settle();
      m.key('\x1b[5~');
      await m.settle();
      await click('Reviewer on');
      await click('Click to collapse');
      m.store.notice('Later message');
      await m.settle();
      expect(m.text()).toContain('Reviewer on');
      expect(m.text()).not.toContain('Later message');
    },
  );

  it('uses the complete note at the exact cell limit and only offers expansion for overflow', () => {
    const original = '界'.repeat(34);
    const source: TranscriptEntry[] = [
      {
        role: 'notice',
        text: original,
        disclosure: { id: 'live:note:1', summary: 'Note summary' },
      },
    ];
    const presented = groupToolCalls(source, NO_EXPANDED_GROUPS, undefined, 'mouse');
    const at = (cols: number) => transcriptRows(presented, chatGrid(cols), true);
    expect(at(80)).toEqual([{ text: original, style: 'notice', margin: 'notice', muted: true }]);
    expect(at(79)[0]?.text).toBe('Note summary · Click to expand');
    expect(at(79)[0]?.action?.id).toBe('live:note:1');
    expect(at(100)[0]?.action).toBeUndefined();
    expect(at(100)[0]?.text).toBe(original);
  });

  it.each([
    [58, 24],
    [80, 20],
  ] as const)(
    'shows nested counts and a usable resize instruction without a mouse at %i by %i',
    (cols, height) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      for (let i = 0; i < 19; i++)
        store.observeNested({ parent: 'lead', name: 'child', status: 'started' });
      const source = store.getSnapshot().state.transcript;
      const rows = (width: number, lines: number) =>
        transcriptRows(
          groupToolCalls(source, NO_EXPANDED_GROUPS, undefined, noteMode(false, width, lines)),
          chatGrid(width),
        );
      const compact = rows(cols, height);
      const text = compact.map((line) => line.text).join(' ');
      expect(text).toContain('19 started');
      expect(text).toContain('Enlarge to 80x24');
      expect(text).not.toMatch(/Click|details|child/u);
      expect(compact.every((line) => line.muted && !line.action)).toBe(true);
      expect(rows(80, 24)[0]?.text).toContain('/details');
      expect(transcriptDocument(source).match(/lead \/ child/gu)).toHaveLength(19);
    },
  );

  it('preserves full inline notices and fits the keyboard hint into a single plain row without mouse support', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.notice(REVIEWER_NOTICES.startOn, undefined, 'Reviewer on');
    expect(store.getSnapshot().state.transcript).toEqual([
      { role: 'notice', text: REVIEWER_NOTICES.startOn },
    ]);
    const source: TranscriptEntry[] = [
      {
        role: 'notice',
        text: 'Original disclosure ' + 'long '.repeat(16),
        disclosure: { id: 'live:note:0', summary: 'Review\n' + '界'.repeat(70) },
      },
    ];
    const rows = (mouse: boolean) =>
      transcriptRows(
        groupToolCalls(source, NO_EXPANDED_GROUPS, undefined, mouse ? 'mouse' : 'keyboard'),
        chatGrid(80),
        false,
      );
    const pointer = rows(true);
    expect(pointer[0]?.text).toContain('Click to expand');
    const keyboard = rows(false);
    expect(keyboard).toHaveLength(1);
    expect(rows(true)).toBe(pointer);
    const initial = groupToolCalls(source, NO_EXPANDED_GROUPS, undefined, 'mouse');
    const appended = groupToolCalls([...source, tool(5)], NO_EXPANDED_GROUPS, undefined, 'mouse');
    expect(appended[0]).toBe(initial[0]);
    for (const [cols, rows] of [
      [58, 24],
      [80, 20],
    ] as const) {
      const staticView = groupToolCalls(
        source,
        NO_EXPANDED_GROUPS,
        undefined,
        noteMode(false, cols, rows),
      );
      expect(transcriptRows(staticView, chatGrid(cols))[0]?.text).toContain('Original disclosure');
    }
    expect(keyboard[0]?.text).toMatch(/Review .*\.\.\. \| \/details when idle$/u);
    expect(keyboard[0]?.text).not.toContain('Click');
    expect(transcriptDocument(source)).toContain('Original disclosure');
  });

  it('keeps the newest call selected after an inline Home model switch with a reviewed command', async () => {
    const old = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const command = { callId: 'session-tool:1:0', toolId: 'run_command' };
    old.applyToolLiveEvent({ ...command, phase: 'started' });
    old.markReviewed(command.callId);
    old.applyToolLiveEvent({ ...command, phase: 'completed', outcome: 'success' });
    const m = await mountHostedChat(
      { ...variant, renderer: 'inline' },
      {
        seed: { reseatReason: 'model switch', transcript: old.getSnapshot().state.transcript },
      },
    );
    chat = m;
    m.store.adoptReviewer(old);
    old.sealToolPreviews();
    const read = { callId: 'session-tool:2:0', toolId: 'read_file' };
    m.store.applyToolLiveEvent({ ...read, phase: 'started' });
    m.store.applyToolLiveEvent({
      ...read,
      phase: 'completed',
      outcome: 'success',
      summary: 'Read after switch',
    });
    m.store.openDetails();
    // The same tool name is already in native scrollback. Wait for the
    // selected row of the Details list before sending Enter to the popup.
    await vi.waitFor(() => expect(m.text()).toMatch(/^ +> ok read_file/mu));
    expect(m.store.getSnapshot().review?.callId).toBe(read.callId);
    m.key('\r');
    await vi.waitFor(() => expect(m.text()).toContain('Read after switch'));
  });

  it.each(['hosted', 'standalone'] as const)(
    '%s: a keyboard fold above a paused reader keeps the same paragraph and retires a shifted highlight',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount(variant, {
        seed: {
          transcript: [
            ...Array.from({ length: 8 }, (_, i) => tool(i)),
            ...Array.from({ length: 48 }, (_, i) => ({
              role: 'notice' as const,
              text: 'Paragraph ' + String(i),
            })),
          ],
        },
      });
      chat = m;
      await vi.waitFor(() => expect(m.text()).toContain('Paragraph 47'));
      m.key('\x1b[5~');
      await vi.waitFor(() => expect(m.text()).toContain('Paragraph 5\n'));
      const before = m.frame().filter((row) => row.includes('Paragraph'));
      expect(before.length).toBeGreaterThan(6);
      const row = m.frame().findIndex((line) => line === before[4]);
      const highlighted = () => m.cells()[row]?.[9]?.style.inverse;
      m.key(`\x1b[<0;9;${row + 1}M`);
      m.key(`\x1b[<32;13;${row + 1}M`);
      m.key(`\x1b[<0;13;${row + 1}m`);
      await vi.waitFor(() => expect(highlighted()).toBe(true));
      for (const verb of ['Expand', 'Collapse']) {
        m.store.openDetails();
        expect(m.store.getSnapshot().review).toBeDefined();
        expect(await m.until(() => m.text().includes('[t] ' + verb))).toBe(true);
        m.key('t');
        const nextVerb = verb === 'Expand' ? 'Collapse' : 'Expand';
        expect(await m.until(() => m.text().includes('[t] ' + nextVerb))).toBe(true);
        m.key('\x1b');
        await vi.waitFor(() => expect(m.store.getSnapshot().review).toBeUndefined());
        await m.settle();
        expect(m.frame().filter((line) => line.includes('Paragraph'))).toEqual(before);
        expect(highlighted()).toBe(false);
      }
    },
  );

  it.each([
    ['hosted', 'alt'],
    ['standalone', 'alt'],
    ['hosted', 'inline'],
    ['standalone', 'inline'],
  ] as const)(
    '%s %s exposes the selected group in Details and returns to it from a member',
    async (host, renderer) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount({ ...variant, renderer, size: { cols: 80, rows: 24 } });
      chat = m;
      for (const [callId, toolId] of [
        ['one', 'read_file'],
        ['two', 'list_directory'],
      ] as const) {
        m.store.applyToolLiveEvent({ phase: 'started', callId, toolId });
        m.store.applyToolLiveEvent({
          phase: 'completed',
          callId,
          toolId,
          outcome: 'success',
          summary: 'Checked',
        });
      }
      await m.settle();
      m.store.openDetails();
      await vi.waitFor(() => expect(m.text()).toContain('[t] Expand'));
      m.key('t');
      await vi.waitFor(() => expect(m.text()).toContain('[t] Collapse'));
      m.key('\x1b[B');
      await vi.waitFor(() => expect(m.store.getSnapshot().review?.callId).toBe('two'));
      await m.settle();
      m.key('\r');
      await vi.waitFor(() => expect(m.text()).toContain('Result summary'));
      m.key('\x1b');
      await vi.waitFor(() => expect(m.text()).toContain('[t] Collapse'));
      expect(m.store.getSnapshot().review?.callId).toBe('two');
      expect(m.store.getSnapshot().review?.selected).toBe(1);
      m.key('\x1b');
      await vi.waitFor(() => expect(m.store.getSnapshot().review).toBeUndefined());
      if (renderer === 'alt') await vi.waitFor(() => expect(m.text()).toContain('list_directory'));
      expect(m.store.getSnapshot().expandedGroups?.size).toBe(1);
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: restored notes and mixed workflow receipts share mouse and keyboard controls at the floor',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const summary = 'Restored 4 entries · 14 tool calls';
      const statuses = [
        'success',
        'success',
        'success',
        'success',
        'denied',
        'denied',
        'unknown',
      ] as const;
      const m = await mount(
        { ...variant, size: { cols: 80, rows: 24 } },
        {
          seed: {
            transcript: [
              {
                role: 'notice',
                text: 'Restored 4 history entries. Previews unavailable.',
                disclosure: { id: 'resume:history', summary },
              },
              {
                role: 'notice',
                text: 'Retained conversation text begins here.',
                retainedBoundary: true,
              },
              { role: 'user', text: 'Review changes' },
              {
                role: 'tools',
                text: '',
                calls: statuses.map((outcome, i) => ({
                  id: 'session-tool:1:' + i,
                  toolId: 'run_workflow',
                  outcome,
                  resolved: true,
                })),
              },
              {
                role: 'notice',
                text: 'Check any effects before continuing.',
                disclosure: {
                  id: 'resume:stop:1',
                  summary: 'Interrupted by you · stop saved · Check effects first',
                },
              },
            ],
          },
        },
      );
      chat = m;
      const click = async (label: string) => {
        await vi.waitFor(() => expect(m.text()).toContain(label));
        const row = m.frame().findIndex((line) => line.includes(label)) + 1;
        m.key(`\x1b[<0;10;${row}M`);
        await m.settle();
        m.key(`\x1b[<0;10;${row}m`);
        await m.settle();
      };
      await vi.waitFor(() => expect(m.text()).toMatch(/4 accepted.*2 denied.*1 unknown/u));
      expect(m.text()).not.toMatch(
        /Previews unavailable|Retained conversation|run_workflow|completed/u,
      );
      await click('Restored 4 entries');
      await vi.waitFor(() => expect(m.text()).toContain('Retained conversation text begins here.'));
      await click('Restored 4 entries');
      await vi.waitFor(() => expect(m.text()).not.toContain('Previews unavailable'));
      await click('4 accepted');
      await vi.waitFor(() => expect(m.text()).toContain('run_workflow'));
      await click('4 accepted');
      await vi.waitFor(() => expect(m.text()).not.toContain('run_workflow'));
      // Ink can paint the legend before the measurement acknowledges
      // the matching list. Wait for the actual owner before one key.
      const acknowledged = vi.spyOn(m.store, 'acknowledgeReviewFrame');
      m.store.openDetails();
      try {
        await vi.waitFor(() => {
          expect(m.text()).toContain('[t] Expand');
          const view = m.store.getSnapshot().review;
          expect(view).toBeDefined();
          expect(acknowledged.mock.calls.some(([frame]) => frame === view)).toBe(true);
        });
      } finally {
        acknowledged.mockRestore();
      }
      m.key('t');
      await vi.waitFor(() => expect(m.text()).toContain('[t] Collapse'));
      m.key('\x1b');
      await vi.waitFor(() => expect(m.text()).toContain('Check any effects before continuing.'));
    },
  );

  it.each(['hosted', 'standalone'] as const)(
    '%s: read a note in plain Details even when it is far outside the chat viewport',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount(
        { ...variant, size: { cols: 80, rows: 24 } },
        {
          seed: {
            transcript: [
              {
                role: 'notice',
                text: 'Restored 50 history entries. Previews unavailable.\nRetained conversation text begins here.',
                disclosure: { id: 'resume:history', summary: 'Restored 50 entries · 1 tool call' },
              },
              ...Array.from({ length: 25 }, (_, i) => ({
                role: 'user' as const,
                text: 'Turn ' + i,
              })),
            ],
          },
        },
      );
      chat = m;
      await vi.waitFor(() => expect(m.text()).toContain('Turn 24'));
      expect(m.text()).not.toContain('Restored 50');
      m.store.openDetails();
      await vi.waitFor(() => expect(m.text()).toContain('[t] Expand'));
      m.key('t');
      await vi.waitFor(() => expect(m.text()).toContain('[t] Collapse'));
      expect(m.text()).toContain('Previews unavailable.');
      expect(m.text()).toContain('Retained conversation text begins here.');
      expect(m.text()).toContain('Restored 50 entries | 1 tool call');
      m.key('t');
      await vi.waitFor(() => expect(m.text()).not.toContain('Previews unavailable.'));
    },
  );

  it.each(['hosted', 'standalone'] as const)(
    '%s: clicking a disclosure at the bottom keeps the header and reveals the expanded note',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      const m = await mount(
        { ...variant, size: { cols: 80, rows: 24 } },
        {
          seed: {
            transcript: [
              ...Array.from({ length: 25 }, (_, i) => ({
                role: 'user' as const,
                text: 'Turn ' + i,
              })),
              {
                role: 'notice',
                text: 'Interrupted. Stop marker saved. Unfinished answer omitted. Check any effects before continuing.',
                disclosure: {
                  id: 'resume:stop:51',
                  summary: 'Interrupted · failed · stop saved · Check effects first',
                },
              },
            ],
          },
        },
      );
      chat = m;
      await vi.waitFor(() => expect(m.text()).toContain('Check effects first'));
      expect(m.text()).toContain('Click');
      const row = m.frame().findIndex((line) => line.includes('Interrupted')) + 1;
      m.key('\x1b[<0;10;' + row + 'M');
      await m.settle();
      m.key('\x1b[<0;10;' + row + 'm');
      await m.settle();
      await vi.waitFor(() => expect(m.text()).toContain('Stop marker saved'));
      expect(m.text()).not.toContain('[-]');
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: expand, inspect a specific call, then collapse',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      chat = await mount(variant);
      for (const [id, toolId] of [
        ['one', 'read_file'],
        ['two', 'list_directory'],
      ] as const) {
        chat.store.applyToolLiveEvent({ phase: 'started', callId: id, toolId });
        chat.store.applyToolLiveEvent({
          phase: 'completed',
          callId: id,
          toolId,
          outcome: 'success',
          summary: 'Completed check',
        });
      }
      const click = async (label: string) => {
        const active = chat;
        if (active === undefined) throw new Error('Chat missing');
        expect(await active.until(() => active.text().includes(label), 40), active.text()).toBe(
          true,
        );
        const row = active.frame().findIndex((line) => line.includes(label)) + 1;
        expect(row).toBeGreaterThan(0);
        active.key(`\x1b[<0;10;${row}M`);
        await active.settle();
        active.key(`\x1b[<0;10;${row}m`);
        await active.settle();
      };
      await chat.until(() => chat?.text().includes('2 tool calls') === true);
      expect(chat.text()).not.toContain('list_directory');
      await click('2 tool calls');
      await chat.until(() => chat?.text().includes('list_directory') === true);
      await click('list_directory');
      await chat.until(() => chat?.store.getSnapshot().review?.callId === 'two');
      expect(chat.store.getSnapshot().review?.screen).toBe('full');
      await vi.waitFor(() => expect(chat?.text()).toContain('Tool details'));
      expect(chat.text()).toContain('Result summary');
      expect(chat.text()).toContain('Esc close');
      const frame = chat.frame();
      const heading = frame.findIndex((row) => row.includes('Tool details'));
      const result = frame.findIndex((row) => row.includes('Result summary'));
      const unavailable = frame.findIndex((row) => row.includes('Preview unavailable'));
      const footer = frame.findIndex((row) => row.includes('Esc close'));
      expect(heading).toBeGreaterThan(0);
      expect(result).toBeGreaterThan(heading);
      expect(unavailable).toBeGreaterThan(result);
      expect(footer - heading).toBeLessThan(16);
      chat.key('/');
      await vi.waitFor(() => expect(chat?.text()).toContain('Esc close search'));
      chat.key('\x1b');
      await vi.waitFor(() => {
        expect(chat?.store.getSnapshot().review?.screen).toBe('full');
        expect(chat?.store.getSnapshot().review?.searching).toBe(false);
      });
      // A direct opening returns to the same expanded transcript, not via the global list.
      chat.key('\x1b');
      await vi.waitFor(() => expect(chat?.store.getSnapshot().review).toBeUndefined());
      await chat.settle();
      await click('2 tool calls');
      await chat.until(() => chat?.text().includes('collapsed') === true);
      expect(chat.text()).not.toContain('list_directory');
    },
  );

  it.each([
    ['hosted', true],
    ['standalone', true],
    ['hosted', false],
    ['standalone', false],
  ] as const)(
    '%s: details overlay keeps the conversation visible (color %s)',
    async (host, color) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      chat = await mount({ ...variant, color });
      for (let i = 0; i < 15; i += 1) {
        chat.store.notice('BACKGROUND ' + 'x'.repeat(56));
      }
      chat.store.applyToolLiveEvent({ phase: 'started', callId: 'inspect', toolId: 'read_file' });
      chat.store.applyToolLiveEvent({
        phase: 'completed',
        callId: 'inspect',
        toolId: 'read_file',
        outcome: 'success',
        summary: 'Inspection result',
      });
      await chat.settle();
      const before = chat.frame();
      expect(before.filter((row) => row.includes('BACKGROUND')).length).toBeGreaterThan(6);
      chat.store.openDetails('inspect');
      await vi.waitFor(() => expect(chat?.text()).toContain('Tool details'));
      await chat.settle();
      const frame = chat.frame();
      const top = frame.findIndex((row) => row.includes('Tool details'));
      const bottom = frame.findIndex(
        (row, i) =>
          i > top &&
          /^\s*[-─]{20,}\s*$/u.test(row) &&
          i > frame.findIndex((r) => r.includes('Esc close')),
      );
      expect(top).toBeGreaterThan(0);
      expect(bottom).toBeGreaterThan(top);
      expect(frame.slice(top, bottom + 1).join('\n')).not.toContain('BACKGROUND');
      const backdrop = frame.findIndex(
        (row, i) => (i < top || i > bottom) && row.includes('BACKGROUND'),
      );
      expect(backdrop, frame.join('\n')).toBeGreaterThanOrEqual(0);
      const column = frame[backdrop]?.indexOf('BACKGROUND') ?? -1;
      expect(chat.cells()[backdrop]?.[column]?.style.dim).toBe(color);
      const titleCol = frame[top]?.indexOf('Tool details') ?? -1;
      expect(chat.cells()[top]?.[titleCol]?.style.dim).toBe(false);
      chat.key('\x1b');
      await vi.waitFor(() => expect(chat?.store.getSnapshot().review).toBeUndefined());
      await chat.settle();
      expect(chat.frame()).toEqual(before);
    },
  );

  it.each(['hosted', 'standalone'] as const)(
    '%s: a decision card displaces the inspection popup',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      chat = await mount(variant);
      chat.store.openDetails();
      await vi.waitFor(() => expect(chat?.text()).toContain('/details'));
      const abort = new AbortController();
      const decision = chat.store
        .requestQuestion(
          {
            questions: [
              {
                header: 'Choice',
                question: 'Which file should I change?',
                multiSelect: false,
                options: [
                  { label: 'First', description: 'The first file' },
                  { label: 'Second', description: 'The second file' },
                ],
              },
            ],
          },
          abort.signal,
        )
        .catch(() => undefined);
      try {
        expect(chat.store.getSnapshot().review).toBeUndefined();
        await vi.waitFor(() => expect(chat?.text()).toContain('Which file should I change?'));
        expect(chat.text()).not.toContain('/details');
        chat.store.openDetails();
        expect(chat.store.getSnapshot().review).toBeUndefined();
      } finally {
        abort.abort();
        await decision;
      }
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: a complete tool identity wraps at the 132-column ceiling',
    async (host) => {
      const mount = host === 'hosted' ? mountHostedChat : mountStandaloneChat;
      chat = await mount({ ...variant, size: { cols: 150, rows: 30 } });
      const toolId = 'tool_' + 'a'.repeat(123);
      chat.store.applyToolLiveEvent({ phase: 'started', callId: 'wide', toolId });
      chat.store.applyToolLiveEvent({
        phase: 'completed',
        callId: 'wide',
        toolId,
        outcome: 'success',
        summary: 'Finished',
      });
      chat.store.openDetails('wide');
      await vi.waitFor(() => expect(chat?.text()).toContain('Tool details'));
      const lines = chat.text().split('\n');
      const first = lines.findIndex((line) => line.trimStart().startsWith('tool tool_'));
      expect(first).toBeGreaterThanOrEqual(0);
      const head = lines[first]?.trim() ?? '';
      expect(head).toHaveLength(132);
      expect(head + lines[first + 1]?.trim()).toBe('tool ' + toolId);
      expect(lines[first + 2]?.trim()).toBe('outcome success');
      expect(chat.text()).not.toContain('cannot be shown');
    },
  );
  it('long read-only details scroll with wheel and b opens the call list', async () => {
    chat = mountStandaloneChat(variant);
    for (let i = 0; i < 15; i += 1) chat.store.notice('BACKGROUND ' + 'x'.repeat(56));
    chat.store.applyToolLiveEvent({ phase: 'started', callId: 'long', toolId: 'read_file' });
    chat.store.applyToolLiveEvent({
      phase: 'preview',
      callId: 'long',
      toolId: 'read_file',
      preview: {
        kind: 'operation',
        fields: Array.from({ length: 45 }, (_, i) => ({
          name: `detail-row-${i}`,
          value: 'Retained detail value',
        })),
      },
    });
    chat.store.applyToolLiveEvent({
      phase: 'completed',
      callId: 'long',
      toolId: 'read_file',
      outcome: 'success',
      summary: 'Finished',
    });
    chat.store.openDetails('long');
    await vi.waitFor(() => expect(chat?.text()).toContain('Tool details'));
    expect(chat.frame().findIndex((row) => row.includes('Tool details'))).toBe(3);
    expect(chat.text()).toContain('BACKGROUND');
    const prior = chat.store.getSnapshot().review?.cursor;
    await chat.settle();
    chat.key('\x1b[<65;20;10M');
    await vi.waitFor(() => expect(chat?.store.getSnapshot().review?.cursor).not.toEqual(prior));
    chat.key('b');
    await vi.waitFor(() => expect(chat?.store.getSnapshot().review?.screen).toBe('list'));
    expect(chat.store.getSnapshot().review?.selected).toBe(0);
    await vi.waitFor(() => expect(chat?.text()).toContain('/details'));
    expect(chat.frame().findIndex((row) => row.includes('/details'))).toBe(3);
    expect(chat.text()).toContain('BACKGROUND');
  });
});

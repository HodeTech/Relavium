import { vi, expect } from 'vitest';
import type { LlmProvider, LlmRequest } from '@relavium/llm';
import { textTurn } from '../chat/test-support.js';
import type { Key } from 'ink';
import { DEFAULT_CHAT_MODEL } from '../chat/default-agent.js';
import { PRIVATE_WORKFLOW_GUIDE } from './private-workflow-guide.js';
import type { NativePromptUi } from '../render/tui/native-prompt-channel.js';
import { runAuthoringFlow, type AuthoringPort } from './flow.js';
import { nativePopupGeometry, nativePopupFrameLines } from '../popups/popup-slot.js';

const reportTitle = ['## Değişiklik özeti', '## Açık noktalar', '## Doğrulama soruları'];
const reportLines = [
  reportTitle[0],
  '- Belgeler güncellendi.',
  reportTitle[1],
  '- Test sonucu belirtilmedi.',
  reportTitle[2],
  '- Testler çalıştırıldı mı?',
].join('\n');
export const parallelReview = JSON.stringify({
  schema_version: '1.0',
  workflow: {
    id: 'pr-review',
    inputs: [{ name: 'pr_aciklamasi', type: 'string', required: true }],
    agents: [
      {
        id: 'writer',
        provider: 'anthropic',
        model: DEFAULT_CHAT_MODEL,
        system_prompt: 'Yalnızca sağlanan metni incele.',
        tools: [],
      },
    ],
    ...PRIVATE_WORKFLOW_GUIDE.parallelGraph,
    nodes: PRIVATE_WORKFLOW_GUIDE.parallelGraph.nodes.map((n) => {
      if (n.id === 'first') return { ...n, prompt_template: 'Özetle {{inputs.pr_aciklamasi}}' };
      if (n.id === 'second')
        return { ...n, prompt_template: 'Açık noktalar {{inputs.pr_aciklamasi}}' };
      if (n.id === 'report')
        return {
          ...n,
          prompt_template:
            'Başlık başına en çok üç madde yaz. ' +
            reportTitle.join(' ') +
            ' {{run.outputs["first"]}} {{run.outputs["second"]}}',
        };
      return n;
    }),
  },
});

export const prRequest =
  'PR açıklamasını iki paralel adımda inceleyen bir workflow oluştur. Gerekli tek girdi pr_aciklamasi. Her başlık için en fazla üç madde yaz. ' +
  reportTitle.join(' ');
export function prDelivery(): {
  calls: LlmRequest[];
  stream: LlmProvider['stream'];
  release: () => void;
} {
  const calls: LlmRequest[] = [];
  let release!: () => void;
  const joined = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stream: LlmProvider['stream'] = async function* (request) {
    calls.push(request);
    const n = calls.length;
    if (n === 2) release();
    if (n <= 2) await joined;
    yield* textTurn(
      n === 1 ? 'Belgeler güncellendi.' : n === 2 ? 'Test sonucu belirtilmedi.' : reportLines,
    );
  };
  return { calls, stream, release };
}

export async function confirmAndReadPr(
  port: AuthoringPort,
  ui: NativePromptUi,
  origin: 'chat' | 'home',
  key: Key,
  advance: () => void,
  delivery: ReturnType<typeof prDelivery>,
) {
  const work = port.work;
  if (!work) throw new Error('Missing private owner');
  const lines: string[] = [];
  const paint = () => {
    const s = ui.getSnapshot();
    const { geometry, layout } = nativePopupGeometry(
      s,
      origin === 'chat' ? 'replace' : 'overlay',
      { cols: 80, rows: 24 },
      false,
    );
    expect(geometry.fits && layout?.fits, s.message).toBe(true);
    if (!geometry.fits || !layout?.fits) throw new Error('missing layout');
    lines.push(...nativePopupFrameLines(s, geometry, layout, false).map((r) => r.text));
    ui.shown(s);
    advance();
    return s;
  };
  const wait = async (kind: string) => {
    await vi.waitFor(() => expect(ui.getSnapshot().kind, ui.getSnapshot().message).toBe(kind), {
      interval: 5,
      timeout: 2500,
    });
    return paint();
  };
  const enter = async () => {
    ui.input('', { ...key, return: true });
    await Promise.resolve();
  };
  const select = async (id: string) => {
    const s = await wait('select');
    const pos = s.options.findIndex((o) => o.value === id);
    expect(pos, s.message + ' ' + s.options.map((o) => o.value).join(' ')).toBeGreaterThanOrEqual(
      0,
    );
    for (let i = 0; i < Math.abs(pos - s.selected); i++) {
      ui.input('', {
        ...key,
        return: false,
        downArrow: pos > s.selected,
        upArrow: pos < s.selected,
      });
      paint();
    }
    await enter();
  };
  const read = async (id: string, last = 'finish') => {
    await select(id);
    while ((await wait('select')).options.some((o) => o.value === 'next')) await select('next');
    await select(last);
  };
  const opening = runAuthoringFlow(port, origin, true, 'resume');
  await select('temporary');
  const description = 'Değişiklik: Belgeler güncellendi.\nKapsam: Kurulum kılavuzu.';
  for (const input of [description, '1']) {
    await wait('text');
    ui.paste(input);
    paint();
    await enter();
  }
  for (const section of ['scope', 'inputs', 'yaml']) await read(section);
  await select('confirm');
  await wait('chord');
  expect(delivery.calls).toHaveLength(0);
  ui.input('y', { ...key, return: false, ctrl: true });
  await wait('select');
  await enter();
  await opening;
  try {
    await vi.waitFor(() => expect(delivery.calls.length).toBeGreaterThanOrEqual(2), {
      timeout: 5000,
    });
    await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
  } finally {
    delivery.release();
  }
  expect(delivery.calls).toHaveLength(3);
  for (const branch of delivery.calls.slice(0, 2)) {
    expect(JSON.stringify(branch.messages)).toContain(JSON.stringify(description).slice(1, -1));
    expect(branch.tools ?? []).toEqual([]);
  }
  const final = JSON.stringify(delivery.calls[2]?.messages);
  expect(final).toContain('Belgeler güncellendi.');
  expect(final).toContain('Test sonucu belirtilmedi.');
  const [row] = work.pending();
  if (!row) throw new Error('missing private PR result');
  const detail = work.inspect(row).detail;
  expect(detail?.status).toBe('completed');
  const activity = runAuthoringFlow(port, origin, true, 'private-work');
  await select('workflows');
  await select(row.runId);
  lines.length = 0;
  await read('output', 'back');
  expect(lines.join(' ')).toContain('Testler çalıştırıldı mı?');
  await select('back');
  await activity;
  for (const title of reportTitle) {
    expect(detail?.outputJson).toContain(title);
    expect(lines.join(' ')).toContain(title);
  }
  return { row, detail };
}

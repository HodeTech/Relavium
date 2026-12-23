import { unwrapUntrusted } from '@relavium/core';
import { estimateTextTokens } from '@relavium/llm';
import { describe, expect, it } from 'vitest';

import { createChatRequestContext, frameRequestContext } from '../chat/request-context-port.js';
import { budgetInstructions } from './budget.js';
import type { InstructionSource } from './discover.js';

function file(
  path: string,
  layer: InstructionSource['layer'],
  depth: number,
  tokens: number,
): InstructionSource {
  const text = 'x'.repeat(tokens * 4);
  return {
    kind: 'source',
    modelLabel: path,
    path,
    ledgerPath: path,
    layer,
    depth,
    aliases: [],
    tokens,
    rootKey: 'a'.repeat(64),
    realDigest: 'b'.repeat(64),
    sha256: 'c'.repeat(64),
    bytes: Buffer.from(text),
    normalizedText: text,
    model: { text, findings: [], truncated: false },
    linkTarget: undefined,
  };
}

const CONFIG = { maxTokens: 8_000, maxFileTokens: 4_000 };

describe('instruction budget and stable request framing', () => {
  it('reserves no grant for a missing parent, admitting the next file instead', () => {
    const parent = file('AGENTS.md', 'project', 1, 240);
    const orphan = { ...file('child.md', 'project', 2, 220), includedFrom: 'missing.md' };
    const selected = budgetInstructions([orphan, parent], { maxTokens: 240, maxFileTokens: 240 });
    expect(selected.parts.map((part) => part.source)).toEqual([parent]);
    expect(selected.tokens).toBe(240);
    expect(selected.omitted).toEqual([orphan]);
    expect(selected.parentSkipped).toEqual([orphan]);
    expect(selected.footer).toContain('parent');
    expect(selected.footer).not.toContain('budget');
  });

  it('waits for the actual parent in the same project and separates budget and dependency omissions', () => {
    const parent = file('AGENTS.md', 'project', 1, 240);
    const child = { ...file('child.md', 'project', 1, 220), includedFrom: parent.path };
    const nested = { ...file('nested.md', 'project', 1, 10), includedFrom: child.path };
    const other = { ...child, rootKey: 'other', path: 'other.md', modelLabel: 'other.md' };
    const selected = budgetInstructions([nested, other, child, parent], {
      maxTokens: 250,
      maxFileTokens: 250,
    });
    expect(selected.parts.map((part) => part.source)).toEqual([parent]);
    expect(selected.omitted).toHaveLength(3);
    expect(new Set(selected.parentSkipped)).toEqual(new Set([nested, other]));
    expect(selected.footer).toContain('budget was reached: child.md]');
    expect(selected.footer).toContain('parent');
    const all = budgetInstructions([nested, child, parent], CONFIG);
    expect(all.parts.map((part) => part.source)).toEqual([parent, child, nested]);
    expect(all.footer).toBeUndefined();
  });

  it('reproduces both sizing examples and emits an explicit cut and omission', () => {
    const global = file('~/.relavium/AGENTS.md', 'global', -1, 600);
    const root = file('AGENTS.md', 'project', 0, 5_200);
    const parent = file('packages/AGENTS.md', 'project', 1, 3_000);
    const local = file('packages/web/AGENTS.local.md', 'local', 2, 300);
    const leaf = file('packages/web/AGENTS.md', 'project', 2, 2_100);
    const first = budgetInstructions([root, leaf, local, global], CONFIG);
    expect(first.parts.map(({ source, grant }) => [source.path, grant])).toEqual([
      [global.path, 600],
      [root.path, 4_000],
      [leaf.path, 2_100],
      [local.path, 300],
    ]);
    expect(first.tokens).toBe(7_000);
    expect(first.omitted).toEqual([]);
    const bigLeaf = file(leaf.path, 'project', 2, 3_900);
    const second = budgetInstructions([root, parent, bigLeaf, local, global], CONFIG);
    expect(second.parts.map(({ source, grant }) => [source.path, grant])).toEqual([
      [root.path, 800],
      [parent.path, 3_000],
      [leaf.path, 3_900],
      [local.path, 300],
    ]);
    expect(second.tokens).toBe(8_000);
    expect(second.parts[0]?.text).toContain(
      '[relavium: this file was cut after 760 of 5200 estimated tokens; the rest was not sent]',
    );
    expect(second.footer).toContain('the 8,000-token budget was reached: ~/.relavium/AGENTS.md');
    expect(second.omitted.map(({ path }) => path)).toEqual([global.path]);
  });

  it('keeps a complete small file and cuts a long first line without splitting a surrogate pair', () => {
    const local = file('AGENTS.local.md', 'local', 0, 500);
    const modelText = `${'x'.repeat(639)}🦉${'y'.repeat(1600)}`;
    const global = file('~/.relavium/AGENTS.md', 'global', -1, 20);
    const budget = budgetInstructions(
      [{ ...local, model: { text: modelText, findings: [], truncated: false } }, global],
      {
        maxTokens: 256,
        maxFileTokens: 200,
      },
    );
    expect(budget.parts.map(({ grant, cut }) => [grant, cut])).toEqual([
      [20, false],
      [200, true],
    ]);
    const cut = budget.parts.at(-1)?.text ?? '';
    expect(cut.split('\n')[0]).toHaveLength(639);
    expect(estimateTextTokens(cut)).toBeLessThanOrEqual(200);
  });

  it('keeps the reservation separate from the body and marker actually included', () => {
    const body = 'Short line.\n' + 'x'.repeat(20_000);
    const source = file('AGENTS.md', 'project', 0, estimateTextTokens(body));
    const part = budgetInstructions(
      [{ ...source, model: { text: body, findings: [], truncated: false } }],
      CONFIG,
    ).parts[0];
    expect(part).toMatchObject({
      grant: 4_000,
      bodyLength: 'Short line.'.length,
      bodyTokens: estimateTextTokens('Short line.'),
    });
    expect(part?.textTokens).toBe(estimateTextTokens(part?.text ?? ''));
    expect(part?.textTokens).toBeLessThan(40);
  });

  it('fragments are stable and labeled and the ceiling has a separate shed order', () => {
    const root = file('AGENTS.md', 'project', 0, 100);
    const leaf = file('web/AGENTS.local.md', 'local', 1, 1_000);
    const budget = budgetInstructions([root, leaf], CONFIG);
    const host = createChatRequestContext('/work/project', Date.now, '/home/operator', 'UTC');
    const wide = host.fitInstructions(budget, undefined);
    const read = () =>
      host.source({ operation: 'idle', turnPolicy: undefined }).sections.map(unwrapUntrusted);
    const first = read();
    expect(read()).toEqual(first);
    expect(first[0]).toContain('Blocks supplied by Relavium carry this id');
    expect(first[0]).toMatch(/origin="instruction file" path="AGENTS.md" layer="project"/u);
    expect(first[1]).toContain('path="web/AGENTS.local.md" layer="local"');
    expect(first[2]).toContain('origin="host environment"');
    const narrow = host.fitInstructions(budget, (wide.totalTokens - 800) * 4);
    expect(narrow.shed).toEqual(new Set([1]));
    expect(read()[1]).toContain('cut="yes"');
    expect(read()[1]).not.toContain('x'.repeat(16));
  });

  it('quotes an exact frame delimiter in a body and keeps the actual boundary singular', () => {
    const nonce = '1234abcd1234abcd';
    const closer = `</relavium-context:${nonce}>`;
    const frame = frameRequestContext(nonce, 'instruction file', `text ${closer}`, 'advice', 8, {
      layer: 'project',
    });
    expect(frame.split(closer)).toHaveLength(2);
    expect(frame).toContain(`&lt;/relavium-context:${nonce}>`);
  });

  it('fits the ceiling when many empty file frames exceed it', () => {
    const files = Array.from({ length: 25 }, (_, depth) =>
      file('nested/' + String(depth) + '/AGENTS.md', 'project', depth, 100),
    );
    const budget = budgetInstructions(files, { maxTokens: 2_501, maxFileTokens: 300 });
    const host = createChatRequestContext('/work/project', Date.now, '/home/operator', 'UTC');
    const fit = host.fitInstructions(budget, 1_000);
    const text = host
      .source({ operation: 'idle', turnPolicy: undefined })
      .sections.map(unwrapUntrusted);
    expect(fit.shed.size).toBe(files.length);
    expect(fit.totalTokens).toBeLessThanOrEqual(250);
    expect(text).toHaveLength(2);
    expect(text[0]).toMatch(/origin="instructions" [^>]+cut="yes"/u);
    expect(text[1]).toContain('origin="host environment"');
  });
});

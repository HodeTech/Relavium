import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILTIN_TOOLS, createToolRegistry } from '@relavium/core';
import { unwiredEffectJournal } from '@relavium/shared';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createNodeFsCapability } from '../../engine/tool-host/fs.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-details-')));
  await mkdir(join(root, 'lib'));
  await writeFile(join(root, 'lib', 'file.ts'), 'look\nlook');
  await writeFile(join(root, 'lib', 'large.ts'), Buffer.alloc(1024 * 1024 + 1));
});
afterEach(async () => rm(root, { recursive: true, force: true }));

it.each([
  {
    name: 'find_files',
    args: { glob: '*.ts' },
    expected: [
      'Scan finished within scope',
      'Candidates 2',
      'Files returned 2',
      'Glob matches only this level',
    ],
  },
  {
    name: 'search_files',
    args: { pattern: 'look', glob: '**/*.ts' },
    expected: [
      'Partial scan',
      'Candidates 2',
      'Matching lines returned 2',
      'Distinct files in those lines 1',
      'Text files fully searched 1',
      'Bytes read 9',
      'Oversize 1',
      'Glob matches relative paths',
    ],
  },
  {
    name: 'list_directory',
    args: { glob: '**/*.ts' },
    expected: [
      'One level only',
      'Partial listing',
      'Entry limit 1',
      'Entries returned 1',
      'recursive to true',
    ],
  },
])(
  'shows fixed examples and measured counts for $name in live details',
  async ({ name, args, expected }) => {
    const fs = createNodeFsCapability({
      operatorHomeDir: root,
      tier: 'sandboxed',
      workspaceDir: root,
      readOnly: true,
      maxGlobMatches: 1,
    });
    const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: { fs } });
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    await registry.dispatch(
      { type: 'tool_call', id: 'call', name, args: { path: 'lib', ...args } },
      {
        nodeId: 'n',
        grantedToolIds: new Set([name]),
        config: {},
        toolPolicy: {},
        fsScope: 'sandboxed',
        gateApproved: false,
        effects: unwiredEffectJournal(),
        effectSlot: 0,
        onToolLiveEvent: store.applyToolLiveEvent,
      },
    );
    store.bindReviewVisibility(() => true);
    store.openDetails();
    store.handleReviewInput('', { return: true });
    const review = store.getSnapshot().review;
    expect(review?.kind).toBe('details');
    expect(review?.document?.preview.target).toBe('lib');
    const summary = review?.document?.preview.fields.find(
      (field) => field.name === 'Result summary',
    )?.value;
    for (const label of expected) expect(summary).toContain(label);
    expect(summary).toMatch(/SKILL\.md .*\*\*\/SKILL\.md/);
    expect(summary).not.toMatch(/file\.ts|look|\*\.ts|total/);
  },
);

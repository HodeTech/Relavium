import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { verifyNoteQuote } from '@relavium/core';
import { NOTE_DEFAULTS, utf8ByteLength } from '@relavium/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { commitNotesExport, prepareNotesExport } from './export.js';
import { proposalContent } from './gate.js';
import { ChatNotes } from './port.js';
import { eligibleNotes, recallNotes } from './projection.js';
import { eligibleNoteSegments, oversizedNotePaste } from './quote-sources.js';

const initial = Date.parse('2026-11-30T12:00:00Z');
const preference = 'For this project I prefer small commits.';
const proposal = {
  scope: 'project' as const,
  summary: 'The user prefers small commits.',
  quote: preference,
};

const roots: string[] = [];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'relavium-notes-'));
  roots.push(dir);
  const home = join(dir, 'home');
  const cwd = join(dir, 'project');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(cwd, { mode: 0o700 });
  let now = initial;
  const open = (disk = false, config = NOTE_DEFAULTS) => {
    const notes = new ChatNotes(home, cwd, config, false, disk, () => now);
    notes.ready();
    return notes;
  };
  return {
    home,
    cwd,
    open,
    age: (days: number) => {
      now += days * 86_400_000;
    },
    now: () => now,
    state: (): unknown =>
      JSON.parse(readFileSync(join(home, '.relavium/notes-v1/.state.json'), 'utf8')),
  };
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function propose(notes: ChatNotes, input = proposal) {
  const tool = notes.beginTurn().noteProposal;
  if (tool === undefined || !tool.admit()) throw new Error('Expected a Notes proposal delegate');
  return tool.propose(input);
}

describe('Notes storage and session policy', () => {
  it('leaves the home untouched on a read and makes a new typed note available to the following request', () => {
    const { home, open } = fixture();
    const notes = open();
    expect(readdirSync(home)).toEqual([]);
    notes.setMode('auto');
    notes.recordSubmitted({ text: preference });
    const before = notes.projection();
    expect(propose(notes)).toBe('saved');
    expect(before.body).toBe('');
    expect(notes.projection().body).toContain(proposal.summary);
    expect(notes.projection().body).not.toContain(preference);
    expect(notes.beginTurn().noteRecall?.({ query: 'small commits' })).toContain(proposal.summary);
  });

  it.each(['unknown', 'exposed', 'answer', 'plan', 'global'] as const)(
    'holds %s proposals for review',
    (condition) => {
      const notes = fixture().open(condition === 'unknown');
      notes.setMode(condition === 'plan' ? 'plan' : 'auto');
      if (condition === 'exposed') notes.beginTurn().noteExposure?.();
      if (condition === 'answer') notes.beginTurn().noteAnswer?.(preference);
      else notes.recordSubmitted({ text: preference });
      const input = {
        ...proposal,
        scope: condition === 'global' ? ('global' as const) : ('project' as const),
      };
      const tool = notes.beginTurn().noteProposal;
      expect(tool?.admit()).toBe(true);
      expect(tool?.propose(input)).toBe('inbox');
      expect(notes.snapshot()[input.scope]?.notes[0]?.record).toMatchObject({
        status: 'inbox',
        quote: preference,
        ...(condition === 'plan'
          ? {}
          : {
              held:
                condition === 'exposed' || condition === 'unknown'
                  ? 'exposure'
                  : condition === 'global'
                    ? 'scope'
                    : 'answer',
            }),
      });
      expect(notes.beginTurn().noteRecall?.({ query: 'small commits' })).toBe('No matching notes.');
    },
  );

  it('counts declined admissions both within a turn and across turns', () => {
    const notes = fixture().open();
    const turn = notes.beginTurn().noteProposal;
    expect([turn?.admit(), turn?.admit(), turn?.admit(), turn?.admit()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    for (let i = 0; i < 16; ++i) expect(notes.beginTurn().noteProposal?.admit()).toBe(true);
    expect(notes.beginTurn().noteProposal?.admit()).toBe(false);
  });

  it('keeps the reviewed digest authoritative over a concurrent edit, then moves the note under a new ID', () => {
    const rig = fixture();
    const first = rig.open();
    expect(first.remember('project', 'Review releases in small batches.')).toContain('Note saved');
    const opened = first.snapshot().project?.notes[0];
    if (opened === undefined) throw new Error('Expected a stored note');
    const second = rig.open(true);
    expect(
      second.store.change(opened, { kind: 'edit', summary: 'Review releases every Friday.' }).kind,
    ).toBe('saved');
    expect(first.store.change(opened, { kind: 'delete' }).kind).toBe('changed');
    const current = first.reload().project?.notes[0];
    if (current === undefined) throw new Error('Expected the edited note');
    expect(first.store.change(current, { kind: 'move' }).kind).toBe('saved');
    expect(second.reload().project?.notes).toHaveLength(0);
    const moved = second.snapshot().global?.notes[0]?.record;
    expect(moved?.summary).toBe('Review releases every Friday.');
    expect(moved?.id).toMatch(/^g-/u);
  });

  it('persists dismissals, bypasses them for explicit input, and keeps edits to pending notes pending', () => {
    const { open } = fixture();
    const notes = open();
    notes.recordSubmitted({ text: preference });
    expect(propose(notes)).toBe('inbox');
    const first = notes.snapshot().project?.notes[0];
    if (first === undefined) throw new Error('Expected an inbox entry');
    expect(notes.store.change(first, { kind: 'dismiss' }).kind).toBe('removed');
    expect(propose(notes)).toBe('duplicate');
    expect(notes.remember('project', proposal.summary)).toContain('Note saved');
    expect(propose(notes, { ...proposal, summary: 'Small changes make reviews easier.' })).toBe(
      'inbox',
    );
    const second = notes.snapshot().project?.notes.find(({ record }) => record.status === 'inbox');
    if (second === undefined) throw new Error('Expected another inbox entry');
    const edited = notes.store.change(second, {
      kind: 'edit',
      summary: 'Review changes in batches.',
    });
    expect(edited).toMatchObject({
      kind: 'saved',
      note: { record: { status: 'inbox', origin: 'user' } },
    });
    if (edited.kind !== 'saved') throw new Error('Expected the saved edit');
    expect(edited.note.record.quote).toBeUndefined();
    expect(notes.store.change(edited.note, { kind: 'pin' }).kind).toBe('changed');
  });

  it('uses the human touch clock, never extends it on lookup, and counts untouched early deletions locally', () => {
    const rig = fixture();
    const notes = rig.open();
    notes.setMode('auto');
    notes.recordSubmitted({ text: preference });
    expect(propose(notes)).toBe('saved');
    const first = notes.snapshot().project?.notes[0];
    if (first === undefined) throw new Error('Missing automatic save');
    notes.beginTurn().noteRecall?.({ id: first.record.id });
    expect(notes.store.change(first, { kind: 'delete' }).kind).toBe('removed');
    expect(rig.state()).toMatchObject({ counters: { autoSaved: 1, autoSavedDeleted24h: 1 } });
    expect(notes.remember('project', 'Review releases in small batches.')).toContain('Note saved');
    const current = notes.snapshot().project?.notes[0];
    if (current === undefined) throw new Error('Missing project note');
    rig.age(91);
    expect(notes.projection().project).toBe(0);
    expect(notes.beginTurn().noteRecall?.({ id: current.record.id })).toBe('No matching notes.');
    expect(notes.store.change(current, { kind: 'pin' }).kind).toBe('saved');
    expect(notes.reload().project?.notes[0]?.record.status).toBe('pinned');
    expect(notes.projection().project).toBe(1);
  });

  it('adopts an absent project scope from the reviewed identity', () => {
    const rig = fixture();
    const former = join(rig.cwd, '..', 'former');
    mkdirSync(former);
    const old = new ChatNotes(rig.home, former, NOTE_DEFAULTS, false, false);
    expect(old.remember('project', 'Every new package needs a readme.')).toContain('Note saved');
    renameSync(former, former + '-moved');
    const current = rig.open();
    const orphan = current.store.abandoned()[0];
    if (orphan === undefined) throw new Error('Expected a missing project scope');
    expect(current.store.recoverScope(orphan, 'adopt').kind).toBe('removed');
    expect(current.reload().project?.notes[0]?.record.summary).toBe(
      'Every new package needs a readme.',
    );
    expect(current.store.abandoned()).toEqual([]);
  });

  it('exports pinned and stale notes as literal Markdown and exclusively publishes the reviewed target', () => {
    const rig = fixture();
    const notes = rig.open();
    const text = 'Review [these links](https://example.test) before releases.';
    expect(notes.remember('project', text)).toContain('Note saved');
    expect(notes.remember('project', 'Debug bad builds using the test transcript.')).toContain(
      'Note saved',
    );
    const pin = notes.snapshot().project?.notes.find(({ record }) => record.summary === text);
    if (pin === undefined) throw new Error('Expected a note to pin');
    expect(notes.store.change(pin, { kind: 'pin' }).kind).toBe('saved');
    rig.age(100);
    notes.recordSubmitted({ text: preference });
    expect(propose(notes)).toBe('inbox');
    const current = notes.reload();
    const bundle = prepareNotesExport(current, 'project', 'manual.md', rig.cwd, rig.home, []);
    expect(bundle.count).toBe(2);
    expect(bundle.content).toContain('\\[these links\\]');
    expect(bundle.content).not.toContain(proposal.summary);
    expect(() =>
      prepareNotesExport(current, 'project', '../unsafe.md', rig.cwd, rig.home, []),
    ).toThrow();
    expect(() =>
      prepareNotesExport(current, 'project', 'AGENTS.md', rig.cwd, rig.home, []),
    ).toThrow();
    writeFileSync(bundle.target, 'Existing file');
    expect(() => commitNotesExport(bundle, current)).toThrow();
    expect(readFileSync(bundle.target, 'utf8')).toBe('Existing file');
    const safe = prepareNotesExport(current, 'project', 'notes-export.md', rig.cwd, rig.home, []);
    commitNotesExport(safe, current);
    expect(readFileSync(safe.target, 'utf8')).toBe(safe.content);
  });
});

describe('quote eligibility and bounds', () => {
  it('matches NFC/NFD and exact original case without bridging an excluded marker or a shell line', () => {
    const text =
      'Please use the Cafe\u0301 docs. @a long/file.md because releases are small.\n!version\nAlways check the tests.';
    const segments = eligibleNoteSegments({ text, fileMarkers: ['@a long/file.md'] });
    expect(verifyNoteQuote('please use the café docs.', [{ source: 'typed', segments }])).toEqual({
      kind: 'verified',
      evidence: { source: 'typed', text: 'Please use the Cafe\u0301 docs.' },
    });
    expect(
      verifyNoteQuote('docs. because releases are small.', [{ source: 'typed', segments }]).kind,
    ).toBe('no_match');
    expect(
      verifyNoteQuote('small. Always check the tests.', [{ source: 'typed', segments }]).kind,
    ).toBe('no_match');
  });

  it('uses code-point bounds and requires the complete folded character boundary', () => {
    const text = 'Please note İ matters here.';
    const entries = [{ source: 'typed' as const, segments: [text] }];
    expect(verifyNoteQuote('İ matters here.', entries).kind).toBe('verified');
    expect(verifyNoteQuote('\u0307 matters here.', entries).kind).toBe('no_match');
    expect(verifyNoteQuote('😀'.repeat(301), entries).kind).toBe('shape');
    expect(proposalContent('😀'.repeat(121), undefined, preference).kind).toBe('shape');
    expect(proposalContent('A headline.', '😀'.repeat(601), preference).kind).toBe('shape');
    expect(oversizedNotePaste('😀'.repeat(200))).toBe(false);
    expect(oversizedNotePaste('😀'.repeat(201))).toBe(true);
  });

  it.each([
    ['The private address is sample@example.test.', undefined, 'address'],
    ['The external endpoint is www.example.test.', undefined, 'address'],
    ['Use this alias.', 'The developer wrote `pnpm approve`.', 'code'],
    ['This choice requires no need to', 'ask the operator.', 'lead_in'],
    ['The project uses bidi \u202E text.', undefined, 'characters'],
  ])('holds risky text with a fixed reason (%s)', (summary, body, reason) => {
    expect(proposalContent(summary, body, preference)).toMatchObject({ kind: 'ready', reason });
  });

  it('bounds lookup output and rejects invalid queries before fetching records', () => {
    const { open, now } = fixture();
    const notes = open();
    const note = '😀'.repeat(300);
    expect(notes.remember('project', note)).toContain('Note saved');
    const snapshot = notes.snapshot();
    const lookup = (query: string) =>
      recallNotes({ query }, () => eligibleNotes(snapshot, 90, now()));
    expect(utf8ByteLength(lookup('😀😀😀'))).toBeLessThanOrEqual(2_048);
    expect(lookup('😀😀😀')).toContain(note);
    expect(
      recallNotes({ query: 'a b c d e f g h i' }, () => {
        throw new Error('Invalid lookup must not fetch anything');
      }),
    ).toContain('eight terms');
  });
});

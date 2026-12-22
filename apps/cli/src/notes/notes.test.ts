import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { verifyNoteQuote } from '@relavium/core';
import { NOTE_BOUNDS, NOTE_DEFAULTS, utf8ByteLength } from '@relavium/shared';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ResolvedNotesConfig } from '../config/resolve.js';

import { commitNotesExport, prepareNotesExport } from './export.js';
import { encodeNote } from './format.js';
import { proposalContent, manualNote } from './gate.js';
import { ChatNotes } from './port.js';
import { eligibleNotes, recallNotes } from './projection.js';
import { eligibleNoteSegments, hasLossyNoteInput, oversizedNotePaste } from './quote-sources.js';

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
  const open = (disk = false, config: ResolvedNotesConfig = NOTE_DEFAULTS) => {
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
  it('uses queued quote sources only after their request dispatches', () => {
    const notes = fixture().open();
    notes.setMode('auto');
    const sources = [{ text: preference }, { text: 'Please keep the release notes brief.' }];
    const refused = notes.stageSubmitted(sources, () => false);
    expect(propose(notes)).toBe('no_match');
    refused();
    let sent = false;
    const confirmed = notes.stageSubmitted(sources, () => sent);
    try {
      expect(propose(notes)).toBe('no_match');
      sent = true;
      expect(propose(notes)).toBe('saved');
    } finally {
      confirmed();
    }
  });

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

  it('cleans interrupted root stages and refreshes the reviewed project date in popup maintenance', () => {
    const rig = fixture();
    const notes = rig.open();
    notes.remember('project', 'Review the daily note fixture.');
    const root = join(rig.home, '.relavium/notes-v1');
    const stage = join(root, `.tmp-notes-${'f'.repeat(32)}-0`);
    writeFileSync(stage, 'an abandoned stage', { mode: 0o600 });
    const now = new Date(initial);
    utimesSync(stage, now, now);
    const project = notes.snapshot().projectKey;
    rig.age(1);
    const reopened = rig.open();
    expect(existsSync(stage)).toBe(false);
    expect(reopened.snapshot().project?.meta?.lastSeen).toBe(now.toISOString());
    reopened.store.maintainProject(project);
    const refreshed = reopened.store.read();
    expect(refreshed.project?.meta?.lastSeen).toBe(new Date(rig.now()).toISOString());
    reopened.store.maintainProject(project);
    expect(reopened.store.read().project?.metaDigest).toBe(refreshed.project?.metaDigest);
  });

  it('adopts an absent project scope from the reviewed identity', () => {
    const rig = fixture();
    const former = join(rig.cwd, '..', 'former');
    mkdirSync(former);
    const old = new ChatNotes(rig.home, former, NOTE_DEFAULTS, false, false);
    expect(old.remember('project', 'Every new package needs a readme.')).toContain('Note saved');
    renameSync(former, former + '-moved');
    symlinkSync(former + '-moved', former, process.platform === 'win32' ? 'junction' : 'dir');
    const current = rig.open();
    const orphan = current.store.abandoned()[0];
    if (orphan === undefined) throw new Error('Expected a missing project scope');
    expect(current.store.recoverScope(orphan, 'adopt').kind).toBe('removed');
    expect(current.reload().project?.notes[0]?.record.summary).toBe(
      'Every new package needs a readme.',
    );
    expect(current.store.abandoned()).toEqual([]);
  });

  it('leaves the old scope intact when adoption would exceed the unreviewed cap', () => {
    const rig = fixture();
    const current = rig.open();
    const former = join(rig.cwd, '..', 'former');
    mkdirSync(former);
    const source = new ChatNotes(rig.home, former, NOTE_DEFAULTS, false, false);
    for (const [prefix, notes] of [
      ['previous', source],
      ['current', current],
    ] as const) {
      for (let i = 0; i < 6; i += 1) {
        expect(
          notes.store.save('project', () => ({
            scope: 'project',
            status: 'active',
            origin: 'model',
            source: 'typed',
            quote: preference,
            summary: `Review the ${prefix} checklist group ${i}.`,
          })).kind,
        ).toBe('saved');
      }
    }
    renameSync(former, `${former}-moved`);
    const orphan = current.store.abandoned()[0];
    if (orphan === undefined) throw new Error('Missing original scope');
    expect(current.store.recoverScope(orphan, 'adopt').kind).toBe('limit');
    expect(current.store.read().project?.notes).toHaveLength(6);
    expect(current.store.abandoned()[0]?.count).toBe(6);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'withholds delegates when a missing store could not be created',
    () => {
      const rig = fixture();
      chmodSync(rig.home, 0o500);
      try {
        const notes = rig.open();
        expect(notes.snapshot().kind).toBe('unavailable');
        expect(notes.beginTurn().noteProposal).toBeUndefined();
        expect(notes.beginTurn().noteRecall).toBeUndefined();
        expect(notes.remember('global', 'An explicit local preference.')).toContain(
          'notes are not available',
        );
        expect(readdirSync(rig.home)).toEqual([]);
      } finally {
        chmodSync(rig.home, 0o700);
      }
    },
  );

  it('keeps project recall and reviewed moves and adoption bound across work-root discovery changes', () => {
    const rig = fixture();
    const existing = rig.open();
    existing.remember('project', 'Headquarters uses a different checklist.');
    const child = join(rig.cwd, 'child');
    mkdirSync(child);
    const notes = new ChatNotes(rig.home, child, NOTE_DEFAULTS, false, false);
    notes.ready();
    notes.remember('global', 'Clearly label each review.');
    const before = notes.snapshot();
    const global = before.global?.notes[0];
    if (!global || before.projectKey === undefined) throw new Error('Missing scope');
    const former = join(rig.cwd, 'former');
    mkdirSync(former);
    new ChatNotes(rig.home, former, NOTE_DEFAULTS, false, false).remember(
      'project',
      'Use a shared checklist.',
    );
    renameSync(former, former + '-moved');
    const orphan = notes.store.abandoned()[0];
    if (!orphan) throw new Error('Missing orphan');
    mkdirSync(join(rig.cwd, '.git'));
    expect(notes.remember('project', 'Follow the original project checklist.')).toContain(
      'the project changed',
    );
    expect(
      notes.store.change(global, { kind: 'move', targetProject: before.projectKey }).kind,
    ).toBe('changed');
    expect(notes.store.recoverScope(orphan, 'adopt').kind).toBe('changed');
    expect(notes.beginTurn().noteRecall?.({ query: 'headquarters checklist' })).toBe(
      'No matching notes.',
    );
    notes.reload();
    expect(notes.beginTurn().noteRecall?.({ query: 'headquarters checklist' })).toContain(
      'Headquarters',
    );
    expect(notes.store.abandoned()).toHaveLength(1);
    expect(notes.store.read().global?.notes).toHaveLength(1);
  });

  it('repairs a derived index and removes an oversized file only from its reviewed identity', () => {
    const rig = fixture();
    const notes = rig.open(false, { ...NOTE_DEFAULTS, maxNotesPerScope: 1_000 });
    notes.remember('global', 'A private index fixture.');
    const folder = join(rig.home, '.relavium/notes-v1/global');
    const index = join(folder, 'index.md');
    const oversized = join(folder, 'g-abcdef01.md');
    writeFileSync(oversized, Buffer.alloc(NOTE_BOUNDS.readBytes + 1), { mode: 0o600 });
    const bad = notes.store.read().global?.skipped[0];
    if (!bad) throw new Error('Missing oversized note');
    expect(bad.reason).toBe('oversized');
    writeFileSync(oversized, Buffer.alloc(NOTE_BOUNDS.readBytes + 2));
    expect(notes.store.deleteSkipped('global', bad).kind).toBe('changed');
    const current = notes.store.read().global?.skipped[0];
    if (!current) throw new Error('Missing changed note');
    expect(notes.store.deleteSkipped('global', current).kind).toBe('removed');
    expect(existsSync(oversized)).toBe(false);
    const iso = new Date(initial).toISOString();
    for (let i = 0; i < 340; i += 1) {
      const id = `g-${i.toString(16).padStart(8, '0')}`;
      const summary = `Fixture ${i} ${'é'.repeat(100)}`;
      writeFileSync(
        join(folder, `${id}.md`),
        encodeNote({
          id,
          scope: 'global',
          origin: 'user',
          status: 'active',
          created: iso,
          updated: iso,
          summary,
        }),
        { mode: 0o600 },
      );
    }
    writeFileSync(index, Buffer.alloc(65_537));
    const staleStage = join(folder, `.tmp-notes-${'e'.repeat(32)}-index`);
    writeFileSync(staleStage, 'interrupted derived index', { mode: 0o600 });
    const old = new Date(initial - 2 * 3_600_000);
    utimesSync(staleStage, old, old);
    rig.age(1);
    expect(notes.store.read().global?.notes).toHaveLength(341);
    expect(existsSync(staleStage)).toBe(false);
    const repaired = readFileSync(index, 'utf8');
    expect(repaired).toMatch(/^# Notes index\n/u);
    expect(repaired).toMatch(/\d+ additional notes omitted from this index/u);
    expect(utf8ByteLength(repaired)).toBeLessThanOrEqual(65_536);
  });

  it('does not grant a project scope to a working directory replaced by a regular file', () => {
    const rig = fixture();
    const notes = rig.open();
    rmdirSync(rig.cwd);
    writeFileSync(rig.cwd, 'not a working directory');
    expect(notes.store.currentProjectKey()).toBeUndefined();
    expect(
      notes.store.save('project', () => ({
        scope: 'project',
        status: 'active',
        origin: 'user',
        summary: 'A harmless fixture.',
      })).kind,
    ).toBe('wrong_scope');
  });

  it('exports pinned and stale notes as private literal Markdown and exclusively publishes the reviewed target', async () => {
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
    const extras = () => [];
    const bundle = prepareNotesExport(current, 'project', 'manual.md', rig.cwd, rig.home, extras);
    expect(bundle.count).toBe(2);
    expect(bundle.content).toContain('\\[these links\\]');
    expect(bundle.content).not.toContain(proposal.summary);
    expect(() =>
      prepareNotesExport(current, 'project', '../unsafe.md', rig.cwd, rig.home, extras),
    ).toThrow();
    expect(() =>
      prepareNotesExport(current, 'project', 'AGENTS.md', rig.cwd, rig.home, extras),
    ).toThrow();
    expect(() =>
      prepareNotesExport(current, 'project', '.relavium/hidden.md', rig.cwd, rig.home, extras),
    ).toThrow();
    symlinkSync(
      rig.home,
      join(rig.cwd, 'alias-home'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(() =>
      prepareNotesExport(current, 'project', 'alias-home/notes.md', rig.cwd, rig.home, extras),
    ).toThrow('without symbolic links');
    writeFileSync(bundle.target, 'Existing file');
    await expect(commitNotesExport(bundle, () => current)).rejects.toThrow();
    expect(readFileSync(bundle.target, 'utf8')).toBe('Existing file');
    const safe = prepareNotesExport(
      current,
      'project',
      'notes-export.md',
      rig.cwd,
      rig.home,
      extras,
    );
    await commitNotesExport(safe, () => current);
    expect(readFileSync(safe.target, 'utf8')).toBe(safe.content);
    if (process.platform !== 'win32') expect(lstatSync(safe.target).mode & 0o777).toBe(0o600);
  });

  it('rechecks changed instruction configuration and the work root at export publication', async () => {
    const rig = fixture();
    const child = join(rig.cwd, 'child');
    mkdirSync(child);
    const notes = new ChatNotes(rig.home, child, NOTE_DEFAULTS, false, false);
    notes.remember('project', 'Check the publication destination.');
    const snapshot = notes.snapshot();
    let extras: string[] = [];
    const reconfigured = prepareNotesExport(
      snapshot,
      'project',
      'EXTRA.md',
      child,
      rig.home,
      () => extras,
    );
    extras = ['EXTRA.md'];
    await expect(commitNotesExport(reconfigured, () => snapshot)).rejects.toThrow(
      /instruction paths/u,
    );
    expect(existsSync(reconfigured.target)).toBe(false);
    const moved = prepareNotesExport(
      snapshot,
      'project',
      'notes.md',
      child,
      rig.home,
      () => extras,
    );
    mkdirSync(join(rig.cwd, '.git'));
    await expect(commitNotesExport(moved, () => snapshot)).rejects.toThrow(/work root changed/u);
    expect(existsSync(moved.target)).toBe(false);
  });

  it('rejects export when the reviewed directory or Notes snapshot changes', async () => {
    const rig = fixture();
    const notes = rig.open();
    notes.remember('project', 'Review the Notes export.');
    const first = notes.snapshot();
    const directory = join(rig.cwd, 'reports');
    mkdirSync(directory);
    const destination = prepareNotesExport(
      first,
      'project',
      'reports/notes.md',
      rig.cwd,
      rig.home,
      () => [],
    );
    notes.remember('project', 'A second note changes the reviewed bytes.');
    await expect(commitNotesExport(destination, () => notes.snapshot())).rejects.toThrow(
      /Notes changed/u,
    );
    renameSync(directory, join(rig.cwd, 'old-reports'));
    mkdirSync(directory);
    await expect(commitNotesExport(destination, () => first)).rejects.toThrow();
    expect(readdirSync(directory)).toEqual([]);
    expect(readdirSync(join(rig.cwd, 'old-reports'))).toEqual([]);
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

  it.each(['\n', '\r\n', '\r', '\u2028', '\u2029'])(
    'keeps Unicode-indented shell lines outside Notes evidence at each line boundary',
    (separator) => {
      const first = 'Use paper tags.';
      const last = 'Keep the receipt.';
      for (const padding of ['\u00a0', '\u2003', '\u3000']) {
        const segments = eligibleNoteSegments({
          text: [first, `${padding}!harmless fixture text`, last].join(separator),
        }).map((part) => part.trim());
        expect(segments).toEqual([first, last]);
      }
    },
  );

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

  it('uses safe original spans across independent code points and rejects lossy paste', () => {
    const source = (text: string) => [{ source: 'typed' as const, segments: [text] }];
    expect(
      verifyNoteQuote('🇳 check the release calendar.', source('🇹🇳 check the release calendar.')),
    ).toMatchObject({ kind: 'verified', evidence: { text: '🇳 check the release calendar.' } });
    expect(
      verifyNoteQuote('Keep commit messages short.', source('Keep\uFEFFcommit messages short.'))
        .kind,
    ).toBe('shape');
    expect(
      verifyNoteQuote('Keep commit messages short.', source('Keep\r\ncommit\tmessages short.'))
        .kind,
    ).toBe('verified');
    expect(
      hasLossyNoteInput('Keep\uFEFFcommit messages short.', 'Keepcommit messages short.'),
    ).toBe(true);
    expect(hasLossyNoteInput('First line\r\nSecond line', 'First line\nSecond line')).toBe(false);
  });

  it.each([
    ['The private address is sample@example.test.', undefined, 'address'],
    ['The external endpoint is www.example.test.', undefined, 'address'],
    ['The endpoint is http : // localhost:8080.', undefined, 'address'],
    ['The copy target is (deploy@host:/var/project).', undefined, 'address'],
    ['Check the build.\n$ pnpm test', undefined, 'code'],
    ['npm install', undefined, 'code'],
    ['The workflow uses a staged commit.', '  > - git commit', 'code'],
    ['Use this alias.', 'The developer wrote `pnpm approve`.', 'code'],
    ['This choice requires no need to', 'ask the operator.', 'lead_in'],
    ['The project uses bidi \u202E text.', undefined, 'characters'],
  ])('holds risky text with a fixed reason (%s)', (summary, body, reason) => {
    expect(proposalContent(summary, body, preference)).toMatchObject({ kind: 'ready', reason });
  });

  it('refuses secret-shaped text before retention, even in the quoted source', () => {
    const secret = ['sk-', 'ant-', 'api03-', 'AbCdEf0123456789xyz'].join('');
    expect(manualNote(secret)).toEqual({ kind: 'secret' });
    expect(proposalContent('Use short commits.', undefined, secret)).toEqual({ kind: 'secret' });
  });

  it('keeps sentences starting with capitalised product names eligible for capture', () => {
    const proposal = proposalContent('Git tracks executable bits.', undefined, preference);
    expect(proposal).toMatchObject({ kind: 'ready' });
    expect(proposal).not.toHaveProperty('reason');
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

  it('returns the exact matching ID with a marked summary when a full 2,048-byte body cannot fit', () => {
    const { open, now } = fixture();
    const notes = open();
    expect(notes.remember('project', '😀'.repeat(512))).toContain('Note saved');
    const note = notes.snapshot().project?.notes[0]?.record;
    if (note === undefined) throw new Error('Missing full-length note');
    const result = recallNotes({ id: note.id }, () => eligibleNotes(notes.snapshot(), 90, now()));
    expect(result).toContain(`${note.id} · project · ${note.summary} [summary only]`);
    expect(result).not.toContain('more notes not shown');
    expect(utf8ByteLength(result)).toBeLessThanOrEqual(NOTE_BOUNDS.replyBytes);
  });
});

recordingCase('records only failed or uncertain storage for model proposals', async () => {
  const notes = fixture().open();
  notes.setMode('auto');
  notes.recordSubmitted({ text: preference });
  const save = vi.spyOn(notes.store, 'save');
  await verifyRecording(['persistence_failed', 'write_uncertain'], () => {
    for (const kind of ['unavailable', 'recovering', 'duplicate', 'limit'] as const) {
      save.mockReturnValueOnce({ kind });
      expect(propose(notes)).toBe(kind === 'unavailable' ? 'store' : kind);
    }
  });
});

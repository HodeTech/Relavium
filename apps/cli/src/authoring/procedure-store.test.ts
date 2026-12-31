import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  linkSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { suppliedExamples, procedureDraft, detectAndParse } from '@relavium/authoring';
import { draftFromParsed, draftDestination, saveDraft } from './draft.js';
import {
  checkProcedureCatalog,
  openProcedure,
  planCaseSave,
  validProcedureId,
} from './procedure-store.js';

let root: string;
const slug = 'three-pairs';
const cases = suppliedExamples('compare', slug);
const source = procedureDraft(cases, slug);
const signal = new AbortController().signal;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relavium-procedure-'));
});
afterEach(() => rmSync(root, { force: true, recursive: true }));
function setup(save = true) {
  const cwd = join(root, 'project'),
    home = join(root, 'home');
  const directory = join(cwd, '.relavium', 'workflows');
  const file = join(directory, slug + '.relavium.yaml'),
    sibling = join(directory, slug + '.relavium.cases.json');
  mkdirSync(home);
  mkdirSync(cwd);
  if (save) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, source);
  }
  return { options: { cwd, home }, directory, file, sibling };
}

it.each([false, true])(
  'uses the reviewed project within a Git work root, initialized=%s',
  async (initialized) => {
    const repo = join(root, 'repo');
    const options = { cwd: join(repo, 'app'), home: join(root, 'home') };
    const directory = join(options.cwd, '.relavium', 'workflows');
    const file = join(directory, slug + '.relavium.yaml');
    const sibling = join(directory, slug + '.relavium.cases.json');
    mkdirSync(options.home);
    mkdirSync(options.cwd, { recursive: true });
    mkdirSync(join(repo, '.git'));
    const outer = join(repo, '.relavium', 'workflows');
    const createOuter = () => {
      mkdirSync(outer, { recursive: true });
      writeFileSync(join(outer, slug + '.relavium.yaml'), source);
    };
    if (initialized) {
      mkdirSync(directory, { recursive: true });
      createOuter();
      expect(checkProcedureCatalog(options, slug)()).toBe(true);
    }
    const draft = draftFromParsed(
      detectAndParse(source, 'review', 'review.relavium.yaml'),
      false,
      options,
    );
    const published = await saveDraft(draft, draftDestination(draft, options), options, signal);
    expect(openProcedure(options, slug, false).path).toBe(published.identity.artifact.path);
    if (!initialized) createOuter();
    const selected = openProcedure(options, slug, false);
    expect(selected.path).toBe(realpathSync.native(file));
    await planCaseSave(options, slug, source, cases).publish(signal);
    expect(readFileSync(sibling, 'utf8')).toBe(cases);
    expect(existsSync(join(outer, slug + '.relavium.cases.json'))).toBe(false);
    const nested = { ...options, cwd: join(options.cwd, 'nested') };
    mkdirSync(nested.cwd);
    const prior = openProcedure(nested, slug, true);
    expect(prior.current()).toBe(true);
    mkdirSync(join(nested.cwd, '.relavium'));
    expect(prior.current()).toBe(false);
    expect(() => openProcedure(nested, slug, true)).toThrow();
  },
);

it('publishes a reviewed procedure and a separately reviewed companion and reopens both without execution', async () => {
  const { options, file, sibling } = setup(false);
  const draft = draftFromParsed(
    detectAndParse(source, 'review', 'review.relavium.yaml'),
    false,
    options,
  );
  expect(draft.content).toBe(source);
  await saveDraft(draft, draftDestination(draft, options), options, signal);
  expect(readFileSync(file, 'utf8')).toBe(source);
  expect(openProcedure(options, slug, false).cases).toBeUndefined();
  const plan = planCaseSave(options, slug, source, cases);
  expect(existsSync(sibling)).toBe(false);
  const saved = await plan.publish(signal);
  expect(saved.cases).toBe(cases);
  expect(saved.current()).toBe(true);
  expect(readFileSync(sibling, 'utf8')).toBe(cases);
  await expect(plan.publish(signal)).rejects.toThrow();
  expect(() => planCaseSave(options, slug, source, cases)).toThrow();
  writeFileSync(sibling, cases + ' ');
  expect(saved.current()).toBe(false);
  expect(() => openProcedure(options, slug, true)).toThrow();
});
it.each(['interrupted', 'plan', 'new-file', 'changed', 'replacement', 'directory'] as const)(
  'preserves independent saves when %s intervenes',
  async (fault) => {
    const { options, file, directory, sibling } = setup();
    let canSave = true;
    const offer = planCaseSave({ ...options, canSave: () => canSave }, slug, source, cases);
    const abort = new AbortController();
    if (fault === 'interrupted') abort.abort();
    if (fault === 'plan') canSave = false;
    if (fault === 'new-file') writeFileSync(sibling, 'other');
    if (fault === 'changed') writeFileSync(file, source + '\n');
    if (fault === 'replacement') {
      renameSync(file, file + '.bak');
      writeFileSync(file, source);
    }
    if (fault === 'directory') {
      renameSync(directory, directory + '-old');
      mkdirSync(directory);
      writeFileSync(file, source);
    }
    await expect(offer.publish(abort.signal)).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toBe(fault === 'changed' ? source + '\n' : source);
    if (fault === 'new-file') expect(readFileSync(sibling, 'utf8')).toBe('other');
    else expect(existsSync(sibling)).toBe(false);
  },
);
it.each(['link', 'alias', 'invalid', 'long', 'versions', 'duplicate', 'missing'] as const)(
  'declines %s without losing the original',
  (fault) => {
    const { options, file, sibling, directory } = setup();
    const out = join(root, 'data');
    writeFileSync(out, cases);
    if (fault === 'link') symlinkSync(out, sibling);
    if (fault === 'alias') linkSync(out, sibling);
    if (fault === 'invalid') writeFileSync(sibling, Buffer.from([255]));
    if (fault === 'long') writeFileSync(sibling, 'x'.repeat(65537));
    if (fault === 'versions') writeFileSync(sibling, cases.replace('"version":1', '"version":2'));
    if (fault === 'duplicate') {
      writeFileSync(sibling, cases);
      writeFileSync(join(directory, 'other.relavium.yaml'), source);
    }
    expect(() => openProcedure(options, slug, true)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(source);
  },
);

it.each(['a--b', 'ab-'])('declines an unusable workflow id %s at entry', (id) => {
  expect(validProcedureId(id)).toBe(false);
});

it('requires a usable project catalog before offering an independent save', async () => {
  const { options, directory } = setup();
  const { checkProcedureCatalog } = await import('./procedure-store.js');
  const available = checkProcedureCatalog(options, 'other');
  expect(available()).toBe(true);
  writeFileSync(join(directory, 'invalid.relavium.yaml'), '!');
  expect(available()).toBe(false);
  expect(() => checkProcedureCatalog(options, 'other')).toThrow();
});

it('rehearses only the two reviewed artifacts in a fresh project and home', async () => {
  const { rehearseProcedure } = await import('./procedure-rehearsal.js');
  const { reviewProcedure } = await import('@relavium/authoring');
  const { readdirSync, copyFileSync } = await import('node:fs');
  const { options, file, sibling } = setup(false);
  const draft = draftFromParsed(
    detectAndParse(source, 'review', 'review.relavium.yaml'),
    false,
    options,
  );
  await saveDraft(draft, draftDestination(draft, options), options, signal);
  const prior = await planCaseSave(options, slug, source, cases).publish(signal);
  const fresh = { cwd: join(root, 'clean'), home: join(root, 'empty') };
  const dir = join(fresh.cwd, '.relavium', 'workflows');
  mkdirSync(dir, { recursive: true });
  mkdirSync(fresh.home);
  const first = join(dir, slug + '.relavium.yaml');
  const second = join(dir, slug + '.relavium.cases.json');
  copyFileSync(file, first);
  copyFileSync(sibling, second);
  const pair = openProcedure(fresh, slug, true);
  expect(pair.current()).toBe(true);
  if (!pair.cases) throw Error('Missing comparison');
  const original = await rehearseProcedure(pair.source, pair.cases, signal);
  expect(original.complete).toBe(true);
  expect(original.results).toHaveLength(14);
  expect(
    original.results.filter((r) => r.id.startsWith('omit-') && r.steps.length === 0),
  ).toHaveLength(6);
  const { definition } = reviewProcedure(pair.source, pair.cases);
  const graph = definition.workflow;
  const reordered = {
    ...graph,
    inputs: [...(graph.inputs ?? [])].reverse(),
    nodes: [...graph.nodes].reverse(),
    edges: [...graph.edges].reverse(),
  };
  const emit = (workflow: unknown) => JSON.stringify({ ...definition, workflow });
  const reverse = await rehearseProcedure(emit(reordered), pair.cases, signal);
  expect(reverse.complete).toBe(true);
  expect(reverse.candidate).not.toBe(original.candidate);
  for (const [index, result] of reverse.results.entries()) {
    expect(result.id).toBe(original.results[index]?.id);
    expect(result.outputs?.get('answer')).toEqual(original.results[index]?.outputs?.get('answer'));
  }
  const missing = emit({
    ...graph,
    agents: [
      {
        id: 'external',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        system_prompt: 'Live reviewer',
      },
    ],
    nodes: graph.nodes.map((node) =>
      node.id === 'bl'
        ? {
            id: 'bl',
            type: 'agent',
            agent_ref: 'external',
            prompt_template: 'Review {{inputs.bl}}',
          }
        : node,
    ),
  });
  await expect(rehearseProcedure(missing, pair.cases, signal)).rejects.toThrow(
    /Remove external context/u,
  );
  const lost = pair.source.replace('merge_strategy: concat', 'merge_strategy: first');
  expect(lost).not.toBe(pair.source);
  await expect(rehearseProcedure(lost, pair.cases, signal)).rejects.toThrow(/join/u);
  const changed = pair.cases.replace('"expected":[0,1,0]', '"expected":[0,0,0]');
  expect(changed).not.toBe(pair.cases);
  await expect(
    rehearseProcedure(pair.source, changed, signal, undefined, original),
  ).rejects.toThrow();
  expect(prior.current()).toBe(true);
  expect(pair.current()).toBe(true);
  expect(readFileSync(first, 'utf8')).toBe(source);
  expect(readFileSync(second, 'utf8')).toBe(cases);
  expect(readdirSync(fresh.home)).toEqual([]);
  expect(readdirSync(dir)).toHaveLength(2);
}, 15000);

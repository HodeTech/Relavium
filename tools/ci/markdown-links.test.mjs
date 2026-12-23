import assert from 'node:assert/strict';
import { resolveGit } from './tool-entry.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path/posix';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = new URL('../../', import.meta.url);

test('the offline Node setup walkthrough only authorizes its own embedded stylesheet', () => {
  const page = readFileSync(
    new URL('docs/roadmap/phases/mvp-12/node-test-setup.html', root),
    'utf8',
  ).replaceAll('\r\n', '\n');
  const styles = [...page.matchAll(/<style>(.*?)<\/style>/gsu)];
  assert.equal(styles.length, 1);
  const digest = createHash('sha256').update(styles[0][1]).digest('base64');
  const policy = `default-src 'none'; style-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'`;
  assert.ok(
    page
      .slice(0, styles[0].index)
      .includes(`http-equiv="Content-Security-Policy" content="${policy}"`),
  );
});

// Compare paths against the Git inventory, including case, even on a
// case-insensitive developer machine. Never open a link destination.
function missing(file, source, paths, sections = new Map()) {
  const failures = [];
  const definitions = new Set();
  const references = [];
  const labelKey = (label) => label.trim().replace(/\s+/gu, ' ').toLowerCase();
  let fence;
  for (const [index, line] of source.split('\n').entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const prose = line.replace(/(`+).+?\1/gu, '');
    const definition = /^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))/u.exec(prose);
    const destinations = [];
    if (definition) {
      definitions.add(labelKey(definition[1]));
      destinations.push(definition[2] ?? definition[3]);
    }
    for (const match of prose.matchAll(/\[([^\]\n]+)\]\[([^\]\n]*)\]/gu))
      references.push([labelKey(match[2] || match[1]), index + 1]);
    for (const match of prose.matchAll(
      /\]\(\s*(?:<([^>]+)>|([^\s()]+(?:\([^()]*\)[^\s()]*)*))(?:\s+["'][^"']*["'])?\s*\)/gu,
    ))
      destinations.push(match[1] ?? match[2]);
    for (const tag of prose.matchAll(/<(?:a|img|source|video|audio)\s[^>]*>/giu)) {
      for (const attr of tag[0].matchAll(
        /\s(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu,
      ))
        destinations.push(attr[1] ?? attr[2] ?? attr[3]);
    }
    for (const href of destinations) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/|\?)/iu.test(href)) continue;
      const path = decodeURIComponent(href.split(/[?#]/u, 1)[0]);
      const target = path ? normalize(join(dirname(file), path)).replace(/\/$/u, '') : file;
      const fragment = decodeURIComponent(href.split('#')[1] ?? '');
      const headings = sections.get(target);
      if ((path && !paths.has(target)) || (fragment && headings && !headings.has(fragment)))
        failures.push(file + ':' + (index + 1) + ' -> ' + href);
    }
  }
  for (const [name, line] of references)
    if (!definitions.has(name)) failures.push(file + ':' + line + ' -> [' + name + ']');
  return failures;
}

// Extract fragments only from tracked regular Markdown. Never follow arbitrary
// link destinations or turn a document path into a filesystem lookup.
function anchors(source) {
  const ids = new Set();
  let fence;
  for (const line of source.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    for (const match of line.matchAll(/<a\s+(?:id|name)=["']([^"']+)["']/giu)) ids.add(match[1]);
    const heading = /^ {0,3}#{1,6}\s+(.+)/u.exec(line)?.[1];
    if (!heading) continue;
    const base = heading
      .trim()
      .replace(/\s+#+$/u, '')
      .replace(/<[^>]*>/gu, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
      .replaceAll(' ', '-');
    let slug = base;
    for (let duplicate = 1; ids.has(slug); duplicate++) slug = base + '-' + duplicate;
    ids.add(slug);
  }
  return ids;
}

function inventory() {
  const files = execFileSync(resolveGit(), ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
  const paths = new Set(files);
  const pages = new Map();
  for (const file of files) {
    for (let parent = dirname(file); !paths.has(parent); parent = dirname(parent))
      paths.add(parent);
    if (!file.endsWith('.md') || file === 'docs/standards/adr-template.md') continue;
    const local = resolve(fileURLToPath(root), file);
    assert.ok(lstatSync(local).isFile(), 'Expected a regular Markdown file: ' + file);
    pages.set(file, readFileSync(local, 'utf8'));
  }
  return { paths, pages };
}

test('relative Markdown links resolve from their own directory, including images and fragments', () => {
  const { pages, paths } = inventory();
  const sections = new Map([...pages].map(([file, source]) => [file, anchors(source)]));
  assert.deepEqual(
    [...pages].flatMap(([file, source]) => missing(file, source, paths, sections)),
    [],
  );
});

function missingIndexEntries(pages) {
  const failures = new Set();
  for (const path of pages.keys()) {
    if (!/^docs\/(?:architecture|analysis|reference|roadmap\/phases)\//u.test(path)) continue;
    const folder = dirname(path);
    const name = join(folder, 'README.md');
    if (path === name) continue;
    const index = pages.get(name);
    if (index === undefined) failures.add(name);
    else if (!index.includes('(' + path.slice(folder.length + 1))) failures.add(path);
  }
  return [...failures];
}

test('new collections need an index before their entries can be checked', () => {
  const folder = 'docs/roadmap/phases/new-unit/';
  const pages = new Map([[folder + 'plan.md', '# Plan']]);
  assert.deepEqual(missingIndexEntries(pages), [folder + 'README.md']);
  pages.set(folder + 'README.md', '# Unit');
  assert.deepEqual(missingIndexEntries(pages), [folder + 'plan.md']);
  pages.set(folder + 'README.md', '[Plan](plan.md)');
  assert.deepEqual(missingIndexEntries(pages), []);
});

test('indexes link their documents and track decision dates and lifecycle states', () => {
  const { pages } = inventory();
  const failures = missingIndexEntries(pages);
  const decisions = pages
    .get('docs/decisions/README.md')
    .replaceAll(/<a id="adr-\d{4}"><\/a>/gu, '');
  const rows = [
    ...decisions.matchAll(/^\| (\d{4}) \| (.+) \| ([^|]+) \| (\d{4}-\d\d-\d\d) \|\s*$/gmu),
  ];
  const documents = [...pages.keys()].filter((file) => /^docs\/decisions\/\d{4}-/u.test(file));
  assert.equal(rows.length, documents.length);
  assert.equal(new Set(rows.map((row) => row[1])).size, documents.length);
  for (const path of documents) {
    const file = path.slice('docs/decisions/'.length);
    const [, , title, status, date] = rows.find((row) => row[1] === file.slice(0, 4)) ?? [];
    const source = pages.get(path);
    const state = /\*\*Status:?\*\*:?\s*([A-Za-z]+)/u.exec(source)?.[1];
    const issued = /\*\*Date:?\*\*:?\s*(\d{4}-\d\d-\d\d)/u.exec(source)?.[1];
    if (
      !title?.includes('(' + file + ')') ||
      !state ||
      !['Accepted', 'Proposed', 'Withdrawn', 'Deprecated', 'Superseded'].includes(state) ||
      !new RegExp('^' + state + '\\b', 'u').test(status) ||
      date !== issued
    )
      failures.push(path);
  }
  assert.deepEqual(failures, []);
});

test('resolve explicit aliases, repeated headings and local fragments without parsing fenced examples', () => {
  const source = ['# One `Two`', '# One Two', '<a id="old"></a>', '~~~', '# Missing', '~~~'].join(
    '\n',
  );
  const sections = new Map([['a.md', anchors(source)]]);
  assert.deepEqual(
    missing(
      'a.md',
      '[old](#old) [duplicate](#one-two-1) [bad](#missing)',
      new Set(['a.md']),
      sections,
    ),
    ['a.md:1 -> #missing'],
  );
});

test('catch moved paths and wrong case without treating examples as links', () => {
  const source = [
    '[valid](../space%20here.md#part) [anchor](#local) [web](https://example.org)',
    '`[sample](sample)` [broken](old.md#L3) ![image](../a.png)',
    '~~~md',
    '[example](gone)',
    '~~~',
    '[case](../A.md)',
  ];
  assert.deepEqual(missing('docs/page.md', source.join('\n'), new Set(['space here.md', 'a.md'])), [
    'docs/page.md:2 -> old.md#L3',
    'docs/page.md:2 -> ../a.png',
    'docs/page.md:6 -> ../A.md',
  ]);
});

test('track reference definitions, use sites and local HTML attributes', () => {
  const source = [
    '[manual][Page name] and [Other][] and [broken][Missing]',
    '[Page  name]: <guide.md#lost>',
    '[Other]: ../moved.md',
    '<a href="guide.md#ok"><img alt="sample" src="gone.png"></a>',
    '<source src=missing.mp4>',
  ];
  assert.deepEqual(
    missing(
      'docs/a.md',
      source.join('\n'),
      new Set(['docs/guide.md']),
      new Map([['docs/guide.md', new Set(['ok'])]]),
    ),
    [
      'docs/a.md:2 -> guide.md#lost',
      'docs/a.md:3 -> ../moved.md',
      'docs/a.md:4 -> gone.png',
      'docs/a.md:5 -> missing.mp4',
      'docs/a.md:1 -> [missing]',
    ],
  );
});

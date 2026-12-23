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
    for (const match of prose.matchAll(
      /\]\(\s*(?:<([^>]+)>|([^\s()]+(?:\([^()]*\)[^\s()]*)*))(?:\s+["'][^"']*["'])?\s*\)/gu,
    )) {
      const href = match[1] ?? match[2];
      if (/^(?:[a-z][a-z\d+.-]*:|\/|\?)/iu.test(href)) continue;
      const path = decodeURIComponent(href.split(/[?#]/u, 1)[0]);
      const target = path ? normalize(join(dirname(file), path)).replace(/\/$/u, '') : file;
      const fragment = decodeURIComponent(href.split('#')[1] ?? '');
      const headings = sections.get(target);
      if ((path && !paths.has(target)) || (fragment && headings && !headings.has(fragment)))
        failures.push(file + ':' + (index + 1) + ' -> ' + href);
    }
  }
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

test('indexes link their documents and track decision dates and lifecycle states', () => {
  const { pages } = inventory();
  const failures = [];
  for (const folder of [
    'architecture',
    'analysis',
    'reference/cli',
    'reference/contracts',
    'reference/shared-core',
    'roadmap/phases',
  ]) {
    const prefix = 'docs/' + folder + '/';
    const index = pages.get(prefix + 'README.md');
    for (const path of pages.keys()) {
      if (dirname(path) !== 'docs/' + folder || path.endsWith('/README.md')) continue;
      if (!index.includes('(' + path.slice(prefix.length))) failures.push(path);
    }
  }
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
      !status.startsWith(state) ||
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

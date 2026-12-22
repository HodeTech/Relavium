import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path/posix';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = new URL('../../', import.meta.url);

// Compare paths against the Git inventory, including case, even on a
// case-insensitive developer machine. Never open a link destination.
function missing(file, source, paths) {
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
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#|\?)/iu.test(href)) continue;
      const path = decodeURIComponent(href.split(/[?#]/u, 1)[0]);
      const target = normalize(join(dirname(file), path)).replace(/\/$/u, '');
      if (!paths.has(target)) failures.push(file + ':' + (index + 1) + ' -> ' + href);
    }
  }
  return failures;
}

test('relative Markdown links resolve from their own directory, including images', () => {
  const files = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
  const paths = new Set(files);
  for (const file of files)
    for (let parent = dirname(file); !paths.has(parent); parent = dirname(parent))
      paths.add(parent);
  const failures = files
    .filter((file) => file.endsWith('.md') && file !== 'docs/standards/adr-template.md')
    .flatMap((file) => {
      const local = resolve(fileURLToPath(root), file);
      assert.ok(lstatSync(local).isFile(), 'Expected a regular Markdown file: ' + file);
      return missing(file, readFileSync(local, 'utf8'), paths);
    });
  // The dated July 2026 note in ADR-0066 preserves two paths from the
  // old TUI. Keep only those historical links exempt, never a whole ADR.
  assert.deepEqual(
    failures.filter(
      (row) =>
        !/^docs\/decisions\/0066-normalized-reasoning-effort-control\.md:\d+ -> \.\.\/\.\.\/apps\/cli\/src\/render\/tui\/effort-(?:picker\.ts|tier-list\.tsx)$/u.test(
          row,
        ),
    ),
    [],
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

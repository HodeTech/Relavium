import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isMainModule, resolveGit } from './tool-entry.mjs';

const commit = /^[0-9a-f]{40}$/u;
const contentPaths = [
  // New executable installers, inventory and public trust pins need the full gate.
  /^site\/(?:404\.html|index\.html|README\.md|docs\/index\.html|(?:docs|styles)\.css|(?:docs|script|workflow)\.js)$/u,
  /^site\/assets\/[^/]+\.(?:jpg|png|svg|woff2|txt)$/u,
  /^docs\/.*\.md$/u,
  /^(?:apps|packages)\/[^/]+\/(?:README|CHANGELOG)\.md$/u,
  /^(?:README|CLAUDE|AGENTS|CONTRIBUTING|SECURITY|CHANGELOG)\.md$/u,
  /^assets\/readme\/[^/]+\.(?:jpg|png|webp)$/u,
];

// Never use a truncated API file list. With renames disabled both the old and
// new path are visible, including when a source file moves into the site.
function contentDiff(git, base, head) {
  const diff = git('diff', '--no-renames', '--name-only', '-z', base, head, '--');
  if (!diff.endsWith('\0')) return false;
  return diff
    .slice(0, -1)
    .split('\0')
    .every((file) => !/[\r\n]/u.test(file) && contentPaths.some((pattern) => pattern.test(file)));
}

export function changeScope({ event, ref, before, head, forced }, git) {
  if (
    event !== 'push' ||
    forced !== 'false' ||
    !commit.test(before) ||
    !commit.test(head) ||
    /^0+$/u.test(before) ||
    !['refs/heads/main', 'refs/heads/development'].includes(ref)
  )
    return 'full';
  try {
    if (git('rev-parse', 'HEAD').trim() !== head) return 'full';
    git('merge-base', '--is-ancestor', before, head);
    if (!contentDiff(git, before, head)) return 'full';
    if (ref === 'refs/heads/development') {
      // The push check also gates the entire development -> main PR.
      const base = git('merge-base', '--all', 'refs/remotes/origin/main', head).trim();
      if (!commit.test(base) || !contentDiff(git, base, head)) return 'full';
    }
    return 'content';
  } catch {
    console.warn('Comparison unavailable. Running the full workspace checks.');
    return 'full';
  }
}

if (isMainModule(import.meta.url)) {
  const {
    GITHUB_EVENT_NAME: event,
    GITHUB_REF: ref,
    BEFORE: before,
    GITHUB_SHA: head,
    FORCED: forced,
    GITHUB_OUTPUT,
  } = process.env;
  const git = resolveGit();
  const mode = changeScope({ event, ref, before, head, forced }, (...args) =>
    execFileSync(git, args, {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
  console.log('CI scope: ' + mode);
  appendFileSync(GITHUB_OUTPUT, 'mode=' + mode + '\n');
}

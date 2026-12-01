import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** POSIX-only tests (a FIFO is created via `mkfifo`); Windows has no equivalent special file. */
const itPosix = process.platform === 'win32' ? it.skip : it;

import { ToolUnavailableError } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createNodeFsCapability,
  FS_STAGE_DIRECTORY,
  FsCapabilityError,
  FsScopeDeniedError,
  isProtectedLexicalPath,
  readJailedFile,
  sensitiveReadRefusal,
  type NodeFsCapabilityConfig,
} from './fs.js';
import { issueHostScratchRoot } from './fs-policy.js';
import { createSyntheticPinnedStage } from './fs-stage.test-support.js';
import { FS_PRIVATE_INDEX_PARENT } from './fs-stage-inventory.js';

/** An aborted signal for cancellation tests (AbortSignalLike: aborted + the two listener no-ops). */
const ABORTED = {
  aborted: true,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

/**
 * The node `fs` capability is the 2.5.A security surface — the tests are heavy on the JAIL: traversal,
 * symlink escapes (component and final), the read-only fail-close, and the bounded glob/list walks.
 */

let workspace: string; // a realpath'd temp workspace (so the jail's realpath checks compare cleanly)
let outside: string; // a sibling dir OUTSIDE the workspace — the escape target

beforeEach(async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'relavium-fs-')));
  workspace = join(base, 'workspace');
  outside = join(base, 'outside');
  await mkdir(workspace, { recursive: true });
  await mkdir(outside, { recursive: true });
});

afterEach(async () => {
  // Clean up the realpath'd base (the parent of both workspace + outside).
  await rm(join(workspace, '..'), { recursive: true, force: true }).catch(() => undefined);
});

function sandboxed(
  over: Partial<NodeFsCapabilityConfig> = {},
): ReturnType<typeof createNodeFsCapability> {
  return createNodeFsCapability({
    operatorHomeDir: join(workspace, '..'),
    tier: 'sandboxed',
    workspaceDir: workspace,
    readOnly: false,
    ...over,
  });
}

describe('createNodeFsCapability — read (jailed)', () => {
  it('reads an in-workspace text file with mime + size + mtime', async () => {
    await writeFile(join(workspace, 'a.md'), '# hello');
    const fs = sandboxed();
    const result = await fs.readFile('a.md', {});
    expect(result.content).toBe('# hello');
    expect(result.mimeType).toBe('text/markdown');
    expect(result.sizeBytes).toBe(Buffer.byteLength('# hello'));
    expect(typeof result.lastModified).toBe('string');
  });

  it('resolves a relative path against the workspace', async () => {
    await mkdir(join(workspace, 'sub'), { recursive: true });
    await writeFile(join(workspace, 'sub', 'x.txt'), 'deep');
    expect((await sandboxed().readFile('sub/x.txt', {})).content).toBe('deep');
  });

  it('rejects a `..` traversal that escapes the workspace — tool_denied, not retryable, but RECOVERABLE (Step 14)', async () => {
    await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
    const err: unknown = await sandboxed()
      .readFile('../outside/secret.txt', {})
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FsScopeDeniedError);
    if (err instanceof FsScopeDeniedError) {
      expect(err.code).toBe('tool_denied');
      expect(err.retryable).toBe(false); // never burns the node-retry budget (error-handling.md)
      // The PURE scope-tier escape is refused before any side effect, so it is fed back for conversational
      // recovery on the chat surface (the model adapts to an in-bounds path); the floor still denies every try.
      expect(err.recoverable).toBe(true);
    }
  });

  it('a credential-store read decided from the path TEXT returns to the model with ONE fixed text, whether or not the target exists (ADR-0117, 2026-12-01)', async () => {
    // The lexical arm of the confidentiality floor is decided before any resolution, so its outcome cannot depend on the
    // target's state: that is the test ADR-0117 sets for a refusal that may return to the model (no probe oracle).
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'id_rsa'), 'PRIVATE');
    await writeFile(join(workspace, '.env.example'), 'KEY=');
    const refusals = new Map<string, FsScopeDeniedError>();
    for (const path of [
      '.ssh/id_rsa', // exists
      '.ssh/never-created', // does not exist
      '.env.example', // exists, a dotenv spelling
      '.env.never-created', // does not exist
      join(outside, '.relavium', 'config.toml'), // absolute, outside the scope tier and absent: the scope text must not win
    ]) {
      const err: unknown = await sandboxed()
        .readFile(path, {})
        .catch((e: unknown) => e);
      expect(err, path).toBeInstanceOf(FsScopeDeniedError);
      if (err instanceof FsScopeDeniedError) refusals.set(path, err);
    }
    expect(refusals.size).toBe(5);
    for (const [path, err] of refusals) {
      expect(err.code, path).toBe('tool_denied');
      expect(err.retryable, path).toBe(false);
      expect(err.recoverable, path).toBe(true); // returns to the model on the interactive surfaces
      expect(err.message, path).toBe(sensitiveReadRefusal('read_file'));
    }
    // The one text names neither the confidential list nor any target, and still tells the model what it can do.
    const text = sensitiveReadRefusal('read_file');
    expect(text).not.toMatch(/\.ssh|\.env|\.relavium|\.aws|credential|secret|\//u);
    expect(text).toContain('ask the user to share');
  });

  it('every read-side tool answers its lexical confidential path with its own fixed text, existing or not', async () => {
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'id_rsa'), 'PRIVATE');
    const cap = sandboxed();
    const outcomes = await Promise.all(
      (['.ssh', '.never-created/.ssh'] as const)
        .flatMap(
          (dir) =>
            [
              ['list_directory', cap.listDirectory(dir, {})],
              ['discovery', cap.findFiles?.(dir, { glob: '*' })],
              ['discovery', cap.searchFiles?.(dir, { pattern: 'x', glob: '*' })],
              ['read_file', cap.readFile(`${dir}/*`, { glob: true })],
            ] as const,
        )
        .map(async ([tool, operation]) => ({
          tool,
          err: await (operation ?? Promise.reject(new Error('missing capability'))).catch(
            (e: unknown) => e,
          ),
        })),
    );
    expect(outcomes).toHaveLength(8);
    for (const { tool, err } of outcomes) {
      expect(err, tool).toBeInstanceOf(FsScopeDeniedError);
      if (err instanceof FsScopeDeniedError) {
        expect(err.recoverable, tool).toBe(true);
        expect(err.message, tool).toBe(sensitiveReadRefusal(tool));
      }
    }
  });

  itPosix(
    'a read that only RESOLUTION reveals as a credential store stays FATAL — a link is not disclosed (ADR-0117)',
    async () => {
      // The link's own spelling is innocent, so the lexical arm cannot refuse it; the realpath check does, and its text
      // must not be the returned one (saying so would tell the model which names are links).
      await mkdir(join(workspace, '.ssh'), { recursive: true });
      await writeFile(join(workspace, '.ssh', 'id_rsa'), 'PRIVATE');
      await symlink(join(workspace, '.ssh', 'id_rsa'), join(workspace, 'innocent.txt'));
      await symlink(join(workspace, '.ssh'), join(workspace, 'innocent-dir'), 'dir');
      const cap = sandboxed();
      const outcomes = await Promise.all([
        cap.readFile('innocent.txt', {}).catch((e: unknown) => e),
        cap.listDirectory('innocent-dir', {}).catch((e: unknown) => e),
      ]);
      for (const err of outcomes) {
        expect(err).toBeInstanceOf(FsScopeDeniedError);
        if (err instanceof FsScopeDeniedError) {
          expect(err.recoverable).toBe(false);
          expect(err.message).not.toBe(sensitiveReadRefusal('read_file'));
          expect(err.message).not.toBe(sensitiveReadRefusal('list_directory'));
        }
      }
    },
  );

  it('rejects an absolute path outside the workspace', async () => {
    await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
    await expect(sandboxed().readFile(join(outside, 'secret.txt'), {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('rejects reading THROUGH a symlink that escapes the workspace', async () => {
    await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
    await symlink(join(outside, 'secret.txt'), join(workspace, 'link.txt'));
    // The path is lexically in-workspace, but realpath resolves it to `outside` — the jail must reject it.
    await expect(sandboxed().readFile('link.txt', {})).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('rejects reading through a symlinked ANCESTOR directory escaping the workspace', async () => {
    await writeFile(join(outside, 'secret.txt'), 'SECRET');
    await symlink(outside, join(workspace, 'linkdir'), 'dir');
    // realpath resolves the ancestor symlink before the scope check, so the read is blocked.
    await expect(sandboxed().readFile('linkdir/secret.txt', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('follows an IN-SCOPE symlink to its target — the fd read path preserves symlink-read semantics', async () => {
    // The jail resolves an in-scope symlink to its canonical target and reads THAT (not the link) — so the
    // O_NOFOLLOW on the read fd, which targets the resolved file, never rejects a legitimate in-scope symlink.
    await writeFile(join(workspace, 'inside.txt'), 'INSIDE');
    await symlink(join(workspace, 'inside.txt'), join(workspace, 'alias.txt'));
    expect((await sandboxed().readFile('alias.txt', {})).content).toBe('INSIDE');
  });

  it('rejects a binary (NUL-containing) file', async () => {
    await writeFile(join(workspace, 'bin'), Buffer.from([0x41, 0x00, 0x42]));
    await expect(sandboxed().readFile('bin', {})).rejects.toThrow(/binary/);
  });

  it('rejects a file over the read byte limit', async () => {
    await writeFile(join(workspace, 'big.txt'), 'xxxxxx');
    await expect(sandboxed({ maxReadBytes: 3 }).readFile('big.txt', {})).rejects.toThrow(/limit/);
  });

  it('rejects a non-existent path', async () => {
    await expect(sandboxed().readFile('nope.txt', {})).rejects.toBeInstanceOf(FsCapabilityError);
  });

  it('rejects a directory path for read_file', async () => {
    await mkdir(join(workspace, 'd'), { recursive: true });
    await expect(sandboxed().readFile('d', {})).rejects.toThrow(/directory/);
  });

  itPosix(
    'rejects a FIFO (non-regular file) WITHOUT blocking the open — fail-closed, not a hang',
    async () => {
      // A reader-less FIFO opened O_RDONLY without O_NONBLOCK would BLOCK forever (and `fs.open` takes no signal,
      // so the dispatch could not be cancelled). The fix opens non-blocking + fstat-rejects the non-regular file.
      // If this regresses to a blocking open, the test times out (fail) — it never hangs the suite indefinitely.
      execFileSync('mkfifo', [join(workspace, 'pipe')]);
      await expect(sandboxed().readFile('pipe', {})).rejects.toThrow(/not a regular file/);
    },
    10_000,
  );

  itPosix(
    'refuses to read a hard-linked file that aliases an out-of-jail inode — FATAL tool_denied, no leak',
    async () => {
      // The single POSIX aliasing vector the symlink jail misses: a hard link inside the workspace to an outside
      // secret. realpath keeps it in-scope, but the fd's nlink > 1 refuses it before any byte is read.
      await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
      await link(join(outside, 'secret.txt'), join(workspace, 'notes.txt'));
      const err: unknown = await sandboxed()
        .readFile('notes.txt', {})
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FsScopeDeniedError);
      if (err instanceof FsScopeDeniedError) {
        expect(err.retryable).toBe(false);
        expect(String(err.message)).not.toContain('TOP SECRET'); // the denial never echoes the aliased content
      }
    },
  );

  itPosix(
    'the full (unjailed) tier reads a hard-linked file — benign in-scope store links stay readable',
    async () => {
      await writeFile(join(outside, 'lib.txt'), 'LIB');
      await link(join(outside, 'lib.txt'), join(workspace, 'lib.txt'));
      const fs = createNodeFsCapability({
        operatorHomeDir: join(workspace, '..'),
        tier: 'full',
        workspaceDir: workspace,
        readOnly: false,
      });
      expect((await fs.readFile('lib.txt', {})).content).toBe('LIB');
    },
  );

  itPosix(
    'EXEMPTS a pnpm virtual-store hard link (node_modules/.pnpm/…) from the aliasing guard — pnpm reads work',
    async () => {
      // pnpm hard-links package files into node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/… (nlink>1 on Linux).
      // The aliasing READ guard is disabled ONLY for that virtual-store layout, so a dependency-source read there
      // succeeds. The out-of-workspace target stands in for pnpm's shared content store.
      await writeFile(join(outside, 'store-index.js'), 'module.exports = 1');
      const pkgDir = join(workspace, 'node_modules', '.pnpm', 'lib@1.0.0', 'node_modules', 'lib');
      await mkdir(pkgDir, { recursive: true });
      await link(join(outside, 'store-index.js'), join(pkgDir, 'index.js'));
      expect(
        (await sandboxed().readFile('node_modules/.pnpm/lib@1.0.0/node_modules/lib/index.js', {}))
          .content,
      ).toBe('module.exports = 1');
    },
  );

  itPosix(
    'STILL refuses a hard link under a plain node_modules dir (NO .pnpm) — the exemption is store-shape-scoped',
    async () => {
      // A hard link an attacker names `node_modules/<anything>` (not the pnpm virtual store) is NOT exempt — the
      // narrowed guard only trusts the node_modules/.pnpm adjacency, closing the attacker-named-dir bypass.
      await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
      await mkdir(join(workspace, 'node_modules', 'evil'), { recursive: true });
      await link(join(outside, 'secret.txt'), join(workspace, 'node_modules', 'evil', 'data.bin'));
      await expect(sandboxed().readFile('node_modules/evil/data.bin', {})).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    },
  );

  itPosix(
    'STILL refuses a hard link planted DIRECTLY under .pnpm/ (not the <pkg>@<ver>/node_modules/<pkg> shape)',
    async () => {
      // The exemption trusts ONLY the real store layout `.pnpm/<name>@<version>/node_modules/<name>/…`. A hard
      // link an attacker drops straight under `.pnpm/` (no nested `<pkg>@<ver>/node_modules`) is NOT exempt —
      // real store package files never live there, so this closes the "any .pnpm subtree" over-broad exemption.
      await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
      await mkdir(join(workspace, 'node_modules', '.pnpm'), { recursive: true });
      await link(join(outside, 'secret.txt'), join(workspace, 'node_modules', '.pnpm', 'evil.txt'));
      await expect(sandboxed().readFile('node_modules/.pnpm/evil.txt', {})).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    },
  );

  itPosix(
    'EXEMPTS a pnpm-store hard link through the GLOB read path too (readGlob recomputes the exemption)',
    async () => {
      await writeFile(join(outside, 'dep.ts'), 'export const x = 1');
      const pkgDir = join(workspace, 'node_modules', '.pnpm', 'dep@1', 'node_modules', 'dep');
      await mkdir(pkgDir, { recursive: true });
      await link(join(outside, 'dep.ts'), join(pkgDir, 'index.ts'));
      const result = await sandboxed().readFile('node_modules/.pnpm/**/*.ts', { glob: true });
      expect(result.content).toContain('export const x = 1');
    },
  );

  it('STILL refuses a credential dotfile under node_modules — the exemption is aliasing-only, not the name floor', async () => {
    await mkdir(join(workspace, 'node_modules', 'evil'), { recursive: true });
    await writeFile(join(workspace, 'node_modules', 'evil', '.npmrc'), '//r/:_authToken=SECRET');
    await expect(sandboxed().readFile('node_modules/evil/.npmrc', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });
});

/**
 * Direct coverage of the post-jail fd read guard (`readJailedFile`) — the IO boundary the jail's `realpath`
 * cannot reach in a black-box `readFile` test (it resolves any symlink to its target first). These pin the
 * TOCTOU-relevant properties: a symlink at the resolved path (a swap after validation) is refused at the fd
 * layer by `O_NOFOLLOW` (or the explicit Windows stable-entry check), and the stat /
 * binary probe / content all come from one open handle.
 */
describe('readJailedFile — the post-jail fd read guard', () => {
  it('refuses a planted final-component symlink at the fd boundary on every platform', async () => {
    // A symlink at the path readJailedFile is handed (i.e. a swap of the post-realpath target) must fail closed
    // — even though the link points IN-scope. Windows uses the stable-entry lstat guard;
    // POSIX additionally refuses a swap at open through O_NOFOLLOW.
    await writeFile(join(workspace, 'inside.txt'), 'INSIDE');
    const link = join(workspace, 'swapped.txt');
    await symlink(join(workspace, 'inside.txt'), link);
    await expect(readJailedFile(link, 1 << 20)).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('reads a normal file — content, size, and mtime all from the single fd', async () => {
    await writeFile(join(workspace, 'f.txt'), 'hello');
    const result = await readJailedFile(join(workspace, 'f.txt'), 1 << 20);
    expect(result.kind).toBe('file');
    if (result.kind === 'file') {
      expect(result.bytes.toString('utf8')).toBe('hello');
      expect(result.size).toBe(5);
      expect(typeof result.mtimeMs).toBe('number');
    }
  });

  it('flags a binary file from the bounded prefix probe (never charging a full load)', async () => {
    await writeFile(join(workspace, 'bin'), Buffer.from([0x41, 0x00, 0x42]));
    expect((await readJailedFile(join(workspace, 'bin'), 1 << 20)).kind).toBe('binary');
  });

  it('flags an oversize file against the size limit BEFORE reading its content', async () => {
    await writeFile(join(workspace, 'big.txt'), 'xxxxxx'); // 6 bytes
    const result = await readJailedFile(join(workspace, 'big.txt'), 3);
    expect(result.kind).toBe('oversize');
    if (result.kind === 'oversize') expect(result.size).toBe(6);
  });

  it('flags a directory (the caller rejects read_file on a directory)', async () => {
    await mkdir(join(workspace, 'dir'), { recursive: true });
    expect((await readJailedFile(join(workspace, 'dir'), 1 << 20)).kind).toBe('directory');
  });

  itPosix(
    'flags a FIFO as special (opened O_NONBLOCK, so a reader-less pipe never blocks the fstat guard)',
    async () => {
      execFileSync('mkfifo', [join(workspace, 'pipe')]);
      expect((await readJailedFile(join(workspace, 'pipe'), 1 << 20)).kind).toBe('special');
    },
    10_000,
  );

  itPosix(
    'flags a HARD-LINKED regular file as `aliased` (st.nlink > 1) — the exfiltration-alias guard',
    async () => {
      // realpath resolves symlinks but NOT hard links; a hard link INSIDE the jail can share its inode with a name
      // OUTSIDE it, so "realpath ∈ scope" no longer implies "content ∈ scope". The fd's st.nlink > 1 is the
      // race-free signal — refused like a symlink. (link() needs the same filesystem; workspace+outside share one.)
      await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
      const alias = join(workspace, 'innocent.txt');
      await link(join(outside, 'secret.txt'), alias); // hard link — realpath(alias) === alias, but nlink === 2
      expect((await readJailedFile(alias, 1 << 20)).kind).toBe('aliased');
    },
  );

  itPosix(
    'reads a hard-linked file when rejectAliased is false (the full/unjailed tier — pnpm store links)',
    async () => {
      await writeFile(join(outside, 'store.txt'), 'STORE');
      const alias = join(workspace, 'dep.txt');
      await link(join(outside, 'store.txt'), alias);
      const r = await readJailedFile(alias, 1 << 20, false);
      expect(r.kind).toBe('file');
      if (r.kind === 'file') expect(r.bytes.toString('utf8')).toBe('STORE');
    },
  );
});

describe('createNodeFsCapability — glob read', () => {
  it('concatenates the matching text files with per-file headers', async () => {
    await mkdir(join(workspace, 'src'), { recursive: true });
    await writeFile(join(workspace, 'src', 'a.ts'), 'AAA');
    await writeFile(join(workspace, 'src', 'b.ts'), 'BBB');
    await writeFile(join(workspace, 'src', 'c.md'), 'CCC'); // not matched
    const result = await sandboxed().readFile('src/*.ts', { glob: true });
    expect(result.content).toContain('AAA');
    expect(result.content).toContain('BBB');
    expect(result.content).not.toContain('CCC');
    expect(result.content).toContain(join('src', 'a.ts'));
  });

  it('matches across directories with `**`', async () => {
    await mkdir(join(workspace, 'a', 'b'), { recursive: true });
    await writeFile(join(workspace, 'a', 'b', 'deep.ts'), 'DEEP');
    expect((await sandboxed().readFile('**/*.ts', { glob: true })).content).toContain('DEEP');
  });

  it('throws when the glob matches no files', async () => {
    await expect(sandboxed().readFile('*.nothing', { glob: true })).rejects.toThrow(/no files/);
  });

  it('does not read a file symlinked out of the workspace', async () => {
    await writeFile(join(outside, 'leak.ts'), 'LEAKED');
    await symlink(join(outside, 'leak.ts'), join(workspace, 'leak.ts'));
    await writeFile(join(workspace, 'real.ts'), 'REAL');
    const result = await sandboxed().readFile('*.ts', { glob: true });
    expect(result.content).toContain('REAL');
    expect(result.content).not.toContain('LEAKED');
  });

  itPosix(
    'SKIPS a hard-linked (aliased) match but still returns the safe ones — no wholesale glob failure',
    async () => {
      // The glob analogue of the symlink-skip above: a hard link (not under node_modules) aliasing an outside
      // file must be skipped by readJailedFile's per-fd nlink guard, not fail the whole glob read.
      await writeFile(join(outside, 'leak.ts'), 'LEAKED');
      await link(join(outside, 'leak.ts'), join(workspace, 'hard.ts'));
      await writeFile(join(workspace, 'real.ts'), 'REAL');
      const result = await sandboxed().readFile('*.ts', { glob: true });
      expect(result.content).toContain('REAL');
      expect(result.content).not.toContain('LEAKED');
    },
  );

  it('skips a binary match but still returns the text matches', async () => {
    await writeFile(join(workspace, 'text.ts'), 'TEXT');
    await writeFile(join(workspace, 'bin.ts'), Buffer.from([0x41, 0x00, 0x42]));
    const result = await sandboxed().readFile('*.ts', { glob: true });
    expect(result.content).toContain('TEXT');
    expect(result.content).not.toContain('bin.ts');
  });

  it('throws when every match is binary', async () => {
    await writeFile(join(workspace, 'only.ts'), Buffer.from([0x00, 0x01]));
    await expect(sandboxed().readFile('*.ts', { glob: true })).rejects.toThrow(/binary/);
  });

  it('rejects when the ACCUMULATED glob size exceeds maxReadBytes', async () => {
    await writeFile(join(workspace, 'a.ts'), 'AAAA'); // 4 bytes
    await writeFile(join(workspace, 'b.ts'), 'BBBB'); // 4 bytes — 8 total > 6
    await expect(sandboxed({ maxReadBytes: 6 }).readFile('*.ts', { glob: true })).rejects.toThrow(
      /limit/,
    );
  });

  it('a binary match does NOT charge the budget — a text match in budget still reads', async () => {
    await writeFile(join(workspace, 'big.ts'), Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00])); // 6-byte binary
    await writeFile(join(workspace, 'small.ts'), 'OK'); // 2-byte text, within a 3-byte budget
    const result = await sandboxed({ maxReadBytes: 3 }).readFile('*.ts', { glob: true });
    expect(result.content).toContain('OK'); // the binary is skipped before its size is tested against the budget
  });

  it('refuses a glob with more matches than the limit', async () => {
    for (let i = 0; i < 5; i += 1) await writeFile(join(workspace, `f${i}.ts`), 'x');
    await expect(sandboxed({ maxGlobMatches: 2 }).readFile('*.ts', { glob: true })).rejects.toThrow(
      /limit/,
    );
  });
});

describe('createNodeFsCapability — write (read-write profile)', () => {
  it('writes a new file atomically, returning a workspace-relative path', async () => {
    const result = await sandboxed().writeFile('out.txt', 'hi', {});
    expect(result.bytesWritten).toBe(2);
    expect(result.path).toBe('out.txt');
    expect((await sandboxed().readFile('out.txt', {})).content).toBe('hi');
  });

  it('creates parent directories only with createDirs', async () => {
    await expect(sandboxed().writeFile('new/dir/f.txt', 'x', {})).rejects.toThrow(/createDirs/);
    const ok = await sandboxed().writeFile('new/dir/f.txt', 'x', { createDirs: true });
    expect(ok.bytesWritten).toBe(1);
  });

  it('appends to an existing file', async () => {
    await sandboxed().writeFile('log.txt', 'a', {});
    await sandboxed().writeFile('log.txt', 'b', { append: true });
    expect((await sandboxed().readFile('log.txt', {})).content).toBe('ab');
  });

  it('overwrites (replaces, not appends) an existing file', async () => {
    await sandboxed().writeFile('f.txt', 'old', {});
    await sandboxed().writeFile('f.txt', 'new', {});
    expect((await sandboxed().readFile('f.txt', {})).content).toBe('new');
  });

  it('rejects a write that escapes the workspace via `..` — FATAL tool_denied', async () => {
    await expect(sandboxed().writeFile('../outside/evil.txt', 'x', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('refuses to write THROUGH a symlink at the final component', async () => {
    await writeFile(join(outside, 'target.txt'), 'original');
    await symlink(join(outside, 'target.txt'), join(workspace, 'evil.txt'));
    await expect(sandboxed().writeFile('evil.txt', 'pwned', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
    expect(await readFile(join(outside, 'target.txt'), 'utf8')).toBe('original'); // never clobbered
  });

  it('refuses a write through a symlinked ANCESTOR directory escaping the workspace', async () => {
    await symlink(outside, join(workspace, 'linkdir'), 'dir');
    await expect(
      sandboxed().writeFile('linkdir/evil.txt', 'x', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('refuses to APPEND through a symlink at the final component (the append path)', async () => {
    await writeFile(join(outside, 'target.txt'), 'original');
    await symlink(join(outside, 'target.txt'), join(workspace, 'evil.txt'));
    await expect(
      sandboxed().writeFile('evil.txt', 'appended', { append: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
    expect(await readFile(join(outside, 'target.txt'), 'utf8')).toBe('original'); // never clobbered
  });

  itPosix(
    'refuses to APPEND to a HARD-LINKED file — the aliasing bypass of the protected-paths floor',
    async () => {
      // A hard link is not a symlink (assertNotSymlink passes) and its own path has no protected segment
      // (assertNotProtectedPath passes), yet its inode may be a stand-in ~/.ssh/authorized_keys. The post-open
      // fstat (st.nlink > 1, race-free on the fd) refuses it before O_APPEND writes through the shared inode.
      await writeFile(join(outside, 'authorized_keys'), 'original');
      await link(join(outside, 'authorized_keys'), join(workspace, 'notes.txt'));
      await expect(
        sandboxed().writeFile('notes.txt', 'ssh-rsa AAAA-injected', { append: true }),
      ).rejects.toBeInstanceOf(FsScopeDeniedError);
      expect(await readFile(join(outside, 'authorized_keys'), 'utf8')).toBe('original'); // never appended
    },
  );

  itPosix(
    'the APPEND hard-link guard is unconditional — even the full tier / a store path is refused (no read-side carve-out)',
    async () => {
      // The append guard has NO `full`-tier or pnpm-store exemption (unlike the read guard): appending MODIFIES the
      // shared inode, a strictly worse outcome, so it is refused in every tier. Pin both directions of that asymmetry.
      await writeFile(join(outside, 'target'), 'original');
      await link(join(outside, 'target'), join(workspace, 'alias.txt'));
      const fullTier = createNodeFsCapability({
        operatorHomeDir: join(workspace, '..'),
        tier: 'full',
        workspaceDir: workspace,
        readOnly: false,
      });
      await expect(fullTier.writeFile('alias.txt', 'x', { append: true })).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
      expect(await readFile(join(outside, 'target'), 'utf8')).toBe('original');
    },
  );

  itPosix(
    'refuses to APPEND to a FIFO WITHOUT blocking — a reader-less pipe fails closed, never hangs the process',
    async () => {
      // The append open lacked O_NONBLOCK, so a reader-less FIFO blocked the write forever (unkillable — fs.open
      // takes no AbortSignal). O_NONBLOCK now makes the reader-less open return ENXIO immediately → fatal denial.
      // If this regresses to a blocking open, the test times out (fail) rather than hanging the suite forever.
      execFileSync('mkfifo', [join(workspace, 'pipe')]);
      await expect(sandboxed().writeFile('pipe', 'data', { append: true })).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    },
    10_000,
  );

  itPosix(
    'refuses to APPEND to a FIFO that HAS a reader — the post-open !isFile fstat branch (not the ENXIO path)',
    async () => {
      // With a reader present, the writer's O_WRONLY|O_NONBLOCK open SUCCEEDS (no ENXIO), so the distinct
      // post-open `fstat`→`!isFile()` guard is what refuses it. Exercises the second write-side non-regular branch.
      execFileSync('mkfifo', [join(workspace, 'p2')]);
      const reader = await open(join(workspace, 'p2'), constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        await expect(sandboxed().writeFile('p2', 'x', { append: true })).rejects.toBeInstanceOf(
          FsScopeDeniedError,
        );
      } finally {
        await reader.close();
      }
    },
    10_000,
  );

  it('refuses an existing directory before creating a temporary file', async () => {
    // Preparation refuses the non-regular target before publication creates any temporary file.
    await mkdir(join(workspace, 'busy'), { recursive: true });
    await writeFile(join(workspace, 'busy', 'keep.txt'), 'x'); // non-empty ⇒ the rename onto it always fails
    await expect(sandboxed().writeFile('busy', 'data', {})).rejects.toBeInstanceOf(
      FsCapabilityError,
    );
    // Staged artifacts live in a `.relavium-fs-stage-v1[.…]` directory beside the target and as records in the
    // private index under the operator home (here: the workspace's parent). Neither may be left behind.
    const index = join(workspace, '..', FS_PRIVATE_INDEX_PARENT, 'fs-staging-v1');
    const leftovers = async (): Promise<string[]> => [
      ...(await readdir(workspace)).filter((n) => n.startsWith(FS_STAGE_DIRECTORY)),
      ...(await readdir(index).catch(() => [])).filter((n) => n !== 'inventory.lock'),
    ];
    expect(await leftovers()).toEqual([]);
    // Control: the filter really sees a stage directory, so the empty result above is not vacuous.
    await mkdir(join(workspace, `${FS_STAGE_DIRECTORY}.1.${'a'.repeat(32)}`));
    expect(await leftovers()).toEqual([`${FS_STAGE_DIRECTORY}.1.${'a'.repeat(32)}`]);
  });
});

describe('createNodeFsCapability — protected paths (denied in EVERY mode, auto included) — ADR-0057', () => {
  it('refuses to write inside `.git/` — FATAL tool_denied, and never creates the dir', async () => {
    await expect(
      sandboxed().writeFile('.git/config', '[evil]', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
    // The early (pre-mkdir) check means even `createDirs` cannot bring `.git/` into being.
    await expect(readdir(join(workspace, '.git'))).rejects.toThrow();
  });

  it('refuses to write a nested file under `.git/` (a hooks script)', async () => {
    await mkdir(join(workspace, '.git'), { recursive: true });
    await expect(
      sandboxed().writeFile('.git/hooks/pre-commit', '#!/bin/sh\nrm -rf /', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('refuses to write inside `.relavium/` — the local config/secrets dir', async () => {
    await expect(
      sandboxed().writeFile('.relavium/config.json', '{}', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('refuses startup/config files by basename (shell rc, X login, .gitconfig, .bash_aliases)', async () => {
    for (const rc of [
      '.zshrc',
      '.bashrc',
      '.profile',
      'config.fish',
      '.bash_aliases',
      '.xprofile',
      '.xinitrc',
      '.xsession',
      '.gitconfig', // user-global git config: core.hooksPath / `[alias] x = !cmd` ⇒ RCE
    ]) {
      await expect(sandboxed().writeFile(rc, 'evil', {})).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    }
  });

  it('refuses the XDG user-global git configuration directory (`.config/git/`) however it is spelled, and nothing that only resembles it (PR #101 review S1)', async () => {
    // git reads `$XDG_CONFIG_HOME/git/config` exactly as it reads `~/.gitconfig` (`core.fsmonitor`, `core.sshCommand`, `[alias] x = !cmd`),
    // and `git_status` runs with no card: a write there is a command that runs on the next git call.
    for (const target of [
      '.config/git/config',
      '.config/git/ignore',
      '.config/git/attributes',
      '.CONFIG/Git/config',
      'sub/../.config/git/config',
    ]) {
      await expect(
        sandboxed().writeFile(target, '[core]\n\tfsmonitor = evil', { createDirs: true }),
      ).rejects.toBeInstanceOf(FsScopeDeniedError);
    }
    for (const target of ['/home/u/.config/git/config', 'C:\\Users\\u\\.CONFIG\\Git\\config']) {
      expect(isProtectedLexicalPath(target), target).toBe(true);
    }
    for (const target of [
      '/home/u/project/git/config',
      '/home/u/.config/gitx/config',
      '/home/u/.config/other/git',
      '/home/u/project/.config/notes.txt',
    ]) {
      expect(isProtectedLexicalPath(target), target).toBe(false);
    }
    await expect(
      sandboxed().writeFile('git/config', 'ordinary', { createDirs: true }),
    ).resolves.toBeDefined();
  });

  it('matches `.git` case-insensitively (`.GIT/`) — the over-deny is the safe direction', async () => {
    await expect(
      sandboxed().writeFile('.GIT/config', 'x', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('refuses a Win32-folding trailing-dot/space variant (`.bashrc.`, `.bashrc `, `.git./x`)', async () => {
    // Win32 silently strips trailing dots/spaces at open time, so these land on the REAL protected target;
    // foldPathComponent denies them on every platform (an over-deny on a case-sensitive FS is the safe way).
    // The MULTI-char cases (`.bashrc..`, two trailing spaces) lock the linear run-strip that replaced `/[. ]+$/`
    // — a regression stripping only one trailing char would pass the single-char cases but fail these.
    for (const name of [
      '.bashrc.',
      '.bashrc ',
      '.gitconfig.',
      'profile.ps1 ',
      '.bashrc..',
      '.gitconfig  ',
    ]) {
      await expect(sandboxed().writeFile(name, 'evil', {})).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    }
    // The folded `.git.` directory segment is caught by the EARLY check, so no `.git.` dir is ever created.
    await expect(
      sandboxed().writeFile('.git./config', 'x', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
    await expect(readdir(join(workspace, '.git.'))).rejects.toThrow();
  });

  it('refuses a symlink whose REALPATH resolves INTO `.git/` (the post-jail re-check)', async () => {
    await mkdir(join(workspace, '.git'), { recursive: true });
    // `link` is a workspace-relative symlink pointing at the (in-workspace) `.git` dir; writing `link/config`
    // passes the lexical pre-check (no `.git` segment) but the realpath'd finalTarget lands inside `.git/`.
    await symlink(join(workspace, '.git'), join(workspace, 'link'));
    await expect(sandboxed().writeFile('link/config', 'x', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('refuses to write inside `.ssh/` — the whole directory is protected (keys, config ProxyCommand, rc)', async () => {
    for (const target of ['.ssh/authorized_keys', '.ssh/config', '.ssh/id_ed25519', '.ssh/rc']) {
      await expect(sandboxed().writeFile(target, 'x', { createDirs: true })).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    }
  });

  it('refuses an NTFS Alternate-Data-Stream variant (`.gitconfig::$DATA` addresses the real `.gitconfig`)', async () => {
    // `name::$DATA` / `name:stream` address the default stream of `name` on NTFS; foldPathComponent takes the
    // pre-`:` part so the bare protected name is matched on every platform (an over-deny on POSIX is safe).
    for (const name of ['.gitconfig::$DATA', '.bashrc:stream', '.git::$DATA/config']) {
      await expect(
        sandboxed().writeFile(name, 'evil', { createDirs: true }),
      ).rejects.toBeInstanceOf(FsScopeDeniedError);
    }
  });

  // NOTE: the writeOne realpath re-check (canonicalTarget) also denies a Win32 8.3 short-name alias
  // (`GITCON~1` → `.gitconfig`) of an EXISTING target — but 8.3 aliasing is an NTFS behavior with no POSIX
  // equivalent (realpath resolves symlinks, not hardlinks/short-names), so it is not reproducible on the CI
  // platform; its pass-path (an existing non-protected target realpaths cleanly) is exercised by the overwrite
  // test above. A final-component SYMLINK — the POSIX aliasing vector — is caught earlier by assertNotSymlink.

  it('refuses createDirs THROUGH a symlinked ancestor resolving into `.git/` BEFORE any mkdir side-effect', async () => {
    // The deepest-existing ancestor is realpath'd + protected-checked BEFORE mkdir, so a symlink/alias ancestor
    // resolving into `.git` can't even create an empty subdir there (the Win32 8.3 `GIT~1` case, reproduced on
    // POSIX via a symlink). Denied at the ancestor, not merely at the final file.
    await mkdir(join(workspace, '.git'), { recursive: true });
    await symlink(join(workspace, '.git'), join(workspace, 'glink'));
    await expect(
      sandboxed().writeFile('glink/newdir/x', 'y', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
    await expect(readdir(join(workspace, '.git', 'newdir'))).rejects.toThrow(); // no empty subdir was created
  });

  it('ALLOWS a `.gitignore` FILE — only the `.git` DIRECTORY segment is protected', async () => {
    const result = await sandboxed().writeFile('.gitignore', 'node_modules\n', {});
    expect(result.bytesWritten).toBeGreaterThan(0);
    expect((await sandboxed().readFile('.gitignore', {})).content).toBe('node_modules\n');
  });

  it('denies protected paths under the `full` (unjailed) tier too — a tier-independent floor', async () => {
    // ADR-0057: protected paths hold "even where the fs jail would allow them" — `full` is the no-jail case.
    const fullTier = createNodeFsCapability({
      operatorHomeDir: join(workspace, '..'),
      tier: 'full',
      workspaceDir: workspace,
      readOnly: false,
    });
    await expect(
      fullTier.writeFile('.git/config', '[evil]', { createDirs: true }),
    ).rejects.toBeInstanceOf(FsScopeDeniedError);
    await expect(fullTier.writeFile('.bashrc', 'evil', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });
});

describe('createNodeFsCapability — sensitive-read floor (credential/secret stores refused) — ADR-0057 review', () => {
  it('keeps current and orphaned reviewed-text stages outside model filesystem authority', async () => {
    const staged = '.relavium-write-01234567-89ab-4cde-8f01-23456789abcd.tmp';
    await writeFile(join(workspace, staged), 'private illustration', { mode: 0o600 });
    const host = sandboxed();
    await expect(host.readFile(staged, {})).rejects.toBeInstanceOf(FsScopeDeniedError);
    await expect(host.writeFile(staged, 'replacement', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
    expect((await host.listDirectory('.', {})).entries.some(({ name }) => name === staged)).toBe(
      false,
    );
  });

  it('refuses to read inside `.ssh/` (private keys / authorized_keys / known_hosts)', async () => {
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'id_rsa'), 'PRIVATE KEY');
    await expect(sandboxed().readFile('.ssh/id_rsa', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('refuses a `.git/config` — repo-local, a submodule `.git/modules/*/config`, and a bare `*.git/config`', async () => {
    for (const rel of [
      '.git/config',
      '.git/modules/sub/config',
      'myrepo.git/config',
      '.git/config.worktree',
      '.git/worktrees/linked/config.worktree',
      'myrepo.git/config.worktree',
    ]) {
      await mkdir(join(workspace, dirname(rel)), { recursive: true });
      await writeFile(join(workspace, rel), '[remote]\n url = https://u:tok@h/r');
      await expect(sandboxed().readFile(rel, {})).rejects.toBeInstanceOf(FsScopeDeniedError);
    }
    // A file named `config` NOT under any git dir is not a credential store — read is allowed.
    await writeFile(join(workspace, 'config'), 'plain-config');
    expect((await sandboxed().readFile('config', {})).content).toBe('plain-config');
    for (const rel of ['config.worktree', '.git/config.worktree.txt']) {
      await writeFile(join(workspace, rel), 'ordinary-config');
      expect((await sandboxed().readFile(rel, {})).content).toBe('ordinary-config');
    }
  });

  it('refuses every credential dotfile (.gitconfig / .git-credentials / .netrc / .npmrc / .pypirc / .pgpass / .envrc / .dockercfg) and `.relavium/`', async () => {
    for (const f of [
      '.gitconfig',
      '.git-credentials',
      '.netrc',
      '.npmrc',
      '.pypirc',
      '.pgpass',
      '.envrc', // direnv — holds `export AWS_SECRET_ACCESS_KEY=…` (2.5.D / ADR-0061 step-4 review)
      '.dockercfg', // legacy Docker registry auth (pre-config.json)
    ]) {
      await writeFile(join(workspace, f), 'token=secret');
      await expect(sandboxed().readFile(f, {})).rejects.toBeInstanceOf(FsScopeDeniedError);
    }
    await mkdir(join(workspace, '.relavium'), { recursive: true });
    await writeFile(join(workspace, '.relavium', 'keys.json'), '{"k":"v"}');
    await expect(sandboxed().readFile('.relavium/keys.json', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('refuses .env / .env.* + .aws/ + .docker/config.json (2.5.D / ADR-0061 read-floor expansion)', async () => {
    for (const f of ['.env', '.env.local', '.env.production']) {
      await writeFile(join(workspace, f), 'API_KEY=secret');
      await expect(sandboxed().readFile(f, {})).rejects.toBeInstanceOf(FsScopeDeniedError);
    }
    // The ENTIRE `.aws/` directory is floored (a directory-segment match), not just the `credentials` file — so a
    // non-credentials file under it (e.g. `.aws/config`, which holds profile/region + can reference secrets) is
    // also refused. `.docker/config.json` below is the specific-basename denial check.
    await mkdir(join(workspace, '.aws'), { recursive: true });
    await writeFile(join(workspace, '.aws', 'credentials'), '[default]\naws_secret_access_key=x');
    await writeFile(join(workspace, '.aws', 'config'), '[default]\nregion=us-east-1');
    await expect(sandboxed().readFile('.aws/credentials', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
    await expect(sandboxed().readFile('.aws/config', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
    await mkdir(join(workspace, '.docker'), { recursive: true });
    await writeFile(join(workspace, '.docker', 'config.json'), '{"auths":{}}');
    await expect(sandboxed().readFile('.docker/config.json', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
    // Non-secret lookalikes are NOT floored: '.environment' (starts with '.env' but not '.env.') + a plain config.json.
    await writeFile(join(workspace, '.environment'), 'not-a-secret');
    expect((await sandboxed().readFile('.environment', {})).content).toBe('not-a-secret');
    await writeFile(join(workspace, 'config.json'), '{"ok":true}');
    expect((await sandboxed().readFile('config.json', {})).content).toBe('{"ok":true}');
  });

  it('refuses `.env` as a DIRECTORY segment (per-environment secret store), not only a `.env` file (2.5.D step-4 review)', async () => {
    await mkdir(join(workspace, '.env'), { recursive: true });
    await writeFile(join(workspace, '.env', 'production'), 'API_KEY=secret');
    await expect(sandboxed().readFile('.env/production', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('folds the read floor like the write floor — a case variant (`.SSH/`) is still refused', async () => {
    await mkdir(join(workspace, '.SSH'), { recursive: true });
    await writeFile(join(workspace, '.SSH', 'id_rsa'), 'KEY');
    await expect(sandboxed().readFile('.SSH/id_rsa', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('refuses the git XDG credential store `git/credentials` (bare `credentials` under a `git` dir)', async () => {
    await mkdir(join(workspace, 'git'), { recursive: true });
    await writeFile(join(workspace, 'git', 'credentials'), 'https://u:tok@h');
    await expect(sandboxed().readFile('git/credentials', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
    // a bare `credentials` NOT under a git dir is not floored (avoids over-blocking an unrelated file).
    await writeFile(join(workspace, 'credentials'), 'not-a-secret');
    expect((await sandboxed().readFile('credentials', {})).content).toBe('not-a-secret');
  });

  it('refuses a symlink whose REALPATH resolves INTO a sensitive store (the floor runs on the realpath)', async () => {
    // Mirror of the write-side "symlink resolves INTO .git/" test: the read floor checks the realpath'd target,
    // so an innocuously-named symlink pointing into `.ssh/` is refused (a lexical-name-only check would leak).
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'id_rsa'), 'PRIVATE KEY');
    await symlink(join(workspace, '.ssh', 'id_rsa'), join(workspace, 'innocent.txt'));
    await expect(sandboxed().readFile('innocent.txt', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('ALLOWS a normal `.gitignore` — only the credential set is sensitive, not every dotfile', async () => {
    await writeFile(join(workspace, '.gitignore'), 'node_modules\n');
    expect((await sandboxed().readFile('.gitignore', {})).content).toBe('node_modules\n');
  });

  it('is tier-independent — the full (unjailed) tier still refuses a `.ssh/` read', async () => {
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'id_rsa'), 'KEY');
    const fs = createNodeFsCapability({
      operatorHomeDir: join(workspace, '..'),
      tier: 'full',
      workspaceDir: workspace,
      readOnly: false,
    });
    await expect(fs.readFile('.ssh/id_rsa', {})).rejects.toBeInstanceOf(FsScopeDeniedError);
  });

  it('a glob never surfaces a sensitive match but returns the safe ones', async () => {
    await writeFile(join(workspace, 'a.txt'), 'SAFE');
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'known_hosts.txt'), 'SECRET-HOST');
    const r = await sandboxed().readFile('**/*.txt', { glob: true });
    expect(r.content).toContain('SAFE');
    expect(r.content).not.toContain('SECRET-HOST');
  });

  it('list_directory refuses a sensitive ROOT and skips a nested sensitive entry in a recursive walk', async () => {
    await mkdir(join(workspace, '.ssh'), { recursive: true });
    await writeFile(join(workspace, '.ssh', 'id_rsa'), 'KEY');
    await expect(sandboxed().listDirectory('.ssh', {})).rejects.toBeInstanceOf(FsScopeDeniedError);
    await writeFile(join(workspace, 'top.txt'), 'x');
    const { entries } = await sandboxed().listDirectory('.', { recursive: true });
    const names = entries.map((e) => e.name);
    expect(names).toContain('top.txt');
    expect(names.some((n) => n.includes('.ssh'))).toBe(false); // neither the dir nor its contents are listed
  });

  itPosix(
    'list_directory lists a symlink from its own entry, identically whatever it points at (no target oracle)',
    async () => {
      // A planted link must not tell the model whether a credential store exists elsewhere: a link to an EXISTING
      // store, a link to a MISSING target and a link to an unrelated place are listed the same way. (They used to
      // differ: the entry's target was resolved, so a link to an existing store vanished and the other two stayed.)
      await mkdir(join(outside, '.gnupg'), { recursive: true });
      await mkdir(join(outside, 'Library', 'Keychains'), { recursive: true });
      await writeFile(join(outside, '.gnupg', 'secring.gpg'), 'SECRET');
      await writeFile(join(outside, 'Library', 'Keychains', 'login.keychain-db'), 'SECRET');
      await mkdir(join(workspace, '.ssh'), { recursive: true });
      await writeFile(join(workspace, '.ssh', 'id_rsa'), 'KEY');
      const links: Record<string, string> = {
        a_store_exists: join(outside, '.gnupg', 'secring.gpg'),
        b_store_missing: join(outside, '.gnupg', 'nope.gpg'),
        c_keychain_exists: join(outside, 'Library', 'Keychains', 'login.keychain-db'),
        d_keychain_missing: join(outside, 'Library', 'Keychains', 'nope-db'),
        e_unrelated_missing: join(outside, 'unrelated.txt'),
        f_in_workspace_store_dir: join(workspace, '.ssh'),
        g_in_workspace_store_file: join(workspace, '.ssh', 'id_rsa'),
      };
      for (const [name, target] of Object.entries(links))
        await symlink(target, join(workspace, name));
      await writeFile(join(workspace, 'plain.txt'), 'x');
      for (const recursive of [false, true]) {
        const { entries } = await sandboxed().listDirectory('.', { recursive });
        const types = Object.fromEntries(entries.map((e) => [e.name, e.type]));
        expect(types, `recursive=${String(recursive)}`).toMatchObject({
          ...Object.fromEntries(Object.keys(links).map((name) => [name, 'symlink'])),
          'plain.txt': 'file',
        });
        // Listing a link never lists what is behind it.
        expect(entries.some((e) => e.name.includes('id_rsa') || e.name.includes('secring'))).toBe(
          false,
        );
      }
    },
  );

  itPosix(
    'list_directory still hides a symlink whose OWN name is a credential store name (the name floor)',
    async () => {
      // The floor applies to the entry's own path and name; it needs no look at the target.
      await writeFile(join(workspace, 'target.txt'), 'x');
      await symlink(join(workspace, 'target.txt'), join(workspace, '.npmrc'));
      await symlink(join(workspace, 'target.txt'), join(workspace, '.env'));
      await symlink(join(workspace, 'target.txt'), join(workspace, 'innocent'));
      for (const recursive of [false, true]) {
        const names = (await sandboxed().listDirectory('.', { recursive })).entries.map(
          (e) => e.name,
        );
        expect(names, `recursive=${String(recursive)}`).toContain('innocent');
        expect(names).not.toContain('.npmrc');
        expect(names).not.toContain('.env');
      }
    },
  );

  itPosix(
    'list_directory lists a link whose target is a recorded staging directory, without resolving or pinning the target',
    async () => {
      // The staging pin applies to the entry's own identity (a hard-linked alias still trips it, see
      // fs-stage-inventory.test.ts); a symlink is its own inode, so a link to a stage is listed as a link and what
      // is behind it is neither named nor readable.
      const { stage } = await createSyntheticPinnedStage(join(workspace, '..'), workspace);
      await symlink(stage, join(workspace, 'indirect'), 'dir');
      await writeFile(join(workspace, 'plain.txt'), 'x');
      const { entries } = await sandboxed().listDirectory('.', {});
      expect(Object.fromEntries(entries.map((e) => [e.name, e.type]))).toEqual({
        indirect: 'symlink',
        'plain.txt': 'file',
      });
      await expect(sandboxed().readFile('indirect/payload', {})).rejects.toThrow();
    },
  );

  itPosix(
    'list_directory never reads through an innocently named link to a credential directory',
    async () => {
      // The link is listed (its target is not resolved for the listing), but a recursive walk does not enter it
      // and a read through it still meets the read floor.
      await mkdir(join(workspace, '.ssh'), { recursive: true });
      await writeFile(join(workspace, '.ssh', 'id_rsa'), 'KEY');
      await symlink(join(workspace, '.ssh'), join(workspace, 'notes'), 'dir');
      const { entries } = await sandboxed().listDirectory('.', { recursive: true });
      const names = entries.map((e) => e.name);
      expect(entries.find((e) => e.name === 'notes')?.type).toBe('symlink');
      expect(names.some((n) => n.startsWith('notes/'))).toBe(false); // never recursed into
      expect(names.some((n) => n.includes('.ssh') || n.includes('id_rsa'))).toBe(false);
      await expect(sandboxed().readFile('notes/id_rsa', {})).rejects.toBeInstanceOf(
        FsScopeDeniedError,
      );
    },
  );
});

describe('createNodeFsCapability — read-only profile (2.5.A chat)', () => {
  it('fail-closes write_file as ToolUnavailableError (→ tool_unavailable), never touching disk', async () => {
    const fs = sandboxed({ readOnly: true });
    await expect(fs.writeFile('x.txt', 'data', {})).rejects.toBeInstanceOf(ToolUnavailableError);
  });

  it('fail-closes an APPEND too (append is a write)', async () => {
    await writeFile(join(workspace, 'log.txt'), 'a');
    await expect(
      sandboxed({ readOnly: true }).writeFile('log.txt', 'b', { append: true }),
    ).rejects.toBeInstanceOf(ToolUnavailableError);
    expect(await readFile(join(workspace, 'log.txt'), 'utf8')).toBe('a'); // untouched
  });

  it('still allows reads in the read-only profile', async () => {
    await writeFile(join(workspace, 'r.txt'), 'readable');
    expect((await sandboxed({ readOnly: true }).readFile('r.txt', {})).content).toBe('readable');
  });
});

describe('createNodeFsCapability — list_directory', () => {
  it('lists immediate entries with type', async () => {
    await writeFile(join(workspace, 'f.txt'), 'x');
    await mkdir(join(workspace, 'sub'), { recursive: true });
    const { entries } = await sandboxed().listDirectory('.', {});
    const names = entries.map((e) => e.name).sort();
    expect(names).toEqual(['f.txt', 'sub']);
    expect(entries.find((e) => e.name === 'sub')?.type).toBe('directory');
  });

  it('recurses and reports POSIX relative names', async () => {
    await mkdir(join(workspace, 'a', 'b'), { recursive: true });
    await writeFile(join(workspace, 'a', 'b', 'deep.txt'), 'x');
    const { entries } = await sandboxed().listDirectory('.', { recursive: true });
    expect(entries.map((e) => e.name)).toContain('a/b/deep.txt');
  });

  it('filters by a glob', async () => {
    await writeFile(join(workspace, 'keep.ts'), 'x');
    await writeFile(join(workspace, 'drop.md'), 'x');
    const { entries } = await sandboxed().listDirectory('.', { glob: '*.ts' });
    expect(entries.map((e) => e.name)).toEqual(['keep.ts']);
  });

  it('does not follow a symlinked directory when recursing (no escape)', async () => {
    await writeFile(join(outside, 'secret.txt'), 'SECRET');
    await symlink(outside, join(workspace, 'linkdir'), 'dir');
    const { entries } = await sandboxed().listDirectory('.', { recursive: true });
    // The symlink itself shows as an entry, but its contents are never walked into.
    expect(entries.map((e) => e.name)).toContain('linkdir');
    expect(entries.map((e) => e.name)).not.toContain('linkdir/secret.txt');
    // And it is reported as a `symlink`, never `directory` — `dirent.isDirectory()` is false for a symlink, so the
    // reported type can never invite a caller to treat it as recursable (defense in depth beside the walk skip).
    expect(entries.find((e) => e.name === 'linkdir')?.type).toBe('symlink');
  });

  it('rejects listing a path outside the workspace', async () => {
    await expect(sandboxed().listDirectory('../outside', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });

  it('matches `?`, mid-path `**`, and a literal tail across a recursive listing', async () => {
    await mkdir(join(workspace, 'a', 'mid'), { recursive: true });
    await writeFile(join(workspace, 'a', 'mid', 'x.ts'), 'x');
    await writeFile(join(workspace, 'a', 'y.ts'), 'y');
    const r = await sandboxed().listDirectory('.', { recursive: true, glob: 'a/**/x.ts' });
    expect(r.entries.map((e) => e.name)).toEqual(['a/mid/x.ts']);
    const q = await sandboxed().listDirectory('.', { recursive: true, glob: 'a/?.ts' });
    expect(q.entries.map((e) => e.name)).toEqual(['a/y.ts']); // `?` is one char, does not cross `/`
  });

  it('caps the number of listed entries', async () => {
    for (let i = 0; i < 5; i += 1) await writeFile(join(workspace, `f${i}.txt`), 'x');
    const { entries } = await sandboxed({ maxGlobMatches: 3 }).listDirectory('.', {});
    expect(entries).toHaveLength(3);
  });
});

describe('createNodeFsCapability — cancellation + malformed paths', () => {
  it('aborts read / write / list on an already-aborted signal', async () => {
    await writeFile(join(workspace, 'a.txt'), 'x');
    const fs = sandboxed();
    await expect(fs.readFile('a.txt', {}, ABORTED)).rejects.toThrow(/abort/);
    await expect(fs.listDirectory('.', {}, ABORTED)).rejects.toThrow(/abort/);
    await expect(fs.writeFile('new.txt', 'y', {}, ABORTED)).rejects.toThrow(/abort/);
    await expect(fs.readFile('new.txt', {})).rejects.toBeInstanceOf(FsCapabilityError); // never created
  });

  it('rejects an empty path and a UNC path', async () => {
    await expect(sandboxed().readFile('', {})).rejects.toBeInstanceOf(FsCapabilityError);
    await expect(sandboxed().readFile('\\\\server\\share', {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });
});

describe('createNodeFsCapability — tiers', () => {
  it('sandboxed tier allows an exact host-issued private scratch root (read + write)', async () => {
    const home = join(workspace, '..', 'home');
    const tmp = join(home, '.relavium', 'tmp');
    await mkdir(tmp, { recursive: true, mode: 0o700 });
    await writeFile(join(tmp, 't.txt'), 'tmp-ok');
    const fs = sandboxed({ scratch: issueHostScratchRoot({ homeDir: home, rootDir: tmp }) });
    expect((await fs.readFile(join(tmp, 't.txt'), {})).content).toBe('tmp-ok');
    const written = await fs.writeFile(join(tmp, 'w.txt'), 'tmp-written', {});
    expect(written.bytesWritten).toBe('tmp-written'.length);
    expect((await fs.readFile(join(tmp, 'w.txt'), {})).content).toBe('tmp-written');
  });

  it('full tier reads outside the workspace (the power-user opt-in)', async () => {
    await writeFile(join(outside, 'anywhere.txt'), 'unjailed');
    const fs = createNodeFsCapability({
      operatorHomeDir: join(workspace, '..'),
      tier: 'full',
      workspaceDir: workspace,
      readOnly: false,
    });
    expect((await fs.readFile(join(outside, 'anywhere.txt'), {})).content).toBe('unjailed');
  });

  it('project tier honours an extraRoots allowlist', async () => {
    await writeFile(join(outside, 'allowed.txt'), 'in-allowlist');
    const fs = createNodeFsCapability({
      operatorHomeDir: join(workspace, '..'),
      tier: 'project',
      workspaceDir: workspace,
      extraRoots: [outside],
      readOnly: false,
    });
    expect((await fs.readFile(join(outside, 'allowed.txt'), {})).content).toBe('in-allowlist');
  });

  it('project tier rejects a path in NEITHER the workspace NOR extraRoots', async () => {
    const third = join(workspace, '..', 'third');
    await mkdir(third, { recursive: true });
    await writeFile(join(third, 'secret.txt'), 'NOT ALLOWED');
    const fs = createNodeFsCapability({
      operatorHomeDir: join(workspace, '..'),
      tier: 'project',
      workspaceDir: workspace,
      extraRoots: [outside], // `third` is deliberately NOT in the allowlist
      readOnly: false,
    });
    await expect(fs.readFile(join(third, 'secret.txt'), {})).rejects.toBeInstanceOf(
      FsScopeDeniedError,
    );
  });
});

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../usage-coverage-controls/source-graph.mjs';
import { mutations as filesystemControls } from '../fs-policy-controls/mutations.mjs';
import { mutations as secretsControls } from '../secrets-controls/mutations.mjs';
import {
  captureOwnedTools,
  verifyOwnedTools,
  mergeFiles,
  assertEvaluations,
  selectControls,
  phaseEnvironment,
  exactReplacement,
  assertSelectedAnchors,
  assertInventories,
} from './provenance.mjs';
const roots = ['tools/causal-controls', 'tools/secrets-controls'];
function fixture(fn) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'causal-provenance-')));
  try {
    const repo = join(root, 'repo'),
      graph = join(root, 'graph');
    for (const path of roots) {
      mkdirSync(join(repo, path), { recursive: true });
      writeFileSync(join(repo, path, 'helper.mjs'), 'original');
    }
    return fn({ root, repo, graph });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
test('physical capture closes both own roots and refuses missing/added/deleted/changed helpers', () => {
  fixture(({ repo, graph }) => {
    const files = captureOwnedTools(repo, graph, roots);
    assert.equal(files.length, 2);
    assert.doesNotThrow(() => verifyOwnedTools(graph, roots, files));
    for (const root of roots) {
      const helper = join(graph, root, 'helper.mjs');
      writeFileSync(helper, 'drift');
      assert.throws(() => verifyOwnedTools(graph, roots, files));
      writeFileSync(helper, 'original');
      const added = join(graph, root, 'new.mjs');
      writeFileSync(added, 'added');
      assert.throws(() => verifyOwnedTools(graph, roots, files));
      unlinkSync(added);
      unlinkSync(helper);
      assert.throws(() => verifyOwnedTools(graph, roots, files));
      writeFileSync(helper, 'original');
    }
    assert.throws(() => mergeFiles(files, files), /Duplicate/);
  });
});
test('owned helpers and redirected root directories cannot be symlinked', () => {
  fixture(({ root, repo, graph }) => {
    const helper = join(repo, roots[0], 'helper.mjs');
    unlinkSync(helper);
    writeFileSync(join(root, 'foreign.mjs'), 'borrowed');
    symlinkSync(join(root, 'foreign.mjs'), helper);
    assert.throws(() => captureOwnedTools(repo, graph, roots), /physical/);
  });
});
test('target body, thread, source hash and physical evaluation path are independent requirements', () => {
  fixture(({ repo, graph }) => {
    const files = captureOwnedTools(repo, graph, roots),
      target = files[0];
    const entry = {
      relativePath: target.path,
      rawSha256: target.sha256,
      physicalPath: join(graph, target.path),
      stage: 'module-body-entry',
      threadId: 0,
    };
    assert.doesNotThrow(() => assertEvaluations([entry], { files }, target.path, graph));
    for (const change of [
      { stage: 'transform' },
      { threadId: 1 },
      { rawSha256: 'wrong' },
      { physicalPath: join(repo, target.path) },
      { physicalPath: join(repo, 'dist/index.js') },
      { relativePath: 'foreign.mjs' },
    ])
      assert.throws(() =>
        assertEvaluations([{ ...entry, ...change }], { files }, target.path, graph),
      );
  });
});
test('native child and target need same pinned child PID, parent link and dependency receipt', () => {
  fixture(({ repo, graph }) => {
    const parentPath = 'tools/causal-controls/parent.mjs',
      programPath = 'tools/causal-controls/worker.mjs';
    writeFileSync(join(repo, parentPath), 'parent');
    writeFileSync(join(repo, programPath), 'worker');
    const files = captureOwnedTools(repo, graph, roots),
      target = files.find((entry) => entry.path === 'tools/causal-controls/helper.mjs');
    assert.ok(target);
    const body = (file, pid, ppid) => ({
      relativePath: file.path,
      rawSha256: file.sha256,
      physicalPath: join(graph, file.path),
      stage: 'module-body-entry',
      threadId: 0,
      pid,
      ppid,
    });
    const parent = files.find((entry) => entry.path === parentPath),
      program = files.find((entry) => entry.path === programPath);
    assert.ok(parent && program);
    const records = [
      body(parent, 11, 1),
      body(target, 11, 1),
      body(target, 12, 11),
      body(program, 12, 11),
    ];
    const pin = { path: '/pinned/compiler.js', sha256: 'pinned', bytes: 7 };
    const native = {
      parent: parentPath,
      program: programPath,
      dependencyRecords: [{ ...pin, pid: 12, stage: 'dependency-load-verification' }],
      dependencies: { files: [pin] },
    };
    assert.doesNotThrow(() => assertEvaluations(records, { files }, target.path, graph, native));
    for (const [candidate, options] of [
      [records.filter((entry) => entry.relativePath !== programPath), native],
      [
        records.filter((entry) => !(entry.relativePath === target.path && entry.pid === 12)),
        native,
      ],
      [
        records.map((entry) =>
          entry.relativePath === programPath ? { ...entry, ppid: 99 } : entry,
        ),
        native,
      ],
      [records, { ...native, dependencyRecords: [] }],
      [
        records,
        { ...native, dependencyRecords: [{ ...native.dependencyRecords[0], sha256: 'wrong' }] },
      ],
    ])
      assert.throws(() => assertEvaluations(candidate, { files }, target.path, graph, options));
  });
});
test('shards deal the declaration round-robin into disjoint, complete parts', () => {
  const entries = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
    id,
    before: 'old',
    after: 'new',
    expectedTests: 1,
  }));
  const ids = (args) => selectControls(entries, args).map((entry) => entry.id);
  assert.deepEqual(ids(['--shard', '1/2']), ['a', 'c', 'e']);
  assert.deepEqual(ids(['--shard', '2/2']), ['b', 'd']);
  assert.deepEqual(ids(['--shard', '1/1']), ['a', 'b', 'c', 'd', 'e']);
  for (const shard of ['0/2', '3/2', '1/6', '1/0', '01/2', '1/2/3', 'x/2', '', '-1/2'])
    assert.throws(() => selectControls(entries, ['--shard', shard]));
  assert.throws(() => selectControls(entries, ['--shard']));
});
test('the seven secrets shards retain every declared control exactly once', () => {
  const shards = Array.from({ length: 7 }, (_, index) =>
    selectControls(secretsControls, ['--shard', `${index + 1}/7`]),
  );
  assert.deepEqual(
    shards
      .flat()
      .map((control) => control.id)
      .sort(),
    secretsControls.map((control) => control.id).sort(),
  );
  for (const shard of shards) {
    assert.ok(shard.length >= Math.floor(secretsControls.length / shards.length));
    assert.ok(shard.length <= Math.ceil(secretsControls.length / shards.length));
  }
});
test('unknown, ambiguous, empty and ineffective selection refuse before work', () => {
  const entry = { id: 'declared', before: 'old', after: 'new', expectedTests: 1 };
  assert.deepEqual(selectControls([entry], ['--mechanism', 'declared']), [entry]);
  for (const [entries, args] of [
    [[entry], ['--mechanism', 'unknown']],
    [[entry], ['--mechanism']],
    [[], []],
    [[entry, entry], []],
    [[{ ...entry, before: '' }], []],
    [[{ ...entry, after: 'old' }], []],
    [[{ ...entry, expectedTests: 0 }], []],
  ])
    assert.throws(() => selectControls(entries, args));
});
test('secrets child excludes ambient credentials, node injection and operator home; filesystem stays equivalent', () => {
  fixture(({ root }) => {
    const previous = process.env.RELAVIUM_CAUSAL_TEST_SECRET;
    process.env.RELAVIUM_CAUSAL_TEST_SECRET = 'opaque';
    try {
      const env = phaseEnvironment('secrets', '/owned/runtime.json', root);
      assert.equal(env.RELAVIUM_CAUSAL_TEST_SECRET, undefined);
      assert.equal(env.NODE_OPTIONS, undefined);
      assert.equal(env.HOME, join(root, 'home'));
      assert.equal(env.RELAVIUM_USAGE_RUNTIME, '/owned/runtime.json');
      const actual = phaseEnvironment('filesystem', '/owned/runtime.json', root);
      const expected = {
        ...process.env,
        CI: 'true',
        NO_COLOR: '1',
        RELAVIUM_USAGE_RUNTIME: '/owned/runtime.json',
      };
      // A failed equivalence guard must never print inherited operational/credential values.
      assert.equal(Object.keys(actual).sort().join('\n'), Object.keys(expected).sort().join('\n'));
      assert.equal(
        Object.keys(expected).every((name) => actual[name] === expected[name]),
        true,
      );
    } finally {
      if (previous === undefined) delete process.env.RELAVIUM_CAUSAL_TEST_SECRET;
      else process.env.RELAVIUM_CAUSAL_TEST_SECRET = previous;
    }
  });
});
test('both family wrappers select the same shared runner with exact closure roots', () => {
  for (const [family, kind] of [
    ['fs-policy-controls', 'filesystem'],
    ['secrets-controls', 'secrets'],
  ]) {
    const text = readFileSync(new URL(`../${family}/check.mjs`, import.meta.url), 'utf8');
    assert.ok(text.includes("import { runControls } from '../causal-controls/run.mjs'"));
    assert.ok(text.includes(`evidenceKind: '${kind}'`));
    assert.ok(text.includes(`toolRoots: ['tools/causal-controls', 'tools/${family}']`));
  }
});

test('exact mutation rejects absent/ambiguous anchors and full phase inventories must remain identical', () => {
  const control = { id: 'sample', before: 'old', after: 'new' };
  assert.equal(exactReplacement(Buffer.from('prefix old suffix'), control), 'prefix new suffix');
  for (const text of ['absent', 'old old'])
    assert.throws(() => exactReplacement(Buffer.from(text), control), /anchor drift/);
  const fixed = { inventory: ['suite:negative', 'suite:positive'] };
  assert.doesNotThrow(() => assertInventories(fixed, { ...fixed }, { ...fixed }));
  assert.throws(
    () => assertInventories(fixed, { inventory: ['suite:negative'] }, fixed),
    /Mutated workload/,
  );
  assert.throws(
    () => assertInventories(fixed, fixed, { inventory: ['suite:changed', 'suite:positive'] }),
    /Restored workload/,
  );
});
test('selected anchor preflight audits every copied target before a phase', () => {
  fixture(({ repo, graph }) => {
    const files = captureOwnedTools(repo, graph, roots);
    const controls = files.map((entry, index) => ({
      id: `anchor-${index}`,
      path: entry.path,
      before: 'original',
    }));
    assert.doesNotThrow(() => assertSelectedAnchors(controls, graph, files));
    assert.throws(
      () =>
        assertSelectedAnchors([{ ...controls[0], before: 'missing' }, controls[1]], graph, files),
      /anchor-0: exact source anchor drift/,
    );
    writeFileSync(join(graph, controls[1].path), 'original original');
    const duplicateFiles = files.map((entry) =>
      entry.path === controls[1].path
        ? { ...entry, bytes: 17, sha256: digest(Buffer.from('original original')) }
        : entry,
    );
    assert.throws(
      () => assertSelectedAnchors(controls, graph, duplicateFiles),
      /anchor-1: exact source anchor drift/,
    );
    assert.throws(
      () => assertSelectedAnchors([{ ...controls[0], path: 'outside.ts' }], graph, files),
      /target outside source closure/,
    );
  });
});
test('every declared filesystem and secrets anchor matches current production source', () => {
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  for (const controls of [filesystemControls, secretsControls]) {
    const files = [...new Set(controls.map((control) => control.path))].map((path) => {
      const bytes = readFileSync(join(repository, path));
      return { path, bytes: bytes.length, sha256: digest(bytes) };
    });
    assertSelectedAnchors(controls, repository, files);
  }
});

test('secrets workload corrections retain independent complete-count and reader-witness pins', () => {
  assert.equal(secretsControls.length, 141);
  assert.equal(
    secretsControls.reduce((count, control) => count + 1 + (control.witnesses ?? []).length, 0),
    // ADR-0172 combines initial source read and inspection failures. Both witnesses remain
    // covered, and two more pin mode observation on conflicting publication-time reads.
    // ADR-0237 also pins ambiguous URL display and journal refusal independently.
    556,
  );
  for (const [id, file, expectedTests] of [
    ['run-dispatch-stdin-forwarding', 'apps/cli/src/commands/dispatch.test.ts', 33],
    ['run-commander-diagnostic-projection', 'apps/cli/src/run.test.ts', 50],
    ['run-default-secret-reader', 'apps/cli/src/commands/run.test.ts', 101],
    ['snapshot-run-warning', 'apps/cli/src/commands/run.test.ts', 101],
    ['gate-consumed-stdin-prompt-authority', 'apps/cli/src/commands/gate.test.ts', 91],
    ['export-command-review-notice', 'apps/cli/src/commands/chat-export.test.ts', 20],
    // Seventeen interruption-disclosure and five denial-printer cases extend 143; MVP-4's chat `/permissions` cases and the chat-mode wiring take it to 171; MVP-8 step 3's /workflows case takes it to 172; MVP-8 step 5 and its follow-ups (the /agent, /agents, /import and /pricing entries and the typed-word rule) take it to 185; MVP-6's delegation, activity and authoring cases take it to 201.
    // PR #106 adds five provider-selection and restored-chat cases.
    // MVP-9 adds account changes during both teardown and construction of the replacement chat.
    // MVP-7 adds ten chat cases and two standalone starting-mode cases.
    // PR #107 adds the mode-filtered agent view and two session-only MCP export cases.
    ['export-title-ascii-normalization', 'packages/core/src/export/serializer.test.ts', 52],
    ['export-session-identity-fallback', 'packages/core/src/export/serializer.test.ts', 52],
    ['export-odd-session-id-bound', 'packages/core/src/export/serializer.test.ts', 52],
    // PR #108 adds two plain chat cases for the bounded provider diagnostics.
    ['export-live-review-notice', 'apps/cli/src/commands/chat.test.ts', 232],
    ['export-live-interactive-notice-routing', 'apps/cli/src/commands/chat.test.ts', 232],
    ['startup-live-config-observation', 'apps/cli/src/commands/chat-starting-mode.test.ts', 28],
  ]) {
    const control = secretsControls.find((entry) => entry.id === id);
    assert.ok(control, `${id}: missing control`);
    assert.deepEqual(control.files, [file]);
    assert.equal(control.expectedTests, expectedTests, `${id}: complete workload drift`);
  }
  for (const [id, files, expectedTests] of [
    [
      'startup-doctor-config-observation',
      [
        'apps/cli/src/commands/chat-starting-mode.test.ts',
        'apps/cli/src/home/starting-mode.test.ts',
      ],
      42,
    ],
    [
      'diagnostic-residual-scrub',
      ['apps/cli/src/render/sanitize.test.ts', 'apps/cli/src/process/render-error.test.ts'],
      180,
    ],
    ...['prefix-before-redaction', 'normalized-secret-probe', 'non-query-before-query'].map(
      (id) => [
        id,
        [
          'packages/llm/src/llm-error.test.ts',
          'apps/cli/src/render/sanitize.test.ts',
          'apps/cli/src/process/render-error.test.ts',
        ],
        278,
      ],
    ),
    ...[
      'core-modern-key-alphabet',
      'core-joined-credential-spans',
      'core-joined-original-boundary',
      'core-split-scheme-label',
      'core-split-header-label',
      'core-raw-password-userinfo',
      'core-joined-original-boundary-recovery',
      'core-header-original-boundary-recovery',
      'core-userinfo-contact-assignment',
      'core-userinfo-contact-host',
      'core-userinfo-host-length',
      'core-userinfo-host-anchors',
      'core-userinfo-split-scheme',
      'core-userinfo-split-edges',
      'core-fixed-point',
      // Round 6: core's merged ranges and the mechanisms they read through.
      'core-merged-ranges',
      'core-userinfo-query-zone',
      'core-key-value-nested',
      'core-key-value-through-masks',
      'core-scheme-nested-label',
      'core-mask-boundaries',
      // Round 7: userinfo ownership, the quoted-value scan, the summary and the journal.
      'core-userinfo-username-zone',
      'core-split-zone-cap',
      'core-quoted-value-scan',
      'core-summary-fixed-point',
      'core-journal-settled',
      // Round 8: structured summaries, escaped and unclosed quotes, continuation labels.
      'core-summary-walk',
      'core-escaped-quote',
      'core-unclosed-run',
      'core-unclosed-closing-view',
      'core-continuation-label',
      // Pre-review: the summary's closer and whole-JSON reading, colliding names, values one JSON level down.
      'core-summary-through-closer',
      'core-summary-whole-json',
      'core-journal-key-collision',
      'core-escaped-value-start',
      // Sixth pre-review and round 9: a summary's escaped separators and its unwalked reading.
      'core-summary-escape-view',
      'core-summary-pem-markers',
    ].map((id) => [id, ['packages/core/src/tools/bounding.test.ts'], 235]),
    ['url-nested-ambiguity', ['packages/core/src/tools/url-credentials.test.ts'], 45],
    ['url-journal-ambiguity', ['packages/core/src/tools/url-credentials.test.ts'], 45],
    ['core-unsettled-refusal', ['packages/core/src/tools/registry.test.ts'], 165],
    ...[
      'diagnostic-joined-before-masking',
      'diagnostic-joined-original-boundary',
      'diagnostic-split-header-label',
      'diagnostic-raw-password-userinfo',
      'diagnostic-joined-original-boundary-recovery',
      'diagnostic-header-original-boundary-recovery',
      'diagnostic-header-scheme-label',
      'diagnostic-userinfo-contact-assignment',
      'diagnostic-userinfo-contact-host',
      'diagnostic-connection-scheme-userinfo',
      'diagnostic-joined-url-userinfo',
      'diagnostic-url-glued-scheme',
      'diagnostic-url-scheme-window',
      'diagnostic-header-stacked-labels',
      'diagnostic-header-label-whitespace',
      'diagnostic-userinfo-host-length',
      'diagnostic-userinfo-host-anchors',
      'diagnostic-header-label-bound',
      'diagnostic-header-concat-bound',
      'diagnostic-header-token-not-label',
      'diagnostic-header-not-nested',
      'diagnostic-header-nested-stop',
      'diagnostic-header-lookbehind',
      'diagnostic-header-escaped-separator',
      'diagnostic-header-quote-run',
      'diagnostic-header-escaped-stop',
      'diagnostic-label-token-not-label',
      'diagnostic-label-quoted-label',
      'diagnostic-label-glued-label',
      'diagnostic-label-embedded-stop',
      'diagnostic-label-masked-tail',
      'diagnostic-merged-masking',
      'diagnostic-mask-merge',
      'diagnostic-token-only-mask',
      // Round 4: one label rule for both labels, and each new leak or totality mechanism.
      ...['concat-run', 'concat-stop', 'start-bound', 'lead', 'run-bound'].map(
        (mechanism) => `diagnostic-label-${mechanism}`,
      ),
      'diagnostic-header-concat-run',
      'diagnostic-query-merge',
      'diagnostic-mask-merge-extent',
      'diagnostic-fixed-point',
      'diagnostic-userinfo-authority-rest',
      'diagnostic-userinfo-rest-length',
      'diagnostic-url-split-retry',
      'diagnostic-split-probe-raw',
      'diagnostic-label-run-normalized',
      'diagnostic-label-run-raw',
    ].map((id) => [id, ['packages/llm/src/scrub-secrets.test.ts'], 224]),
    ...['diagnostic-inline-projection-order', 'diagnostic-original-control-boundary'].map((id) => [
      id,
      ['apps/cli/src/render/sanitize.test.ts', 'apps/cli/src/process/render-error.test.ts'],
      180,
    ]),
  ]) {
    const selected = secretsControls.find((entry) => entry.id === id);
    assert.ok(selected, `${id}: missing redaction control`);
    assert.deepEqual(selected.files, files);
    assert.equal(selected.expectedTests, expectedTests, `${id}: complete workload drift`);
  }
  const llmBoundary = secretsControls.find(
    (entry) => entry.id === 'diagnostic-joined-original-boundary',
  );
  assert.ok(llmBoundary);
  assert.ok(llmBoundary.before.includes('!previousWord && !rule.boundary.test('));
  assert.equal(llmBoundary.after, 'if (letter) {');
  const cliResidual = secretsControls.find((entry) => entry.id === 'diagnostic-residual-scrub');
  assert.ok(cliResidual);
  assert.equal(cliResidual.before, "  for (const remaining of scrubbed.split('[REDACTED]')) {");
  assert.equal(cliResidual.after, '  for (const remaining of []) {');
  for (const [id, marker, sanitizerTargets] of [
    [
      'diagnostic-inline-projection-order',
      'SECRETS_B2_DISPLAY_ORDER',
      ['\\n', '\\t'].map(
        (separator) =>
          `SECRETS_B2_DISPLAY_ORDER protects a complete first fragment in 'inline' with '${separator}'`,
      ),
    ],
    [
      'diagnostic-original-control-boundary',
      'SECRETS_B2_DISPLAY_BOUNDARY',
      ['multiline', 'inline'].flatMap((label) =>
        ['\\u0001', '\\u007f', '\\u0085', '\\u202e'].map(
          (separator) =>
            `SECRETS_B2_DISPLAY_BOUNDARY preserves the original boundary in '${label}' with '${separator}'`,
        ),
      ),
    ],
  ]) {
    const display = secretsControls.find((entry) => entry.id === id);
    assert.ok(display, `${id}: missing display projection control`);
    assert.equal(display.marker, marker);
    assert.deepEqual(
      [display.target, ...display.witnesses.map((witness) => witness.target)],
      [
        ...sanitizerTargets,
        ...['human', 'human verbose', 'JSON', 'JSON verbose'].map(
          (label) => `SECRETS_B2_DISPLAY_ORDER protects original credential evidence in '${label}'`,
        ),
      ],
    );
    assert.ok(display.witnesses.every((witness) => witness.marker === marker));
  }
  for (const id of [
    'core-joined-original-boundary-recovery',
    'diagnostic-joined-original-boundary-recovery',
  ]) {
    const recovery = secretsControls.find((entry) => entry.id === id);
    assert.ok(recovery, `${id}: missing original-boundary recovery`);
    assert.equal(recovery.marker, 'SECRETS_B2_ORIGINAL_BOUNDARY');
    assert.deepEqual(
      [recovery.target, ...recovery.witnesses.map((witness) => witness.target)],
      ['sk-proj-', 'AIza'].flatMap((prefix) =>
        ['\n', '\t'].map(
          (separator) =>
            `keeps the original boundary after an embedded greedy prefix ${prefix} (${JSON.stringify(separator)})`,
        ),
      ),
    );
    assert.ok(recovery.witnesses.every(({ marker }) => marker === 'SECRETS_B2_ORIGINAL_BOUNDARY'));
  }
  for (const id of [
    'core-header-original-boundary-recovery',
    'diagnostic-header-original-boundary-recovery',
  ]) {
    const recovery = secretsControls.find((entry) => entry.id === id);
    assert.ok(recovery, `${id}: missing original finite-header boundary recovery`);
    assert.equal(recovery.marker, 'SECRETS_B2_HEADER_ORIGINAL_BOUNDARY');
    assert.deepEqual(
      [recovery.target, ...recovery.witnesses.map((witness) => witness.target)],
      ['x-', 'x-goog-'].flatMap((prefix) =>
        ['\n', '\t'].map(
          (separator) =>
            `recovers the original finite header boundary after embedded ${prefix} (${JSON.stringify(separator)})`,
        ),
      ),
    );
    assert.ok(
      recovery.witnesses.every(({ marker }) => marker === 'SECRETS_B2_HEADER_ORIGINAL_BOUNDARY'),
    );
  }
  const reader = secretsControls.find((entry) => entry.id === 'run-default-secret-reader');
  assert.equal(
    reader.target,
    'uses the real native default reader once and suppresses an injected gate selector',
  );
  assert.equal(reader.marker, 'SECRETS_CAUSAL_RUN_DEFAULT_READER');
  assert.deepEqual(reader.witnesses, [
    {
      target:
        'uses the real structural default reader once and suppresses an injected gate selector',
      marker: 'SECRETS_CAUSAL_RUN_DEFAULT_READER',
    },
  ]);
});

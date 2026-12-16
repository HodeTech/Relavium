import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { proposalData, proposalModule } from './module.mjs';

test('published strings stay inert in the generated module and the offline reader', () => {
  const input = {
    label: '`${missing()}` \\\\ \\" \\n \u2028\u2029',
    nested: { '`': ['${', '\\u0060', '\\u0024', '`'] },
  };
  const source = proposalModule(input);
  assert.deepEqual(proposalData(source), input);
  const scratch = mkdtempSync(join(tmpdir(), 'setup-text-'));
  try {
    const path = join(scratch, 'sample.mjs');
    const script = join(scratch, 'read.mjs');
    writeFileSync(path, source);
    writeFileSync(script, "import json from './sample.mjs'; process.stdout.write(json);");
    const text = execFileSync(process.execPath, [script], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(text), input);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('the reviewed setup is a reproducible TypeScript source with pinned data bytes', () => {
  const module = readFileSync(
    new URL(
      '../../apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts',
      import.meta.url,
    ),
    'utf8',
  );
  const setup = proposalData(module);
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  assert.equal(
    hash(JSON.stringify(setup, null, 2) + '\n'),
    '0afda0a86237bf893ee2c98ac2a2a46d91665df9ec6ec0fd15b576d32b90a705',
  );
  assert.throws(() => proposalData(module + 'extra'));
  assert.throws(() => proposalModule(JSON.parse('{"__proto__": {}}')));
  // Reconstruct a minimal normalized input for the pinned listing. Different qualification
  // commits are separate overlay passes in the publisher workflow.
  const { providers, sourceCommit, publicationCommit, toolQualifications } = setup;
  const models = providers.flatMap(({ id: provider, models }) =>
    models.map(({ id, route = 'default' }) => ({ provider, route, id })),
  );
  assert.equal(providers.length, 20);
  assert.equal(models.length, 138);
  const evidence = toolQualifications.map(({ provider, route, model }) => {
    const appliesTo = [provider, route, model].join('/');
    return { id: 'tool-round-trip-' + hash(appliesTo), method: 'contract', provider, appliesTo };
  });
  const scratch = mkdtempSync(join(tmpdir(), 'setup-test-'));
  try {
    const candidate = join(scratch, 'source.json'),
      pages = join(scratch, 'pages.json');
    writeFileSync(
      candidate,
      JSON.stringify({ schemaVersion: 1, providers: [...providers].reverse(), evidence }),
    );
    const reviewed = setup.features.map(
      ({
        provider,
        route,
        id,
        tools,
        reasoning,
        effortValues,
        effortForwarded,
        effortAliases,
        toggle,
        cache,
        contextLabel,
        pricingIncomplete,
        prices,
        ...capabilities
      }) => ({
        provider,
        route,
        id,
        capabilities,
        toolCalling: { status: tools },
        reasoning: { status: reasoning, effortValues, effortForwarded, effortAliases, toggle },
        cache: { mode: cache },
        limits: { context_label: contextLabel },
        pricingIncomplete,
        prices,
      }),
    );
    assert.deepEqual(
      reviewed.map(({ provider, route, id }) => [provider, route, id]).sort(),
      models.map(({ provider, route, id }) => [provider, route, id]).sort(),
    );
    writeFileSync(pages, JSON.stringify({ schema: 1, mode: 'public', models: reviewed }));
    const run = (commit = sourceCommit, ...args) =>
      execFileSync(
        process.execPath,
        [
          fileURLToPath(new URL('./generate.mjs', import.meta.url)),
          candidate,
          commit,
          pages,
          publicationCommit,
          ...args,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      );
    const first = run();
    assert.equal(run(), first);
    const baseline = join(scratch, 'baseline.ts');
    let result = first;
    for (const proof of toolQualifications) {
      if (proof.sourceCommit === sourceCommit) continue;
      writeFileSync(baseline, result);
      result = run(proof.sourceCommit, baseline, proof.provider, proof.route, proof.model);
    }
    assert.equal(result, module);
    writeFileSync(baseline, result);
    const proof = toolQualifications[0];
    const next = 'a'.repeat(40);
    const stale = globalThis.structuredClone(setup);
    stale.features[0].vision = !stale.features[0].vision;
    writeFileSync(baseline, proposalModule(stale));
    assert.throws(
      () => run(next, baseline, proof.provider, proof.route, proof.model),
      /matching baseline/,
    );
    writeFileSync(baseline, result);
    const overlay = proposalData(run(next, baseline, proof.provider, proof.route, proof.model));
    assert.deepEqual(overlay, {
      ...setup,
      toolQualifications: [...toolQualifications.slice(1), { ...proof, sourceCommit: next }],
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

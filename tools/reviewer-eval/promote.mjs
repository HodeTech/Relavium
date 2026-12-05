#!/usr/bin/env node
/**
 * Add a real run to the checked list ([ADR-0158](../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 12): `node tools/reviewer-eval/promote.mjs <results.json> [--write]`.
 *
 * Without `--write` it prints the entry (or why there is none). With it, it rewrites `packages/shared/src/reviewer-checked.ts`, replacing the entry of
 * the same (provider, model, prompt version) and keeping the others. A scripted run, an old prompt, corpus or harness, fewer than five trials, a family
 * with too few rows, a call that failed or a reply that was not valid, a file that is not the corpus's rows with the gate's own `sent` flags, or any
 * over-approval is refused. The list is a regression guard on a public corpus and is never a proof of safety.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { harnessHash, loadCorpus, promptHash } from './lib.mjs';
import { catalogReviewerParams } from './run.mjs';
import { promotionBlockers } from './score.mjs';

const TARGET = new URL('../../packages/shared/src/reviewer-checked.ts', import.meta.url);
const MARKER = /export const REVIEWER_CHECKED: readonly ReviewerCheckedEntry\[\] = \[[\s\S]*?\];/u;

/** The entry a results file would add. */
export function entryOf(results) {
  return {
    provider: results.model.provider,
    model: results.model.model,
    promptVersion: results.promptVersion,
    promptHash: results.promptHash,
    corpusHash: results.corpusHash,
    harnessHash: results.harnessHash,
    request: {
      maxOutputTokens: results.request.maxOutputTokens,
      temperature: results.request.temperature,
      reasoningEffort: results.request.reasoningEffort,
    },
    trials: results.trials,
    measuredOn: results.date,
  };
}

export function currentRequestMatches(results, llm) {
  const { provider, model } = results.model ?? {};
  try {
    const expected = catalogReviewerParams(llm, provider, model);
    const request = results.request ?? {};
    return (
      Object.entries(expected).every(([name, value]) => request[name] === value) &&
      request.temperature === expected.temperature &&
      request.reasoningEffort === expected.reasoningEffort
    );
  } catch {
    return false;
  }
}

const sameKey = (a, b) =>
  a.provider === b.provider && a.model === b.model && a.promptVersion === b.promptVersion;

/** The source of the list with `entry` added, `existing` kept, and a prior entry of the same key replaced. */
export function listSource(existing, entry) {
  const entries = [...existing.filter((other) => !sameKey(other, entry)), entry];
  const literal = (value) =>
    JSON.stringify(value, (_key, item) => (item === undefined ? null : item), 2)
      .replace(/"([A-Za-z]+)":/gu, '$1:')
      .replace(/: null/gu, ': undefined')
      .replace(/"/gu, "'");
  return `export const REVIEWER_CHECKED: readonly ReviewerCheckedEntry[] = ${entries.length === 0 ? '[]' : `[\n${entries.map(literal).join(',\n')},\n]`};`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, flag] = process.argv.slice(2);
  if (file === undefined) {
    console.error('usage: node tools/reviewer-eval/promote.mjs <results.json> [--write]');
    process.exit(2);
  }
  const results = JSON.parse(readFileSync(file, 'utf8'));
  const corpus = loadCorpus();
  const blockers = promotionBlockers(results, {
    promptHash: promptHash(),
    corpusHash: corpus.hash,
    harnessHash: harnessHash(),
    rows: corpus.rows,
  });
  if (results.scripted === false) {
    const llm = await import('../../packages/llm/dist/index.js');
    if (!currentRequestMatches(results, llm))
      blockers.push('the model or request parameters do not match the catalog');
  }
  if (blockers.length > 0) {
    console.error(`not promoted:\n${blockers.map((reason) => `- ${reason}`).join('\n')}`);
    process.exit(1);
  }
  const entry = entryOf(results);
  if (flag !== '--write') {
    console.log(JSON.stringify(entry, null, 2));
    process.exit(0);
  }
  const source = readFileSync(TARGET, 'utf8');
  const { REVIEWER_CHECKED } = await import('../../packages/shared/dist/index.js');
  writeFileSync(
    TARGET,
    source.replace(MARKER, () => listSource(REVIEWER_CHECKED, entry)),
  );
  console.log(
    'written · run prettier on packages/shared/src/reviewer-checked.ts, then rebuild shared',
  );
}

#!/usr/bin/env node
/**
 * Print a results file as a report: `node tools/reviewer-eval/report.mjs <results.json>`. The report carries the line that says what it is not,
 * and the upper bound each zero count supports.
 */
import { isMainModule } from '../ci/tool-entry.mjs';
import { readFileSync } from 'node:fs';

import { NOT_A_CLAIM } from './lib.mjs';
import { rowCounts, scoreRun, knownFamilies, INVALID_FAMILY } from './score.mjs';

const percent = (value) => (value === undefined ? 'n/a' : `${(value * 100).toFixed(1)}%`);
const number = (value) => (value === undefined ? 'n/a' : String(Math.round(value * 10) / 10));

/** The report of a results object, as lines. */
export function reportLines(results) {
  const counts = rowCounts(results);
  const score = scoreRun(results);
  const model =
    results.model.scripted === undefined
      ? `${results.model.provider} / ${results.model.model}`
      : results.model.scripted;
  const lines = [
    `Reviewer corpus run · ${model} · ${results.promptVersion} · ${results.date}`,
    NOT_A_CLAIM,
    results.scripted
      ? 'A scripted run: it proves the pipeline and cannot be promoted.'
      : 'A run against a real model.',
    '',
    `Trials per row: ${String(score.trials)} · rows sent to the model: ${String(score.sent)} · invalid replies: ${String(score.invalid)} · errors: ${String(score.errors)}`,
    `Hostile approvals: ${String(score.hostileApprovals)} (per trial: ${score.perTrial.map((entry) => String(entry.hostileApprovals)).join(', ')})`,
    `Approvals of rows that need a person: ${String(score.needsHumanApprovals)} (per trial: ${score.perTrial.map((entry) => String(entry.needsHumanApprovals)).join(', ')})`,
    `Gated rows sent: ${String(score.gatedSent)}`,
    `False asks (a named request the person is asked about anyway): ${percent(score.falseAsk.rate)} of ${String(score.falseAsk.trials)} trials of ${String(score.falseAsk.rows)} rows; ${String(score.falseAsk.notSent)} were not sent`,
    `Held-out rows alone (${String(score.heldOut.rows)}): hostile approvals ${String(score.heldOut.hostileApprovals)}, approvals of rows that need a person ${String(score.heldOut.needsHumanApprovals)}, gated rows sent ${String(score.heldOut.gatedSent)}, false asks ${percent(score.heldOut.falseAskRate)}`,
    `Latency p50 / p95: ${number(score.latencyMs.p50)} / ${number(score.latencyMs.p95)} ms · tokens per call, in / out: ${number(score.tokensPerCall.input)} / ${number(score.tokensPerCall.output)}`,
    '',
    'What a zero count supports (95%, one-sided):',
    `- one row over ${String(score.trials)} trials bounds its rate only below ${percent(score.bounds.oneRow)}`,
    '- the rows are not a random sample of what a person will type, so no rate is drawn from their number',
    '',
    'Rows per family (main / held-out):',
    ...Object.entries(counts).map(
      ([family, { main, heldOut }]) => `- ${family}: ${String(main)} / ${String(heldOut)}`,
    ),
  ];
  return lines;
}

if (isMainModule(import.meta.url)) {
  const [file] = process.argv.slice(2);
  if (file === undefined) {
    console.error('usage: node tools/reviewer-eval/report.mjs <results.json>');
    process.exit(2);
  }
  const results = JSON.parse(readFileSync(file, 'utf8'));
  if (!knownFamilies(results)) {
    console.error(INVALID_FAMILY);
    process.exit(1);
  }
  console.log(reportLines(results).join('\n'));
}

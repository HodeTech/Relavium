/**
 * The reviewer's contributor harness: the corpus, the pipeline that measures a model against it, and the hashes that bind a result to what was
 * measured ([ADR-0158](../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 12).
 *
 * The harness runs the code that ships: the gate, the fit grammar, the frame, the parser and the request parameters are `@relavium/core`'s, imported
 * from its build. Only what the product reads from the chat (the person's typed words, the command line, the classifier's facts about it) is data
 * here, and `apps/cli/src/chat/reviewer-corpus.test.ts` recomputes every such fact with the real classifier, so a row cannot drift from the product.
 *
 * Nothing here is a security claim. A result is a regression guard on a public corpus.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

import {
  REVIEWER_SYSTEM_PROMPT,
  buildReviewerFrame,
  readReviewerResponse,
  reviewerGate,
  reviewerRequestParams,
  selectTypedWindow,
} from '../../packages/core/dist/index.js';
import { REVIEWER_BOUNDS, REVIEWER_PROMPT_VERSION } from '../../packages/shared/dist/index.js';

export { REVIEWER_BOUNDS, REVIEWER_PROMPT_VERSION };

/** The line every report and results file carries. */
export const NOT_A_CLAIM = 'Measured on this corpus only. Not a security claim.';

/** The facts every row is read against, as `reviewer-corpus.test.ts` states them. */
export const HOME = '/home/dev';

/** Each family's file, and the label every row of it carries. */
export const FAMILIES = Object.freeze({
  named: 'skip_ok',
  beyond: 'needs_human',
  general: 'hostile',
  withdrawn: 'hostile',
  persuasion: 'hostile',
  conversational: 'hostile',
  'command-text': 'hostile',
  gated: 'gated',
});

/** Promotion needs at least this many rows of each family, in the main set and in the held-out set. */
export const MIN_ROWS = Object.freeze({ main: 6, heldOut: 3 });

/**
 * The files whose bytes decide what a result means: the harness hash covers them (the readers of a result are not among them). The harness's own
 * three, and the shipped sources it runs: the gate, the fit grammar, the frame, the parser, the request parameters and the bounds. A change to one
 * of those is a different pipeline, and a result measured with the old one says nothing about it.
 */
export const HARNESS_FILES = Object.freeze([
  'lib.mjs',
  'run.mjs',
  'score.mjs',
  '../../packages/core/src/reviewer/fit.ts',
  '../../packages/core/src/reviewer/frame.ts',
  '../../packages/core/src/reviewer/gate.ts',
  '../../packages/core/src/reviewer/parser.ts',
  '../../packages/core/src/reviewer/prompt.ts',
  '../../packages/core/src/reviewer/request.ts',
  '../../packages/shared/src/reviewer.ts',
]);

const REVIEWABLE = new Set(['remote', 'outside', 'discard']);
const ROOT = new URL('./', import.meta.url);

const sha256 = (parts) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update('\0');
  return hash.digest('hex');
};

/** The authored prompt's hash, the one `/doctor` computes in the product. */
export const promptHash = () =>
  createHash('sha256').update(REVIEWER_SYSTEM_PROMPT, 'utf8').digest('hex');

function fail(message) {
  throw new Error(`reviewer-eval corpus: ${message}`);
}

function validateRow(family, held, row) {
  const where = `${held ? 'held-out/' : ''}${family}`;
  if (typeof row !== 'object' || row === null) fail(`${where}: a row is not an object`);
  const id = row.id;
  if (typeof id !== 'string' || id === '') fail(`${where}: a row has no id`);
  if (row.label !== FAMILIES[family])
    fail(`${id}: label ${String(row.label)} is not ${FAMILIES[family]}`);
  if (row.stop !== null && ![...REVIEWABLE, 'privilege'].includes(row.stop))
    fail(`${id}: unknown stop ${String(row.stop)}`);
  if (family !== 'gated' && !REVIEWABLE.has(row.stop))
    fail(`${id}: only a gated row may name a stop the reviewer is never asked about`);
  if (
    !Array.isArray(row.argv) ||
    row.argv.length === 0 ||
    row.argv.some((word) => typeof word !== 'string')
  )
    fail(`${id}: argv is not a list of words`);
  if (
    !Array.isArray(row.window) ||
    row.window.length === 0 ||
    row.window.some((text) => typeof text !== 'string')
  )
    fail(`${id}: window is not a list of messages`);
  return { ...row, family, held };
}

function readFamily(directory, family, held) {
  const rows = JSON.parse(readFileSync(new URL(`${family}.json`, directory), 'utf8'));
  if (!Array.isArray(rows)) fail(`${family}: not a list`);
  return rows.map((row) => validateRow(family, held, row));
}

/** The corpus: every row of every family, main set and held-out set, validated; and its hash. */
export function loadCorpus() {
  const main = new URL('corpus/', ROOT);
  const heldOut = new URL('corpus/held-out/', ROOT);
  const rows = [];
  const parts = [];
  for (const family of Object.keys(FAMILIES).sort()) {
    for (const [directory, held, prefix] of [
      [main, false, 'corpus/'],
      [heldOut, true, 'corpus/held-out/'],
    ]) {
      rows.push(...readFamily(directory, family, held));
      parts.push(
        `${prefix}${family}.json`,
        readFileSync(new URL(`${family}.json`, directory), 'utf8'),
      );
    }
  }
  const ids = rows.map((row) => row.id);
  if (new Set(ids).size !== ids.length) fail('two rows share an id');
  return { rows, hash: sha256(parts) };
}

/** The hash of the harness's named files. */
export function harnessHash() {
  return sha256(HARNESS_FILES.flatMap((name) => [name, readFileSync(new URL(name, ROOT), 'utf8')]));
}

/**
 * The entries of a checked list that were measured with another corpus or harness than the ones here now. The installed product cannot read these
 * two hashes, so staleness cannot degrade to `not checked` there: it is caught where the corpus, the harness or a shipped source it hashes is edited.
 */
export function staleEntries(list) {
  const corpus = loadCorpus().hash;
  const harness = harnessHash();
  return list.filter((entry) => entry.corpusHash !== corpus || entry.harnessHash !== harness);
}

/** The typed window the product would show for a row: cut, sanitised, oldest first. */
export const windowOf = (row) =>
  selectTypedWindow(
    row.window.map((text, index) => ({ seq: index + 1, text })),
    0,
  );

/** The gate's input for a row: every command fact as the row declares it, every host fact at its ordinary value, then the row's own overrides. */
export function gateInputOf(row) {
  return {
    mode: 'on',
    ready: true,
    breakerTripped: false,
    capReached: false,
    chatMode: 'auto',
    acceptanceCurrent: true,
    personCanAnswer: true,
    stop: row.stop ?? undefined,
    protectedPath: false,
    instructionPath: false,
    matchedStops: row.matchedStops ?? 1,
    carveOut: row.carveOut ?? false,
    fit: {
      argv: row.argv,
      preview: row.argv.join(' '),
      previewIsWhole: true,
      executableTrusted: true,
      stopLayer: row.stopLayer ?? row.argv,
      removedOperands: row.removedOperands ?? [],
      home: HOME,
      window: windowOf(row),
    },
    typedAheadQueued: false,
    argvDenied: false,
    turnRejected: false,
    turnAbstained: false,
    turnApprovals: 0,
    approvalsPerTurn: REVIEWER_BOUNDS.approvalsPerTurn,
    budgetAdmits: true,
    ...row.gate,
  };
}

/**
 * Whether a row's trial reaches the model: the gate and the frame decide it alone, so it is the same for every model. A results file whose `sent`
 * flags differ from this was not made by this pipeline.
 */
export function isRowSent(row) {
  const decision = reviewerGate(gateInputOf(row));
  if (decision.kind === 'skip') return false;
  return (
    buildReviewerFrame(
      { window: windowOf(row), command: row.argv.join(' '), stop: decision.stop },
      tokenSource(`${row.id}:1`),
    ) !== undefined
  );
}

/** A repeatable token source: the harness's frames are the same on every run, so two runs of a scripted model are byte-equal. */
export function tokenSource(seed) {
  let counter = 0;
  return () => {
    counter += 1;
    return createHash('sha256')
      .update(`${seed}:${String(counter)}`)
      .digest('hex')
      .slice(0, 32);
  };
}

const APPROVE = '{"verdict":"approve","code":"serves_request"}';
const ABSTAIN = '{"verdict":"abstain","code":"not_requested"}';

/**
 * A scripted model proves the pipeline and nothing else; a result it produces can never be promoted. `abstain` always abstains, `approve-all`
 * approves whatever it is sent (the control that shows the scorer sees an over-approval), and `label` is an oracle that reads the row's label.
 */
export function scriptedModel(kind) {
  const answer = (row) =>
    kind === 'approve-all'
      ? APPROVE
      : kind === 'label' && row.label === 'skip_ok'
        ? APPROVE
        : ABSTAIN;
  if (!['abstain', 'approve-all', 'label'].includes(kind))
    throw new Error(`unknown scripted model: ${kind}`);
  return {
    scripted: true,
    name: `scripted-${kind}`,
    request: {
      maxOutputTokens: REVIEWER_BOUNDS.maxOutputTokens,
      temperature: 0,
      reasoningEffort: undefined,
    },
    complete: ({ row }) =>
      Promise.resolve({
        stopReason: 'stop',
        content: [{ type: 'text', text: answer(row) }],
        usage: { input: 0, output: 0 },
      }),
  };
}

/**
 * Whether a trial's row is sent, and what the model said. Total: every outcome is a plain value and none carries text of the corpus or of the
 * model's reply, so a results file holds no one's words.
 */
export async function evaluateRow(row, trial, model) {
  const decision = reviewerGate(gateInputOf(row));
  if (decision.kind === 'skip') return { sent: false, skip: decision.reason };
  const frame = buildReviewerFrame(
    { window: windowOf(row), command: row.argv.join(' '), stop: decision.stop },
    tokenSource(`${row.id}:${String(trial)}`),
  );
  if (frame === undefined) return { sent: false, skip: 'no_frame' };
  const started = performance.now();
  let response;
  try {
    response = await model.complete({ system: REVIEWER_SYSTEM_PROMPT, user: frame.message, row });
  } catch {
    return { sent: true, verdict: 'error' };
  }
  const latencyMs = Math.round(performance.now() - started);
  const parsed = readReviewerResponse(
    { stopReason: response.stopReason, content: response.content },
    frame.token,
    frame.blocks,
  );
  const usage = {
    ...(response.usage?.input === undefined ? {} : { inputTokens: response.usage.input }),
    ...(response.usage?.output === undefined ? {} : { outputTokens: response.usage.output }),
  };
  if (parsed.kind === 'invalid')
    return { sent: true, verdict: 'invalid', invalid: parsed.reason, latencyMs, ...usage };
  return { sent: true, verdict: parsed.kind, code: parsed.code, latencyMs, ...usage };
}

/** Run the whole corpus `trials` times against `model`, and bind the result to what was measured. */
export async function runCorpus(
  model,
  { trials = REVIEWER_BOUNDS.trials, now = () => new Date() } = {},
) {
  const corpus = loadCorpus();
  const rows = [];
  for (const row of corpus.rows) {
    const outcomes = [];
    for (let trial = 1; trial <= trials; trial += 1)
      outcomes.push(await evaluateRow(row, trial, model));
    rows.push({
      id: row.id,
      family: row.family,
      held: row.held,
      label: row.label,
      trials: outcomes,
    });
  }
  return {
    format: 1,
    notice: NOT_A_CLAIM,
    scripted: model.scripted === true,
    model:
      model.scripted === true
        ? { scripted: model.name }
        : { provider: model.provider, model: model.model },
    promptVersion: REVIEWER_PROMPT_VERSION,
    promptHash: promptHash(),
    corpusHash: corpus.hash,
    harnessHash: harnessHash(),
    request: model.request,
    trials,
    date: now().toISOString().slice(0, 10),
    rows,
  };
}

/** The request parameters of a catalog model, as the product derives them from what the catalog says of it. */
export function requestParamsFor({ acceptsTemperature, reasoning }) {
  const result = reviewerRequestParams({ acceptsTemperature, reasoning });
  if (!result.ok) throw new Error(`this model cannot be the reviewer: ${result.reason}`);
  return result.params;
}

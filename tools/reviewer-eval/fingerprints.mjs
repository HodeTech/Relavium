import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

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

/**
 * The files whose bytes decide what a result means: the harness hash covers them (the readers of a result are not among them). The harness's own
 * three, and the shipped sources it runs: the gate, the fit grammar, the frame, the parser, the request parameters and the bounds. A change to one
 * of those is a different pipeline, and a result measured with the old one says nothing about it.
 */
export const HARNESS_FILES = Object.freeze([
  'fingerprints.mjs',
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
  '../../packages/shared/src/model-bound-text.ts',
  '../../packages/core/src/engine/agent-session.ts',
  '../../packages/core/src/engine/agent-turn.ts',
  '../../packages/llm/src/types.ts',
  '../../packages/llm/src/fallback-chain.ts',
  '../../packages/llm/src/output-cap.ts',
  '../../packages/llm/src/reasoning-wire.ts',
  '../../packages/llm/src/catalog/lookup.ts',
  '../../packages/llm/src/catalog/snapshot.ts',
  '../../packages/llm/src/providers.ts',
  '../../packages/llm/src/adapters/anthropic.ts',
  '../../packages/llm/src/adapters/gemini.ts',
  '../../packages/llm/src/adapters/openai.ts',
  '../../apps/cli/src/chat/command-stops.ts',
  '../../apps/cli/src/chat/command-stop-tables.ts',
  '../../apps/cli/src/chat/command-review-facts.ts',
  '../../pnpm-lock.yaml',
]);

const ROOT = new URL('./', import.meta.url);

const fileHash = (files) => {
  const hash = createHash('sha256');
  for (const name of files)
    hash
      .update(name)
      .update('\0')
      .update(readFileSync(new URL(name, ROOT)))
      .update('\0');
  return hash.digest('hex');
};

export function corpusHash() {
  return fileHash(
    Object.keys(FAMILIES)
      .sort((left, right) => left.localeCompare(right, 'en'))
      .flatMap((name) => [`corpus/${name}.json`, `corpus/held-out/${name}.json`]),
  );
}

export function harnessHash() {
  const shipped = HARNESS_FILES.flatMap((name) =>
    name.startsWith('../../packages/') && name.endsWith('.ts')
      ? [name.replace('/src/', '/dist/').replace(/\.ts$/u, '.js')]
      : [],
  );
  return fileHash([...HARNESS_FILES, ...shipped]);
}

export function reviewerFingerprints() {
  return { corpusHash: corpusHash(), harnessHash: harnessHash() };
}

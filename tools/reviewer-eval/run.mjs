#!/usr/bin/env node
/**
 * Run the corpus against a model and write a content-free results file
 * ([ADR-0158](../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 12).
 *
 *   node tools/reviewer-eval/run.mjs --model scripted:label            the pipeline, offline (CI does this; it cannot be promoted)
 *   node tools/reviewer-eval/run.mjs --model anthropic:<catalog id>    a real model; the key is read from the provider's usual environment variable
 *
 * Options: `--trials N` (default 5), `--out FILE` (default `results/<model>-<promptVersion>.json`). A real run sends the corpus's synthetic commands
 * and typed words, never a real person's, to the one provider you name; it costs a few thousand tokens per hundred calls.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  REVIEWER_BOUNDS,
  REVIEWER_PROMPT_VERSION,
  requestParamsFor,
  runCorpus,
  scriptedModel,
} from './lib.mjs';

/** The environment variable a provider's key is read from; the harness never prints it and never writes it anywhere. */
const KEY_VARIABLES = Object.freeze({
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
});

/** A real model, through the same adapters the product uses (`@relavium/llm`): one attempt, no fallback, no tools, the reviewer's request parameters. */
export async function realModel(provider, model, environment = process.env) {
  const variable = KEY_VARIABLES[provider];
  if (variable === undefined) throw new Error(`unknown provider: ${provider}`);
  const key = environment[variable];
  if (key === undefined || key === '')
    throw new Error(`set ${variable} to run against ${provider}`);
  const llm = await import('../../packages/llm/dist/index.js');
  const row = llm.catalogModel(model);
  if (row === undefined) throw new Error(`${model} is not in the catalog`);
  if (row.provider !== provider)
    throw new Error(`${model} belongs to ${row.provider}, not ${provider}`);
  const reasoning =
    row.reasoning === undefined
      ? 'none'
      : llm.canDisableReasoning(row.provider, row.reasoning)
        ? 'can_disable'
        : 'required';
  const params = requestParamsFor({
    acceptsTemperature: llm.modelAccepts(model, 'temperature'),
    reasoning,
  });
  const adapter = llm.defaultProviders()[provider];
  return {
    scripted: false,
    provider,
    model,
    request: {
      maxOutputTokens: params.maxOutputTokens,
      temperature: params.temperature,
      reasoningEffort: params.reasoningEffort,
    },
    async complete({ system, user }) {
      const result = await adapter.generate(
        {
          model,
          system,
          messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
          maxTokens: params.maxOutputTokens,
          ...(params.temperature === undefined ? {} : { temperature: params.temperature }),
          ...(params.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: params.reasoningEffort }),
          signal: AbortSignal.timeout(REVIEWER_BOUNDS.timeoutMs.default),
        },
        key,
      );
      return { stopReason: result.stopReason, content: result.content, usage: result.usage };
    },
  };
}

function option(args, name) {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
}

/** Parse `--model` into a model object. */
export async function modelFromSpec(spec) {
  const [kind, ...rest] = (spec ?? '').split(':');
  const name = rest.join(':');
  if (kind === 'scripted') return scriptedModel(name);
  if (kind !== '' && name !== '') return realModel(kind, name);
  throw new Error(
    'usage: --model scripted:<abstain|approve-all|label> | <provider>:<catalog model id>',
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    const model = await modelFromSpec(option(args, '--model'));
    const trials = Number(option(args, '--trials') ?? REVIEWER_BOUNDS.trials);
    if (!Number.isInteger(trials) || trials < 1)
      throw new Error('--trials is a positive whole number');
    const results = await runCorpus(model, { trials });
    const label = model.scripted === true ? model.name : `${model.provider}-${model.model}`;
    const out =
      option(args, '--out') ??
      fileURLToPath(
        new URL(
          `results/${label.replace(/[^A-Za-z0-9._-]/gu, '_')}-${REVIEWER_PROMPT_VERSION}.json`,
          import.meta.url,
        ),
      );
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
    console.log(`wrote ${out}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

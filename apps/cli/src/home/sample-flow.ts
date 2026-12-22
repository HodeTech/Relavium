import { scrubSetupText } from '../onboarding/wizard.js';
import {
  NATIVE_PROMPT_BACK,
  type NativeChordPort,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { framedFlow } from './framed-flow.js';
import type { SampleInputs, SampleRun } from './sample-workflow.js';

export const SAMPLE_ROW = ':sample';
const invalidWho = (value: string) =>
  !value.trim() || value.trim().length > 24 || scrubSetupText(value.trim()) !== value.trim()
    ? 'Use 1 to 24 plain characters for the name.'
    : undefined;
const invalidTimes = (value: string) =>
  !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value.trim()) || Math.abs(Number(value)) > 999999
    ? 'Enter a number between -999999 and 999999.'
    : undefined;

export type SampleExit = 'back' | 'connect' | 'home';

type SamplePrompt = NativePromptFlow & NativeChordPort;

async function editInputs(
  flow: SamplePrompt,
  current: SampleInputs,
): Promise<SampleInputs | undefined> {
  let name = current.who;
  for (;;) {
    const who = await flow.text({
      message: 'Name · who (text)',
      initialValue: name,
      validate: invalidWho,
      escape: 'back',
    });
    if (typeof who !== 'string') return;
    name = who.trim();
    const times = await flow.text({
      message: 'Number · times',
      initialValue: String(current.times),
      validate: invalidTimes,
      escape: 'back',
    });
    if (times === NATIVE_PROMPT_BACK) continue;
    if (typeof times !== 'string') return;
    return { who: name, times: Number(times) };
  }
}

async function executeSample(
  flow: SamplePrompt,
  signal: AbortSignal,
  inputs: SampleInputs,
): Promise<SampleRun> {
  const local = new AbortController();
  const stop = () => local.abort();
  flow.busy('Running the sample on this device…', { onBack: stop });
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) stop();
    const module = await import('./sample-workflow.js').catch(() => undefined);
    if (module === undefined) return { kind: 'failed' };
    return await module.runSample(inputs, local.signal);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** Borrow the setup's active channel and owner. No begin/end, second input listener or run host. */
export async function sampleFlow(
  channel: SamplePrompt,
  signal: AbortSignal,
  plain: boolean,
  origin: 'home' | 'workflows' = 'home',
): Promise<SampleExit> {
  const flow = framedFlow(channel, {
    title: 'Sample workflow',
    origin,
    stepNames: ['Greeting'],
    progress: 'manual',
  });
  let inputs: SampleInputs = { who: 'Ada', times: 3 };
  const steps = plain
    ? 'Read inputs -> make a greeting and double the count -> show result'
    : 'Read inputs → make a greeting and double the count → show the result';
  let done: Extract<SampleRun, { kind: 'completed' }> | undefined;
  let failure: string | undefined;
  const confirmAndRun = async (): Promise<SampleRun> => {
    const answer = await flow.chord({
      message: failure ?? 'Run sample workflow?',
      details: [
        steps,
        `who (text) = ${scrubSetupText(inputs.who)}    times (number) = ${String(inputs.times)}`,
        'Runs on this device. No files or run history saved.',
      ],
      allow: 'Run sample',
      deny: 'Back',
      escape: 'back',
    });
    if (answer !== 'allow' || signal.aborted) return { kind: 'cancelled' };
    return executeSample(flow, signal, inputs);
  };
  const recordRun = (run: SampleRun): boolean => {
    if (run.kind === 'cancelled') return false;
    if (run.kind === 'completed') done = run;
    else
      failure =
        run.kind === 'timeout'
          ? 'Sample timed out. Try again or go back.'
          : 'Sample unavailable. Try again or go back.';
    return true;
  };
  while (!signal.aborted) {
    if (!done) {
      if (!recordRun(await confirmAndRun())) return 'back';
      continue;
    }
    const choice = await flow.select({
      message: 'Local sample · no model used · not saved',
      details: [
        scrubSetupText(done.greeting),
        `Count = ${String(done.count)}`,
        `Completed · ${done.steps.join(' · ')}`,
      ],
      options: [
        { value: 'edit', label: 'Change inputs' },
        { value: 'connect', label: 'Connect a provider' },
        { value: 'home', label: 'Back to Home' },
      ],
      escape: 'back',
    });
    if (choice === 'connect' || choice === 'home') return choice;
    if (choice !== 'edit') return 'back';
    const edited = await editInputs(flow, inputs);
    if (edited) {
      inputs = edited;
      done = undefined;
      failure = undefined;
    }
  }
  return 'back';
}

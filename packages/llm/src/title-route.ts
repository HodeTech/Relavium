import type { LlmProvider, LlmRequest } from './types.js';
import type { ProfiledRouteBinding } from './adapters/profiled-route-call.js';
import { CHAT_TITLE_BYTES, CHAT_TITLE_OUTPUT_TOKENS, utf8ByteLength } from '@relavium/shared';

// Transport evidence only. The host must independently prove local execution,
// operator choice and current billing at reservation and native handoff.
interface TitleTransport {
  readonly model: string;
  readonly output: number;
}
const localChat = new WeakMap<LlmProvider, TitleTransport>();
const governed = new WeakMap<LlmProvider, TitleTransport>();

export function noteTitleTransport(provider: LlmProvider, binding: ProfiledRouteBinding): void {
  if (
    binding.credentialMode === 'none' &&
    binding.fetchChecksBeforeDispatch === true &&
    binding.profile.protocol === 'openai-chat' &&
    /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?(?:\/[^?#\\]*)?$/u.test(binding.baseUrl)
  )
    localChat.set(provider, {
      model: binding.model,
      output: Math.min(
        CHAT_TITLE_OUTPUT_TOKENS,
        binding.outputLimit ?? CHAT_TITLE_OUTPUT_TOKENS,
        binding.accountOutputLimit ?? CHAT_TITLE_OUTPUT_TOKENS,
      ),
    });
}

export function noteGovernedTitleRoute(raw: LlmProvider, adapter: LlmProvider): void {
  const facts = localChat.get(raw);
  if (facts !== undefined) governed.set(adapter, facts);
}

export function supportsChatTitle(provider: LlmProvider, model: string): boolean {
  return chatTitleOutputLimit(provider, model) !== undefined;
}

/** A positive ceiling only on the exact qualified deployment, before any quote. */
export function chatTitleOutputLimit(provider: LlmProvider, model: string): number | undefined {
  const facts = governed.get(provider);
  if (facts?.model === model && Number.isSafeInteger(facts.output) && facts.output > 0)
    return facts.output;
  return undefined;
}

export function validTitleWire(provider: LlmProvider, req: LlmRequest): boolean {
  // The chain projects a single owned cap plan. Do not allow a second
  // selection or a different ceiling to reach the quote or the wire.
  const plans = req.preparedOutputCaps;
  const first = req.messages[0];
  const part = first?.content[0];
  return (
    supportsChatTitle(provider, req.model) &&
    req.exactOneShot === true &&
    req.temperature === 0 &&
    !!req.system &&
    req.messages.length === 1 &&
    first?.role === 'user' &&
    first.content.length === 1 &&
    part?.type === 'text' &&
    part.text.length > 0 &&
    part.text.length <= CHAT_TITLE_BYTES &&
    utf8ByteLength(part.text) <= CHAT_TITLE_BYTES &&
    req.maxTokens !== undefined &&
    Number.isSafeInteger(req.maxTokens) &&
    req.maxTokens > 0 &&
    (plans === undefined ||
      (plans.length === 1 &&
        plans[0]?.mappedValue === req.maxTokens &&
        plans[0].effectiveCap === req.maxTokens)) &&
    req.maxTokens <= (chatTitleOutputLimit(provider, req.model) ?? 0) &&
    !req.tools?.length &&
    req.toolChoice === undefined &&
    req.outputModalities === undefined &&
    req.reasoningEffort === undefined &&
    req.responseFormat === undefined &&
    req.stopSequences === undefined &&
    req.providerOptions === undefined &&
    !req.cache?.enabled
  );
}

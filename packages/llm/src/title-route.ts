import type { LlmProvider, LlmRequest } from './types.js';
import type { ProfiledRouteBinding } from './adapters/profiled-route-call.js';
import { CHAT_TITLE_BYTES, CHAT_TITLE_OUTPUT_TOKENS, utf8ByteLength } from '@relavium/shared';

// Transport evidence only. The host must independently prove local execution,
// operator choice and current billing at reservation and native handoff.
const localChat = new WeakMap<LlmProvider, string>();
const governed = new WeakMap<LlmProvider, string>();

export function noteTitleTransport(provider: LlmProvider, binding: ProfiledRouteBinding): void {
  if (
    binding.credentialMode === 'none' &&
    binding.fetchChecksBeforeDispatch === true &&
    binding.profile.protocol === 'openai-chat' &&
    /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?(?:\/[^?#\\]*)?$/u.test(binding.baseUrl)
  )
    localChat.set(provider, binding.model);
}

export function noteGovernedTitleRoute(raw: LlmProvider, adapter: LlmProvider): void {
  const model = localChat.get(raw);
  if (model !== undefined) governed.set(adapter, model);
}

export function supportsChatTitle(provider: LlmProvider, model: string): boolean {
  return governed.get(provider) === model;
}

export function validTitleWire(provider: LlmProvider, req: LlmRequest): boolean {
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
    req.maxTokens > 0 &&
    req.maxTokens <= CHAT_TITLE_OUTPUT_TOKENS &&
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

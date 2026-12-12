import {
  modelAccepts,
  toolProtocolRestriction,
  type LlmProvider,
  type ProviderId,
} from '@relavium/llm';

export const MODEL_WITHOUT_TOOLS = 'This model does not support tool calls.';

/** A private target may reuse a native model ID without inheriting its official capabilities. */
export function nativeToolRestriction(
  provider: ProviderId,
  model: string,
  protocol: LlmProvider['officialProtocol'],
  catalogAuthoritative: boolean,
): string | undefined {
  if (!catalogAuthoritative) return undefined;
  return (
    toolProtocolRestriction(provider, model, protocol) ??
    (modelAccepts(model, 'toolCall') ? undefined : MODEL_WITHOUT_TOOLS)
  );
}

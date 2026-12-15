import { inferProviderFromModel } from '../chat/default-agent.js';
import { chatWebRecipients } from '../chat/http-review.js';
import { legacyDefaultModel } from '../engine/chat-model-membership.js';
import { bindSessionModelDeployment, type ProviderResolver } from '../engine/providers.js';
import { CliError } from '../process/cli-error.js';
import type { NextChatSettings } from './next-chat-facts.js';

/** Bare Home has no active model session. A live-only legacy match
 * needs a credential probe, so withhold it until explicitly selected. */
export function homeWebRecipients(
  {
    defaultModel,
    defaultProvider,
    defaultDeployment,
  }: Pick<NextChatSettings, 'defaultModel' | 'defaultProvider' | 'defaultDeployment'>,
  home: string,
  providers: ProviderResolver,
) {
  if (!defaultModel) return undefined;
  try {
    const legacy =
      defaultProvider === undefined ? legacyDefaultModel(defaultModel, home) : undefined;
    const model = legacy?.modelId ?? defaultModel;
    const provider = defaultProvider ?? legacy?.provider ?? inferProviderFromModel(model);
    if (!provider) return undefined;
    return chatWebRecipients(
      { provider, model },
      bindSessionModelDeployment(providers, defaultDeployment),
      'home',
    );
  } catch (error) {
    if (error instanceof CliError && error.code === 'invalid_invocation') return undefined;
    throw error;
  }
}

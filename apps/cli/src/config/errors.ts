import { join } from 'node:path';
import { CliError } from '../process/cli-error.js';

/**
 * A typed, **file-attributed** config error (error-handling.md: untrusted input fails with a
 * typed, user-facing validation error that names the offending file). Maps to exit `2`. The
 * `message` is user-safe — config files hold no secrets (config-spec.md), and the detail is a
 * TOML position or a Zod field path, never the file's contents.
 */
export class ConfigError extends CliError {
  readonly filePath: string;

  constructor(
    filePath: string,
    detail: string,
    opts?: { readonly cause?: unknown; readonly pathFree?: true },
  ) {
    super('config_error', opts?.pathFree === true ? detail : `${filePath}: ${detail}`, opts);
    this.name = 'ConfigError';
    this.filePath = filePath;
  }
}

export const UNREADABLE_BUDGET =
  'Cannot verify the token budget. The current settings could not be read.';

export function budgetAdmissionError(message = UNREADABLE_BUDGET): ConfigError {
  return new ConfigError(
    '',
    message +
      ' No message was sent. Check the chat budget, configuration files and saved usage before retrying.',
    { pathFree: true },
  );
}

/** These known operator settings use fixed copy and never retain an authored path or cause. */
export class OperatorConfigError extends ConfigError {
  constructor(
    setting:
      | 'chat_http'
      | 'standard_env_key_consent'
      | 'keychain_unavailable_acknowledged'
      | 'auto_risks_accepted',
    placement: boolean,
    standardChatConfig = false,
    domainIndex?: number,
  ) {
    const prefix =
      setting === 'chat_http' ? '[chat_http].allowed_domains' : `[preferences].${setting}`;
    const repair =
      setting === 'chat_http'
        ? placement
          ? 'Remove the entire [chat_http] table from project/workspace config. Set it only in the selected global config.'
          : 'Use up to 128 exact public DNS names without URLs or ports, or remove the [chat_http] table from the selected global config.'
        : placement
          ? 'Remove it from project/workspace config and configure it only in the selected global config.'
          : setting === 'standard_env_key_consent'
            ? 'Use only anthropic = "ANTHROPIC_API_KEY", openai = "OPENAI_API_KEY", gemini = "GEMINI_API_KEY", or deepseek = "DEEPSEEK_API_KEY"; remove invalid entries from the selected global config.'
            : setting === 'auto_risks_accepted'
              ? 'Set it to a whole number of at least 1, or remove it from the selected global config.'
              : 'Set it to true or false, or remove it from the selected global config.';
    const file = standardChatConfig ? join('~', '.relavium', 'config.toml') + ' — ' : '';
    const position = domainIndex === undefined ? '' : '[' + String(domainIndex) + ']';
    super('', `${file}${prefix}${position} is invalid. ${repair}`, { pathFree: true });
    this.name = 'OperatorConfigError';
  }
}

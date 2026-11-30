import type { ResolvedInstructionsConfig, ResolvedSkillsConfig } from '../config/resolve.js';
import { CliError } from '../process/cli-error.js';
import type { InstructionConsentDelegate } from './loader.js';

export type InstructionsOption =
  | {
      readonly mode: 'off';
      readonly reason: 'by_choice' | 'disabled' | 'not_applicable';
      readonly extraFiles?: readonly string[];
    }
  | {
      readonly mode: 'interactive';
      readonly config: ResolvedInstructionsConfig;
      readonly confirm: InstructionConsentDelegate;
      readonly skills?: ResolvedSkillsConfig;
    }
  | {
      readonly mode: 'headless' | 'trust_flag';
      readonly config: ResolvedInstructionsConfig;
      readonly skills?: ResolvedSkillsConfig;
    };

export const noInstructions = {
  mode: 'off',
  reason: 'not_applicable',
} as const satisfies InstructionsOption;

export interface InstructionFlags {
  readonly noInstructions?: boolean;
  readonly trustInstructions?: boolean;
}

export function assertInstructionFlags(flags: InstructionFlags): void {
  if (flags.noInstructions === true && flags.trustInstructions === true)
    throw new CliError(
      'invalid_invocation',
      '--no-instructions and --trust-instructions cannot be used together.',
    );
}

export function instructionsOptionFor(
  config: ResolvedInstructionsConfig,
  flags: InstructionFlags,
  confirm: InstructionConsentDelegate | undefined,
  skills?: ResolvedSkillsConfig,
): InstructionsOption {
  assertInstructionFlags(flags);
  if (flags.noInstructions === true)
    return { mode: 'off', reason: 'by_choice', extraFiles: config.extraFiles };
  if (!config.enabled) return { mode: 'off', reason: 'disabled', extraFiles: config.extraFiles };
  const settings = { config, ...(skills === undefined ? {} : { skills }) };
  if (flags.trustInstructions === true) return { mode: 'trust_flag', ...settings };
  if (confirm === undefined) return { mode: 'headless', ...settings };
  return { mode: 'interactive', ...settings, confirm };
}

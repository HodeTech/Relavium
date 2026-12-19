/** Fixed shell guidance. None of the suggestions depend on rejected
 * arguments, file contents or provider-generated diagnostics. */
export const shellGuidance = {
  command: 'Unknown command. See relavium --help for available commands.',
  option: 'Unknown option. See relavium --help, then open help for the command.',
  run: 'Run not found. List saved runs with relavium list --runs.',
  key: 'No provider key configured. Use relavium provider set-key <name>.',
  unsupported:
    'Account model listing is unavailable. Inspect published choices with relavium models.',
  connection:
    'Check the provider connection and review relavium provider checks before trying again.',
} as const;

export function parserGuidance(message: string) {
  if (message.startsWith('error: unknown command ')) return shellGuidance.command;
  if (message.startsWith('error: unknown option ')) return shellGuidance.option;
  return;
}

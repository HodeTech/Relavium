/** Fixed shell guidance. None of the suggestions depend on rejected
 * arguments, file contents or provider-generated diagnostics. */
export const shellGuidance = {
  command: 'Unknown command. See relavium --help for available commands.',
  option: 'Unknown option. See relavium --help, then open help for the command.',
  run: 'Run not found. List saved runs with relavium list --runs.',
  key: 'Use relavium provider set-key <name> with the key on stdin.',
  route: 'Check this route with relavium provider refresh <id> --route <route>.',
  unsupported: 'Inspect published choices with relavium models.',
  listing: 'Check the endpoint and whether this account can list models.',
  connection: 'Check this connection and review relavium provider checks.',
} as const;

export function parserGuidance(message: string) {
  if (message.startsWith('error: unknown command ')) return shellGuidance.command;
  if (message.startsWith('error: unknown option ')) return shellGuidance.option;
  return undefined;
}

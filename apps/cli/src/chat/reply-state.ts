/** Display only. Never add the notice to messages or infer whether a tool effect succeeded. */
export function replyNotice(reason: string, visible: boolean, tools: boolean): string | undefined {
  if (reason === 'length')
    return (
      (visible ? 'Incomplete answer.' : 'No reply text.') +
      ' The output limit was reached. Check /cost and any effects. You can ask “Give only missing items from available evidence, without tools.” A new request may cost money.'
    );
  if (reason === 'content_filter')
    return (
      (visible ? 'Incomplete answer.' : 'No reply text.') +
      ' The provider applied a content filter.'
    );
  if (reason === 'error' || reason === 'tool_use')
    return (
      (visible ? 'Incomplete answer.' : 'No reply text.') +
      ' The model did not finish its reply. Check /details and /cost before continuing.'
    );
  if (reason !== 'stop' || visible) return undefined;
  return tools
    ? 'No final reply after tools. Check /details and /cost before asking for a short summary from available evidence.'
    : 'The model finished without reply text.';
}

/** A slash followed by another path segment, a filename suffix or a dot directory starts a prompt. */
export function isAbsolutePathPrompt(text: string): boolean {
  const token = /^\/\S+/u.exec(text.trimStart())?.[0];
  return token !== undefined && /[/.]/u.test(token.slice(1));
}

/** Keep bare slash words on the command route, including unknown words and their diagnostics. */
export function isSlashCommandLine(text: string): boolean {
  return text.trimStart().startsWith('/') && !isAbsolutePathPrompt(text);
}

/** Parse before palette matching, recall, attachment expansion or skill lookup.
 * Keep control separators for the editor to reject, including a final LF. */
export function renameArgument(raw: string): string | undefined {
  const line = raw.trimStart();
  if (!/^\/rename(?=$|\s)/u.test(line)) return undefined;
  return line.slice('/rename'.length).replace(/^ +/u, '');
}

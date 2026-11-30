const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** The same decode is used for a current snapshot and a checked approved baseline. */
export function decodeInstructionText(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return UTF8.decode(bytes).replaceAll('\r\n', '\n');
  } catch {
    return undefined;
  }
}

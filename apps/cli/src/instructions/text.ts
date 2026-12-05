const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Hold original byte boundaries for the Skills header before normalizing a projection. */
export function decodeInstructionBytes(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return UTF8.decode(bytes);
  } catch {
    return undefined;
  }
}

/** The same decode is used for a current snapshot and a checked approved baseline. */
export function decodeInstructionText(bytes: Uint8Array): string | undefined {
  const text = decodeInstructionBytes(bytes);
  return text === undefined ? undefined : normalizeInstructionText(text);
}

export function normalizeInstructionText(text: string): string {
  return text.replace(/^\uFEFF/u, '').replaceAll('\r\n', '\n');
}

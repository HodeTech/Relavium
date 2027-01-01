/** Keep an estimate's qualifier and exact amount on one line, even at the last space. */
export function wrapEstimate(
  text: string,
  room: number,
  wrap: (grouped: string) => readonly string[],
): string[] {
  // A stored path or prompt may contain private-use characters. Never
  // decode a character that was already present in the input.
  if (!text.includes('Est. $')) return [...wrap(text)];
  const marker = ['\ue000', '\ue001'].find((item) => !text.includes(item));
  if (!marker) return [...wrap(text)];
  const grouped = text.replace(/Est\. \$\d{1,8}\.\d{4,8}/gu, (pair) =>
    pair.length > room ? pair : pair.replace(' ', marker),
  );
  const rows = wrap(grouped);
  return rows.map((row) => row.replaceAll('Est.' + marker + '$', 'Est. $'));
}

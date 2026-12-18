/** Keep an estimate's qualifier and exact amount on one line, even at the last space. */
export function wrapEstimate(
  text: string,
  room: number,
  wrap: (grouped: string) => readonly string[],
): string[] {
  const grouped = text.replace(/Est\. \$[0-9]{1,8}\.[0-9]{4,8}/gu, (pair) =>
    pair.length > room ? '' : pair.replace(' ', '\ue000'),
  );
  const rows = wrap(grouped);
  return rows.map((row) => row.replaceAll('Est.\ue000$', 'Est. $'));
}

/** Rows can repeat (especially separators). Key each by its content and
 * occurrence so adding an unrelated row doesn't change its identity. */
export function withRowKeys<T>(rows: readonly T[], text: (row: T) => string) {
  const counts = new Map<string, number>();
  return rows.map((row) => {
    const label = text(row);
    const occurrence = counts.get(label) ?? 0;
    counts.set(label, occurrence + 1);
    return { key: String(occurrence) + ':' + label, row };
  });
}

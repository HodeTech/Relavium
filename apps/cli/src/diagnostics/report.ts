import { DIAGNOSTIC_SITES, readDiagnosticLine, type DiagnosticRecord } from '@relavium/shared';
import { z } from 'zod';
import { check, count, id, MAX_PREVIEW, MAX_WINDOW } from './schema.js';

export const selection = z
  .object({
    recording: id,
    operation: count.positive().optional(),
    order: count.positive(),
    scope: z.enum(['incident', 'operation', 'window']),
    environment: z.boolean(),
  })
  .strict();
export type Selection = z.infer<typeof selection>;
export const line = z
  .string()
  .max(1024)
  .refine((value) => readDiagnosticLine(value) !== undefined);
export const evidence = z
  .object({
    lines: z.array(line).min(1).max(MAX_WINDOW),
    environment: z.boolean(),
    gaps: z.boolean(),
    unconfirmed: z.boolean(),
    omitted: count,
  })
  .strict();
export type Evidence = z.infer<typeof evidence>;
export const pageSize = 32;
export function row(text: string) {
  const record = readDiagnosticLine(text);
  check(record);
  return record;
}
export function deliveryWord(value: DiagnosticRecord['delivery']) {
  return value === 'not_sent' ? 'not sent' : (value ?? 'unknown');
}
export function isError(record: DiagnosticRecord) {
  return DIAGNOSTIC_SITES[record.site][0] !== 'warn';
}
function number(map: Map<number, number>, key: number) {
  const value = map.get(key) ?? map.size + 1;
  map.set(key, value);
  return value;
}

function eventDetails(
  event: DiagnosticRecord,
  operations: Map<number, number>,
  streams: Map<number, number>,
) {
  const details: string[] = [];
  if (event.operation !== undefined)
    details.push('Operation ' + String(number(operations, event.operation)));
  if (event.attempt !== undefined) details.push('Attempt ' + String(event.attempt));
  if (event.occurrence !== undefined) details.push('Occurrence ' + String(event.occurrence));
  if (event.stage) details.push('Stage ' + event.stage);
  if (event.stream !== undefined && event.event)
    details.push('Stream ' + String(number(streams, event.stream)) + ' · ' + event.event);
  if (event.recovery) details.push('Recovery ' + event.recovery);
  return details;
}
/** Only approved wording and technical fields enter the support copy.
 * Use fresh numbers, relative seconds and no file or recording identifier. */
export function reportText(input: Evidence) {
  const view = evidence.parse(input);
  const rows = view.lines.map(row);
  const first = rows[0];
  check(first);
  const header = ['Relavium support report'];
  if (view.environment)
    header.push('CLI ' + first.product + ' · Node ' + first.node + ' · ' + first.platform);
  else header.push('Environment omitted');
  header.push(
    String(rows.length) +
      (rows.length === 1 ? ' event' : ' events') +
      ' · ' +
      String(input.omitted) +
      ' other valid events omitted',
    view.gaps ? 'Gaps detected. Events may be missing.' : 'No known gaps in the saved rows.',
  );
  if (view.unconfirmed) header.push('The end of this recording is unconfirmed.');
  const operations = new Map<number, number>();
  const streams = new Map<number, number>();
  const origin = Date.parse(first.utc);
  let previous = 0;
  for (const event of rows) {
    check(
      event.order > previous &&
        event.product === first.product &&
        event.node === first.node &&
        event.platform === first.platform,
    );
    previous = event.order;
    const [level, component, operation, description] = DIAGNOSTIC_SITES[event.site];
    const elapsed = (Date.parse(event.utc) - origin) / 1000;
    header.push(
      '',
      (elapsed >= 0 ? '+' + String(elapsed) + ' s' : 'Time unknown') +
        ' · ' +
        level +
        ' · ' +
        component +
        ' · ' +
        operation,
      event.site,
      description,
    );
    const details = eventDetails(event, operations, streams);
    if (details.length) header.push(details.join(' · '));
    header.push('Delivery ' + deliveryWord(event.delivery));
  }
  header.push('', 'Check existing work before repeating an operation.', '');
  const text = header.join('\n');
  check(Buffer.byteLength(text) <= MAX_PREVIEW, 'quota');
  return text;
}

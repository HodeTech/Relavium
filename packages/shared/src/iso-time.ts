import { z } from 'zod';

// Historical clocks could omit seconds. UTC-only fields stay UTC-only.
export const utcTime = z.union([z.iso.datetime(), z.iso.datetime({ precision: -1 })]);
export const offsetTime = z.union([
  z.iso.datetime({ offset: true }),
  z.iso.datetime({ offset: true, precision: -1 }),
]);

// Older event and session writers also used ISO basic offsets. Validate a
// normalized copy and retain the exact timestamp for identity and replay.
export const isoTimestamp = z
  .string()
  .refine(
    (text) => offsetTime.safeParse(text.replace(/([+-]\d\d)(\d\d)$/u, '$1:$2')).success,
    'expected an ISO timestamp with a time zone',
  );

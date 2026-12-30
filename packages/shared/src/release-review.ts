/** ADR-0288. A release always uses the same operation: read the five
 * originals, compare the first two integers and verify all five readings.
 * Array order fixes both section priority and the spare allocation rule. */
import { z } from 'zod';

const id = z
  .string()
  .max(96)
  .regex(/^[a-z0-9][a-z0-9_-]*$/u);
const original = z
  .object({
    member: id,
    version: id,
    unit: id,
    value: z.number().int().safe(),
  })
  .strict();
const position = z.object({ id, originals: z.array(original).length(5) }).strict();
export const ReleaseReviewSchema = z
  .object({
    operation: id,
    inventory: id,
    recipient: id,
    sections: z
      .array(
        z
          .object({
            id,
            source: position,
            comparisons: z.array(position).length(8),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict()
  .refine((plan) => {
    const sections = new Set<string>(),
      rows = new Set<string>(),
      members = new Set<string>();
    for (const section of plan.sections) {
      if (
        sections.has(section.id) ||
        section.source.originals[0]?.value !== section.source.originals[1]?.value
      )
        return false;
      sections.add(section.id);
      for (const row of [section.source, ...section.comparisons]) {
        if (rows.has(row.id)) return false;
        rows.add(row.id);
        for (const item of row.originals) {
          if (members.has(item.member) || item.unit !== row.originals[0]?.unit) return false;
          members.add(item.member);
        }
      }
    }
    return true;
  }, 'Expected distinct sections, assignments and original members with matching units and an equal source pair.');
export type ReleaseReview = z.infer<typeof ReleaseReviewSchema>;
export type ReleaseRow = ReleaseReview['sections'][number]['source'];
export type ReleaseObservation = ReleaseRow['originals'][number];
export const ReleaseReturnSchema = z
  .object({
    observations: z.array(original).max(5),
    verdict: z.enum(['equal', 'different', 'incomplete']),
  })
  .strict();

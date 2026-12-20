import { isReservedProviderId, PROVIDER_ID_PATTERN } from './constants.js';

/** Keep the authored (Zod 3) and portable (Zod 4) schemas native to their
 * parsers while applying the same identity rules and diagnostics. */
export function providerIdentitySchema<Schema>(text: {
  regex(
    pattern: RegExp,
    message: string,
  ): {
    refine(check: (id: string) => boolean, message: string): Schema;
  };
}): Schema {
  return text
    .regex(
      PROVIDER_ID_PATTERN,
      'Use 2–32 lowercase ASCII letters, digits or hyphens, starting with a letter or digit.',
    )
    .refine((id) => !isReservedProviderId(id), 'Choose an ID outside the reserved namespaces.');
}

import type { KittyKeyboardOptions } from 'ink';

/** Ink owns push/pop and suspension. Use the optional progressive enhancement
 * directly on interactive TTYs: Ink's auto query can reach its normal input
 * reader as draft text (and can replay input received during the query).
 * Legacy terminals retain their existing key encoding. */
export const CHAT_KEYBOARD_OPTIONS: KittyKeyboardOptions = {
  mode: 'enabled',
  flags: ['disambiguateEscapeCodes'],
};

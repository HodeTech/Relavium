import type { AutoRisksMember, AutoRisksWriteResult } from '../chat/auto-risks-text.js';

/** What a fake acceptance records: how often the closed setter was asked, and whether the current text is accepted now. */
export interface AutoRisksFake extends AutoRisksMember {
  readonly writes: () => number;
}

/**
 * A fake of the `/mode` popup's view of the acceptance (ADR-0174 §3): `accepted` the live value, `result` what the closed setter answers (a
 * refusal names its closed reason). A successful `accept` makes the value accepted, as the real one does.
 */
export function autoRisksFake(
  options: {
    readonly accepted?: boolean;
    readonly stored?: number | undefined;
    readonly result?: AutoRisksWriteResult;
    readonly exists?: boolean;
  } = {},
): AutoRisksFake {
  let accepted = options.accepted ?? true;
  let writes = 0;
  return {
    accepted: () => accepted,
    stored: () => options.stored,
    file: () => '~/.relavium/config.toml',
    fileExists: () => options.exists ?? true,
    accept: () => {
      writes += 1;
      const result = options.result ?? { kind: 'saved', durability: 'confirmed' };
      if (result.kind === 'saved') accepted = true;
      return result;
    },
    writes: () => writes,
  };
}

import { secretShapedRanges } from '@relavium/core';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';

const secret = (text: string) =>
  secretShapedRanges(text).length > 0 || untrustedSecretMaskRanges(text).length > 0;

/** Keep shaping marks inside words and emoji, but inspect both spellings
 * for secrets. Never strip bidi controls to make unsafe text acceptable. */
export function unsafeNetworkText(text: string) {
  const plain = text.replace(/(?:[\u200c-\u200d]|[\ufe0e-\ufe0f])/gu, '');
  return (
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(plain) ||
    secret(text) ||
    (plain !== text &&
      (secret(plain) ||
        /(?:^|[\s\p{P}])(?:[\u200c-\u200d]|[\ufe0e-\ufe0f])|[\u200c-\u200d](?:$|[\s\p{P}])|(?:[\u200c-\u200d]|[\ufe0e-\ufe0f]){3}/u.test(
          text,
        )))
  );
}

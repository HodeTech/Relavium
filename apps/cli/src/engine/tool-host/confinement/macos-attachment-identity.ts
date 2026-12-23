import type { BigIntStats } from 'node:fs';

export function macosAttachmentIdentity(value: Pick<BigIntStats, 'dev' | 'ino' | 'birthtimeNs'>) {
  return `${value.dev}:${value.ino}:${value.birthtimeNs}`;
}

import type { UndoCoverage } from '@relavium/core';

export const UNDO_REASON: Readonly<
  Record<Extract<UndoCoverage, { state: 'uncovered' }>['reason'], string>
> = {
  file_over_8_mib: 'file over 8 MiB',
  undo_off: 'undo is off',
  store_full: 'undo store full',
  store_unavailable: 'undo store unavailable',
  metadata_unverified: 'security metadata cannot be verified',
};

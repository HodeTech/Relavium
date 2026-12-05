import type { ConfinementState } from './state.js';

export function confinedCompletion(
  mechanism: Extract<ConfinementState, { kind: 'active' }>['mechanism'],
  receipt: string,
  exit: number,
): boolean {
  if (mechanism === 'seatbelt') return receipt === 'relavium-ready\n';
  const records = receipt.trim().split('\n');
  if (records.length !== 2) return false;
  try {
    const start: unknown = JSON.parse(records[0] ?? '');
    const end: unknown = JSON.parse(records[1] ?? '');
    return (
      typeof start === 'object' &&
      start !== null &&
      'child-pid' in start &&
      typeof start['child-pid'] === 'number' &&
      Number.isSafeInteger(start['child-pid']) &&
      start['child-pid'] > 0 &&
      typeof end === 'object' &&
      end !== null &&
      'exit-code' in end &&
      end['exit-code'] === exit
    );
  } catch {
    return false;
  }
}

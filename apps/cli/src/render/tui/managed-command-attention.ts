import type { ManagedCommandProgress } from '@relavium/shared';

export function formatManagedCommandAttention(
  progress: ManagedCommandProgress | undefined,
  offline?: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed',
): string {
  if (offline) {
    if (offline === 'install-failed')
      return 'Private install failed. Command not started. Check local engine cleanup before retrying.';
    if (offline === 'retired')
      return 'Offline environment removed. Command outcome unknown. Check before retrying.';
    const executionStatus = () => {
      if (progress) return 'Command exited with code ' + String(progress.exitCode) + '.';
      if (offline === 'not-sent') return 'Command not sent.';
      return 'Command outcome unknown.';
    };
    const status = executionStatus();
    return (
      status +
      ' No files applied. Check the local engine for jobs labeled dev.relavium.temporary-job before retrying.'
    );
  }
  const details =
    progress === undefined
      ? 'The outcome of the confined command needs verification.'
      : [
          `The confined command exited with code ${String(progress.exitCode)}.`,
          `${String(progress.confirmedWrites)} file ${progress.confirmedWrites === 1 ? 'write' : 'writes'} confirmed.`,
          ...(progress.publication === 'complete' ? [] : ['Publication needs verification.']),
          ...(progress.pendingWrite ? ['One later write needs verification.'] : []),
          ...(progress.cleanup === 'released' ? [] : ['Cleanup needs verification.']),
        ].join(' ');
  return `${details} Inspect the workspace before repeating the command.`;
}

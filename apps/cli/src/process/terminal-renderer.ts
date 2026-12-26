/**
 * Ink loads React's reconciler when the terminal modules first load. Its
 * development build retains a PerformanceMeasure per render task for the
 * lifetime of a CLI process. Load only the renderer here, after native
 * admission and before any command, child or plugin can run. Keep an
 * explicit profile (even an empty NODE_ENV belongs to the caller) and restore the caller's environment
 * before continuing, including on import failure.
 */
export function terminalRendererPreparation(
  environment: NodeJS.ProcessEnv,
  load: () => Promise<unknown> = () => import('../render/tui/text.js'),
  enterScreen?: () => void,
): () => Promise<void> {
  let pending: Promise<void> | undefined;
  const prepare = async () => {
    enterScreen?.();
    if (environment['NODE_ENV'] !== undefined) return;
    environment['NODE_ENV'] = 'production';
    try {
      await load();
    } finally {
      if (environment['NODE_ENV'] === 'production') delete environment['NODE_ENV'];
    }
  };
  return () => (pending ??= prepare());
}

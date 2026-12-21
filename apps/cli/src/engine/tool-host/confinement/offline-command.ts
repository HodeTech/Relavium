export function offlineCommand(argv: readonly string[]) {
  const exact = argv.join(' ');
  if (argv.some((arg) => !/^[a-zA-Z-]+$/u.test(arg))) return false;
  return (
    exact === 'tsc --noEmit' ||
    exact === 'vitest run' ||
    exact === 'pnpm test' ||
    /^pnpm run (?:test|lint|typecheck|format|build)$/u.test(exact) ||
    /^(?:pnpm )?turbo run (?:test|lint|typecheck|build)(?: (?:test|lint|typecheck|build)){0,3}$/u.test(
      exact,
    )
  );
}

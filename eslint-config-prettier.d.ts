// The installed preset ships plain CommonJS with no declarations. It only disables rules.
declare module 'eslint-config-prettier' {
  const preset: { rules: Record<string, 'off' | 0> };
  export default preset;
}

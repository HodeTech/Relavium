export default {
  entry: { 'catalog-contract-v1': 'src/engine/signed-catalog/publisher-contract.ts' },
  format: ['esm'],
  platform: 'neutral',
  target: 'node22',
  splitting: false,
  sourcemap: false,
  noExternal: [/./u],
  outExtension: () => ({ js: '.mjs' }),
};

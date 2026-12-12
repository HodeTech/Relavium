export default {
  entry: {
    'catalog-contract-v1': '../../tools/model-catalog/review-contract.mjs',
    'directory-seed': 'src/engine/signed-catalog/directory-seed.ts',
    'native-review': '../../tools/model-catalog/native-review.mjs',
  },
  external: ['node:crypto'],
  format: ['esm'],
  platform: 'neutral',
  target: 'node22',
  splitting: false,
  sourcemap: false,
  // esbuild otherwise includes path comments from the local pnpm store.
  esbuildOptions(options) {
    options.minifyWhitespace = true;
  },
  noExternal: [/./u],
  outExtension: () => ({ js: '.mjs' }),
};

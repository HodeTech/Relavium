import { register } from 'node:module';

if (process.env['RELAVIUM_USAGE_RUNTIME'] === undefined)
  register('../../engine/fixtures/ts-resolve-hook.mjs', import.meta.url);
else {
  // eslint-disable-next-line no-restricted-syntax -- fixed source fence for the causal child, not a product import
  await import(
    new URL('../../../../../tools/usage-coverage-controls/register.mjs', import.meta.url).href
  );
}

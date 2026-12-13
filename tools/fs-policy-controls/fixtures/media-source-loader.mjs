import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { aliases, rejectUnknownAlias } from '../../usage-coverage-controls/source-graph.mjs';

// Native regression children execute this checkout's sources, never stale workspace dist.
const rootUrl = new URL('../../../', import.meta.url);
const root = fileURLToPath(rootUrl);

/** @type {import('node:module').ResolveHook} */
export const resolve = (specifier, context, nextResolve) => {
  rejectUnknownAlias(specifier);
  if (Object.hasOwn(aliases, specifier))
    return { url: new URL(aliases[specifier], rootUrl).href, shortCircuit: true };
  if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL !== undefined) {
    const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
    if (existsSync(source)) return { url: source.href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
};

/** @type {import('node:module').LoadHook} */
export const load = (url, context, nextLoad) => {
  if (
    url.startsWith('file:') &&
    url.endsWith('.ts') &&
    fileURLToPath(url).startsWith(root) &&
    !url.includes('/node_modules/')
  ) {
    return {
      format: 'module',
      shortCircuit: true,
      source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    };
  }
  return nextLoad(url, context);
};

import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { URL } from 'node:url';

const sourceRoot = new URL('../../', import.meta.url).href;

export async function load(url, context, next) {
  if (!url.startsWith(sourceRoot) || !url.endsWith('.ts')) return next(url, context);
  const source = stripTypeScriptTypes(await readFile(new URL(url), 'utf8'));
  return { format: 'module', source, shortCircuit: true };
}

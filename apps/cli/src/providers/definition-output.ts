import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import {
  ProviderDefinitionV1Schema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { stringify as stringifyToml } from 'smol-toml';
import { stringify as stringifyYaml } from 'yaml';

import { MAX_CONFIG_BYTES } from '../config/load.js';
import { createReviewedExclusive, pinnedDirectoryGuard } from '../process/forced-write.js';

export type ProviderDefinitionFormat = 'toml' | 'yaml';

export function definitionFormatFromPath(path: string): ProviderDefinitionFormat | undefined {
  switch (extname(path).toLowerCase()) {
    case '.toml':
      return 'toml';
    case '.yaml':
    case '.yml':
      return 'yaml';
    default:
      return undefined;
  }
}

export function scaffoldProviderDefinition(id: string): ProviderDefinitionV1 {
  // example.com is reserved for documentation. Route approval remains a separate operation.
  return ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id,
    name: id,
    protocol: 'openai-chat',
    base_url: 'https://api.example.com/v1',
    auth: { mode: 'bearer' },
  });
}

export function renderProviderDefinition(
  definition: ProviderDefinitionV1,
  format: ProviderDefinitionFormat,
): string | undefined {
  const text =
    format === 'toml'
      ? stringifyToml(definition)
      : stringifyYaml(definition, { aliasDuplicateObjects: false, lineWidth: 0 });
  const content = text.endsWith('\n') ? text : text + '\n';
  return Buffer.byteLength(content, 'utf8') <= MAX_CONFIG_BYTES ? content : undefined;
}

/** The portable copy is complete before its destination becomes visible. */
export function publishProviderDefinition(
  path: string,
  content: string,
): 'written' | 'conflict' | 'commit_failed' {
  try {
    const parent = realpathSync.native(dirname(path));
    const admitted = lstatSync(parent, { bigint: true });
    if (!admitted.isDirectory() || admitted.ino === 0n) return 'commit_failed';
    const guardPath = pinnedDirectoryGuard(parent);
    createReviewedExclusive(
      join(parent, basename(path)),
      content,
      () => {
        guardPath();
        const current = lstatSync(parent, { bigint: true });
        if (
          !current.isDirectory() ||
          current.dev !== admitted.dev ||
          current.ino !== admitted.ino
        ) {
          throw new Error('The output directory changed during publication.');
        }
      },
      0o600,
    );
    return 'written';
  } catch (cause) {
    if (typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'EEXIST') {
      return 'conflict';
    }
    return 'commit_failed';
  }
}

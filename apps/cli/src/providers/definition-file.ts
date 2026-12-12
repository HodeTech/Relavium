import { createHash } from 'node:crypto';
import { extname, resolve } from 'node:path';
import { canonicalJson } from '@relavium/shared';
import { decodeRestrictedYaml, RestrictedYamlError } from '@relavium/core/restricted-yaml';
import {
  ProviderDefinitionV1Schema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { parse as parseToml } from 'smol-toml';
import { LineCounter, YAMLParseError } from 'yaml';
import type { z } from 'zod/v4';

import { readConfigRevision } from '../config/load.js';
import { containsProviderCredentialText } from './definition-text-safety.js';

const MAX_DEPTH = 12;
const MAX_DIAGNOSTICS = 20;
const INVALID_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype', '<<']);
const UTF8 = new TextDecoder('utf-8', { fatal: true });

interface SourcePosition {
  readonly line: number;
  readonly column: number;
}

export interface ProviderDefinitionDiagnostic {
  readonly code: 'extension' | 'read' | 'encoding' | 'syntax' | 'data' | 'schema';
  readonly fieldPath: readonly (string | number)[];
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export type ProviderDefinitionResult =
  | {
      readonly valid: true;
      readonly definition: ProviderDefinitionV1;
      readonly definitionSha256: string;
    }
  | { readonly valid: false; readonly diagnostics: readonly ProviderDefinitionDiagnostic[] };

function failure(
  code: ProviderDefinitionDiagnostic['code'],
  message: string,
  position?: SourcePosition,
): ProviderDefinitionResult {
  return { valid: false, diagnostics: [{ code, message, fieldPath: [], ...position }] };
}

function sourcePosition(error: unknown, counter: LineCounter): SourcePosition | undefined {
  if (error instanceof RestrictedYamlError || error instanceof YAMLParseError) {
    const offset = error instanceof RestrictedYamlError ? error.offset : error.pos[0];
    if (offset === undefined || offset < 0) return undefined;
    const position = counter.linePos(offset);
    return { line: position.line, column: position.col };
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'line' in error &&
    'column' in error &&
    typeof error.line === 'number' &&
    typeof error.column === 'number' &&
    Number.isSafeInteger(error.line) &&
    Number.isSafeInteger(error.column) &&
    error.line > 0 &&
    error.column > 0
  ) {
    return { line: error.line, column: error.column };
  }
  return undefined;
}

function isPlainData(value: unknown, depth: number): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || depth >= MAX_DEPTH) return false;
  if (Array.isArray(value)) return value.every((entry: unknown) => isPlainData(entry, depth + 1));
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.entries(value).every(
    ([key, entry]: [string, unknown]) =>
      !INVALID_MAP_KEYS.has(key) && isPlainData(entry, depth + 1),
  );
}

function fieldDiagnostic(issue: z.core.$ZodIssue): ProviderDefinitionDiagnostic {
  // Strict objects have schema-owned field names; array positions are the only input-derived parts.
  const fieldPath = issue.path.filter((part): part is string | number => typeof part !== 'symbol');
  return { code: 'schema', fieldPath, message: schemaGuidance(issue) };
}

function schemaGuidance(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'custom':
      return issue.message;
    case 'unrecognized_keys':
      return 'Remove fields outside the v1 provider definition.';
    case 'invalid_value':
      return `Use one of: ${issue.values.map(String).join(', ')}.`;
    case 'invalid_type':
      return `Provide a value of type ${issue.expected}.`;
    case 'invalid_format':
      return issue.format === 'regex'
        ? issue.message
        : `Use the documented ${issue.format} format.`;
    case 'too_big':
      return `Use a value no greater than ${issue.maximum}.`;
    case 'too_small':
      return `Use a value of at least ${issue.minimum}.`;
    default:
      return 'Provide a value matching this field in the v1 provider definition.';
  }
}

/** Read one explicitly selected proposal. This operation has no registry or network authority. */
export function readProviderDefinition(file: string, cwd: string): ProviderDefinitionResult {
  const extension = extname(file).toLowerCase();
  const yaml = extension === '.yaml' || extension === '.yml';
  if (extension !== '.toml' && !yaml)
    return failure('extension', 'Choose a TOML or YAML definition file.');

  let bytes: Uint8Array | undefined;
  try {
    bytes = readConfigRevision(resolve(cwd, file), false, true)?.bytes;
  } catch {
    return failure('read', 'Choose a readable regular file of at most 256 KiB, then try again.');
  }
  if (bytes === undefined) return failure('read', 'The selected definition file does not exist.');

  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return failure('encoding', 'Save this definition as UTF-8 and try again.');
  }

  const counter = new LineCounter();
  let data: unknown;
  try {
    data = yaml
      ? decodeRestrictedYaml(text, counter, MAX_DEPTH)
      : parseToml(text, { maxDepth: MAX_DEPTH });
  } catch (error) {
    if (error instanceof YAMLParseError && error.code === 'RESOURCE_EXHAUSTION') {
      return failure('data', 'Reduce the number of YAML items and fields, then try again.');
    }
    const message =
      error instanceof RestrictedYamlError
        ? error.message
        : yaml
          ? 'Fix the YAML syntax at the indicated location.'
          : 'Fix the TOML syntax at the indicated location.';
    return failure('syntax', message, sourcePosition(error, counter));
  }
  return validateProviderDefinition(data);
}

export function validateProviderDefinition(data: unknown): ProviderDefinitionResult {
  if (!isPlainData(data, 0))
    return failure(
      'data',
      'Use plain data with at most 12 nested levels and ordinary field names.',
    );

  const result = ProviderDefinitionV1Schema.safeParse(data);
  if (!result.success) {
    return {
      valid: false,
      diagnostics: result.error.issues.slice(0, MAX_DIAGNOSTICS).map(fieldDiagnostic),
    };
  }
  if (containsProviderCredentialText(result.data))
    return failure('data', 'Remove credential-shaped text from the portable definition.');
  const canonical = canonicalJson(result.data);
  return {
    valid: true,
    definition: result.data,
    definitionSha256: createHash('sha256').update(canonical, 'utf8').digest('hex'),
  };
}

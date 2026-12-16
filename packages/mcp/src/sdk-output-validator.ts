import { AsyncLocalStorage } from 'node:async_hooks';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type {
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/sdk/validation';

import { McpError } from './errors.js';
import { INGRESS_BOUNDS, utf8ByteLength } from './ingress-bounds.js';
import { MAX_DEPTH, MAX_NODES } from './schema-compiler.js';

// The SDK compiles a complete page before host admission. One walk owns one budget
// and schema cache across all its pages. Concurrent walks and refreshes stay independent.
interface Discovery {
  readonly server: string;
  remaining: number;
  readonly validator: AjvJsonSchemaValidator;
}
const listing = new AsyncLocalStorage<Discovery>();

export function withOutputContracts<T>(server: string, operation: () => Promise<T>): Promise<T> {
  return listing.run(
    { server, remaining: INGRESS_BOUNDS.toolsPerServer, validator: new AjvJsonSchemaValidator() },
    operation,
  );
}

function refuse(): never {
  const server = listing.getStore()?.server ?? 'unavailable';
  throw new McpError(
    `MCP discovery stopped for this group. Remove unsupported or oversized tool output schemas on "${server}" or disable that server.`,
  );
}

// The SDK logs unknown formats verbatim. Keep only its known non-regex formats.
const formats = new Set([
  'date',
  'time',
  'date-time',
  'iso-time',
  'iso-date-time',
  'duration',
  'uri',
  'uri-reference',
  'uri-template',
  'url',
  'email',
  'hostname',
  'ipv4',
  'ipv6',
  'uuid',
  'json-pointer',
  'json-pointer-uri-fragment',
  'relative-json-pointer',
  'byte',
  'int32',
  'int64',
  'float',
  'double',
  'password',
  'binary',
]);
const nameMaps = new Set(['properties', 'definitions', '$defs', 'dependencies']);

// The SDK prepares output validators BEFORE returning a page to our input compiler.
// Check all JSON, including definitions and extension fields reachable by local pointer.
// One schema level can have both a property map and a child contract.
function inspectOutputSchema(schema: JsonSchemaType): void {
  const pending: { value: object; depth: number; names: boolean }[] = [
    { value: schema, depth: 1, names: false },
  ];
  let entries = 0;
  let bytes = 0;
  let hasPointer = false;
  let ambiguousMap = false;
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) break;
    if (current.depth > MAX_DEPTH * 2) refuse();
    for (const key in current.value) {
      if (!Object.hasOwn(current.value, key)) continue;
      if (++entries > MAX_NODES || key.length > INGRESS_BOUNDS.schemaPropertyNameBytes) refuse();
      const keyBytes = utf8ByteLength(key);
      if (keyBytes > INGRESS_BOUNDS.schemaPropertyNameBytes) refuse();
      bytes += keyBytes;
      const item: unknown = Reflect.get(current.value, key);
      if (key === '$async' && item !== false && !current.names) refuse();
      if (key === '$async' && current.names) ambiguousMap = true;
      if (typeof item === 'string') {
        if (item.length > INGRESS_BOUNDS.schemaStringBytes) refuse();
        const size = utf8ByteLength(item);
        if (size > INGRESS_BOUNDS.schemaStringBytes) refuse();
        bytes += size;
        if (key === 'pattern' || key === '$id' || (key === 'format' && !formats.has(item)))
          refuse();
        if (key === '$ref') {
          if (item !== '#' && !item.startsWith('#/')) refuse();
          hasPointer = true;
        }
      }
      if (bytes > INGRESS_BOUNDS.discoveryBytesPerServer) refuse();
      if (item === null || typeof item !== 'object') continue;
      if (key === 'patternProperties') {
        if (!current.names) refuse();
        // A pointer can reinterpret a field-name map as an executable schema.
        ambiguousMap = true;
      }
      const names = !current.names && nameMaps.has(key);
      pending.push({ value: item, depth: current.depth + 1, names });
    }
  }
  if (ambiguousMap && hasPointer) refuse();
}

/** ADR-0238. Only local references in a bounded, identifier-free walk reach the SDK. */
export const sdkOutputValidator: jsonSchemaValidator = {
  getValidator<T>(schema: JsonSchemaType): JsonSchemaValidator<T> {
    const context = listing.getStore();
    if (context === undefined || --context.remaining < 0) refuse();
    inspectOutputSchema(schema);
    return context.validator.getValidator<T>(schema);
  },
};

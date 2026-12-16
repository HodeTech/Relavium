import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type {
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/sdk/validation';

import { McpError } from './errors.js';
import { INGRESS_BOUNDS, utf8ByteLength } from './ingress-bounds.js';
import { MAX_DEPTH, MAX_NODES } from './schema-compiler.js';

function refuse(): never {
  throw new McpError(
    'MCP discovery stopped for this group. Remove unsupported or oversized tool output schemas or disable the affected server.',
  );
}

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
      if (typeof item === 'string') {
        if (item.length > INGRESS_BOUNDS.schemaStringBytes) refuse();
        const size = utf8ByteLength(item);
        if (size > INGRESS_BOUNDS.schemaStringBytes) refuse();
        bytes += size;
        if (key === 'pattern' || key === '$id' || (key === 'format' && item === 'regex')) refuse();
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
      const names =
        !current.names && (key === 'properties' || key === '$defs' || key === 'definitions');
      pending.push({ value: item, depth: current.depth + 1, names });
    }
  }
  if (ambiguousMap && hasPointer) refuse();
}

/** ADR-0238. Keep each accepted contract separate from earlier SDK schema caches. */
export const sdkOutputValidator: jsonSchemaValidator = {
  getValidator<T>(schema: JsonSchemaType): JsonSchemaValidator<T> {
    inspectOutputSchema(schema);
    return new AjvJsonSchemaValidator().getValidator<T>(schema);
  },
};

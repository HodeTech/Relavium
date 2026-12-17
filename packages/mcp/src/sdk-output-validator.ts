import { AsyncLocalStorage } from 'node:async_hooks';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type {
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/sdk/validation';
import { $ZodError } from 'zod/v4/core';

import { McpDiscoveryStateError } from './errors.js';
import { INGRESS_BOUNDS, jsonByteLength, utf8ByteLength } from './ingress-bounds.js';
import { MAX_DEPTH, MAX_NODES } from './schema-compiler.js';

export interface OutputContracts {
  readonly validators: ReadonlyMap<string, JsonSchemaValidator<unknown>>;
  readonly requiredTasks: ReadonlySet<string>;
}

// The SDK compiles a complete page before host admission. One walk owns one budget
// and schema cache across all its pages. Concurrent walks and refreshes stay independent.
interface Discovery {
  readonly server: string;
  remaining: number;
  entries: number;
  bytes: number;
  readonly validator: AjvJsonSchemaValidator;
  readonly prepared: WeakMap<object, JsonSchemaValidator<unknown>>;
}
const listing = new AsyncLocalStorage<Discovery>();

export async function withOutputContracts<T>(
  server: string,
  operation: (retain: (tools: readonly Tool[]) => void) => Promise<T>,
): Promise<{ result: T; contracts: OutputContracts }> {
  const prepared = new WeakMap<object, JsonSchemaValidator<unknown>>();
  const validators = new Map<string, JsonSchemaValidator<unknown>>();
  const requiredTasks = new Set<string>();
  const names = new Set<string>();
  const retain = (tools: readonly Tool[]) => {
    // The provider hook sees schema objects but no names. Bind by identity when
    // the SDK returns its page. Refuse a missing or ambiguous binding.
    for (const tool of tools) {
      if (names.has(tool.name)) throw new McpDiscoveryStateError(server, 'duplicate_tool');
      names.add(tool.name);
      if (tool.execution?.taskSupport === 'required') requiredTasks.add(tool.name);
      if (tool.outputSchema === undefined) continue;
      const validate = prepared.get(tool.outputSchema);
      if (validate === undefined) refuse();
      validators.set(tool.name, validate);
    }
  };
  const result = await listing.run(
    {
      server,
      remaining: INGRESS_BOUNDS.toolsPerServer,
      entries: 0,
      bytes: 0,
      validator: new AjvJsonSchemaValidator(),
      prepared,
    },
    async () => {
      try {
        return await operation(retain);
      } catch (error) {
        // The SDK parses the outputSchema envelope before invoking the hook.
        if (
          error instanceof $ZodError &&
          error.issues.some(({ path }) => path[0] === 'tools' && path[2] === 'outputSchema')
        )
          refuse();
        throw error;
      }
    },
  );
  return { result, contracts: { validators, requiredTasks } };
}

function refuse(): never {
  throw new McpDiscoveryStateError(
    listing.getStore()?.server ?? 'unavailable',
    'unsupported_output',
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
const nameMaps = new Set([
  'properties',
  'definitions',
  '$defs',
  'dependencies',
  'dependentSchemas',
  'dependentRequired',
]);
const literals = new Set(['const', 'enum', 'default']);
const unsupportedKeywords = new Set(['pattern', 'patternProperties', '$id', 'id']);

function boundedBytes(value: string, max: number): number {
  if (value.length > max) refuse();
  const bytes = utf8ByteLength(value);
  if (bytes > max) refuse();
  return bytes;
}

// Count the physical JSON, including data and unused definitions, once. Apply
// the depth and entry limits before asking the serializer to walk the object.
function chargeOutputSchema(schema: JsonSchemaType, context: Discovery): void {
  const pending: { value: object; depth: number }[] = [{ value: schema, depth: 1 }];
  let textBytes = 0;
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    if (current.depth > MAX_DEPTH * 2) refuse();
    for (const key in current.value) {
      if (!Object.hasOwn(current.value, key)) continue;
      if (++context.entries > MAX_NODES) refuse();
      const keyBytes = boundedBytes(key, INGRESS_BOUNDS.schemaPropertyNameBytes);
      if (!Array.isArray(current.value)) textBytes += keyBytes;
      const item: unknown = Reflect.get(current.value, key);
      if (typeof item === 'string')
        textBytes += boundedBytes(item, INGRESS_BOUNDS.schemaStringBytes);
      if (context.bytes + textBytes > INGRESS_BOUNDS.discoveryBytesPerServer) refuse();
      if (item !== null && typeof item === 'object')
        pending.push({ value: item, depth: current.depth + 1 });
    }
  }
  const size = jsonByteLength(schema);
  context.bytes += size;
  if (size === 0 || context.bytes > INGRESS_BOUNDS.discoveryBytesPerServer) refuse();
}

// Follow only own JSON members, decoding each URI fragment token as the SDK
// does. Both # and #/ denote the root for its validator.
function pointerTarget(root: object, pointer: unknown): object | boolean {
  if (pointer === '#' || pointer === '#/') return root;
  // The SDK strips trailing fragment markers. A second raw # could
  // make us inspect a different member than it compiles. Use %23 in keys.
  // Raw line separators and isolated surrogates also change during URI
  // resolution. The Unicode flag excludes valid surrogate pairs.
  if (
    typeof pointer !== 'string' ||
    !pointer.startsWith('#/') ||
    pointer.includes('#', 1) ||
    /[\u2028\u2029\ud800-\udfff]/u.test(pointer)
  )
    refuse();
  let target: unknown = root;
  for (const part of pointer.slice(2).split('/')) {
    const key = decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~');
    if (target === null || typeof target !== 'object' || !Object.hasOwn(target, key)) refuse();
    target = Reflect.get(target, key);
    // Even intermediate objects on a pointer into literal data can change the
    // SDK's resolution scope before it sees the target.
    if (
      target !== null &&
      typeof target === 'object' &&
      typeof Reflect.get(target, '$id') === 'string'
    )
      refuse();
  }
  if (typeof target === 'boolean') return target;
  if (target === null || typeof target !== 'object' || Array.isArray(target)) refuse();
  return target;
}

interface InspectionNode {
  readonly value: object;
  readonly names: boolean;
}

function inspectMember(
  root: object,
  parent: InspectionNode,
  key: string,
  references: Map<object, object | boolean>,
): InspectionNode | undefined {
  const item: unknown = Reflect.get(parent.value, key);
  const container = item !== null && typeof item === 'object';
  if (parent.names) {
    if (key === '$id' && typeof item === 'string') refuse();
    return container ? { value: item, names: false } : undefined;
  }
  if (literals.has(key) || (key === 'examples' && Array.isArray(item))) return undefined;
  if (unsupportedKeywords.has(key)) refuse();
  if (key === '$async' && item !== false) refuse();
  if (key === 'format' && (typeof item !== 'string' || !formats.has(item))) refuse();
  if (key === '$ref') {
    const target = pointerTarget(root, item);
    references.set(parent.value, target);
    if (typeof target === 'boolean') return undefined;
    return { value: target, names: false };
  }
  return container ? { value: item, names: nameMaps.has(key) } : undefined;
}

// A pointer may turn a name map or literal into a schema. Inspect that object
// again in its new role, without rejecting unrelated pointers in the document.
function inspectAssertions(root: object): void {
  const pending: InspectionNode[] = [{ value: root, names: false }];
  const schemas = new Set<object>();
  const maps = new Set<object>();
  const references = new Map<object, object | boolean>();
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const { value, names } = current;
    const visited = names ? maps : schemas;
    if (visited.has(value)) continue;
    visited.add(value);
    for (const key of Object.keys(value)) {
      const child = inspectMember(root, current, key, references);
      if (child !== undefined) pending.push(child);
    }
  }
  if (references.size) {
    checkAliasChains(references);
    checkSameInstanceCycles(schemas, references);
  }
}

// These keywords can revisit the same data without descending through a
// property or array item. Reject cycles in that graph before a tool runs.
// Peel leaves iteratively so even a long chain costs one visit per edge.
function checkSameInstanceCycles(
  schemas: ReadonlySet<object>,
  references: ReadonlyMap<object, object | boolean>,
): void {
  const parents = new Map<object, object[]>();
  const remaining = new Map<object, number>();
  const leaves: object[] = [];
  for (const schema of schemas) {
    let children = 0;
    const edge = (to: unknown): void => {
      if (!to || typeof to !== 'object' || Array.isArray(to) || !schemas.has(to)) return;
      children++;
      const list = parents.get(to);
      if (list) list.push(schema);
      else parents.set(to, [schema]);
    };
    edge(references.get(schema));
    for (const key of ['not', 'if', 'then', 'else']) edge(Reflect.get(schema, key));
    for (const key of ['allOf', 'anyOf', 'oneOf', 'dependencies', 'dependentSchemas']) {
      const group: unknown = Reflect.get(schema, key);
      if (group && typeof group === 'object') {
        for (const name of Object.keys(group)) edge(Reflect.get(group, name));
      }
    }
    if (children) remaining.set(schema, children);
    else leaves.push(schema);
  }
  for (let leaf = leaves.pop(); leaf !== undefined; leaf = leaves.pop()) {
    for (const parent of parents.get(leaf) ?? []) {
      const count = remaining.get(parent);
      if (count === 1) {
        remaining.delete(parent);
        leaves.push(parent);
      } else if (count !== undefined) remaining.set(parent, count - 1);
    }
  }
  if (remaining.size) refuse();
}

function checkAliasChains(references: ReadonlyMap<object, object | boolean>): void {
  // An alias chain consumes no data. Refuse cycles and deep chains before
  // compilation, while allowing recursion that descends through a property.
  for (const source of references.keys()) {
    let next = references.get(source);
    for (let depth = 1; next !== undefined; depth++) {
      if (next === source || depth > MAX_DEPTH * 2) refuse();
      if (typeof next === 'boolean') break;
      next = references.get(next);
    }
  }
}

/** ADR-0238. Only local references in a bounded, identifier-free walk reach the SDK. */
export const sdkOutputValidator: jsonSchemaValidator = {
  getValidator<T>(schema: JsonSchemaType): JsonSchemaValidator<T> {
    const context = listing.getStore();
    if (context === undefined || --context.remaining < 0) refuse();
    chargeOutputSchema(schema, context);
    try {
      inspectAssertions(schema);
      const validate = context.validator.getValidator<T>(schema);
      context.prepared.set(schema, validate);
      return validate;
    } catch {
      // SDK compilation and URI errors can contain arbitrary server bytes.
      refuse();
    }
  },
};

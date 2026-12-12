import { routeCallError } from './profiled-route-call.js';
import type { ProviderId } from '../types.js';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Keep authored semantics. The strict dialect needs closed objects and required properties. */
export function assertStrictOpenAiSchema(value: unknown, provider: ProviderId): void {
  const refuse = (): never => {
    throw routeCallError(
      provider,
      'bad_request',
      'Strict JSON needs object schemas with additionalProperties false and every property required.',
    );
  };
  if (!isObject(value) || value['type'] !== 'object') refuse();
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const schema = pending.pop();
    if (!isObject(schema)) {
      refuse();
      continue;
    }
    const properties = schema['properties'];
    const type = schema['type'];
    if (
      type === 'object' ||
      (Array.isArray(type) && type.includes('object')) ||
      properties !== undefined
    ) {
      if (!isObject(properties) || schema['additionalProperties'] !== false) {
        refuse();
        continue;
      }
      const required = schema['required'];
      const keys = Object.keys(properties);
      if (
        !Array.isArray(required) ||
        required.length !== keys.length ||
        new Set<unknown>(required).size !== keys.length ||
        keys.some((key) => !required.includes(key))
      )
        refuse();
      pending.push(...Object.values(properties));
    }
    for (const collection of [schema['$defs'], schema['definitions']])
      if (isObject(collection)) pending.push(...Object.values(collection));
    for (const list of [schema['anyOf'], schema['oneOf'], schema['allOf']]) {
      if (!Array.isArray(list)) continue;
      const choices: readonly unknown[] = list;
      pending.push(...choices);
    }
    if (schema['items'] !== undefined) pending.push(schema['items']);
  }
}

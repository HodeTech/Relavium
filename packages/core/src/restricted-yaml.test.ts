import { describe, expect, it } from 'vitest';
import { LineCounter } from 'yaml';
import { decodeRestrictedYaml, RestrictedYamlError } from './yaml-decode.js';

describe('portable definition YAML', () => {
  const read = (text: string, depth = 3) => decodeRestrictedYaml(text, new LineCounter(), depth);
  it.each(['constructor', 'prototype', '__proto__', '<<'])(
    'refuses nested reserved data key %s',
    (key) => {
      expect(() => read('records: [{ "' + key + '": 1 }]')).toThrow(RestrictedYamlError);
      expect(read('name: "' + key + '"')).toEqual({ name: key });
    },
  );
  it.each(['a: &name value\nb: *name', '!literal hello', '---\na: b\n---\na: c', '{[a,b]: one}'])(
    'refuses unsupported syntax %s',
    (text) => {
      expect(() => read(text)).toThrow();
    },
  );
  it.each(['a: {b: [c]}', 'a:\n  b:\n    - c'])(
    'bounds the depth of both collection styles',
    (text) => {
      expect(read(text)).toEqual({ a: { b: ['c'] } });
      expect(() => read(text, 2)).toThrow(RestrictedYamlError);
    },
  );
});

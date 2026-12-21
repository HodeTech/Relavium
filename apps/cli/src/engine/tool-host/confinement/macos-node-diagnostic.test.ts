import { describe, expect, it } from 'vitest';
import { mismatchedNodeVersion, nodeSignatureFailure } from './macos-node-diagnostic.js';

describe('local Node diagnosis', () => {
  const image = '/private/tmp/fixture/node';
  const ok = { code: 0, stdout: '', stderr: '', retired: true };
  const rejected = {
    ...ok,
    code: 3,
    stderr: 'test-requirement: code failed to satisfy specified code requirement(s)\n',
  };
  const unsigned = { ...ok, code: 1, stderr: image + ': code object is not signed at all\n' };

  it('recognizes only definitive codesign outcomes for the diagnostic image', () => {
    expect(nodeSignatureFailure(ok, image)).toBeUndefined();
    expect(nodeSignatureFailure(rejected, image)).toEqual({ kind: 'signature' });
    expect(nodeSignatureFailure(unsigned, image)).toEqual({ kind: 'signature' });
    expect(nodeSignatureFailure(unsigned, '/other/node')).toEqual({ kind: 'unknown' });
    for (const result of [
      { ...ok, code: 1 },
      { ...ok, code: 3 },
      { ...rejected, code: null },
      { ...rejected, retired: false },
      { ...rejected, stderr: 'code or signature modified' },
      { ...rejected, stdout: '/private/tmp/unexpected' },
      { ...ok, stderr: 'helper unavailable' },
    ])
      expect(nodeSignatureFailure(result, image)).toEqual({ kind: 'unknown' });
  });

  it('accepts only the bounded version marker from the signed probe', () => {
    const versions = ['22.23.1'];
    const mismatch = { ...ok, code: 42, stdout: 'unsupported:24.22.3' };
    expect(mismatchedNodeVersion(mismatch, versions)).toBe('24.22.3');
    for (const result of [
      { ...mismatch, code: 0 },
      { ...mismatch, code: null },
      { ...mismatch, retired: false },
      { ...mismatch, stderr: 'failure' },
      { ...mismatch, stdout: 'unsupported:22.23.1' },
      { ...mismatch, stdout: 'unsupported:24.22.3\nother' },
      { ...mismatch, stdout: 'unsupported:24.22.x' },
      { ...mismatch, stdout: 'unsupported:/usr/local/bin/node' },
    ])
      expect(mismatchedNodeVersion(result, versions)).toBeUndefined();
  });
});

import type { RunResumeSnapshot } from '@relavium/db';
import { describe, expect, it } from 'vitest';

import { verifyResumeCatalogContract } from './resume-catalog-contract.js';

const snapshot: RunResumeSnapshot = {
  workflowDefinitionSnapshot: '{}',
  inputJson: '{}',
  projectRoot: null,
  catalogAdmissionVersion: null,
  privateAuthorityBindingJson: null,
};

describe('durable catalog contract', () => {
  it('retains historical behavior only when both authorities are unmarked', () => {
    expect(verifyResumeCatalogContract(snapshot, {}, false)).toBe('historical');
    expect(() =>
      verifyResumeCatalogContract(snapshot, { catalogAdmissionVersion: 1 }, false),
    ).toThrow('does not match');
  });

  it('requires the exact marker on both the row and the replay, including budget rejection', () => {
    const marked = { ...snapshot, catalogAdmissionVersion: 1 };
    expect(verifyResumeCatalogContract(marked, { catalogAdmissionVersion: 1 }, false)).toBe(
      'candidate-aware',
    );
    expect(() => verifyResumeCatalogContract(marked, {}, true)).toThrow('does not match');
    expect(() =>
      verifyResumeCatalogContract(marked, { catalogAdmissionVersion: 2 }, false),
    ).toThrow('does not match');
  });

  it('allows a strictly matched future contract only for budget rejection', () => {
    const future = { ...snapshot, catalogAdmissionVersion: 3 };
    const event = { catalogAdmissionVersion: 3 };
    expect(() => verifyResumeCatalogContract(future, event, false)).toThrow('newer');
    expect(verifyResumeCatalogContract(future, event, true)).toBe('candidate-aware');
  });

  it('distinguishes v2 from staging and requires its private binding', () => {
    const event = { catalogAdmissionVersion: 2 };
    const marked = { ...snapshot, catalogAdmissionVersion: 2 };
    expect(() => verifyResumeCatalogContract(marked, event, true)).toThrow('private authority');
    expect(
      verifyResumeCatalogContract({ ...marked, privateAuthorityBindingJson: '{}' }, event, false),
    ).toBe('candidate-aware');
  });

  it('refuses an unmarked private binding instead of interpreting it as legacy', () => {
    expect(() =>
      verifyResumeCatalogContract({ ...snapshot, privateAuthorityBindingJson: '{}' }, {}, true),
    ).toThrow('no valid admission');
  });
});

import { describe, expect, it } from 'vitest';

import {
  CATALOG_ADMISSION_VERSIONS,
  isWritableCatalogAdmissionVersion,
  ERROR_CODES,
  MEDIA_SURFACES,
  RETRYABLE_ERROR_CODES,
  RUN_EVENT_TYPES,
} from './constants.js';

describe('admission contract writer identities', () => {
  it('keeps staging and the reserved text/data marker distinct', () => {
    expect(CATALOG_ADMISSION_VERSIONS).toEqual({ staging: 1, textData: 2, composition: 3 });
    expect(isWritableCatalogAdmissionVersion(1)).toBe(true);
    expect(isWritableCatalogAdmissionVersion(2)).toBe(true);
    expect(isWritableCatalogAdmissionVersion(3)).toBe(true);
  });

  it.each([undefined, null, 0, 4, '2', 1.5])('refuses unassigned producer value %s', (value) => {
    expect(isWritableCatalogAdmissionVersion(value)).toBe(false);
  });
});

describe('error-code classification', () => {
  it('content_filter is a member of the closed ErrorCode union (1.AG/ADR-0045 §6)', () => {
    expect(ERROR_CODES).toContain('content_filter');
  });

  it('content_filter is FATAL — never in RETRYABLE_ERROR_CODES (a re-issue just re-blocks)', () => {
    // Pins the classification so a future edit cannot silently make a content-policy block retryable.
    expect(RETRYABLE_ERROR_CODES).not.toContain('content_filter');
  });

  it('every RETRYABLE code is a valid ErrorCode (the retryable set is a subset)', () => {
    for (const code of RETRYABLE_ERROR_CODES) {
      expect(ERROR_CODES).toContain(code);
    }
  });

  it('tool_unavailable is a member of the closed ErrorCode union (EA1/ADR-0055)', () => {
    expect(ERROR_CODES).toContain('tool_unavailable');
  });

  it('tool_unavailable is FATAL — never in RETRYABLE_ERROR_CODES (re-issuing re-fails on the same host)', () => {
    // Pins the classification so a future edit cannot silently make a missing-capability gap retryable.
    expect(RETRYABLE_ERROR_CODES).not.toContain('tool_unavailable');
  });
});

describe('media constants', () => {
  it('media_job:submitted is a canonical run-event type (1.AG/ADR-0045 §2)', () => {
    expect(RUN_EVENT_TYPES).toContain('media_job:submitted');
  });

  it('MEDIA_SURFACES is the closed chat|generative routing set (1.AG/ADR-0045 §1)', () => {
    expect([...MEDIA_SURFACES]).toEqual(['chat', 'generative']);
  });
});

it('context overflow has a stored event code but cannot be selected for authored retries (ADR-0096)', () => {
  expect(ERROR_CODES).toContain('context_overflow');
  expect(RETRYABLE_ERROR_CODES).not.toContain('context_overflow');
});

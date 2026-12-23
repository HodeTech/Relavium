import { afterEach, expect, it, vi } from 'vitest';
import * as diagnostics from '../diagnostics/source.js';
import { tryReconcile } from './reconcile-warning.js';

afterEach(() => {
  vi.restoreAllMocks();
});

it('records one recovery problem even when its warning cannot be displayed', async () => {
  const incident = vi.spyOn(diagnostics, 'incident').mockImplementation(() => {});
  const classified = vi.spyOn(diagnostics, 'classified').mockImplementation(() => {});
  const closed = new Error('closed');
  const warn = vi.fn(() => {
    throw closed;
  });
  await tryReconcile((incomplete) => {
    incomplete();
    incomplete();
    return Promise.resolve();
  }, warn);
  expect(incident).toHaveBeenCalledExactlyOnceWith('recovery_failed', { stage: 'admission' });
  expect(warn).toHaveBeenCalledOnce();
  expect(classified).toHaveBeenCalledExactlyOnceWith('output_failed', closed);
});

it('classifies a thrown recovery failure before warning the host', async () => {
  const classified = vi.spyOn(diagnostics, 'classified').mockImplementation(() => {});
  const cause = new Error('unavailable');
  const warn = vi.fn();
  await tryReconcile(() => Promise.reject(cause), warn);
  expect(classified).toHaveBeenCalledExactlyOnceWith('recovery_failed', cause, {
    stage: 'admission',
  });
  expect(warn).toHaveBeenCalledOnce();
});

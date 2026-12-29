import { expect, it, vi } from 'vitest';
import { createCliInvocation } from '../process/invocation.js';
import * as entry from '../process/title-entry.js';
import { DiagnosticChannel } from './channel.js';

it('rejects unsupported writers before adding a native owner to the invocation', () => {
  const { registry } = createCliInvocation();
  const register = vi.spyOn(registry, 'register');
  const title = vi.spyOn(entry, 'titleEntry').mockReturnValue(undefined);
  try {
    expect(() =>
      DiagnosticChannel.open(registry, 'unused', {
        lost: vi.fn(),
        stop: vi.fn(),
        drain: vi.fn(async () => {}),
      }),
    ).toThrow('Unsupported diagnostic process');
    expect(register).not.toHaveBeenCalled();
  } finally {
    title.mockRestore();
    register.mockRestore();
  }
});

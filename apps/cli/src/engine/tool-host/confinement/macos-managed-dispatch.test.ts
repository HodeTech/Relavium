import { ChildProcess } from 'node:child_process';
import { ToolCommandStoppedError } from '@relavium/core';
import { expect, it, vi } from 'vitest';

import {
  createNativeProcessController,
  nativeProcessPorts,
  type NativeProcessPorts,
} from '../../../process/native-process-owner.js';
import { MacosManagedAttachmentUnconfirmed } from './macos-managed-attachment.js';
import {
  managedGroupEvidence,
  withManagedFixtureClose,
} from './macos-managed-dispatch.test-support.js';

it('keeps the failed command and both close failures in the managed checkout report', async () => {
  const command = new Error('fixture command failed');
  const host = new Error('fixture command view still in use');
  const attachment = new MacosManagedAttachmentUnconfirmed(undefined, 'managed command retirement');
  const closeHost = vi.fn(() => Promise.reject(host));
  const closeAttachment = vi.fn(() => Promise.reject(attachment));
  const result = withManagedFixtureClose(
    () => withManagedFixtureClose(() => Promise.reject(command), closeHost),
    closeAttachment,
  );
  await expect(result).rejects.toMatchObject({
    message: [command.message, host.message, attachment.stage].join('\n'),
    cause: { cause: command, errors: [command, host] },
    errors: [expect.any(AggregateError), attachment],
  });
  expect(closeHost).toHaveBeenCalledOnce();
  expect(closeAttachment).toHaveBeenCalledOnce();
  await expect(withManagedFixtureClose(() => Promise.resolve(), closeHost)).rejects.toBe(host);
});

it('reports only this pair’s native group observations and preserves retirement refusal', async () => {
  const refusal = Object.assign(new Error('private failure detail'), { code: 'EPERM' });
  const absence = Object.assign(new Error('private failure detail'), { code: 'ESRCH' });
  const signal = vi.fn<NativeProcessPorts['signal']>().mockImplementation(() => {
    throw absence;
  });
  const evidence = managedGroupEvidence({ ...nativeProcessPorts(), platform: 'darwin', signal });
  const controller = createNativeProcessController(undefined, evidence.ports);
  const stop = new ToolCommandStoppedError(undefined, 'unverified', {
    output: 'private output',
    managedProgress: {
      exitCode: 0,
      confirmedWrites: 0,
      pendingWrite: false,
      publication: 'refused',
      cleanup: 'unconfirmed',
    },
  });
  const dispatch = async () => {
    const owner = await controller.reserve('group');
    const child = new ChildProcess();
    Object.defineProperty(child, 'pid', { value: 12345 });
    owner.bindChild(child);
    child.emit('exit', 0);
    child.emit('close', 0);
    await owner.whenClosed;
    if (!owner.groupIsAbsent?.()) throw stop;
  };
  await evidence.measure('require', 19, 20, dispatch);
  signal.mockImplementationOnce(() => {
    throw refusal;
  });
  const failure = await evidence
    .measure('require', 20, 20, dispatch)
    .catch((cause: unknown) => cause);
  if (!(failure instanceof Error))
    throw new Error('Expected the owner to retain the signal fault.');
  expect(failure.cause).toBe(stop);
  expect(failure.message).toContain('"phase":"measurement","pair":1,"kind":"require"');
  expect(failure.message).toContain('"group":["reap-EPERM","reap-ESRCH"]');
  expect(failure.message).toContain('"cleanup":"unconfirmed"');
  expect(failure.message).not.toMatch(/private|12345/u);
  expect(signal.mock.calls.map(([, action]) => action)).toEqual([
    'SIGKILL',
    'SIGKILL',
    0,
    'SIGKILL',
    'SIGKILL',
  ]);
});

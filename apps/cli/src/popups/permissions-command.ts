import type { PopupHost } from './popup-host.js';
import type { SettingsOpenRequest } from './settings-port.js';

/** A bare permissions invocation ends with the last root in its journey.
 * A child already belongs to its parent. A replacement (the full MCP
 * manager or a Settings section) must retain ownership across the brief
 * interval with no root. No credentials, forms or history are retained. */
export function permissionsCommand(request: SettingsOpenRequest): SettingsOpenRequest {
  const { closed, host, ...rest } = request;
  if (!closed) return request;
  let ended = false;
  let active = false;
  let pending = 0;
  const finish = () => {
    if (ended || active || pending) return;
    ended = true;
    closed();
  };
  const holdCommand = () => {
    pending++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      pending--;
      finish();
    };
  };
  const scoped: PopupHost = {
    ...host,
    openForUser(spec, handlers, options) {
      if (ended) return { opened: false, reason: 'closed' };
      const result = host.openForUser(
        spec,
        {
          ...handlers,
          closed(reason) {
            active = false;
            try {
              handlers?.closed?.(reason);
            } finally {
              // A synchronous replacement opens in this same key handler.
              // Asynchronous imports and native prompts explicitly hold the run.
              if (reason === 'command') queueMicrotask(finish);
              else finish();
            }
          },
        },
        options,
      );
      if (result.opened) active = true;
      return result;
    },
  };
  return { ...rest, host: scoped, holdCommand };
}

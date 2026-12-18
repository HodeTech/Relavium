import type { PopupContext, PopupOpenResult } from './popup-host.js';
import type { SettingsOpenRequest } from './settings-port.js';
import { openWebAccess } from './web-access-session.js';
import { openMcpManagement } from './mcp-management-session.js';

/** The host can stack one child. Longer paths replace the manager and
 * reconstruct its parent on intentional Back only. Never retain form data. */
export type AccessParent = Pick<PopupContext, 'openChild' | 'close'>;
export interface SettingsAnchor {
  readonly step: number;
  readonly filter: string;
  readonly selection: string;
  readonly from: number;
}
export function toolRefresh({ port }: SettingsOpenRequest) {
  const web = port.operator?.web;
  const models = port.models;
  const switchModel = models?.switchModel;
  const activeMode = port.operator?.activeMode;
  if (
    !web?.runtimeTools ||
    models?.scope !== 'chat' ||
    !switchModel ||
    !activeMode ||
    activeMode() === 'plan'
  )
    return undefined;
  return () => {
    const modelId = models.current();
    const provider = models.currentProvider();
    const effort = models.currentEffort();
    if (!modelId || !provider)
      return port.announce('No active model. Open a new chat to refresh tools.');
    const mode = activeMode();
    if (mode === 'plan') return port.announce('Switch to Ask before connecting network tools.');
    switchModel({
      modelId,
      provider,
      refreshTools: mode === 'auto' && web.configuredAuto?.() ? 'configured-auto' : mode,
      ...(effort ? { reasoningEffort: effort } : {}),
    });
  };
}

function activeChatMode(port: SettingsOpenRequest['port']) {
  return port.surface === 'home' ? undefined : port.operator?.activeMode?.();
}

export function openAccess(
  request: SettingsOpenRequest,
  parent?: PopupContext,
  reopen?: () => PopupContext | undefined,
  onBack?: () => void,
): PopupOpenResult {
  const { port, host, origin } = request;
  const web = port.operator?.web;
  if (!web) {
    port.announce('Web access unavailable in this session.');
    return { opened: false, reason: 'closed' };
  }
  const member = port.mode;
  const refresh = toolRefresh(request);
  const root: AccessParent = {
    openChild: (spec, handlers) => host.openForUser(spec, handlers),
    close: () => host.closeAll('command'),
  };
  let active = parent;
  const restore = () => {
    if (!parent) return root;
    active = reopen?.();
    return active;
  };
  return openWebAccess(
    parent ?? root,
    origin,
    web,
    port.surface,
    port.workOwner,
    port.operator?.mcp
      ? (current, selection, back) => {
          if (active && active === current) {
            const launch = (
              owner: PopupContext,
              selected?: import('../mcp/registration-review.js').McpRegistrationSelection,
            ) => {
              openMcpManagement(
                request,
                owner,
                selected,
                (chosen) => {
                  const restored = reopen?.();
                  if (restored) {
                    active = restored;
                    launch(restored, chosen);
                  }
                },
                back,
              );
            };
            launch(active, selection);
            return;
          }
          current.close();
          openMcpManagement(request, undefined, selection, () => {
            const restored = restore();
            if (restored) back(restored);
          });
        }
      : undefined,
    undefined,
    {
      ...(refresh ? { refresh } : {}),
      ...(request.holdCommand ? { holdCommand: request.holdCommand } : {}),
      ...(member?.scope === 'chat' ? { ask: () => member.apply('ask') } : {}),
      mode: () => (member?.scope === 'chat' ? member.current() : activeChatMode(port)),
    },
    (message) => {
      port.announce(message);
      return restore();
    },
    onBack ?? request.returnToSettings,
    parent ? 'permissions' : 'settings',
  );
}

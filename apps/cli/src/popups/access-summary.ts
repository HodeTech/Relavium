import { basename } from 'node:path';
import type { GuidedSetup } from '../web/guided-setup.js';
import type { PageSettings } from '../web/page-permissions.js';
import type { WebPermissionsPort } from './operator-settings-port.js';
import type { PopupContent } from './frame-model.js';
import { scrubPopupText } from './popup-text.js';

export function searchState(data: GuidedSetup): string {
  if (data.route === 'exa-api' && data.keyed?.tag !== 'Selected') return 'Needs review';
  if (data.route === 'exa-mcp' && !data.selected) return 'Needs review';
  if (!data.route && !data.publicSearch?.active) {
    if (data.unavailable) return 'Unavailable';
    return data.previous === 'Off' ? 'Off' : 'Needs review';
  }
  const readiness = data.route === 'exa-api' ? data.keyed?.readiness : data.readiness;
  if (readiness === 'refresh') return 'Refresh tools';
  if (readiness === 'plan') return 'Off in Plan';
  if (readiness === 'model') return 'Check /models';
  if (readiness === 'auto-blocked') return 'Off in Auto';
  if (readiness && readiness !== 'ready') return 'Needs review';
  return data.publicSearch?.active
    ? 'Available on request'
    : readiness
      ? 'Ready'
      : 'Check at chat start';
}
function pageState(page: PageSettings) {
  const choice = page.publicPages;
  if (choice?.mode === 'disabled') return 'Off';
  if (choice?.mode === 'review') return 'Needs review';
  if (!page.profileAvailable) return 'Unavailable';
  if (choice?.mode === 'public') return choice.status ?? 'Available on request';
  const selected = page.destinations.filter((item) => item.selected);
  if (selected.length === 0) return 'Off here';
  if (selected.some((item) => !item.approved)) return 'Needs review';
  if (selected.some((item) => !item.active)) return 'Restart required';
  if (choice?.status) return choice.status;
  return selected.length + ' sites selected';
}
function inspect<T>(read: () => T) {
  try {
    return read();
  } catch {
    return undefined;
  }
}
export interface AccessFacts {
  readonly search: string;
  readonly pages: string;
  readonly domains: string;
  readonly service?: string | undefined;
  readonly project?: string | undefined;
}
export async function inspectAccess(
  port: WebPermissionsPort,
  signal: AbortSignal,
): Promise<AccessFacts> {
  const search = await port.search?.(signal).catch(() => undefined);
  signal.throwIfAborted();
  const summary = inspect(() => port.inspect?.());
  const page = inspect(() => (port.inspect ? summary?.pages?.() : port.pages?.()));
  const domains = inspect(() => (port.inspect ? summary?.domains() : port.refresh()));
  const pending = domains?.saved.filter((name) => !domains.effective.includes(name)).length;
  return {
    project: search?.projectLocation ?? page?.project,
    search: search ? searchState(search) : port.search ? 'Cannot verify' : 'Unavailable',
    service:
      search?.route === 'exa-api'
        ? 'Exa API · Uses credits'
        : search?.route === 'exa-mcp'
          ? 'Exa MCP · Saved connection'
          : search?.publicSearch?.active
            ? 'Exa MCP · Without an account'
            : undefined,
    pages: page ? pageState(page) : port.pages ? 'Cannot verify' : 'Unavailable',
    domains: domains
      ? domains.saved.length + ' saved' + (pending ? ' · ' + pending + ' pending restart' : '')
      : 'Cannot verify',
  };
}
export function accessContent(
  facts: AccessFacts,
  manage: boolean,
  initialRow?: string,
): PopupContent {
  return {
    kind: 'list',
    initialRow,
    lead: facts.project
      ? 'Project · ' + scrubPopupText(basename(facts.project))
      : 'Project access unverified · Device settings separate',
    rows: [
      {
        id: 'search',
        label: 'Search the web',
        tag: facts.search,
        effect: facts.service ?? 'This project · Search sends a phrase to one service.',
      },
      {
        id: 'pages',
        label: 'Read pages',
        tag: facts.pages,
        effect: 'This project · Read one HTTPS URL at a time.',
      },
      {
        id: 'domains',
        label: 'Allowed domains',
        tag: facts.domains,
        effect: 'This device · Authored HTTP across projects and HTTPS ports.',
      },
      ...(manage ? [{ id: 'manage', label: 'Manage Web', detail: 'Open setup and access' }] : []),
      {
        id: 'help',
        label: 'How permissions work',
        effect: 'This chat, this project and this device.',
      },
    ],
  };
}

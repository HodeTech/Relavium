import { verifiedProjectScope } from '../config/project-model-default.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { normalizeChatHttpDomain, extractChatHttpAuthority } from '@relavium/shared';
import { setTimeout } from 'node:timers/promises';
import { recordRetirements, retiredPages } from './page-retirements.js';
import {
  ConfigRevisionChangedError,
  globalConfigPath,
  withMcpOperatorClaim,
} from '../config/write.js';
import { currentChatDomains, loadChatConfig, type LoadedConfig } from '../config/load.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { mcpAuthorityExists, mcpDigest } from '../mcp/authority-store.js';
import {
  permissionConflict,
  permissionDigest,
  permissionSubject,
  readPermission,
  replacePermission,
} from '../mcp/anchored-permission.js';
import type { NetworkReviewAccess } from '../mcp/network-review.js';
import type { ChatHttpAccess } from '../chat/chat-http.js';
import { currentWebRecipients, reviewedRecipients } from './recipient-plan.js';
import type { WebRecipients } from './project-search.js';

// The operator index stores no path, port, URL or project. Retiring one
// host invalidates that generation in every project in a single write.
const generations = permissionSubject(
  'destination',
  ['page-hosts'],
  z.record(permissionDigest, z.string().uuid()),
);
const key = (name: string) => mcpDigest(['page-host', name]);
const choice = z
  .object({
    host: permissionDigest,
    port: z.number().int().min(1).max(65535),
    generation: z.string().uuid(),
    recipients: permissionDigest,
  })
  .strict();
type Choice = z.infer<typeof choice>;
type Project = { home: string; cwd: string };
function project(ctx: Project) {
  const identity = verifiedProjectScope(ctx.cwd, ctx.home)?.key;
  if (!identity) return permissionConflict();
  return permissionSubject(
    'destination',
    ['page-project', identity],
    z.union([z.array(choice).max(128), z.literal('public'), z.literal('disabled')]),
  );
}
function index(home: string, reconcile = false) {
  const state = readPermission(home, generations);
  // A readable mismatch can result from interruption between publishing
  // the marker and committing the journal. Only a claimed reconciliation
  // can replace it. Never adopt any of its former generation identifiers.
  const reset = state.state === 'review_required';
  if (reset && !reconcile) return permissionConflict();
  const recorded = reset ? {} : (state.value ?? {});
  return {
    version: state.version,
    reset,
    recorded,
    hosts: !reset && state.value ? retiredPages(home, recorded) : recorded,
  };
}

/** Bind removal to the reviewed generations, even when a previous
 * restrictive write could not publish its config edit. Invoke under the
 * operator claim after validating the prepared configuration. */
export function preparePageRetirement(home: string, names: readonly string[]) {
  const snapshot = mcpAuthorityExists(home) ? index(home).hosts : {};
  const reviewed = names.map(key).map((digest) => ({ digest, generation: snapshot[digest] }));
  return (verify: () => void) => {
    const latest = mcpAuthorityExists(home) ? index(home) : undefined;
    const next = { ...latest?.hosts };
    let changed = false;
    for (const { digest, generation } of reviewed) {
      if (next[digest] !== generation) throw new ConfigRevisionChangedError(globalConfigPath(home));
      if (generation) {
        delete next[digest];
        changed = true;
      }
    }
    if (changed && latest) replacePermission(home, generations, latest.version, next, verify);
    return changed;
  };
}

export interface PageLaunch {
  readonly refresh: (saved: readonly string[]) => void;
  readonly pending: () => boolean;
  readonly pinned: (name: string, generation: string) => boolean;
}

/** Reconcile only the standard operator source. Never adopt newer generations
 * in an existing process. Suspension of the config reader is separate. */
export async function pageLaunch(
  initial: Pick<LoadedConfig, 'globalConfigPath' | 'globalConfig' | 'homeDir'>,
  enabled: boolean,
): Promise<PageLaunch | undefined> {
  const home = initial.homeDir;
  if (initial.globalConfigPath !== globalConfigPath(home)) return undefined;
  const launch = observePages(home, enabled);
  const preparation = preparePermissionState();
  if (preparation) await preparation;
  const initialDomains = initial.globalConfig?.chat_http?.allowed_domains ?? [];
  const confirm = () => currentChatDomains(home, initial.globalConfig !== undefined);
  launch.refresh(initialDomains, confirm);
  for (const delay of [20, 60, 120]) {
    if (!launch.pending()) break;
    await setTimeout(delay);
    launch.refresh(initialDomains, confirm);
  }
  return launch;
}

/** Even an empty home can gain its first project choice in a second
 * process. Observe removals without creating a journal or granting access. */
export function observePageRemovals(home: string): PageLaunch {
  return observePages(home, false);
}

function observePages(home: string, enabled: boolean) {
  let first: Record<string, string> | undefined;
  // A delayed retry can retire only the generations actually observed
  // missing. When the index itself is unreadable, keep the intersection
  // until the first verified snapshot can identify those generations.
  let blocked = false;
  let unknown: Set<string> | undefined;
  let retired = new Set<string>();
  const refresh = (saved: readonly string[], confirm?: () => readonly string[]) => {
    const ceiling = new Set(saved.map(key));
    const previous = unknown;
    const intersect = (list: Set<string>) =>
      new Set([...list].filter((digest) => !previous || previous.has(digest)));
    let accepted = ceiling;
    let retained = intersect(ceiling);
    // The global read and the journal live in separate files. Revalidate
    // before applying a delayed snapshot to another process's generations.
    const verifyDomains = () => {
      if (!confirm) return;
      accepted = new Set(confirm().map(key));
      retained = intersect(accepted);
    };
    const keep = (digest: string, generation: string) =>
      retained.has(digest) && !retired.has(generation);
    try {
      if ((!enabled || !saved.length) && !mcpAuthorityExists(home)) {
        first ??= {};
        blocked = false;
        unknown = undefined;
        retired.clear();
        return;
      }
      withMcpOperatorClaim(
        home,
        (verify) => {
          const { hosts, version, recorded, reset } = index(home, true);
          verifyDomains();
          const next: Record<string, string> = {};
          for (const [digest, generation] of Object.entries(hosts))
            if (keep(digest, generation)) next[digest] = generation;
          if (enabled) for (const digest of accepted) next[digest] ??= randomUUID();
          if (reset || JSON.stringify(recorded) !== JSON.stringify(next))
            replacePermission(home, generations, version, next, verify);
          first ??= Object.fromEntries(
            Object.entries(next).filter(([digest]) => ceiling.has(digest)),
          );
        },
        true,
      );
      blocked = false;
      unknown = undefined;
      retired.clear();
    } catch {
      blocked = true;
      unknown = retained;
      first ??= {};
      try {
        if (mcpAuthorityExists(home)) {
          const { hosts } = index(home);
          verifyDomains();
          retired = new Set(
            Object.entries(hosts).flatMap(([digest, generation]) =>
              keep(digest, generation) ? [] : [generation],
            ),
          );
          unknown = undefined;
          recordRetirements(home, [...retired]);
        }
      } catch {
        // A damaged or unavailable store leaves the launch blocked.
      }
    }
  };
  return {
    refresh,
    pending: () => blocked,
    pinned: (name: string, generation: string) =>
      enabled && !blocked && first?.[key(name)] === generation,
  };
}

function readProject(ctx: Project, pending = false) {
  const subject = project(ctx);
  const permission = readPermission(ctx.home, subject);
  // A pending global retirement blocks list operations. It cannot
  // prevent a separately verified project from turning public reads off.
  const {
    hosts,
    version,
  }: Pick<ReturnType<typeof index>, 'hosts' | 'version'> = pending
    ? { hosts: {}, version: '' }
    : index(ctx.home);
  if (pending && Array.isArray(permission.value)) return permissionConflict();
  const choices = (Array.isArray(permission.value) ? permission.value : []).filter(
    (item) => hosts[item.host] === item.generation,
  );
  return { hosts, choices, subject, permission, version };
}

function pageScope(permission: ReturnType<typeof readProject>['permission']) {
  if (permission.state === 'review_required') return 'review';
  if (permission.value === 'public' || permission.revision === 0) return 'public';
  if (permission.value === 'disabled') return 'disabled';
  return 'restricted';
}

export function effectivePages(
  ctx: Project,
  http: ChatHttpAccess,
  recipients: WebRecipients,
  onDemand = false,
) {
  if (!http.pages || !currentWebRecipients(recipients) || http.suspended()) return undefined;
  if (onDemand) {
    const subject = project(ctx);
    const permission = readPermission(ctx.home, subject);
    const mode = pageScope(permission);
    if (mode === 'public')
      return {
        version: permission.version,
        permits: (url: string) => !!extractChatHttpAuthority(url),
      };
    if (mode !== 'restricted') return undefined;
  }
  if (!http.domains().length) return undefined;
  const { choices, permission, hosts, subject } = readProject(ctx);
  const origins = new Set<string>();
  for (const name of http.domains()) {
    const digest = key(name);
    const generation = hosts[digest];
    if (!generation || !http.pages.pinned(name, generation)) continue;
    for (const item of choices)
      if (item.host === digest && item.recipients === recipients.proof)
        origins.add(name + ':' + String(item.port));
  }
  if (!origins.size) return undefined;
  return {
    version: mcpDigest([subject.subject, permission.version, ...origins]),
    permits(url: string) {
      const target = extractChatHttpAuthority(url);
      return !!target && http.permits(url) && origins.has(target.host + ':' + String(target.port));
    },
  };
}

/** A host without a page profile can still withdraw this project’s
 * previously verified choices. This read never seeds a new journal. */
export function hasPageChoices(ctx: Project) {
  try {
    return mcpAuthorityExists(ctx.home) && readProject(ctx).choices.length > 0;
  } catch {
    return false;
  }
}

// Optional provider and registry checks can fail while the local project
// is readable. Withdrawal must continue to work with only local proof.
function pageEligibility(access: NetworkReviewAccess | undefined) {
  try {
    const recipients = reviewedRecipients(() => access?.recipients());
    const profileCurrent = () =>
      !!access?.tty.isTTY &&
      !access.keyedOnly &&
      access.profiles.current() &&
      !!access.profiles.pages?.current();
    const profileAvailable = profileCurrent();
    const eligible = () => profileCurrent() && currentWebRecipients(recipients);
    const available = eligible();
    const chat = access?.chat?.('http_request');
    const refreshTools = !!chat && !access?.networkTool?.('http_request');
    return { recipients, profileAvailable, eligible, available, chat, refreshTools };
  } catch {
    return {
      recipients: undefined,
      profileAvailable: false,
      eligible: () => false,
      available: false,
      chat: undefined,
      refreshTools: false,
    };
  }
}

export function pageSettings(
  ctx: Project,
  http: ChatHttpAccess,
  saved: readonly string[],
  access: NetworkReviewAccess | undefined,
  assertOpen: () => void,
) {
  const { home } = ctx;
  const scope = verifiedProjectScope(ctx.cwd, home);
  if (!scope) return permissionConflict();
  const pending = http.pages?.pending() === true;
  const { hosts, choices, subject, permission, version } = readProject(ctx, pending);
  const { recipients, profileAvailable, eligible, available, chat, refreshTools } =
    pageEligibility(access);
  const mode = pageScope(permission);
  const publicPages =
    access?.profiles.publicWeb && !access.keyedOnly && access.profiles.pages
      ? {
          mode,
          status:
            !available || chat?.toolModel === false
              ? 'Check /models'
              : chat?.mode === 'auto' && !chat.autoAccepted
                ? 'Check /mode'
                : refreshTools || chat?.inRegistry === false
                  ? 'Refresh tools'
                  : undefined,
          change(enable: boolean) {
            const check = () => {
              assertOpen();
              if (
                project(ctx).subject !== subject.subject ||
                (enable && (pending || !eligible() || mode === 'review'))
              )
                return permissionConflict();
            };
            check();
            return () =>
              withMcpOperatorClaim(
                home,
                (verify) => {
                  check();
                  replacePermission(
                    home,
                    subject,
                    permission.version,
                    enable ? 'public' : 'disabled',
                    verify,
                  );
                  return enable
                    ? 'Public pages enabled for this project.'
                    : 'Page reads stopped for this project.';
                },
                true,
              );
          },
        }
      : undefined;
  const destinations = saved.flatMap((name) => {
    const identity = key(name);
    const generation = hosts[identity];
    const active =
      !!generation && !!http.pages?.pinned(name, generation) && http.domains().includes(name);
    const selected = choices.filter((item) => item.host === identity);
    const ports = [...new Set([443, ...selected.map((item) => item.port)])];
    return ports.map((port) => {
      const entry = selected.find((item) => item.port === port);
      const approved = !!entry && available && entry.recipients === recipients?.proof;
      const mode = chat;
      const status = approved
        ? !active
          ? 'Available next launch'
          : mode?.mode === 'plan' && !access?.profiles.publicWeb
            ? 'Off in Plan'
            : mode && !mode.toolModel
              ? 'Check /models'
              : mode?.mode === 'auto' && !mode.autoAccepted
                ? 'Check /mode'
                : refreshTools || (mode && !mode.inRegistry)
                  ? 'Refresh tools'
                  : mode
                    ? 'Selected · This chat'
                    : 'Selected · Check at chat start'
        : !profileAvailable
          ? 'Unavailable'
          : entry
            ? 'Needs review'
            : permission.state === 'review_required'
              ? 'Check permissions'
              : active
                ? 'Off here'
                : 'Off · Next launch only';
      return { name, port, active, selected: !!entry, status, approved };
    });
  });
  return {
    ...(publicPages ? { publicPages } : {}),
    destinations,
    project: scope.location,
    profileAvailable,
    atLimit: choices.length >= 128,
    canSelect: available,
    refreshTools,
    labels: recipients?.labels ?? [],
    prepare(name: string, port: number, remove: boolean) {
      const host = key(name);
      const generation = hosts[host];
      if (
        pending ||
        !generation ||
        !saved.includes(name) ||
        normalizeChatHttpDomain(name) !== name ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
      )
        return permissionConflict();
      const kept = choices.filter((item) => item.host !== host || item.port !== port);
      if (remove && kept.length === choices.length) return permissionConflict();
      if (!remove && (!recipients || !eligible() || kept.length >= 128))
        return permissionConflict();
      const next: Choice[] = remove
        ? kept
        : [...kept, { host, port, generation, recipients: recipients?.proof ?? '' }];
      return () => {
        assertOpen();
        withMcpOperatorClaim(home, (verify) => {
          const check = () => {
            verify();
            assertOpen();
            if (
              project(ctx).subject !== subject.subject ||
              verifiedProjectScope(ctx.cwd, home)?.key !== scope.key ||
              (!remove && !eligible())
            )
              return permissionConflict();
          };
          check();
          const current = loadChatConfig(ctx).globalConfig?.chat_http?.allowed_domains ?? [];
          const latest = index(home);
          if (
            !current.includes(name) ||
            latest.version !== version ||
            latest.hosts[host] !== generation
          )
            return permissionConflict();
          replacePermission(home, subject, permission.version, next.length ? next : null, check);
        });
      };
    },
  };
}
export type PageSettings = ReturnType<typeof pageSettings>;

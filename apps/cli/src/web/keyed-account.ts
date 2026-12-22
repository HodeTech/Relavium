import { classified, incident } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withMcpOperatorClaim } from '../config/write.js';
import {
  inspectPermission,
  permissionConflict,
  permissionDigest,
  permissionSubject,
  replacePermission,
} from '../mcp/anchored-permission.js';
import { mcpDigest, withLocalMcpAuthority } from '../mcp/authority-store.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { accountSubject, assertSearchScope, readSearchStore } from './search-store.js';
import { apiSearchProof, type KeyedSearchBinding } from './project-search.js';

/** An injected host profile. Neither a project file nor a provider option
 * can enable a destination or determine where the key comes from. */
export interface KeyedProfile {
  /** Explicit host capability. Local maintenance never needs a transport. */
  readonly egress: import('@relavium/db').EgressDeps | undefined;
  readonly current: () => boolean;
  readonly noninteractive: () => boolean;
  readonly keychain?: (service: string) => KeychainStore;
}

export class SearchAccountError extends Error {
  constructor(
    readonly reason: 'locked' | 'lost' | 'invalid' | 'incomplete' | 'cleanup' | 'changed',
  ) {
    super('Review the search account in /permissions (' + reason + ').');
  }
}

const generation = z.string().uuid();
const slot = z
  .object({
    identity: permissionDigest,
    state: z.enum(['ready', 'staged', 'switching', 'removing', 'lost']),
    active: generation.nullable(),
    next: generation.nullable(),
    retired: generation.nullable(),
    profile: permissionDigest,
  })
  .strict();
type Slot = z.infer<typeof slot>;
const primary = permissionSubject('destination', ['search-key', 'exa-api'], slot);
const profileId = apiSearchProof('profile');
const control = 'search-control:exa';
const account = (id: string) => 'search:' + id;
export const searchKeyInput = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9._~+/-]+=*$/u);
const storedKey = z
  .object({ id: generation, secret: searchKeyInput, check: permissionDigest })
  .strict();

function readSlot(home: string) {
  return readSearchStore((scope) => readSlotAt(home, scope));
}

function readSlotAt(home: string, scope: string | undefined) {
  const subject = accountSubject(primary, scope);
  const result = withLocalMcpAuthority(
    home,
    false,
    (store, identity) => {
      const row = inspectPermission(home, subject, store);
      const value = row.value;
      // A failed journal append may have advanced the independent marker.
      // The prior record is useful only for a reviewed withdrawal. Never
      // reconstruct a usable binding or a resumable save from this fallback.
      const withdrawal =
        row.state === 'review_required'
          ? (store.read(subject)?.payload.value ?? undefined)
          : undefined;
      if (
        (value && value.identity !== identity) ||
        (withdrawal && withdrawal.identity !== identity)
      )
        return permissionConflict();
      return { ...row, identity, withdrawal, subject };
    },
    false,
    scope,
  );
  if (result) return result;
  return {
    ...inspectPermission(home, subject),
    identity: undefined,
    withdrawal: undefined,
    subject,
  };
}

function version(value: Slot) {
  return mcpDigest(['search-generation-v1', value.identity, value.profile, value.active]);
}

function usable(value: Slot | undefined): value is Slot & { active: string } {
  return (
    !!value?.active &&
    value.profile === profileId &&
    (value.state === 'ready' || value.state === 'staged')
  );
}

/** Metadata only, including the opaque reference. Recheck after every await. */
export function keyedBinding(
  home: string,
  profile: KeyedProfile,
  intent: 'existing' | 'setup' = 'existing',
): KeyedSearchBinding | undefined {
  const egress = profile.egress;
  if (!egress || !profile.current()) return undefined;
  const observed = readSlot(home);
  const { value } = observed;
  if (!usable(value) || (intent === 'setup' && value.state !== 'ready')) return undefined;
  const id = version(value);
  return Object.freeze({
    route: 'exa-api' as const,
    ...(observed.subject.searchReviewScope
      ? { searchReviewScope: observed.subject.searchReviewScope }
      : {}),
    version: id,
    current: () => {
      if (egress !== profile.egress || !profile.current()) return false;
      const now = readSlot(home);
      return (
        usable(now.value) &&
        version(now.value) === id &&
        (intent === 'existing' || now.version === observed.version)
      );
    },
  });
}

function impact(home: string, value: Slot | undefined, scope: string | undefined) {
  const projects = value?.active
    ? withLocalMcpAuthority(
        home,
        false,
        (store) => store.keyedSearchProjects(apiSearchProof(version(value))),
        false,
        scope,
      )
    : { count: 0, proof: mcpDigest([]) };
  if (!projects) return permissionConflict();
  return projects;
}

function keyring(profile: KeyedProfile, identity: string) {
  return (profile.keychain ?? createOsKeychainStore)('relavium.search.' + identity);
}

function readStored(keys: KeychainStore, id: string) {
  const raw = keys.get(account(id));
  if (!raw || raw.length > 2048) return undefined;
  try {
    const parsed = storedKey.safeParse(JSON.parse(raw));
    if (
      parsed.success &&
      parsed.data.id === id &&
      parsed.data.check === mcpDigest([id, parsed.data.secret])
    )
      return parsed.data.secret;
  } catch {
    // An unreadable value is never returned to the prompt or the journal.
  }
  return undefined;
}

function marker(id: string, key: string) {
  // Both this check and the value stay exclusively inside keychain custody.
  return id + ':' + mcpDigest([id, key]);
}

function setMarker(keys: KeychainStore, expected: string) {
  keys.set(control, expected);
  if (keys.get(control) !== expected)
    throw classified('credential_failed', new SearchAccountError('locked'));
}

function erase(keys: KeychainStore, id: string, beforeMutation: () => void) {
  if (keys.get(control)?.startsWith(id + ':')) throw new SearchAccountError('cleanup');
  beforeMutation();
  keys.delete(account(id));
  if (keys.get(account(id)) !== null) throw new SearchAccountError('cleanup');
}

export type AccountChange = 'save' | 'finish' | 'discard' | 'remove' | 'cleanup';

/** The UI keeps just a revision, count and action. The submitted value is
 * handed directly from the masked input owner to a synchronous mutation. */
export function searchAccount(home: string, profile: KeyedProfile) {
  const observed = readSlot(home);
  const previous = observed.value ?? observed.withdrawal;
  const { subject } = observed;
  const scope = subject.searchReviewScope;
  const affected = impact(home, previous, scope);
  const state = observed.state === 'review_required' ? 'repair' : (previous?.state ?? 'empty');
  const allowed: AccountChange[] = [];
  if (state === 'empty' || (state === 'ready' && !previous?.retired)) allowed.push('save');
  if (state === 'staged' || state === 'switching') allowed.push('finish');
  if (state === 'staged') allowed.push('discard');
  if (state === 'ready' && previous?.retired) allowed.push('cleanup');
  if (previous || state === 'repair') allowed.push('remove');
  return Object.freeze({
    state,
    searchReviewScope: scope,
    affected: affected.count,
    // Observation only. No dispatch capability or keychain read.
    savedVersion: usable(observed.value) ? version(observed.value) : undefined,
    version: mcpDigest([observed.version, affected.proof]),
    allowed: Object.freeze(allowed),
    change(action: AccountChange, assertCurrent: () => void, input?: string) {
      if (!allowed.includes(action)) return permissionConflict();
      if (action === 'save' && !searchKeyInput.safeParse(input).success)
        throw new SearchAccountError('invalid');
      return withMcpOperatorClaim(
        home,
        (verify) => {
          const check = () => {
            verify();
            assertCurrent();
            assertSearchScope(home, scope);
            if (
              (action === 'save' || action === 'finish') &&
              (!profile.egress || !profile.current())
            )
              throw new SearchAccountError('changed');
          };
          check();
          const now = readSlot(home);
          if (
            now.version !== observed.version ||
            now.subject.searchReviewScope !== scope ||
            impact(home, now.value ?? now.withdrawal, scope).proof !== affected.proof
          )
            return permissionConflict();
          const identity = withLocalMcpAuthority(home, true, (_store, id) => id, false, scope);
          if (!identity || (previous && previous.identity !== identity))
            return permissionConflict();
          let expected = now.version;
          const publish = (value: Slot | null) => {
            expected = replacePermission(home, subject, expected, value, check);
          };
          // Native calls can block while the user restores a store. Recheck
          // the exact published revision after each read and before each write.
          const beforeMutation = () => {
            check();
            const live = readSlot(home);
            if (live.identity !== identity || live.version !== expected)
              throw new SearchAccountError('changed');
          };
          const base = { identity, profile: profileId, active: null, next: null, retired: null };
          let current: Slot = previous ?? { ...base, state: 'ready' };
          let failure: SearchAccountError['reason'] = 'locked';
          try {
            if (action === 'remove') {
              current = { ...current, state: 'removing' };
              publish(current);
              failure = 'cleanup';
            }
            const keys = keyring(profile, identity);
            if (action === 'remove') {
              beforeMutation();
              setMarker(keys, 'withdrawn');
              for (const id of [current.active, current.next, current.retired])
                if (id) erase(keys, id, beforeMutation);
              publish(null);
              return;
            }
            if (action === 'discard') {
              if (!current.next) return permissionConflict();
              failure = 'cleanup';
              erase(keys, current.next, beforeMutation);
              publish(current.active ? { ...current, state: 'ready', next: null } : null);
              return;
            }
            if (action === 'save') {
              const next = randomUUID();
              current = { ...current, state: 'staged', next };
              publish(current);
              failure = 'incomplete';
              beforeMutation();
              keys.set(
                account(next),
                JSON.stringify({ id: next, secret: input, check: mcpDigest([next, input]) }),
              );
              if (readStored(keys, next) !== input)
                throw classified('credential_failed', new SearchAccountError('incomplete'));
            }
            if (action !== 'cleanup') {
              const next = current.next;
              if (!next) return permissionConflict();
              const key = readStored(keys, next);
              if (!key) throw classified('credential_failed', new SearchAccountError('incomplete'));
              failure = 'incomplete';
              // Stop the old generation before changing the independent
              // native marker. Neither generation works through a crash here.
              if (current.state !== 'switching') publish({ ...current, state: 'switching' });
              beforeMutation();
              setMarker(keys, marker(next, key));
              current = { ...base, state: 'ready', active: next, retired: current.active };
              publish(current);
            }
            if (current.retired) {
              failure = 'cleanup';
              erase(keys, current.retired, beforeMutation);
              publish({ ...current, retired: null });
            }
          } catch (error) {
            if (failure === 'cleanup') incident('cleanup_pending');
            if (error instanceof SearchAccountError) throw error;
            throw new SearchAccountError(failure);
          }
        },
        true,
      );
    },
  });
}

/** Called only in the validated connection opener under the operator
 * claim. A transient lock cannot revoke an otherwise valid binding. */
export function egressCredentialResolver(
  home: string,
  profile: KeyedProfile,
  ref: string,
  verify: () => void,
): string {
  verify();
  const row = readSlot(home);
  const value = row.value;
  if (!usable(value) || version(value) !== ref || !profile.current())
    throw new SearchAccountError('changed');
  try {
    const keys = keyring(profile, value.identity);
    const active = keys.get(control);
    const secret = active?.startsWith(value.active + ':')
      ? readStored(keys, value.active)
      : undefined;
    if (secret && active === marker(value.active, secret)) {
      verify();
      return secret;
    }
  } catch {
    throw new SearchAccountError('locked');
  }
  replacePermission(home, row.subject, row.version, { ...value, state: 'lost' }, () => {
    verify();
    assertSearchScope(home, row.subject.searchReviewScope);
  });
  throw new SearchAccountError('lost');
}

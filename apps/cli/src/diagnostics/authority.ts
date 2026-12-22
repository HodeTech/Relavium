import { join } from 'node:path';
import { digest, fence, nonce, type Transaction } from './disk.js';
import { Library } from './library.js';
import {
  check,
  consent,
  DiagnosticIssue,
  failure,
  preferences,
  type Destination,
  type Grant,
  type Options,
  type Preferences,
} from './schema.js';
import type { ClockSample } from './native.js';

export function controlPath(home: string) {
  return join(home, '.relavium', 'diagnose-control');
}
export function defaults(home: string): Options {
  return { folder: join(home, '.relavium', 'diagnostics'), interval: 10, minutes: 30, days: 7 };
}
const SETTINGS = 'settings.json';
const CONSENT = 'consent.json';

export function live(tx: Transaction) {
  const grant = tx.consent?.data;
  if (grant?.active) {
    try {
      return tx.grant(grant.generation);
    } catch (error) {
      if (failure(error) !== 'expired') throw error;
    }
  }
  return null;
}
export function state(tx: Transaction, home: string) {
  const { stored, damaged } = tx.readControl(SETTINGS, preferences);
  const resolveDamage = () => {
    if (tx.damagedConsent) {
      if (damaged) return 'both';
      return 'consent';
    }
    if (damaged) return 'settings';
    return undefined;
  };
  const damage = resolveDamage();
  const grant = live(tx);
  const settings = grant?.settings ?? stored?.data.settings ?? defaults(home);
  const places = stored?.data.places ?? [];
  const revision = digest(
    JSON.stringify([
      tx.owner,
      stored?.id ?? '',
      stored?.data ?? damaged ?? null,
      tx.consent?.id ?? '',
      tx.consent?.data ?? tx.damagedConsent ?? null,
      grant?.generation ?? '',
    ]),
  );
  return {
    revision,
    grant,
    settings,
    places,
    damage,
    settingsId: stored?.id ?? damaged?.id ?? '',
  } as const;
}

export function repair(tx: Transaction, home: string, revision: string) {
  const current = state(tx, home);
  check(current.damage && !current.grant && current.revision === revision, 'changed');
  // A partial recovery can only leave recording disabled. Never derive
  // consent or a destination from damaged bytes.
  if (tx.damagedConsent)
    tx.control(
      CONSENT,
      tx.damagedConsent.id,
      { version: 1, owner: tx.owner, active: false, revision: nonce() },
      consent,
    );
  if (current.damage !== 'consent')
    tx.control(
      SETTINGS,
      current.settingsId,
      {
        version: 1,
        owner: tx.owner,
        revision: nonce(),
        settings: defaults(home),
        places: [],
      },
      preferences,
    );
}

export type Change = 'start' | 'change' | 'preferences';
export interface Proposal {
  readonly change: Change;
  readonly revision: string;
  readonly settings: Options;
  readonly destination: Destination;
  readonly started: ClockSample;
  readonly until: number | null;
  readonly reviewed: ClockSample;
  readonly retention?: { affected: number; stamp: string };
}
function reviewTarget(tx: Transaction, home: string, path: string) {
  check(path === defaults(home).folder || path.endsWith('/.relavium-diagnostics'), 'unsafe');
  try {
    const parent = tx.native.diagnoseParent(path);
    const folder = tx.native.diagnoseDestination(path);
    return { path, parent, folder };
  } catch (error) {
    if (failure(error) === 'busy') throw error;
    throw new DiagnosticIssue('unsafe');
  }
}
function retentionImpact(lib: Library, days: number) {
  const cut = lib.tx.clock().wall - days * 86_400_000;
  check(!lib.data.pending && !lib.data.removing, 'uncertain');
  const closed = lib.data.recordings.filter(
    (r) => r.parts.length && r.last <= cut && lib.isClosed(r),
  );
  return {
    affected: closed.length,
    stamp: digest(JSON.stringify(closed.map((r) => [r.id, r.last, r.batch]))),
  };
}
export function prepare(
  tx: Transaction,
  home: string,
  change: Change,
  revision: string,
  settings: Options,
): Proposal {
  const current = state(tx, home);
  check(
    current.revision === revision && (change === 'change') === (current.grant !== null),
    'changed',
  );
  const destination = reviewTarget(tx, home, settings.folder);
  const old = current.places.find((d) => d.path === destination.path);
  check(
    !old || (old.folder === destination.folder && old.parent === destination.parent),
    'changed',
  );
  // Path spelling alone cannot identify a folder on all supported
  // volumes. An alias must never skip retention review or seal the
  // current log. Review the saved spelling instead.
  check(
    !destination.folder ||
      !current.places.some((d) => d.folder === destination.folder && d.path !== destination.path),
    'changed',
  );
  check(old || current.places.length < 48, 'quota');
  // A destination may be managed by a different operator home. Verify
  // existing inventory before offering the change, without creating one.
  const names = destination.folder ? tx.attach(destination) : [];
  const existing = old || names.length ? new Library(tx, names) : undefined;
  const reviewed = tx.clock();
  const previous = current.grant;
  const preserve =
    previous &&
    (settings.minutes === previous.settings.minutes ||
      (settings.minutes !== null &&
        (previous.settings.minutes === null || settings.minutes < previous.settings.minutes)));
  const started = preserve ? { wall: previous.started, elapsed: previous.elapsed } : reviewed;
  const until =
    change === 'preferences' || settings.minutes === null
      ? null
      : started.wall + settings.minutes * 60_000;
  const retention =
    existing &&
    (!old || settings.days < current.settings.days || settings.folder !== current.settings.folder)
      ? retentionImpact(existing, settings.days)
      : undefined;
  return {
    revision,
    change,
    settings,
    destination,
    reviewed,
    started,
    until,
    ...(retention ? { retention } : {}),
  };
}
export function fresh(tx: Transaction, reviewed: ClockSample) {
  const now = tx.clock();
  check(
    now.wall >= reviewed.wall &&
      now.elapsed >= reviewed.elapsed &&
      now.wall - reviewed.wall <= 120000 &&
      now.elapsed - reviewed.elapsed <= 120000,
    'changed',
  );
}
function checkedRetention(tx: Transaction, proposal: Proposal) {
  const { destination, settings } = proposal;
  const checkedNames = proposal.retention ? tx.attach(destination) : undefined;
  if (checkedNames) {
    const impact = retentionImpact(new Library(tx, checkedNames), settings.days);
    check(impact.stamp === proposal.retention?.stamp, 'changed');
  }
  return checkedNames;
}
export function apply(tx: Transaction, home: string, proposal: Proposal) {
  const { revision, change, settings, destination, started, until } = proposal;
  fresh(tx, proposal.reviewed);
  const current = state(tx, home);
  check(
    current.revision === revision && (change === 'change') === (current.grant !== null),
    'changed',
  );
  const actual = reviewTarget(tx, home, settings.folder);
  check(
    actual.path === destination.path &&
      actual.folder === destination.folder &&
      actual.parent === destination.parent,
    'changed',
  );
  const checkedNames = checkedRetention(tx, proposal);
  const selected: Preferences = {
    version: 1,
    owner: tx.owner,
    revision: nonce(),
    settings,
    places: current.places,
  };
  const retireIfDue = () => {
    if (change !== 'change' || !current.grant || until === null) return false;
    const now = tx.clock();
    if (now.wall < until && now.elapsed - started.elapsed < until - started.wall) return false;
    stop(tx, current.grant.generation, current.grant.revision);
    return true;
  };
  if (retireIfDue()) {
    tx.control(SETTINGS, current.settingsId, selected, preferences);
    return null;
  }
  if (change === 'preferences') {
    // Reconnect a previously managed folder while Off. Both review and
    // confirmation validated the same owner, destination and inventory.
    if (checkedNames && !selected.places.some((p) => p.path === tx.target.path))
      selected.places = [tx.target, ...selected.places];
    tx.control(SETTINGS, current.settingsId, selected, preferences);
    return null;
  }
  check(
    selected.places.length < 48 || selected.places.some((p) => p.path === actual.path),
    'quota',
  );
  const names = checkedNames ?? tx.attach(destination, !destination.folder);
  const previous = current.grant;
  const same =
    previous && previous.destination.folder === tx.target.folder && previous.until === until;
  const grant: Grant = {
    version: 1,
    owner: tx.owner,
    revision: nonce(),
    active: true,
    generation: same ? previous.generation : nonce(),
    settings,
    destination: tx.target,
    started: started.wall,
    elapsed: started.elapsed,
    until,
  };
  if (!current.grant) fence(tx.clock(), grant);
  const existing = names.length ? new Library(tx, names) : undefined;
  tx.probe();
  const library = existing ?? new Library(tx, names, true);
  library.reconcile();
  // Preferences alone never activate recording. An interrupted two-file
  // update leaves the previous authority (including its settings) in effect.
  selected.places = [tx.target, ...selected.places.filter((p) => p.path !== tx.target.path)];
  tx.control(SETTINGS, current.settingsId, selected, preferences);
  try {
    tx.control(CONSENT, tx.consent?.id ?? '', grant, consent, grant);
  } catch (error) {
    // An edit can cross the shorter deadline during publication itself.
    // CAS against the prior authority, never a later activation.
    if (retireIfDue()) return null;
    throw error;
  }
  return grant;
}

export function stop(tx: Transaction, generation: string, revision: string) {
  const current = tx.consent;
  check(
    current?.data.active &&
      current.data.generation === generation &&
      current.data.revision === revision,
    'changed',
  );
  // No target access, inventory read or preference repair on withdrawal.
  tx.retire(generation);
}
export function participate(tx: Transaction, candidate: string) {
  const current = tx.consent;
  check(current?.data.active && current.id === candidate, 'withdrawn');
  const grant = tx.grant(current.data.generation);
  const names = tx.attach(grant.destination);
  // Bind participation to a validated, existing inventory.
  const library = new Library(tx, names);
  check(library.revision, 'unsafe');
  return grant;
}

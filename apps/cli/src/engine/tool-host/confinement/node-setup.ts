import { join } from 'node:path';

import { awaitConfinementCheck } from './await-check.js';
import type { CurrentProjectConfinementStatus } from './macos-current-project.js';
import {
  nodeRelease,
  otherPrivateNodeTarget,
  privateNodePath,
  releaseOffer,
  type NodeTransfer,
} from './node-artifact.js';
import {
  assertRuntimeProof,
  destinationAvailable,
  directoryTransition,
  checkRuntimeReceipt,
  installRuntime,
  isPrivateRuntime,
  removeRuntime,
} from './node-install.js';
import {
  completeNodePath,
  expandNodePath,
  hasCode,
  localNodePath,
  NodeSetupError,
  runtimeStamp,
} from './node-local.js';
export { nodeSetupFailure } from './node-local.js';
import type { ConfinementAvailability, NodeCheck } from './state.js';

export type NodeIssue = Exclude<NodeCheck, { kind: 'verified' }>;

export interface NodeChoice {
  readonly path: string;
  readonly source: string;
  readonly version: string;
  readonly current: boolean;
  readonly privateCopy: boolean;
  readonly withdrawn?: true;
}

export interface NodeDownload {
  readonly url: string;
  readonly version: string;
  readonly architecture: string;
  readonly bytes: number;
  readonly diskBytes: number;
  readonly path: string;
}

export interface NodeScan {
  readonly project: string;
  readonly granted: boolean;
  readonly current: string;
  readonly currentSource?: string;
  readonly incompleteSource?: string;
  readonly issue?: NodeIssue;
  readonly incomplete: boolean;
  readonly more?: true;
  readonly choices: readonly NodeChoice[];
  readonly versions: readonly string[];
  readonly download?: NodeDownload;
  readonly unavailable?: string;
  readonly gitIssue?: string;
  readonly removable?: NodeChoice;
}

export interface NodeSetup {
  readonly scan: (signal: AbortSignal) => Promise<NodeScan>;
  readonly check: (path: string, signal: AbortSignal) => Promise<NodeChoice>;
  readonly complete: (prefix: string, signal: AbortSignal) => Promise<string | undefined>;
  readonly save: (
    choice: NodeChoice,
    signal: AbortSignal,
  ) => Promise<'saved' | 'unchanged' | 'uncertain'>;
  readonly acquire: (
    download: NodeDownload,
    signal: AbortSignal,
    progress: (text: string) => void,
    onPublished?: () => void,
  ) => Promise<NodeChoice>;
  readonly remove: (choice: NodeChoice, signal: AbortSignal) => Promise<void>;
}

type Seen = Exclude<CurrentProjectConfinementStatus, { kind: 'unavailable' }>;
type Profile = { readonly home: string; readonly versions: readonly string[] };
interface Review {
  readonly seen: Seen;
  readonly profile: Profile;
  readonly verified: Map<NodeChoice, string>;
  offer?: { readonly value: NodeDownload; readonly ready: () => boolean };
  retired?: { choice: NodeChoice; stamp: string };
}

function candidates(profile: Profile, seen: Seen) {
  const { home, versions } = profile;
  const paths = new Map<string, string>();
  const add = (path: string, source: string) => {
    if (!paths.has(path) && paths.size < 12) paths.set(path, source);
  };
  if (seen.runtime) add(seen.runtime, 'Project selection');
  add(process.execPath, 'Relavium’s Node');
  add(privateNodePath(home), 'Private download');
  add('/usr/local/bin/node', 'System installation');
  for (const version of versions) {
    add(join(home, '.nvm', 'versions', 'node', 'v' + version, 'bin/node'), 'nvm');
    add(join(home, '.volta', 'tools', 'image', 'node', version, 'bin/node'), 'Volta');
    add(join(home, '.asdf', 'installs', 'nodejs', version, 'bin/node'), 'asdf');
    add(join(home, '.local', 'share', 'mise', 'installs', 'node', version, 'bin/node'), 'mise');
    add(
      join(
        home,
        'Library',
        'Application Support',
        'fnm',
        'node-versions',
        'v' + version,
        'installation/bin/node',
      ),
      'fnm',
    );
    add(join(home, 'Library', 'pnpm', 'nodejs', version, 'bin/node'), 'pnpm');
  }
  return paths;
}

function sameRecord(a: Seen, b: CurrentProjectConfinementStatus) {
  return (
    b.kind !== 'unavailable' &&
    b.identity === a.identity &&
    b.kind === a.kind &&
    b.runtime === a.runtime &&
    b.revision === a.revision &&
    !b.replaced
  );
}

export function createNodeSetup(
  confinement: ConfinementAvailability,
  lifetime: NodeTransfer = {},
): NodeSetup {
  const { currentProject: project, nodeSetup: probe } = confinement;
  if (!project || !probe) throw new NodeSetupError('unknown');
  const { root, status, save } = project;
  let active: Review | undefined;
  let continuation:
    | {
        review: Review;
        next: number;
        choices: NodeChoice[];
        issue: NodeIssue | undefined;
        incompleteSource: string | undefined;
      }
    | undefined;
  let retiring: Promise<void> | undefined;
  async function isolatedGit(signal: AbortSignal) {
    const result = await probe?.prepareDownload?.(signal);
    signal.throwIfAborted();
    if (typeof result !== 'function') throw new NodeSetupError(result ?? 'git-check');
    if (!result()) throw new NodeSetupError('unavailable');
    return result;
  }

  function carryForward(r: Review) {
    const batch = continuation;
    continuation = undefined;
    if (
      !batch ||
      !sameRecord(batch.review.seen, r.seen) ||
      r.profile.home !== batch.review.profile.home ||
      r.profile.versions.join() !== batch.review.profile.versions.join()
    )
      return;
    try {
      const choices = batch.choices.map((choice) => {
        const stamp = runtimeStamp(choice.path);
        if (batch.review.verified.get(choice) !== stamp) throw new NodeSetupError('stale');
        assertRuntimeProof(r.profile.home, choice.path);
        const fresh = Object.freeze({ ...choice });
        r.verified.set(fresh, stamp);
        return fresh;
      });
      const old = batch.review.retired;
      if (old?.stamp !== undefined && runtimeStamp(old.choice.path) === old.stamp)
        r.retired = { choice: Object.freeze({ ...old.choice }), stamp: old.stamp };
      return { ...batch, choices };
    } catch {
      // A changed file invalidates the batch. Start with the current selection.
      r.verified.clear();
      return;
    }
  }

  function requireReview(signal: AbortSignal, r = active): Review {
    signal.throwIfAborted();
    const profile = probe?.profile();
    if (
      !r ||
      r !== active ||
      profile?.home !== r.profile.home ||
      profile.versions.join() !== r.profile.versions.join() ||
      !sameRecord(r.seen, status())
    )
      throw new NodeSetupError('stale');
    return r;
  }

  async function inspect(
    r: Review,
    path: string,
    source: string,
    signal: AbortSignal,
    manual = false,
  ): Promise<NodeChoice | NodeIssue> {
    const { home, versions } = r.profile;
    signal.throwIfAborted();
    const canonical = await localNodePath(home, root, path);
    signal.throwIfAborted();
    if (otherPrivateNodeTarget(home, canonical)) return { kind: 'architecture' };
    if (isPrivateRuntime(home, canonical) && canonical !== privateNodePath(home))
      throw new NodeSetupError('file');
    const stamp = runtimeStamp(canonical);
    try {
      await checkRuntimeReceipt(home, canonical);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof NodeSetupError) || error.reason !== 'withdrawn') throw error;
      if (
        !manual &&
        canonical === privateNodePath(home) &&
        r.seen.runtime !== canonical &&
        runtimeStamp(canonical) === stamp
      ) {
        // Deliberately absent from r.verified. This handle cannot be selected.
        r.retired = {
          stamp,
          choice: Object.freeze({
            path: canonical,
            source: 'Private download',
            version: nodeRelease().version,
            current: false,
            privateCopy: true,
            withdrawn: true,
          }),
        };
      }
      return { kind: 'withdrawn' };
    }
    signal.throwIfAborted();
    const result = await probe?.check(canonical, signal);
    signal.throwIfAborted();
    if (!result) throw new NodeSetupError('unknown');
    if (result.kind !== 'verified') return result;
    if (runtimeStamp(canonical) !== stamp || !versions.includes(result.version))
      throw new NodeSetupError('stale');
    assertRuntimeProof(home, canonical);
    const pin =
      !r.seen.runtime &&
      canonical === process.execPath &&
      (manual || canonical === privateNodePath(home) || result.version !== process.versions.node);
    const choice = Object.freeze({
      path: canonical,
      source: pin ? 'Use this Node path' : source,
      version: result.version,
      current: !pin && canonical === (r.seen.runtime ?? process.execPath),
      privateCopy: canonical === privateNodePath(home),
    });
    r.verified.set(choice, stamp);
    return choice;
  }

  async function verify(
    r: Review,
    path: string,
    source: string,
    signal: AbortSignal,
    manual = false,
  ) {
    let result;
    try {
      result = await inspect(r, path, source, signal, manual);
    } catch (error) {
      if (hasCode(error, 'ENOENT')) throw new NodeSetupError('file');
      throw error;
    }
    requireReview(signal, r);
    if ('kind' in result) throw new NodeSetupError(result.kind, result.version);
    return result;
  }

  async function checkedChoice(r: Review, choice: NodeChoice, signal: AbortSignal) {
    const stamp = r.verified.get(choice);
    if (!stamp || stamp !== runtimeStamp(choice.path)) throw new NodeSetupError('stale');
    const fresh = await verify(r, choice.path, choice.source, signal);
    if (fresh.version !== choice.version || stamp !== r.verified.get(fresh))
      throw new NodeSetupError('stale');
    return stamp;
  }

  return {
    async scan(signal) {
      active = undefined;
      signal.throwIfAborted();
      const profile = probe.profile();
      const seen = status();
      if (!profile || seen.kind === 'unavailable' || seen.replaced)
        throw new NodeSetupError('stale');
      const r: Review = { seen, profile, verified: new Map() };
      active = r;
      const current = seen.runtime ?? process.execPath;
      const entries = [...candidates(profile, seen)];
      const timer = AbortSignal.timeout(3000);
      const cancel = AbortSignal.any([timer, signal]);
      const previous = carryForward(r);
      const start = previous?.next ?? 0;
      const choices = previous?.choices ?? [];
      let issue = previous?.issue;
      let incompleteSource = previous?.incompleteSource;
      const rememberChoice = (result: NodeChoice | NodeIssue, path: string, source: string) => {
        if ('kind' in result) {
          if (path === current) issue = result;
          if (result.kind === 'unknown') incompleteSource ??= source;
        } else choices.push(result);
      };
      const recordFailure = (
        error: unknown,
        index: number,
        started: boolean,
        path: string,
        source: string,
      ) => {
        signal.throwIfAborted();
        if (timer.aborted && (index > start || !started)) {
          requireReview(signal, r);
          // Retry a candidate interrupted by the cumulative budget with
          // a full budget of its own. Completed checks retain no consent.
          continuation = { review: r, next: index, choices, issue, incompleteSource };
          incompleteSource ??= source;
          return false;
        }
        const missing = hasCode(error, 'ENOENT');
        const invalid = error instanceof NodeSetupError && error.reason === 'file';
        if (!missing && !invalid) incompleteSource ??= source;
        if (path === current) issue = { kind: missing || invalid ? 'file' : 'unknown' };

        return true;
      };
      for (let index = start; index < entries.length; index++) {
        const pair = entries[index];
        if (!pair) continue;
        const [path, source] = pair;
        let started = false;
        try {
          const result = await awaitConfinementCheck(async () => {
            // A timed-out file read may still own a handle. Do not pile up
            // operations on retries. Native processes have their own join.
            await retiring;
            cancel.throwIfAborted();
            started = true;
            const run = () => inspect(r, path, source, cancel);
            const work = lifetime.work?.retainWork?.(run) ?? run();
            retiring = work.then(
              () => undefined,
              () => undefined,
            );
            return work;
          }, cancel);
          rememberChoice(result, path, source);
        } catch (error) {
          if (!recordFailure(error, index, started, path, source)) break;
        }
      }
      requireReview(signal, r);
      let gitIssue: string | undefined;
      const removable =
        r.retired?.choice ?? choices.find((choice) => choice.privateCopy && !choice.current);
      let unavailable = 'No approved download is available. Choose an existing file.';
      const offer = releaseOffer(profile.home, profile.versions);
      const gitFailure = (error: unknown) => {
        signal.throwIfAborted();
        if (timer.aborted && start < entries.length) {
          continuation = {
            review: r,
            next: entries.length,
            choices,
            issue,
            incompleteSource,
          };
          incompleteSource = 'Git isolation';
        } else {
          gitIssue =
            error instanceof NodeSetupError
              ? error.message
              : new NodeSetupError('git-check').message;
        }
      };
      const checkDownload = async (offer: NodeDownload) => {
        try {
          if (seen.runtime === offer.path)
            unavailable = 'Reset the missing project choice before downloading another copy.';
          else if (destinationAvailable(profile.home, root)) {
            await directoryTransition();
            try {
              const ready = await awaitConfinementCheck(() => isolatedGit(cancel), cancel);
              r.offer = { value: offer, ready };
            } catch (error) {
              gitFailure(error);
            }
          } else unavailable = 'The private copy couldn’t be verified. Choose another file.';
        } catch {
          unavailable = 'Private storage unavailable. Choose an existing file.';
        }
      };
      if (offer && !incompleteSource && choices.length === 0) await checkDownload(offer);
      requireReview(signal, r);
      const scanResult = (): NodeScan => {
        return {
          project: root,
          granted: seen.kind === 'granted',
          current,
          currentSource: seen.runtime ? 'Project selection' : 'Relavium’s Node',
          ...(incompleteSource ? { incompleteSource } : {}),
          versions: profile.versions,
          choices,
          incomplete: incompleteSource !== undefined,
          ...(gitIssue ? { gitIssue } : {}),
          ...(continuation ? { more: true } : {}),
          ...(issue ? { issue } : {}),
          ...(removable && removable.path !== process.execPath ? { removable } : {}),
          ...(r.offer ? { download: r.offer.value } : { unavailable }),
        };
      };
      return scanResult();
    },
    async check(value, signal) {
      const r = requireReview(signal);
      return verify(r, expandNodePath(r.profile.home, value), 'Selected file', signal, true);
    },
    async complete(value, signal) {
      const r = requireReview(signal);
      const match = await completeNodePath(r.profile.home, root, value, signal);
      requireReview(signal, r);
      return match;
    },
    async save(choice, signal) {
      const r = requireReview(signal);
      const stamp = await checkedChoice(r, choice, signal);
      requireReview(signal, r);
      if (choice.current) return 'unchanged';
      let entered = false;
      try {
        await save(r.seen, r.seen.kind === 'granted', choice.path, () => {
          signal.throwIfAborted();
          lifetime.assertAdmitting?.();
          if (active !== r || runtimeStamp(choice.path) !== stamp)
            throw new NodeSetupError('stale');
          assertRuntimeProof(r.profile.home, choice.path);
          entered = true;
        });
      } catch (error) {
        if (!entered) throw error instanceof NodeSetupError ? error : new NodeSetupError('stale');
      }
      const after = status();
      active = undefined;
      return after.kind === r.seen.kind &&
        after.identity === r.seen.identity &&
        after.runtime === choice.path &&
        after.revision !== r.seen.revision
        ? 'saved'
        : 'uncertain';
    },
    async acquire(offer, signal, progress, onPublished) {
      const r = requireReview(signal);
      const review = r.offer;
      if (offer !== review?.value) throw new NodeSetupError('stale');
      delete r.offer;
      const { home, versions } = r.profile;
      if (!review.ready()) throw new NodeSetupError('unavailable');
      // Re-resolve the executable and verify its version after the user's
      // review and after the transfer. Neither a cached sandbox result nor a
      // successful earlier check establishes that Git is still available.
      let ready = await isolatedGit(signal);
      requireReview(signal, r);
      await installRuntime(home, root, offer, signal, {
        progress,
        eligible: () => {
          requireReview(signal, r);
          return ready() && releaseOffer(home, versions)?.url === offer.url;
        },
        verify: async (path) => {
          const result = await probe.check(path, signal);
          if (result.kind !== 'verified' || result.version !== offer.version)
            throw new NodeSetupError('integrity');
          if (!ready()) throw new NodeSetupError('unavailable');
          ready = await isolatedGit(signal);
        },
        lifetime,
        onPublished,
      });
      try {
        return await verify(r, offer.path, 'Private download', signal);
      } catch {
        throw new NodeSetupError('retained');
      }
    },
    async remove(choice, signal) {
      const r = requireReview(signal);
      if (!choice.privateCopy || choice.current) throw new NodeSetupError('busy');
      const stamp =
        choice === r.retired?.choice ? r.retired.stamp : await checkedChoice(r, choice, signal);
      requireReview(signal, r);
      lifetime.assertAdmitting?.();
      await removeRuntime(r.profile.home, choice.path, stamp, signal, lifetime.assertAdmitting);
      active = undefined;
    },
  };
}

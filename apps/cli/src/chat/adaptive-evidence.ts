import { createHash } from 'node:crypto';
import type { AdaptiveAssignment, FsCapability } from '@relavium/core';
import { isAdaptiveReadPath } from '@relavium/shared';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';

type Signal = Parameters<FsCapability['readFile']>[2];
export type ListedKind = (path: string, kind: 'file' | 'directory') => void;
type Inspection = {
  readonly read: (signal: Signal, expected?: string, listed?: ListedKind) => Promise<string>;
  readonly digest: string;
  readonly input?: string;
  readonly empty: boolean;
  readonly literal?: boolean;
  seen: boolean;
};

function fingerprint(value: object) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// Keep the repeatable operation and its digest. A comparison may
// consult a matching listing in this read only. Do not retain entries.
function verifier<T extends object>(
  read: (signal: Signal) => Promise<T>,
  complete: (result: T) => boolean,
  visit?: (value: T, listed: ListedKind) => void,
): Inspection['read'] {
  return async (signal, expected, listed) => {
    const value = await read(signal);
    if (signal?.aborted) refused();
    const digest = fingerprint(value);
    if (
      expected === undefined &&
      (!complete(value) || untrustedSecretMaskRanges(JSON.stringify(value)).length)
    )
      refused();
    if (listed && digest === expected) visit?.(value, listed);
    return digest;
  };
}

function relative(path: string) {
  return isAdaptiveReadPath(path) && !untrustedSecretMaskRanges(path).length;
}
export function feasibleRead(task: Pick<AdaptiveAssignment, 'inputs'>) {
  return task.inputs.every(
    ({ path, kind }) => relative(path) && (kind === 'directory' || path !== '.'),
  );
}

function refused(): never {
  throw new Error('Use a complete read within the assigned inputs.');
}

/** Each witness belongs to one attempt. Only host responses that fit
 * the model-facing tool envelope can satisfy the inspection contract.
 * No source bytes or history are copied into the receipt. */
export class AdaptiveEvidence {
  readonly #inspections: Inspection[] = [];
  readonly #raw = new WeakMap<object, Inspection>();
  #reads = 0;
  #replay: 'adaptive' | 'observation' | undefined;

  // A completed attempt belongs to a single live view. Do not allow
  // another wrapper to renew it after revocation or add later reads.
  claimObservation() {
    if (this.prior || this.#replay || this.#reads !== this.#inspections.length || !this.literalOnly)
      return;
    this.#replay = 'observation';
    return (signal: Signal, beforeRead: () => boolean) =>
      this.#current(signal, undefined, beforeRead);
  }
  #retained = 0;
  get retainedBytes(): number {
    return this.#retained + (this.prior?.retainedBytes ?? 0);
  }
  readonly assignment: Pick<AdaptiveAssignment, 'inputs' | 'tools'>;
  constructor(
    assignment: AdaptiveAssignment | Pick<AdaptiveAssignment, 'inputs' | 'tools'>,
    readonly prior?: AdaptiveEvidence,
  ) {
    if (!feasibleRead(assignment)) refused();
    // A repeatable file read needs neither the routing key nor the task text.
    const inputs = assignment.inputs.map((item) => Object.freeze({ ...item }));
    const tools = [...assignment.tools];
    Object.freeze(inputs);
    Object.freeze(tools);
    this.assignment = Object.freeze({ inputs, tools });
    this.#retained = Buffer.byteLength(JSON.stringify(this.assignment));
  }

  readonly projectRead = (path: string) =>
    relative(path) &&
    this.assignment.inputs.some(
      (item) =>
        item.path === path ||
        (item.kind === 'directory' && (item.path === '.' || path.startsWith(item.path + '/'))),
    );

  readonly restrict = (fs: FsCapability): FsCapability => {
    const inspect = async <T extends object>(
      tool: AdaptiveAssignment['tools'][number],
      path: string,
      opts: object,
      signal: Signal,
      read: (signal: Signal) => Promise<T>,
      complete: (result: T) => boolean,
      {
        empty,
        visit,
      }: {
        empty?: (result: T) => boolean;
        visit?: (value: T, listed: ListedKind) => void;
      } = {},
    ): Promise<T> => {
      const kind = tool === 'read_file' ? 'file' : 'directory';
      const item = this.assignment.inputs.find(
        (input) => input.path === path && input.kind === kind,
      );
      if (
        this.#replay === 'observation' ||
        ++this.#reads > 64 ||
        !this.assignment.tools.includes(tool) ||
        !this.projectRead(path) ||
        (!item &&
          !this.assignment.inputs.some(
            (input) =>
              input.kind === 'directory' &&
              (input.path === '.' || path.startsWith(input.path + '/')),
          ))
      )
        refused();
      const value = await read(signal);
      if (!complete(value) || untrustedSecretMaskRanges(JSON.stringify(value)).length) refused();
      const receipt: Inspection = {
        read: verifier(read, complete, visit),
        digest: fingerprint(value),
        seen: false,
        empty: empty?.(value) === true,
        literal:
          (tool === 'read_file' || tool === 'list_directory') &&
          Object.values(opts).every((value) => value === false || value === undefined),
        ...(item ? { input: item.id } : {}),
      };
      this.#retained += 512 + Buffer.byteLength(JSON.stringify([tool, path, opts]));
      this.#raw.set(value, receipt);
      this.#inspections.push(receipt);
      return value;
    };
    return {
      writeFile: refused,
      readFile: (path, opts, signal) =>
        opts.glob
          ? refused()
          : inspect(
              'read_file',
              path,
              opts,
              signal,
              (s) => fs.readFile(path, opts, s),
              (value) => !value.media && !value.range?.omittedBytes,
            ),
      listDirectory: (path, opts, signal) =>
        inspect(
          'list_directory',
          path,
          opts,
          signal,
          (s) => fs.listDirectory(path, opts, s),
          (value) => !value.incomplete && !value.truncated,
          {
            empty: (value) => !opts.glob && !value.entries.length,
            visit: (value, listed) => {
              for (const entry of value.entries)
                if (entry.type !== 'symlink')
                  listed(path === '.' ? entry.name : path + '/' + entry.name, entry.type);
            },
          },
        ),
      findFiles: (path, opts, signal) =>
        inspect(
          'find_files',
          path,
          opts,
          signal,
          (s) => fs.findFiles?.(path, opts, s) ?? refused(),
          (value) => !value.stats.incomplete,
        ),
      searchFiles: (path, opts, signal) =>
        inspect(
          'search_files',
          path,
          opts,
          signal,
          (s) => fs.searchFiles?.(path, opts, s) ?? refused(),
          (value) => !value.stats.incomplete && value.matches.every((match) => !match.omittedBytes),
        ),
      acknowledgeInspection: (_scope, raw) => {
        if (!raw || typeof raw !== 'object') return;
        const receipt = this.#raw.get(raw);
        if (receipt) receipt.seen = true;
      },
    };
  };
  // Consult only after a confirmed, complete response from this attempt.
  get examined() {
    return [...new Set(this.#inspections.flatMap((r) => (r.seen && r.input ? [r.input] : [])))];
  }
  /** A filtered, ranged or recursive request has a different domain.
   * Keep the general adaptive examination contract separate. */
  get literalOnly() {
    return this.#inspections.every(
      (item) => item.literal === true && item.seen && item.input !== undefined,
    );
  }
  get empty() {
    return (
      !!this.assignment.inputs.length &&
      this.assignment.inputs.every((input) =>
        this.#inspections.some((r) => r.seen && r.empty && r.input === input.id),
      )
    );
  }
  /** A new linked assignment may revisit a changed file. Freeze the
   * current read versions separately. Never refresh a past report in
   * place or treat these checks as inspections by the new reviewer. */
  async baseline(signal: Signal): Promise<AdaptiveEvidence> {
    if (this.#replay === 'observation') refused();
    this.#replay = 'adaptive';
    const prior = await this.prior?.baseline(signal);
    const next = new AdaptiveEvidence(this.assignment, prior);
    let changed = prior !== this.prior;
    for (const receipt of this.#inspections) {
      if (signal?.aborted || !receipt.seen) refused();
      const digest = await receipt.read(signal);
      if (digest !== receipt.digest) changed = true;
      next.#inspections.push({ read: receipt.read, digest, empty: false, seen: true });
    }
    next.#retained = this.#retained;
    return changed ? next : this;
  }
  current(signal: Signal, listed?: ListedKind): Promise<boolean> {
    if (this.#replay === 'observation') return Promise.resolve(false);
    this.#replay = 'adaptive';
    return this.#current(signal, listed);
  }
  async #current(
    signal: Signal,
    listed?: ListedKind,
    beforeRead?: () => boolean,
  ): Promise<boolean> {
    try {
      if (this.prior && !(await this.prior.current(signal, listed))) return false;
      for (const receipt of this.#inspections) {
        if (
          (beforeRead && !beforeRead()) ||
          signal?.aborted ||
          !receipt.seen ||
          (await receipt.read(signal, receipt.digest, listed)) !== receipt.digest
        )
          return false;
      }
      return !signal?.aborted;
    } catch {
      return false;
    }
  }
}

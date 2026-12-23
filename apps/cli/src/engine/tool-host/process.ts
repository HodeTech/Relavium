import { createHash } from 'node:crypto';
import { OfflineInstallFailed } from './confinement/offline-profile.js';
import { OfflineUncertain } from './confinement/offline-engine.js';
import { offlineCommand } from './confinement/offline-command.js';
import { isolationRoute } from './confinement/isolation.js';
import { type ChildProcess, spawn } from 'node:child_process';
import type { BigIntStats } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep, win32 } from 'node:path';
import { Readable, Writable } from 'node:stream';

import { ToolCommandStoppedError, ToolPreparationError } from '@relavium/core';
import type {
  PreparedCommand,
  PreparedCommandFacts,
  ProcessCapability,
  ProcessResult,
} from '@relavium/core';
import {
  isForbiddenDeclaredEnvKey,
  type AbortSignalLike,
  type ManagedCommandProgress,
} from '@relavium/shared';

import { minimalBaseEnv } from '../../process/minimal-base-env.js';
import { findOnPath } from '../find-on-path.js';
import { commandOperands, inProcessNodeTestMajor } from '../../chat/command-classifier.js';
import { trustedExecutableRoute, windowsExecutablePath } from './executable-route.js';
import { isProtectedPolicyPath } from './fs.js';
import { assertFsPolicyPath, fsPolicyScopeRoots, type FsPathPolicy } from './fs-policy.js';
import { containingCheckout } from './git-checkout.js';
import type {
  ConfinedLaunch,
  LaunchConfinement,
  SessionConfinement,
} from './confinement/provider.js';
import {
  ConfinementToolchainUnavailableError,
  CurrentProjectConfinementRefusal,
  LinuxToolchainUnavailableError,
  LinuxWorkspaceUnavailableError,
  ManagedWriterCleanupUnconfirmed,
} from './confinement/state.js';
import { confinedCompletion } from './confinement/status.js';
import {
  confirmNativeGroupAbsent,
  createNativeProcessController,
  type NativeProcessController,
} from '../../process/native-process-owner.js';
import {
  WindowsTeardownUnavailableError,
  WINDOWS_TEARDOWN_UNAVAILABLE_MESSAGE,
} from '../../process/windows-teardown.js';

import {
  HostCapabilityError,
  HostDeniedError,
  throwIfAborted as throwIfAbortedShared,
} from './errors.js';

/**
 * The Node host **mechanism** half of the `ToolHost.process` capability arm (2.5.A, [ADR-0055](../../../../../docs/decisions/0055-cli-host-capability-seam-tool-environment-factory.md);
 * the engine owns the policy — the authorized command — the host owns the spawn, [ADR-0037](../../../../../docs/decisions/0037-engine-tool-execution-boundary.md)).
 * It backs `run_command` and `git_commit`. The separate Git read capability shares native process ownership.
 *
 * The discipline is [built-in-tools.md](../../../../../docs/reference/shared-core/built-in-tools.md) §Subprocess
 * environment + [tool-registry.md](../../../../../docs/reference/shared-core/tool-registry.md):
 * - **`shell: false`** — no shell, so no metacharacter/quoting injection; the engine already authorized
 *   the command (the allowlist, or in a chat the person's approval), the host never re-parses it.
 * - **Host-resolved executable** — the command is resolved to an absolute path against the **ambient** `PATH`
 *   (never the caller-`declaredEnv` `PATH`), so a declared `env.PATH` can never redirect *which* binary runs.
 * - **Platform-minimal base env** — a fixed audited allowlist of platform-essential vars (`PATH`, `HOME`, …),
 *   then the engine-supplied `declaredEnv` merged on top — **never** a blanket copy of `process.env` (which would
 *   hand every subprocess the host's secrets / `RELAVIUM_*_API_KEY` env).
 * - **Bounded + bounded-time** — stdout/stderr are capped (`maxBufferBytes`) and the run is killed past a
 *   timeout ceiling, so one tool call can neither exhaust memory nor hang the agent.
 *
 * stdout/stderr are **untrusted** model-facing data (the engine marks them). Errors name a **reason only**.
 */

/** Default per-call timeout when the tool config pins none (overridable up to {@link NodeProcessCapabilityConfig.maxTimeoutMs}). */
const DEFAULT_TIMEOUT_MS = 30_000;
/** Hard ceiling on a tool-config-supplied timeout — a misconfigured huge timeout can never hang the agent forever. */
const DEFAULT_MAX_TIMEOUT_MS = 120_000;
/** Default per-stream capture ceiling — stdout and stderr are each truncated past this (memory DoS guard). */
const DEFAULT_MAX_BUFFER_BYTES = 1024 * 1024;

export interface NodeProcessCapabilityConfig {
  readonly nativeProcesses?: NativeProcessController;
  readonly offline?: import('./confinement/offline-profile.js').OfflineProfile | undefined;
  readonly commandIsolation?: import('./confinement/isolation.js').CommandIsolation | undefined;
  readonly confinement?: SessionConfinement;
  readonly fsPolicy?: FsPathPolicy;
  /** The session/run working directory (absolute) — the default spawn cwd when the tool pins none. */
  readonly workspaceDir: string;
  /** Default timeout (ms) when the tool config pins none (default {@link DEFAULT_TIMEOUT_MS}). */
  readonly defaultTimeoutMs?: number;
  /** Hard ceiling on the tool-supplied timeout (default {@link DEFAULT_MAX_TIMEOUT_MS}). */
  readonly maxTimeoutMs?: number;
  /** Per-stream output ceiling in bytes (default {@link DEFAULT_MAX_BUFFER_BYTES}). */
  readonly maxBufferBytes?: number;
}

/**
 * A **transient** process-capability failure (a timeout, a spawn fault) naming a **reason only** — never a
 * command value / output / env (the I3 boundary). Maps to the retryable `tool_failed` (shared {@link HostCapabilityError}).
 */
export class ProcessCapabilityError extends HostCapabilityError {}

/**
 * A command of the model's that ran past its time limit (`timed_out`), could not be started (`start_failed`) or ran under
 * confinement without a verifiable outcome (`unverified`). It is a {@link ProcessCapabilityError} with the same reason-only
 * message, and carries what the model needs: the output the command had written and the limit in seconds. `spawn` and a
 * prepared command's dispatch turn it into the registry's {@link ToolCommandStoppedError}. Only those callers get it: the Git
 * read profile keeps its reason-only errors (see {@link commandStop}).
 */
export class ProcessStoppedError extends ProcessCapabilityError {
  readonly kind: 'timed_out' | 'start_failed' | 'unverified';
  readonly output: string;
  readonly limitSeconds: number | undefined;
  readonly managedProgress: ManagedCommandProgress | undefined;
  readonly managed: boolean;
  constructor(
    message: string,
    kind: 'timed_out' | 'start_failed' | 'unverified',
    detail: {
      readonly output?: string;
      readonly limitSeconds?: number;
      readonly managedProgress?: ManagedCommandProgress;
      readonly managed?: boolean;
    } = {},
  ) {
    super(message);
    this.kind = kind;
    this.output = detail.output ?? '';
    this.limitSeconds = detail.limitSeconds;
    this.managedProgress = detail.managedProgress;
    this.managed = detail.managed === true || detail.managedProgress !== undefined;
  }
}

/** Run the model's command and let a stop reach the registry as the error the model is told about (ADR-0174 §3.6). */
async function asModelCommand<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof ProcessStoppedError)) throw error;
    throw new ToolCommandStoppedError(
      undefined,
      error.kind,
      {
        output: error.output,
        ...(error.limitSeconds === undefined ? {} : { limitSeconds: error.limitSeconds }),
        ...(error.managedProgress === undefined ? {} : { managedProgress: error.managedProgress }),
        ...(error.managed ? { managed: true } : {}),
      },
      error,
    );
  }
}

/** What a stopped command had written, as the model reads it: each stream under its own heading, an empty one left out. */
function stoppedOutput(stdout: string, stderr: string, trailer?: string): string {
  return [
    ...(stdout === '' ? [] : [`stdout:\n${stdout}`]),
    ...(stderr === '' ? [] : [`stderr:\n${stderr}`]),
    ...(trailer === undefined ? [] : [trailer]),
  ].join('\n');
}

/**
 * A **deterministic host refusal** — an empty/not-found command, or a declared env var the host forbids —
 * mapping to the **fatal**, non-retryable `tool_denied` (the shared {@link HostDeniedError}): re-issuing the same
 * command re-fails identically, so it must NOT burn the node-retry budget (error-handling.md §tool-dispatch codes).
 */
export class ProcessDeniedError extends HostDeniedError {}

class IsolationDeniedError extends ProcessDeniedError {
  override readonly refusedBeforeLaunch = true;
}

class PrivateInstallError extends IsolationDeniedError {
  override readonly privateInstallFailed = true;
}

const CONFINEMENT_UNKNOWN_OUTCOME =
  'the command outcome could not be verified under OS confinement';
const CONFINEMENT_TRAILER =
  '[host: this command ran with OS confinement: no network, writes only inside the workspace and its scratch directory]';

/**
 * The declared-environment rule lives in `@relavium/shared`'s `isForbiddenDeclaredEnvKey` — one predicate,
 * consumed here and by the two MCP stdio entry points
 * ([ADR-0084](../../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §4).
 *
 * The list is deliberately NOT restated here. It was, in the docblock this replaces, and that copy had
 * already drifted: it claimed `PERL5*`, `RUBY*` and `JAVA_*` were prefixes when only the exact names are.
 * A stale restatement of a security control reads as complete and is not, which is why the ADR names the
 * predicate as the list's one home.
 */

/**
 * Build a node-backed {@link ProcessCapability}. The returned object is the value a host wires onto
 * `ToolHost.process`; it holds no ambient state beyond the immutable config.
 */
export function createNodeProcessCapability(
  config: NodeProcessCapabilityConfig,
): ProcessCapability {
  const defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTimeoutMs = config.maxTimeoutMs ?? DEFAULT_MAX_TIMEOUT_MS;
  const maxBufferBytes = config.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
  const nativeProcesses = config.nativeProcesses ?? createNativeProcessController();
  const offline = config.offline;
  const routeFor = (argv: readonly string[]) =>
    isolationRoute(
      config.commandIsolation ?? 'standard',
      argv,
      config.commandIsolation && config.commandIsolation !== 'standard' && offlineCommand(argv)
        ? offline?.state()
        : undefined,
    );
  const access = (argv: readonly string[]) => {
    try {
      return offline?.binding(argv);
    } catch {
      return undefined;
    }
  };
  async function runTools(
    argv: readonly string[],
    binding: string,
    timeout: number,
    signal?: AbortSignalLike,
  ) {
    if (!offline) throw new IsolationDeniedError('Offline tools unavailable.');
    try {
      nativeProcesses.assertAdmitting?.();
      const { exitCode, ...receipt } = await offline.run(
        argv,
        binding,
        timeout,
        signal,
        nativeProcesses.assertAdmitting,
      );
      const durationMs = receipt.setupMs + receipt.workMs + receipt.cleanupMs;
      const stdout =
        'Isolated offline command finished with exit ' +
        String(exitCode) +
        '. No files applied.' +
        (receipt.review ? ' Changes await user review.' : '') +
        (receipt.omitted ? ' Some outputs were not retained.' : '');
      return { receipt, result: { exitCode, durationMs, stdout, stderr: '' } };
    } catch (error) {
      if (error instanceof OfflineInstallFailed)
        throw new PrivateInstallError(
          'Private installation failed. Command not started. Check the lockfile and offline pnpm image.',
        );
      if (error instanceof OfflineUncertain)
        throw new ToolCommandStoppedError(
          undefined,
          'unverified',
          {
            managed: true,
            offline: error.stage,
            ...(error.exit === undefined
              ? {}
              : {
                  managedProgress: {
                    exitCode: error.exit,
                    confirmedWrites: 0,
                    pendingWrite: false,
                    publication: 'complete',
                    cleanup: 'unconfirmed',
                  },
                }),
          },
          error,
        );
      throw new IsolationDeniedError(
        'Offline command did not start. Review Offline tools in /settings safeguards.',
      );
    }
  }
  return {
    spawnIsolated: (command, args, env, opts, signal) =>
      createNodeProcessCapability({
        ...config,
        nativeProcesses,
        commandIsolation: 'isolated',
      }).spawn(command, args, env, opts, signal),
    prepareCommand: async (command, args, declaredEnv, opts, signal) => {
      throwIfAborted(signal);
      assertSafeDeclaredEnv(declaredEnv);
      const roots = projectRoots(config);
      const cwd = await jailCwd(config.workspaceDir, opts.cwd);
      const workspace = await realpath(config.workspaceDir);
      const route = routeFor([command, ...args]);
      type OfflineIssue = 'withdrawn' | 'uncertain' | 'unavailable' | 'scope';
      const isolationFacts = (offlineIssue?: OfflineIssue) => {
        if (route === 'standard') return {};
        const inspection = route === 'blocked' ? {} : { inspection: true as const };
        return {
          isolation: {
            route: 'blocked' as const,
            ...(offlineIssue ? { offlineIssue } : inspection),
          },
        };
      };
      const unavailable = (reason: string, offlineIssue?: OfflineIssue): PreparedCommand => ({
        facts: Object.freeze({
          cwd,
          executableTrusted: false,
          operands: 'unknown',
          ...isolationFacts(offlineIssue),
        }),
        dispatch: (signal) => {
          throwIfAborted(signal);
          return Promise.reject(new ProcessDeniedError(reason));
        },
      });
      if (route === 'blocked') {
        const state = offlineCommand([command, ...args]) ? offline?.state() : undefined;
        return unavailable(
          'Command isolation is required.',
          state === 'withdrawn' || state === 'uncertain' || state === 'unavailable'
            ? state
            : undefined,
        );
      }
      if (route === 'offline') {
        const binding = access([command, ...args]);
        if (!binding || cwd !== workspace || Object.keys(declaredEnv).length)
          return unavailable(
            'Offline tools require the project root and no custom environment.',
            binding ? 'scope' : 'unavailable',
          );
        const owned = [command, ...args];
        const timeout = Math.min(opts.timeoutMs ?? defaultTimeoutMs, maxTimeoutMs);
        let execution: PreparedCommand['execution'];
        return {
          facts: {
            cwd,
            executableTrusted: true,
            operands: 'admitted',
            isolation: { route: 'offline', binding },
          },
          get execution() {
            return execution;
          },
          dispatch: async (signal, disposition) => {
            if (
              disposition?.kind !== 'require' ||
              disposition.offerRelease ||
              disposition.offerToolchainRelease
            )
              throw new IsolationDeniedError('Offline access must be required.');
            const { receipt, result } = await runTools(owned, binding, timeout, signal);
            execution = { route: 'isolated', exitCode: result.exitCode, offline: receipt };
            return result;
          },
        };
      }
      // Standard keeps the ordinary executable for local approvals. Only
      // a confined launch can use the verified private runtime instead.
      const major = command === 'node' ? inProcessNodeTestMajor(args) : undefined;
      const confinement = config.confinement;
      const checkLocal = route === 'standard' && major && confinement?.projectTestRuntime;
      const localNode = checkLocal ? await findOnPath(command) : undefined;
      let projectRuntime: string | undefined;
      if (
        major &&
        confinement?.projectTestRuntime &&
        (route === 'node' ||
          (!localNode && (await confinement.requiresCurrentProjectConfinement?.())))
      ) {
        await confinement.detect(signal);
        throwIfAborted(signal);
        projectRuntime = confinement.projectTestRuntime(major);
      }
      let selected: string;
      try {
        if (checkLocal && !localNode && !projectRuntime)
          return unavailable('the command was not found on PATH');
        selected = projectRuntime ?? localNode ?? (await resolveExecutable(command));
      } catch (error) {
        if (error instanceof ProcessDeniedError) return unavailable(error.message);
        throw error;
      }
      const unavailableReason =
        'the executable or working directory was unavailable during inspection';
      // POSIX walks components in order, including a parent component after a link.
      // A path with no slash would instead go through a fresh executable search.
      if (process.platform !== 'win32' && !selected.includes('/'))
        return unavailable(unavailableReason);
      const invocationPath =
        process.platform === 'win32'
          ? windowsExecutablePath(cwd, selected)
          : isAbsolute(selected)
            ? selected
            : `${cwd}${cwd.endsWith(sep) ? '' : sep}${selected}`;
      if (invocationPath === undefined) return unavailable(unavailableReason);
      let executable: string;
      let identity: BigIntStats;
      let cwdIdentity: BigIntStats;
      let invocationIdentity: BigIntStats | undefined;
      try {
        executable = await realpath(invocationPath);
        [identity, cwdIdentity, invocationIdentity] = await Promise.all([
          stat(executable, { bigint: true }),
          stat(cwd, { bigint: true }),
          invocationPath === executable ? undefined : lstat(invocationPath, { bigint: true }),
        ]);
      } catch {
        return unavailable(unavailableReason);
      }
      if (!identity.isFile() || !cwdIdentity.isDirectory()) return unavailable(unavailableReason);
      const ownedArgs = [...args];
      const gitCommit = isGitCommit(command, ownedArgs) || isGitCommit(executable, ownedArgs);
      if (gitCommit) {
        try {
          await checkCommitFiles(ownedArgs, cwd, config);
        } catch (cause) {
          if (cause instanceof ProcessDeniedError) return unavailable(cause.message);
          throw cause;
        }
      }
      const argv = [command, ...ownedArgs];
      const inputs = commandOperands(argv);
      const structural =
        command === 'mkdir' || command === 'mv' || command === 'rm' || command === 'rmdir';
      const operandRoot = structural ? cwd : workspace;
      const admitted = await checkOperandPaths(
        operandRoot,
        cwd,
        inputs,
        structural,
        config.fsPolicy,
      );
      let trustedRoots: readonly string[] | undefined;
      if (isAbsolute(selected) && !/\.(?:bat|cmd)$/iu.test(executable)) {
        try {
          const checkout = await containingCheckout(cwd);
          const excluded = [workspace, checkout ?? workspace, ...roots];
          if ((await trustedExecutableRoute(invocationPath, excluded)) === executable)
            trustedRoots = excluded;
        } catch {
          // A command with no trustworthy workspace facts must ask.
        }
      }
      if (gitCommit && trustedRoots === undefined) return unavailable(GIT_COMMIT_REFUSAL);
      throwIfAborted(signal);
      const binding =
        route === 'local'
          ? createHash('sha256')
              .update(
                JSON.stringify([
                  argv,
                  cwd,
                  String(cwdIdentity.dev),
                  String(cwdIdentity.ino),
                  invocationPath,
                  executable,
                  ...[
                    identity.dev,
                    identity.ino,
                    identity.size,
                    identity.mtimeNs,
                    identity.ctimeNs,
                  ].map(String),
                  declaredEnv,
                ]),
              )
              .digest('hex')
          : undefined;
      const commandIsolation = (): Pick<PreparedCommandFacts, 'isolation' | 'localCandidate'> => {
        if (projectRuntime !== undefined) return { isolation: { route: 'node' as const } };
        if (route === 'standard') return { localCandidate: true as const };
        return { isolation: { route, ...(binding ? { binding } : {}) } };
      };
      const facts = Object.freeze<PreparedCommandFacts>({
        ...commandIsolation(),
        cwd,
        executableTrusted: projectRuntime !== undefined || trustedRoots !== undefined,
        operands: admitted ? 'admitted' : 'protected',
      });
      const timeoutMs = Math.min(opts.timeoutMs ?? defaultTimeoutMs, maxTimeoutMs);
      const env = { ...minimalBaseEnv(), ...declaredEnv };
      const recheck = async (): Promise<void> => {
        projectRoots(config);
        if (gitCommit) await checkCommitFiles(ownedArgs, cwd, config);
        if (
          admitted &&
          !(await checkOperandPaths(operandRoot, cwd, inputs, structural, config.fsPolicy))
        )
          throw new ProcessDeniedError('a command operand changed after it was inspected');
        if (
          trustedRoots !== undefined &&
          (await trustedExecutableRoute(invocationPath, trustedRoots)) !== executable
        )
          throw new ProcessDeniedError('the executable route changed after it was inspected');
        const [current, currentCwd, currentInvocation, resolvedInvocation] = await Promise.all([
          stat(executable, { bigint: true }),
          stat(cwd, { bigint: true }),
          invocationIdentity === undefined ? undefined : lstat(invocationPath, { bigint: true }),
          realpath(invocationPath),
        ]).catch(() => {
          throw new ProcessDeniedError(
            'the executable or working directory changed after inspection',
          );
        });
        if (
          !current.isFile() ||
          resolvedInvocation !== executable ||
          !sameExecutable(identity, current) ||
          (invocationIdentity !== undefined &&
            (currentInvocation === undefined ||
              !sameExecutable(invocationIdentity, currentInvocation)))
        )
          throw new ProcessDeniedError('the executable changed after it was inspected');
        if (
          major &&
          projectRuntime !== undefined &&
          confinement?.projectTestRuntime?.(major) !== projectRuntime
        )
          throw new ProcessDeniedError('The reviewed Node runtime changed.');
        if (route !== routeFor([command, ...ownedArgs]))
          throw new ProcessDeniedError('The command environment changed after review.');
        if (currentCwd.dev !== cwdIdentity.dev || currentCwd.ino !== cwdIdentity.ino)
          throw new ProcessDeniedError('the working directory changed after inspection');
      };
      let execution: PreparedCommand['execution'];
      const local = async (options: RunChildOptions) => {
        const result = await runChild(options);
        execution = { route: 'local', exitCode: result.exitCode };
        return result;
      };
      return {
        facts,
        get execution() {
          return execution;
        },
        dispatch: (signal, disposition) =>
          asModelCommand(async () => {
            if (
              route === 'local' &&
              (!binding || disposition?.kind !== 'release' || disposition.localReview !== binding)
            )
              throw new IsolationDeniedError('Local access needs review.');
            if (
              (route === 'node' || projectRuntime !== undefined) &&
              (disposition?.kind !== 'require' ||
                disposition.offerRelease ||
                disposition.offerToolchainRelease)
            )
              throw new ToolPreparationError('confinement_start_failed');
            const opts: RunChildOptions = {
              // Preserve script interpreter spelling for explicitly approved invocations.
              executable: process.platform === 'win32' ? invocationPath : selected,
              args: [...ownedArgs],
              env,
              cwd,
              timeoutMs,
              maxBufferBytes,
              signal,
              nativeProcesses,
              recheck:
                route !== 'standard'
                  ? async () => {
                      try {
                        await recheck();
                      } catch (error) {
                        if (error instanceof ProcessDeniedError)
                          throw new IsolationDeniedError(error.message);
                        throw error;
                      }
                    }
                  : recheck,
              modelCommand: true,
            };
            const confinement = config.confinement;
            if (disposition?.kind !== 'require') {
              if (disposition === undefined && confinement?.peek()?.kind === 'active')
                throw new ToolPreparationError('confinement_start_failed');
              return local({ ...opts, enterRelease: disposition?.enterRelease });
            }
            if (confinement === undefined)
              throw new ToolPreparationError('confinement_start_failed');
            let capture: CapturedProcessResult;
            try {
              capture = await captureChild({
                ...opts,
                executable: invocationPath,
                canonicalExecutable: executable,
                confinement,
                reportToolchainRefusal: disposition.offerToolchainRelease !== undefined,
                recordManagedProgress: disposition.recordManagedProgress,
              });
            } catch (cause) {
              if (
                !(cause instanceof ConfinementToolchainUnavailableError) ||
                disposition.offerToolchainRelease === undefined
              )
                throw cause;
              const checkReleaseCancellation = () => {
                if (signal?.aborted === true)
                  throw new ToolPreparationError('confinement_start_cancelled');
              };
              checkReleaseCancellation();
              let answer: Awaited<ReturnType<typeof disposition.offerToolchainRelease>>;
              try {
                answer = await disposition.offerToolchainRelease(
                  cause instanceof LinuxWorkspaceUnavailableError ? 'workspace' : undefined,
                );
              } catch {
                checkReleaseCancellation();
                throw new ToolPreparationError('confinement_start_failed');
              }
              if (answer === 'reject')
                throw new ToolPreparationError('confinement_release_declined');
              checkReleaseCancellation();
              if (answer !== 'approve') throw new ToolPreparationError('confinement_start_failed');
              return local({
                ...opts,
                beforeSpawn: disposition.beforeRelease,
                toolchainRelease: true,
              });
            }
            const { result } = capture;
            execution = { route: 'isolated', exitCode: result.exitCode };
            disposition.onConfined?.();
            if (result.exitCode === 0) return result;
            if (
              disposition.offerRelease !== undefined &&
              (await disposition.offerRelease({
                ...result,
                stdout: capture.stdoutTail ?? '',
                stderr: capture.stderrTail ?? '',
              }))
            ) {
              throwIfAborted(signal);
              return local({ ...opts, beforeSpawn: disposition.beforeRelease });
            }
            return {
              ...result,
              stderr: `${result.stderr}${result.stderr.length === 0 ? '' : '\n'}${CONFINEMENT_TRAILER}`,
            };
          }),
      };
    },
    // Direct spawn serves host-owned invocations. Model-authored run_command
    // uses prepareCommand and dispatches the exact inspected executable.
    spawn: async (command, args, declaredEnv, opts, signal) => {
      throwIfAborted(signal);
      if (config.commandIsolation && config.commandIsolation !== 'standard') {
        const argv = [command, ...args];
        if (
          routeFor(argv) === 'offline' &&
          !Object.keys(declaredEnv).length &&
          (await jailCwd(config.workspaceDir, opts.cwd)) === (await realpath(config.workspaceDir))
        ) {
          const binding = access([command, ...args]);
          if (binding) {
            const { result } = await runTools(
              argv,
              binding,
              Math.min(opts.timeoutMs ?? defaultTimeoutMs, maxTimeoutMs),
              signal,
            );
            opts.onOfflineExit?.(result.exitCode);
            return result;
          }
        }
        throw new IsolationDeniedError(
          'This command needs isolation or explicit local approval. Review /settings safeguards.',
        );
      }
      assertSafeDeclaredEnv(declaredEnv);
      const timeoutMs = Math.min(opts.timeoutMs ?? defaultTimeoutMs, maxTimeoutMs);
      const cwd = await jailCwd(config.workspaceDir, opts.cwd);
      const ownedArgs = [...args];
      const launch = isGitCommit(command, ownedArgs)
        ? await checkedGitCommit(command, ownedArgs, cwd, config)
        : { executable: await resolveExecutable(command) };
      throwIfAborted(signal);
      return asModelCommand(() =>
        runChild({
          ...launch,
          args: ownedArgs,
          env: { ...minimalBaseEnv(), ...declaredEnv },
          cwd,
          timeoutMs,
          maxBufferBytes,
          signal,
          nativeProcesses,
          modelCommand: true,
        }),
      );
    },
  };
}

function projectRoots(config: NodeProcessCapabilityConfig): readonly string[] {
  if (config.fsPolicy === undefined) return [];
  try {
    return fsPolicyScopeRoots(config.fsPolicy, config.workspaceDir, 'project');
  } catch {
    throw new ProcessDeniedError(
      'the working directory is unavailable under the admitted file policy',
    );
  }
}

const GIT_COMMIT_REFUSAL =
  'Git commit requires explicit, unprotected project files and a trusted Git executable.';

const GIT_VALUE_OPTIONS = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
]);
const GIT_FLAGS = new Set([
  '-p',
  '-P',
  '--paginate',
  '--no-pager',
  '--bare',
  '--no-replace-objects',
  '--literal-pathspecs',
  '--glob-pathspecs',
  '--noglob-pathspecs',
  '--icase-pathspecs',
  '--no-optional-locks',
  '--no-lazy-fetch',
]);

// Global switches can change the checkout or the interpretation of paths.
// Recognize their arity solely to distinguish a subcommand from a literal
// "commit" operand. An ambiguous prefix still requires the strict commit check.
function isGitCommit(command: string, args: readonly string[]): boolean {
  if (!/^git(?:\.exe)?$/iu.test(win32.basename(command)) || !args.includes('commit')) return false;
  let valueExpected = false;
  for (const arg of args) {
    if (valueExpected) {
      valueExpected = false;
      continue;
    }
    if (!arg.startsWith('-')) return arg === 'commit';
    if (GIT_VALUE_OPTIONS.has(arg)) {
      valueExpected = true;
      continue;
    }
    if (GIT_FLAGS.has(arg) || /^--(?:git-dir|work-tree|namespace|config-env|exec-path)=/u.test(arg))
      continue;
    return true;
  }
  return false;
}

/** A human gate cannot certify an implicit index or an entire directory.
 * Core admits literal path syntax. Here we also have the live filesystem. */
async function checkCommitFiles(
  args: readonly string[],
  cwd: string,
  config: NodeProcessCapabilityConfig,
): Promise<void> {
  const denied = () => new ProcessDeniedError(GIT_COMMIT_REFUSAL);
  const paths = args.slice(4);
  const root = await realpath(config.workspaceDir);
  if (
    args[0] !== 'commit' ||
    args[1] !== '-m' ||
    args[3] !== '--' ||
    !paths.length ||
    paths.length > 32 ||
    cwd !== root ||
    !(await checkOperandPaths(root, cwd, paths, true, config.fsPolicy)) ||
    (await containingCheckout(root).catch(() => undefined)) !== root
  )
    throw denied();
  for (const file of paths) {
    const target = resolve(cwd, file);
    if (
      isAbsolute(file) ||
      /[\\:*?[\]]/u.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..')
    )
      throw denied();
    try {
      if (!(await lstat(target)).isFile() || (await realpath(target)) !== target) throw denied();
    } catch {
      throw denied();
    }
  }
}

async function checkedGitCommit(
  command: string,
  args: readonly string[],
  cwd: string,
  config: NodeProcessCapabilityConfig,
) {
  await checkCommitFiles(args, cwd, config);
  const selected = await resolveExecutable(command);
  const verify = async () => {
    const executable = await trustedExecutableRoute(selected, [cwd, ...projectRoots(config)]);
    if (!executable) throw new ProcessDeniedError(GIT_COMMIT_REFUSAL);
    const identity = await stat(executable, { bigint: true }).catch(() => undefined);
    if (!identity?.isFile()) throw new ProcessDeniedError(GIT_COMMIT_REFUSAL);
    return { executable, identity };
  };
  const checked = await verify();
  return {
    executable: checked.executable,
    recheck: async () => {
      await checkCommitFiles(args, cwd, config);
      const current = await verify();
      if (
        current.executable !== checked.executable ||
        !sameExecutable(checked.identity, current.identity)
      )
        throw new ProcessDeniedError(GIT_COMMIT_REFUSAL);
    },
  };
}

function pathUnder(root: string, target: string): boolean {
  const path = relative(root, target);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

async function checkOperandPaths(
  workspace: string,
  cwd: string,
  operands: readonly string[],
  keepBelowCwd: boolean,
  policy: FsPathPolicy | undefined,
): Promise<boolean> {
  const protectedPath = (path: string) => isProtectedPolicyPath(path, policy);
  return (
    await Promise.all(
      operands.map(async (operand) => {
        const lexical = resolve(cwd, operand);
        let target = lexical;
        if (!pathUnder(workspace, lexical) || protectedPath(lexical)) return false;
        for (;;) {
          try {
            const physical = await realpath(target);
            const destination = resolve(physical, relative(target, lexical));
            if (
              !pathUnder(workspace, destination) ||
              protectedPath(destination) ||
              (keepBelowCwd && destination === cwd)
            )
              return false;
            const identity = await stat(physical);
            if (
              !identity.isDirectory() &&
              (target !== lexical || !identity.isFile() || identity.nlink !== 1)
            )
              return false;
            if (policy !== undefined) assertFsPolicyPath(policy, lexical, destination);
            return true;
          } catch (error) {
            if (
              typeof error !== 'object' ||
              error === null ||
              !('code' in error) ||
              error.code !== 'ENOENT'
            )
              return false;
            try {
              // A broken link is not a missing plain child. Its destination cannot be verified.
              await lstat(target);
              return false;
            } catch (missing) {
              if (
                typeof missing !== 'object' ||
                missing === null ||
                !('code' in missing) ||
                missing.code !== 'ENOENT'
              )
                return false;
            }
            const parent = dirname(target);
            if (parent === target || !pathUnder(workspace, parent)) return false;
            target = parent;
          }
        }
      }),
    )
  ).every((allowed) => allowed);
}

function sameExecutable(before: BigIntStats, after: BigIntStats): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs
  );
}

interface RunChildOptions {
  readonly executable: string;
  readonly canonicalExecutable?: string;
  readonly beforeSpawn?: (() => void) | undefined;
  readonly enterRelease?: (<T>(enter: () => T) => T) | undefined;
  readonly recheck?: () => Promise<void>;
  readonly confinement?: LaunchConfinement;
  readonly args: string[];
  readonly env: Record<string, string>;
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly readDeadline?: number;
  readonly maxBufferBytes: number;
  readonly signal: AbortSignalLike | undefined;
  readonly nativeProcesses: NativeProcessController;
  readonly reportToolchainRefusal?: boolean;
  readonly recordManagedProgress?:
    | ((progress: ManagedCommandProgress) => Promise<void>)
    | undefined;
  /** A verified refusal occurred before the confined command could start. */
  readonly toolchainRelease?: boolean;
  /**
   * The command is the model's own (`spawn`, a prepared command's dispatch): a stop is a {@link ProcessStoppedError} that
   * carries what it wrote. Any other caller (the Git read profile) keeps the errors it always had.
   */
  readonly modelCommand?: boolean;
}

/**
 * The error for a command that ran past its limit, could not be started, or ran under confinement without a verifiable outcome.
 * The model's own command gets a {@link ProcessStoppedError} (ADR-0174 §3.6). Every other caller keeps the reason-only errors it
 * had before: a timeout or a spawn fault is transient, an unverifiable confined outcome is a denial (fatal, never recovered), and
 * none of them carries the captured output.
 */
export function commandStop(
  modelCommand: boolean | undefined,
  kind: 'timed_out' | 'start_failed' | 'unverified',
  message: string,
  detail?: () => {
    readonly output?: string;
    readonly limitSeconds?: number;
    readonly managed?: boolean;
  },
): Error {
  if (modelCommand === true) return new ProcessStoppedError(message, kind, detail?.());
  return kind === 'unverified'
    ? new ProcessDeniedError(message)
    : new ProcessCapabilityError(message);
}

interface CapturedProcessResult {
  readonly result: ProcessResult;
  readonly stdoutComplete: boolean;
  readonly stdoutTail?: string;
  readonly stderrTail?: string;
}

async function settleManagedCommand(
  captured: Promise<CapturedProcessResult>,
  launch: ConfinedLaunch,
  opts: RunChildOptions,
  deadline: number,
  groupIsAbsent: (() => boolean) | undefined,
): Promise<CapturedProcessResult> {
  let capture: CapturedProcessResult | undefined;
  let progress: ManagedCommandProgress | undefined;
  let reportFailed = false;
  let launchRetired = false;
  let failure: { readonly cause: unknown } | undefined;
  const record = async (value: ManagedCommandProgress): Promise<void> => {
    progress = value;
    try {
      await opts.recordManagedProgress?.(value);
    } catch (cause) {
      reportFailed = true;
      throw cause;
    }
  };
  try {
    capture = await captured
      .then((value) =>
        launch.currentProjectSnapshot === true
          ? {
              ...value,
              result: {
                ...value.result,
                stdout: 'Result from a private snapshot of the project.\n' + value.result.stdout,
              },
            }
          : value,
      )
      .catch((cause: unknown) => {
        failure = { cause };
        return undefined;
      });
    launchRetired = await confirmNativeGroupAbsent(groupIsAbsent, deadline);
    if (!launchRetired) launch.holdUnconfirmedWork?.();
    if (capture !== undefined)
      await record({
        exitCode: capture.result.exitCode,
        confirmedWrites: 0,
        pendingWrite: false,
        publication: 'pending',
        cleanup: 'pending',
      });
    if (!launchRetired) {
      throw new Error('The managed command process group is unconfirmed.');
    }
    launch.finishExecution?.();
    if (capture === undefined) {
      if (failure?.cause instanceof Error) throw failure.cause;
      throw new Error('The managed command result is unavailable.', { cause: failure?.cause });
    }
    const publish = launch.publish;
    if (publish !== undefined) {
      throwIfAborted(opts.signal);
      await runConfinementWork(deadline, opts.signal, (signal) =>
        publish(
          signal,
          opts.readDeadline === undefined ? 'publish' : 'require-empty',
          deadline,
          (confirmedWrites, pendingWrite, publication) =>
            progress === undefined
              ? Promise.reject(new Error('Managed command progress is unavailable.'))
              : record({
                  ...progress,
                  confirmedWrites,
                  pendingWrite,
                  publication: publication ?? 'pending',
                }),
        ),
      );
    }
  } catch (cause) {
    failure = { cause };
  }
  if (progress !== undefined && progress.publication === 'pending') {
    await record({
      ...progress,
      publication: failure === undefined ? 'complete' : 'refused',
    }).catch(() => undefined);
  }
  let cleanupUnconfirmed = failure?.cause instanceof ManagedWriterCleanupUnconfirmed;
  try {
    if (!launchRetired) throw new Error('The managed command process group is unconfirmed.');
    await launch.cleanup?.();
  } catch {
    cleanupUnconfirmed = true;
    opts.confinement?.outcomeUnverified?.();
  }
  if (capture === undefined) {
    if (cleanupUnconfirmed)
      throw commandStop(opts.modelCommand, 'unverified', CONFINEMENT_UNKNOWN_OUTCOME, () => ({
        managed: true,
      }));
    if (failure?.cause instanceof ProcessStoppedError)
      throw new ProcessStoppedError(failure.cause.message, failure.cause.kind, {
        output: failure.cause.output,
        managed: true,
        ...(failure.cause.limitSeconds === undefined
          ? {}
          : { limitSeconds: failure.cause.limitSeconds }),
      });
    if (failure !== undefined) throw failure.cause;
    throw commandStop(opts.modelCommand, 'unverified', CONFINEMENT_UNKNOWN_OUTCOME, () => ({
      managed: true,
    }));
  }
  if (progress !== undefined) {
    await record({
      ...progress,
      cleanup: cleanupUnconfirmed ? 'unconfirmed' : 'released',
    }).catch(() => undefined);
  }
  if (failure === undefined && !cleanupUnconfirmed && !reportFailed) return capture;
  const { stdout, stderr } = capture.result;
  throw new ProcessStoppedError(CONFINEMENT_UNKNOWN_OUTCOME, 'unverified', {
    managed: true,
    output: stoppedOutput(
      stdout,
      stderr,
      reportFailed ? 'The command progress record could not be confirmed.' : undefined,
    ),
    ...(progress === undefined ? {} : { managedProgress: progress }),
  });
}

/** A fixed Git profile uses the same native owner, byte limits and cancellation as a governed process. */
export function createGitReadLauncher(
  config: Pick<NodeProcessCapabilityConfig, 'nativeProcesses'> & {
    readonly confinement?: LaunchConfinement | undefined;
  },
) {
  const nativeProcesses = config.nativeProcesses ?? createNativeProcessController();
  return (
    executable: string,
    args: string[],
    cwd: string,
    profile: Readonly<Record<string, string>>,
    deadline: number,
    signal: AbortSignalLike | undefined,
    recheck: () => Promise<void>,
    requireConfinement: boolean,
  ): Promise<CapturedProcessResult> => {
    const confinement = config.confinement;
    if (requireConfinement && confinement === undefined)
      return Promise.reject(new ToolPreparationError('confinement_start_failed'));
    return captureChild({
      executable,
      canonicalExecutable: executable,
      args,
      cwd,
      env: { ...minimalBaseEnv(), ...profile },
      timeoutMs: Math.ceil(deadline - performance.now()),
      readDeadline: deadline,
      recheck,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
      signal,
      nativeProcesses,
      ...(requireConfinement && confinement !== undefined ? { confinement } : {}),
    });
  };
}

/** Spawn the resolved child (`shell:false`), wiring the timeout + abort kill and the bounded output capture. */
async function runChild(opts: RunChildOptions): Promise<ProcessResult> {
  return (await captureChild(opts)).result;
}

/** Confinement preparation and publication share the attempt's host budget. */
async function runConfinementWork<T>(
  deadline: number,
  signal: AbortSignalLike | undefined,
  run: (signal: AbortSignalLike) => Promise<T>,
): Promise<T> {
  const remaining = Math.floor(deadline - performance.now());
  if (remaining < 1) throw new ProcessCapabilityError('the confinement work timed out');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  if (signal?.aborted) cancel();
  const timer = setTimeout(cancel, remaining);
  timer.unref();
  try {
    const result = await run(controller.signal);
    if (controller.signal.aborted || performance.now() >= deadline)
      throw new ProcessCapabilityError('the confinement work did not complete within its budget');
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function confinementStartFailure(cause?: unknown): ToolPreparationError {
  const error = new ToolPreparationError('confinement_start_failed');
  if (cause instanceof CurrentProjectConfinementRefusal) error.message += ` ${cause.message}`;
  return error;
}

async function captureChild(opts: RunChildOptions): Promise<CapturedProcessResult> {
  const deadline =
    opts.readDeadline ??
    (opts.confinement === undefined ? undefined : performance.now() + opts.timeoutMs);
  const checkUnstarted = () => {
    if (opts.signal?.aborted && (opts.confinement !== undefined || opts.toolchainRelease === true))
      throw new ToolPreparationError('confinement_start_cancelled');
    throwIfAborted(opts.signal);
  };
  const rejectUnstarted = (cause: unknown): never => {
    checkUnstarted();
    if (opts.toolchainRelease === true)
      throw new ToolPreparationError('confinement_release_preparation_failed', { cause });
    throw cause;
  };
  checkUnstarted();
  const native = await opts.nativeProcesses
    .reserve('group')
    .catch((cause: unknown) =>
      rejectUnstarted(
        cause instanceof WindowsTeardownUnavailableError
          ? new ProcessDeniedError(WINDOWS_TEARDOWN_UNAVAILABLE_MESSAGE)
          : cause,
      ),
    );
  let timeoutMs = opts.timeoutMs;
  let launch: Pick<RunChildOptions, 'executable' | 'args' | 'cwd' | 'env'> = opts;
  let mechanism: ConfinedLaunch['mechanism'] | undefined;
  let preparedLaunch: ConfinedLaunch | undefined;
  try {
    checkUnstarted();
    const confinement = opts.confinement;
    if (confinement !== undefined) {
      try {
        const wrapped =
          deadline !== undefined
            ? await runConfinementWork(deadline, opts.signal, async (signal) => {
                const pendingLaunch = await confinement.wrap(opts, signal, deadline);
                // Own the resource even if cancellation arrives as preparation returns.
                preparedLaunch = pendingLaunch;
                return pendingLaunch;
              })
            : await confinement.wrap(opts, opts.signal);
        preparedLaunch = wrapped;
        launch = { ...wrapped, args: [...wrapped.args], env: { ...wrapped.env } };
        mechanism = wrapped.mechanism;
      } catch (cause) {
        checkUnstarted();
        if (
          opts.reportToolchainRefusal === true &&
          cause instanceof ConfinementToolchainUnavailableError
        )
          throw cause;
        throw confinementStartFailure(cause);
      }
    }
    if (opts.recheck !== undefined) await opts.recheck();
    checkUnstarted();
    native.assertAdmitting();
    opts.beforeSpawn?.();
    checkUnstarted();
    if (opts.confinement !== undefined && opts.confinement.peek()?.kind !== 'active')
      throw new ToolPreparationError('confinement_start_failed');
    try {
      const verifyInputs = preparedLaunch?.verifyInputsBeforeSpawn;
      if (verifyInputs !== undefined) {
        if (deadline === undefined) await verifyInputs(opts.signal);
        else
          await runConfinementWork(deadline, opts.signal, (signal) =>
            verifyInputs(signal, deadline),
          );
        checkUnstarted();
        native.assertAdmitting();
        if (opts.confinement?.peek()?.kind !== 'active')
          throw new ToolPreparationError('confinement_start_failed');
      }
      preparedLaunch?.recheck?.();
    } catch (cause) {
      if (preparedLaunch?.verifyInputsBeforeSpawn !== undefined) checkUnstarted();
      if (cause instanceof ConfinementToolchainUnavailableError) {
        if (opts.reportToolchainRefusal === true) throw cause;
        throw confinementStartFailure(cause);
      }
      if (opts.confinement?.peek()?.kind === 'active') opts.confinement.outcomeUnverified?.();
      throw new ToolPreparationError('confinement_start_failed');
    }
    if (deadline !== undefined) {
      timeoutMs = Math.floor(deadline - performance.now());
      if (timeoutMs < 1) {
        if (opts.readDeadline !== undefined)
          throw new ProcessCapabilityError('Git inspection timed out');
        throw new ToolPreparationError('confinement_start_failed');
      }
    }
  } catch (cause) {
    native.abandon();
    await preparedLaunch?.cleanup?.();
    return rejectUnstarted(cause);
  }
  const start = Date.now();
  const captured = new Promise<CapturedProcessResult>((resolvePromise, reject) => {
    let child: ChildProcess;
    try {
      const launchChild = () =>
        spawn(launch.executable, launch.args, {
          cwd: launch.cwd,
          env: launch.env,
          ...(mechanism === undefined
            ? {}
            : {
                stdio: [
                  'pipe',
                  'pipe',
                  'pipe',
                  'pipe',
                  ...(preparedLaunch?.verifiesRuntimeBeforeExec === true
                    ? (['pipe'] as const)
                    : []),
                  ...(preparedLaunch?.verifyManagedWorkload === undefined
                    ? []
                    : (['pipe', 'pipe'] as const)),
                  ...(preparedLaunch?.runtimeFds ?? []),
                ],
              }),
          shell: false, // SECURITY: no shell — no metacharacter/quoting injection (the command was authorized by the engine: the allowlist or the person)
          windowsHide: true,
          // POSIX: make the child a process-group leader so a timeout/abort can SIGKILL the WHOLE group (the
          // child AND any grandchildren it forked) — a single-pid kill would leak a forking subprocess. Not
          // unref'd: we await actual close. Windows instead admits the verified taskkill facility first.
          detached: process.platform !== 'win32',
        });
      const enter = preparedLaunch?.enterCurrentProject ?? opts.enterRelease;
      child = enter === undefined ? launchChild() : enter(launchChild);
    } catch (cause) {
      native.abandon();
      if (opts.confinement !== undefined) {
        if (!(cause instanceof ConfinementToolchainUnavailableError))
          opts.confinement.startFailed();
        reject(new ToolPreparationError('confinement_start_failed'));
      } else if (opts.enterRelease !== undefined) {
        reject(new ToolPreparationError('confinement_start_failed'));
      } else if (opts.toolchainRelease === true) {
        reject(new ToolPreparationError('confinement_release_preparation_failed', { cause }));
      } else
        reject(commandStop(opts.modelCommand, 'start_failed', 'the command could not be started'));
      return;
    }
    native.bindChild(child);

    const stdout = new BoundedBuffer(opts.maxBufferBytes);
    const status = mechanism === undefined ? undefined : new BoundedBuffer(4_096);
    const statusPipe = child.stdio[3];
    if (statusPipe instanceof Readable && status !== undefined) {
      statusPipe.on('data', (chunk: Buffer) => status.push(chunk));
      // A pipe fault makes an absent receipt inconclusive.
      statusPipe.on('error', () => undefined);
    }
    const runtimeProof = preparedLaunch?.verifiesRuntimeBeforeExec
      ? new BoundedBuffer(16)
      : undefined;
    const proofPipe = child.stdio[4];
    if (proofPipe instanceof Readable && runtimeProof !== undefined)
      proofPipe.on('data', (chunk: Buffer) => runtimeProof.push(chunk));
    const verifyWorkload = preparedLaunch?.verifyManagedWorkload;
    const workloadReceipt = verifyWorkload === undefined ? undefined : new BoundedBuffer(16);
    let workloadVerified = false;
    let workloadTask: Promise<void> | undefined;
    if (verifyWorkload !== undefined) {
      const control = child.stdio.at(5);
      if (
        !(proofPipe instanceof Readable) ||
        !(control instanceof Writable) ||
        workloadReceipt === undefined
      ) {
        void native.stop();
      } else {
        proofPipe.on('error', () => void native.stop());
        control.on('error', () => {
          workloadVerified = false;
          void native.stop();
        });
        proofPipe.on('data', (chunk: Buffer) => {
          workloadReceipt.push(chunk);
          if (workloadVerified) return;
          const announced = workloadReceipt.text();
          if (announced === 'R') return;
          const pid = child.pid;
          if (
            announced !== 'R\n' ||
            workloadTask !== undefined ||
            pid === undefined ||
            deadline === undefined
          ) {
            void native.stop();
            return;
          }
          workloadTask = verifyWorkload(pid, deadline)
            .then((verified) => {
              if (
                !verified ||
                opts.signal?.aborted === true ||
                control.destroyed ||
                performance.now() >= deadline ||
                child.exitCode !== null ||
                child.signalCode !== null
              )
                return native.stop();
              workloadVerified = true;
              control.end('G');
              return undefined;
            })
            .catch(() => native.stop());
        });
      }
    }
    const stdoutTail = mechanism === undefined ? undefined : new StreamTail();
    const stderrTail = mechanism === undefined ? undefined : new StreamTail();
    const stderr = new BoundedBuffer(opts.maxBufferBytes);
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let failed = false;
    let spawned = false;
    child.once('spawn', () => {
      spawned = true;
    });

    const timer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) {
        if (preparedLaunch?.managedMacosReceipt === true) {
          // Release our side of any stream still open after the retired
          // leader. The command deadline still prohibits publication.
          for (const stream of child.stdio) stream?.destroy();
        }
        return;
      }
      timedOut = true;
      void native.stop();
    }, timeoutMs);

    const onAbort = (): void => {
      if (preparedLaunch?.managedMacosReceipt === true && typeof child.exitCode === 'number')
        return;
      aborted = true;
      void native.stop();
    };
    if (opts.signal !== undefined) opts.signal.addEventListener('abort', onAbort);

    const cleanup = (): void => {
      clearTimeout(timer);
      if (opts.signal !== undefined) opts.signal.removeEventListener('abort', onAbort);
    };
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout.push(chunk);
      stdoutTail?.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
      stderrTail?.push(chunk);
    });
    // 'error' diagnoses failure, not resource closure. Keep timers/listeners until the native
    // 'close' ACK and reap a running child; a repeated kill fault must not recursively kill again.
    child.on('error', () => {
      if (failed) return;
      failed = true;
      void native.stop();
    });
    child.on('close', (code) => {
      cleanup();
      void native.whenClosed
        .then(() => workloadTask)
        .then(() =>
          finish(() => {
            const receipt =
              status !== undefined &&
              !status.truncated &&
              statusPipe instanceof Readable &&
              statusPipe.readableEnded &&
              statusPipe.errored === null
                ? status.text()
                : undefined;
            // POSIX cancellation reports a null code; Windows taskkill reports a nonzero native exit code.
            // An already observed exit never starts timeout cancellation, and natural success keeps code 0.
            if (opts.toolchainRelease === true && failed && !spawned) {
              reject(
                new ToolPreparationError(
                  aborted
                    ? 'confinement_start_cancelled'
                    : 'confinement_release_preparation_failed',
                ),
              );
            } else if (aborted) {
              reject(new ProcessCapabilityError('the command was aborted'));
            } else if (failed) {
              if (opts.confinement !== undefined) {
                opts.confinement.startFailed();
                reject(
                  spawned
                    ? commandStop(opts.modelCommand, 'unverified', CONFINEMENT_UNKNOWN_OUTCOME)
                    : new ToolPreparationError('confinement_start_failed'),
                );
              } else
                reject(
                  spawned
                    ? new ProcessCapabilityError('the command failed to run')
                    : commandStop(opts.modelCommand, 'start_failed', 'the command failed to run'),
                );
            } else if (
              timedOut &&
              (code === null || (process.platform === 'win32' && code !== 0))
            ) {
              reject(
                commandStop(
                  opts.modelCommand,
                  'timed_out',
                  `the command timed out after ${opts.timeoutMs}ms`,
                  () => ({
                    // A confined command that was stopped carries the same trailer as one that exited: the model must learn that
                    // the network was off and writes were fenced whichever way the run ended.
                    output: stoppedOutput(
                      stdout.text(),
                      stderr.text(),
                      opts.confinement === undefined ? undefined : CONFINEMENT_TRAILER,
                    ),
                    // The limit is the whole budget the session set: it runs from the start of the launch, so the time a
                    // confined launch spent preparing is inside it.
                    limitSeconds: Math.max(1, Math.round(opts.timeoutMs / 1000)),
                  }),
                ),
              );
            } else if (
              preparedLaunch?.managedMacosReceipt === true &&
              !timedOut &&
              code === 125 &&
              receipt === 'relavium-refused\n'
            ) {
              reject(
                opts.reportToolchainRefusal === true
                  ? new ConfinementToolchainUnavailableError(
                      'The macOS command working directory or scratch could not be verified.',
                    )
                  : new ToolPreparationError('confinement_start_failed'),
              );
            } else if (
              mechanism === 'seatbelt' &&
              preparedLaunch?.seatbeltReceiptBeforeExec === true &&
              !timedOut &&
              code === 65 &&
              receipt === ''
            ) {
              // sandbox-exec reports a profile compilation error with exit 65.
              // The fixed helper must write the dedicated receipt before any payload can exec.
              opts.confinement?.startFailed();
              reject(new ToolPreparationError('confinement_start_failed'));
            } else if (
              mechanism !== undefined &&
              (receipt === undefined || !confinedCompletion(mechanism, receipt, code ?? 1))
            ) {
              opts.confinement?.outcomeUnverified?.();
              reject(commandStop(opts.modelCommand, 'unverified', CONFINEMENT_UNKNOWN_OUTCOME));
            } else if (runtimeProof !== undefined && runtimeProof.text() !== 'ready') {
              if (
                (runtimeProof.text() === 'refused' || runtimeProof.text() === 'workspace') &&
                code === 125
              ) {
                reject(
                  opts.reportToolchainRefusal === true
                    ? runtimeProof.text() === 'workspace'
                      ? new LinuxWorkspaceUnavailableError(
                          'The dependency mounts could not be verified.',
                        )
                      : new LinuxToolchainUnavailableError(
                          'The Linux runtime bindings could not be verified.',
                        )
                    : new ToolPreparationError('confinement_start_failed'),
                );
              } else {
                opts.confinement?.outcomeUnverified?.();
                reject(commandStop(opts.modelCommand, 'unverified', CONFINEMENT_UNKNOWN_OUTCOME));
              }
            } else if (
              preparedLaunch?.managedMacosReceipt === true &&
              (code === null ||
                (verifyWorkload !== undefined &&
                  (!workloadVerified ||
                    !(proofPipe instanceof Readable) ||
                    !proofPipe.readableEnded ||
                    proofPipe.errored !== null ||
                    workloadReceipt?.text() !==
                      (preparedLaunch.managedSingleProcess === true
                        ? 'R\nA\n'
                        : `R\nE${String(code)}\n`))))
            ) {
              opts.confinement?.outcomeUnverified?.();
              reject(
                commandStop(
                  opts.modelCommand,
                  'unverified',
                  CONFINEMENT_UNKNOWN_OUTCOME,
                  verifyWorkload === undefined || workloadVerified
                    ? () => ({
                        output: stoppedOutput(stdout.text(), stderr.text()),
                        limitSeconds: Math.max(1, Math.round(opts.timeoutMs / 1000)),
                      })
                    : undefined,
                ),
              );
            } else {
              // Native ownership has joined close and its final group/helper attempt before publication.
              resolvePromise({
                result: {
                  // A signal-kill exit has no exit code. Keep the established non-zero result.
                  exitCode: code ?? 1,
                  stdout: stdout.text(),
                  stderr: stderr.text(),
                  durationMs: Date.now() - start,
                },
                stdoutComplete: !stdout.truncated,
                ...(stdoutTail === undefined ? {} : { stdoutTail: stdoutTail.text() }),
                ...(stderrTail === undefined ? {} : { stderrTail: stderrTail.text() }),
              });
            }
          }),
        );
    });
  });
  if (preparedLaunch?.managedMacosReceipt === true && deadline !== undefined)
    return settleManagedCommand(captured, preparedLaunch, opts, deadline, native.groupIsAbsent);
  try {
    const result = await captured;
    const publish = preparedLaunch?.publish;
    if (publish !== undefined && deadline !== undefined) {
      try {
        await runConfinementWork(deadline, opts.signal, (signal) =>
          publish(signal, opts.readDeadline === undefined ? 'publish' : 'require-empty', deadline),
        );
      } catch {
        throwIfAborted(opts.signal);
        throw new ProcessDeniedError(
          'the confined command ran, but its workspace changes could not be confirmed',
        );
      }
    }
    return result;
  } finally {
    await preparedLaunch?.cleanup?.();
  }
}

class StreamTail {
  #tail = Buffer.alloc(0);

  push(chunk: Buffer): void {
    const size = 4096;
    this.#tail =
      chunk.length >= size
        ? Buffer.from(chunk.subarray(-size))
        : Buffer.concat([
            this.#tail.subarray(Math.max(0, this.#tail.length + chunk.length - size)),
            chunk,
          ]);
  }

  text(): string {
    return this.#tail.toString('utf8');
  }
}

/** A byte-bounded UTF-8 accumulator: appends until the cap, then drops the rest and marks the output truncated. */
class BoundedBuffer {
  readonly #chunks: Buffer[] = [];
  readonly #max: number;
  #bytes = 0;
  #truncated = false;
  constructor(max: number) {
    this.#max = max;
  }

  push(chunk: Buffer): void {
    if (this.#bytes >= this.#max) {
      this.#truncated = true;
      return;
    }
    const room = this.#max - this.#bytes;
    if (chunk.length <= room) {
      this.#chunks.push(chunk);
      this.#bytes += chunk.length;
    } else {
      this.#chunks.push(chunk.subarray(0, room));
      this.#bytes = this.#max;
      this.#truncated = true;
    }
  }

  text(): string {
    const body = Buffer.concat(this.#chunks).toString('utf8');
    return this.#truncated ? `${body}\n…[output truncated at ${this.#max} bytes]` : body;
  }

  get truncated(): boolean {
    return this.#truncated;
  }
}

/**
 * Resolve `command` to an absolute executable path against the **ambient** `PATH` (POSIX: `X_OK`; Windows:
 * each `PATHEXT`), so the engine-allowlisted command name maps to a real binary independent of any
 * caller-`declaredEnv` `PATH`. An explicit path (absolute or containing a separator) is returned as-is. A name
 * that resolves nowhere fails-closed — the engine already authorized it (allowlist or approval), so a miss is an environment gap.
 */
async function resolveExecutable(command: string): Promise<string> {
  if (command === '') {
    throw new ProcessDeniedError('the command is empty'); // deterministic — fatal, never retried
  }
  if (isAbsolute(command) || command.includes('/') || command.includes('\\')) {
    return command; // an explicit path — spawn fails cleanly if it is missing / not executable
  }
  // The walk itself moved to `find-on-path.ts` when ADR-0084's consent gate became a second caller; the
  // POLICY around it stays here, because the two callers differ on it. This one returns an explicit path
  // unresolved (the spawn resolves it inside the jail) and fails closed on a miss with its own typed error.
  const found = await findOnPath(command);
  if (found === undefined) {
    throw new ProcessDeniedError('the command was not found on PATH'); // deterministic — fatal, never retried
  }
  return found;
}

/** Reject a declared env var the host forbids (injection / config-steering) — case-insensitive, fail-closed. */
function assertSafeDeclaredEnv(declaredEnv: Readonly<Record<string, string>>): void {
  for (const key of Object.keys(declaredEnv)) {
    // The list moved to `@relavium/shared` when ADR-0084 §4 made the MCP stdio path a second consumer. It was
    // here, and only here, while the other host that spawns a program a shared artifact names passed every
    // declared variable through untouched — two hosts, one rule, so it lives where both can reach it.
    if (isForbiddenDeclaredEnvKey(key)) {
      throw new ProcessDeniedError('a declared environment variable is not permitted');
    }
  }
}

/**
 * Resolve the spawn cwd against the workspace and confine it there (a config `cwd` may not escape the sandbox
 * root). The workspace root is **realpath**-canonicalized once (mirroring the fs arm's `realScopeRoots`) so the
 * jail boundary is expressed in REAL paths — on macOS the workspace usually lives under a symlinked prefix
 * (`/var`→`/private/var`, `/tmp`→`/private/tmp`), and a purely lexical root would reject every realpath'd child
 * spuriously. The candidate is checked against that canonical root both lexically (cheap, catches an obvious
 * `../` escape) and after its own `realpath` (a symlink inside the workspace pointing outside passes the lexical
 * test but resolves beyond the jail at spawn time). Absent ⇒ the workspace root.
 */
async function jailCwd(workspaceDir: string, cwd: string | undefined): Promise<string> {
  // Canonicalize the root through realpath; if it does not resolve (missing dir) fall back to the lexical resolve
  // so both branches still produce an absolute, trailing-sep-stripped boundary.
  const resolvedRoot = resolve(workspaceDir);
  const root = await realpath(resolvedRoot).catch(() => resolvedRoot);
  if (cwd === undefined) return root;
  // Guard the trailing separator (mirrors fs.ts buildScopeChecker): a filesystem/drive root (`/`, `C:\`) keeps
  // its trailing sep, so a bare `root + sep` would double it and reject a valid child.
  const prefix = root.endsWith(sep) ? root : root + sep;
  const inRoot = (p: string): boolean => p === root || p.startsWith(prefix);
  const lexical = resolve(root, cwd);
  if (!inRoot(lexical)) {
    throw new ProcessDeniedError('the working directory is outside the workspace');
  }
  // Realpath the resolved candidate and re-check against the SAME canonical root.
  const real = await realpath(lexical).catch(() => {
    throw new ProcessDeniedError('the working directory is not accessible');
  });
  if (!inRoot(real)) {
    throw new ProcessDeniedError('the working directory is outside the workspace');
  }
  return real;
}

/** Cooperative cancellation — reject before spawning if the run already aborted (shared reason-only helper). */
function throwIfAborted(signal: AbortSignalLike | undefined): void {
  throwIfAbortedShared(signal, 'the command was aborted');
}

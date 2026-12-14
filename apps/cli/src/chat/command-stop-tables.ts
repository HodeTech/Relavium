/**
 * The hard-stop tables of `auto` (ADR-0174 §2; [command-permissions.md](../../../../docs/reference/cli/command-permissions.md#the-hard-stops) is their
 * one canonical home). Pure data: no import, no function. {@link command-stops.ts} reads them; the pins test hashes {@link STOP_TABLES}, so a
 * row added or removed here fails a test until its version rule is applied: a change that WIDENS what `auto` runs without a card (a row
 * removed or narrowed) needs a new `AUTO_RISKS_VERSION`, one that only NARROWS (a row added or widened) updates the pin under the same version.
 *
 * Program names are the case-folded basename without `.exe`, `.cmd` and `.bat` (`stopProgramName`). A word listed here is compared to the
 * first words of the command that are not options and not an option's value, as the reference says.
 */

/** Programs that stop on their own, whatever their operands. */
const PRIVILEGE_ANY = [
  'sudo',
  'doas',
  'su',
  'pkexec',
  'runas',
  'chown',
  'chgrp',
  'setcap',
  'icacls',
  'reg',
  'schtasks',
] as const;

/** Programs that stop only with an operand outside the project. */
const PRIVILEGE_OUTSIDE_OPERAND = ['chmod', 'chattr', 'setfacl'] as const;

const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const;

/** `config set` and `config delete` change the machine's configuration of these (not `bun`, whose settings live in a file of the project). */
const CONFIG_MANAGERS = ['npm', 'pnpm', 'yarn'] as const;

/** `program` with one of `verbs` as one of its first words stops (`window` words, so an option's value before the verb cannot hide it). */
interface VerbRow {
  readonly programs: readonly string[];
  readonly verbs: readonly string[];
  readonly window: number;
}

const PUBLICATION_ROWS: readonly VerbRow[] = [
  {
    programs: PACKAGE_MANAGERS,
    verbs: ['publish', 'unpublish', 'deprecate', 'dist-tag', 'dist-tags', 'owner', 'author'],
    window: 6,
  },
  { programs: ['cargo'], verbs: ['publish', 'yank'], window: 4 },
  { programs: ['gem'], verbs: ['push', 'yank'], window: 4 },
  { programs: ['twine'], verbs: ['upload'], window: 4 },
  { programs: ['poetry'], verbs: ['publish'], window: 4 },
  { programs: ['uv'], verbs: ['publish'], window: 4 },
  { programs: ['changeset', 'lerna'], verbs: ['publish'], window: 4 },
];

/** `dotnet nuget push`: the two words in order. */
const DOTNET_NUGET_PUSH = ['nuget', 'push'] as const;

/** `mvn deploy` and `gradle publish`, as a goal or task anywhere on the line (a plugin goal `deploy:deploy`, a task `:app:publish`). */
const BUILD_TOOL_PUBLISH = { mvn: 'deploy', gradle: 'publish' } as const;

/** Release tools that publish whatever their operands are. */
const RELEASE_TOOLS = ['semantic-release', 'release-it', 'np'] as const;

/** Container engines: `push`, or a remote engine by `-H`, `--host` or `--context`. */
const CONTAINER_ENGINES = ['docker', 'podman'] as const;
const CONTAINER_REMOTE_OPTIONS = ['-H', '--host', '--context'] as const;
/** The same, by their short or podman spelling; read only before the verb, where they are global (`docker run -c 512` sets CPU shares). */
const CONTAINER_REMOTE_GLOBAL_OPTIONS = ['-c', '--connection', '-r', '--remote', '--url'] as const;

/** `ssh` and `mosh` with any operand after the destination run a command on another machine. */
const REMOTE_SHELLS = ['ssh', 'mosh'] as const;

/** Cluster tools that stop on every verb but these (an option before the verb that is not a read option is a stop too). */
const CLUSTER_READ_VERBS = [
  'get',
  'describe',
  'logs',
  'explain',
  'version',
  'api-resources',
  'list',
  'status',
  'template',
  'lint',
] as const;
const KUBE_TOOLS = ['kubectl', 'helm'] as const;
const INFRA_READ_VERBS = [
  'plan',
  'validate',
  'fmt',
  'show',
  'output',
  'init',
  'version',
  'providers',
  'graph',
] as const;
const INFRA_TOOLS = ['terraform', 'tofu'] as const;

/** Cloud and hosting CLIs: a stop only when one of the first six words is a write verb (below). */
const CLOUD_CLIS = [
  'aws',
  'gcloud',
  'gsutil',
  'az',
  'heroku',
  'vercel',
  'fly',
  'flyctl',
  'netlify',
  'firebase',
  'wrangler',
  'pulumi',
  'cdk',
  'eksctl',
] as const;
const WRITE_VERBS = [
  'create',
  'delete',
  'destroy',
  'remove',
  'rm',
  'update',
  'set',
  'unset',
  'add',
  'apply',
  'deploy',
  'publish',
  'push',
  'promote',
  'rollback',
  'scale',
  'resize',
  'patch',
  'purge',
  'reset',
  'restore',
  'start',
  'stop',
  'restart',
  'reboot',
  'terminate',
  'invoke',
  'submit',
  'import',
  'release',
  'up',
  'launch',
  'sync',
  'cp',
  'mv',
  'mb',
  'rb',
] as const;
const WRITE_VERB_PREFIXES = [
  'create-',
  'delete-',
  'put-',
  'update-',
  'modify-',
  'terminate-',
  'run-',
  'start-',
  'stop-',
  'reboot-',
  'attach-',
  'detach-',
  'associate-',
  'disassociate-',
  'register-',
  'deregister-',
  'send-',
  'tag-',
  'untag-',
  'enable-',
  'disable-',
  'revoke-',
  'authorize-',
  'import-',
  'release-',
  'reset-',
  'restore-',
  'cancel-',
  'upload-',
  'copy-',
  'add-',
  'remove-',
  'set-',
  'invoke-',
  'publish-',
  'deploy-',
  'execute-',
  'batch-',
  'schedule-',
] as const;

/** `gh`: the group and sub-command pairs that write, and the groups whose every sub-command does. */
const GH_WRITE_PAIRS = [
  'release create',
  'release delete',
  'release edit',
  'release upload',
  'repo create',
  'repo delete',
  'repo archive',
  'repo rename',
  'repo edit',
  'repo sync',
  'gist create',
  'workflow run',
  'pr merge',
] as const;
const GH_WRITE_GROUPS = ['secret', 'variable'] as const;

/** Copies to another machine: an operand `host:path`, `user@host:path` or `rsync://…`. */
const REMOTE_COPIES = ['scp', 'sftp', 'rsync'] as const;

const OUTSIDE_REMOVERS = ['rm', 'rmdir', 'shred', 'truncate'] as const;
const GLOBAL_PACKAGE_VERBS = [
  'install',
  'i',
  'add',
  'remove',
  'rm',
  'uninstall',
  'un',
  'update',
  'up',
  'link',
] as const;
const GLOBAL_TOOL_PROGRAMS = ['brew', 'cargo', 'go', 'gem', 'pipx'] as const;
const GLOBAL_TOOL_VERBS = ['install', 'uninstall', 'upgrade', 'reinstall', 'link'] as const;
const MACHINE_WIDE_KILLERS = ['killall', 'pkill'] as const;
const LAUNCHCTL_VERBS = ['load', 'bootstrap', 'enable', 'submit', 'unload', 'bootout'] as const;
const SYSTEMCTL_VERBS = ['enable', 'disable', 'link', 'mask'] as const;

const DISCARD_GIT_STASH = ['drop', 'clear'] as const;
const DISCARD_GIT_REFLOG = ['expire', 'delete'] as const;

/** Every table above, as one frozen value: what the pins test hashes (the sorted JSON of this object). */
export const STOP_TABLES = Object.freeze({
  privilegeAny: PRIVILEGE_ANY,
  privilegeOutsideOperand: PRIVILEGE_OUTSIDE_OPERAND,
  publication: PUBLICATION_ROWS,
  dotnetNugetPush: DOTNET_NUGET_PUSH,
  buildToolPublish: BUILD_TOOL_PUBLISH,
  releaseTools: RELEASE_TOOLS,
  containerEngines: CONTAINER_ENGINES,
  containerRemoteOptions: CONTAINER_REMOTE_OPTIONS,
  containerRemoteGlobalOptions: CONTAINER_REMOTE_GLOBAL_OPTIONS,
  remoteShells: REMOTE_SHELLS,
  kubeTools: KUBE_TOOLS,
  clusterReadVerbs: CLUSTER_READ_VERBS,
  infraTools: INFRA_TOOLS,
  infraReadVerbs: INFRA_READ_VERBS,
  cloudClis: CLOUD_CLIS,
  writeVerbs: WRITE_VERBS,
  writeVerbPrefixes: WRITE_VERB_PREFIXES,
  ghWritePairs: GH_WRITE_PAIRS,
  ghWriteGroups: GH_WRITE_GROUPS,
  remoteCopies: REMOTE_COPIES,
  outsideRemovers: OUTSIDE_REMOVERS,
  packageManagers: PACKAGE_MANAGERS,
  configManagers: CONFIG_MANAGERS,
  globalPackageVerbs: GLOBAL_PACKAGE_VERBS,
  globalToolPrograms: GLOBAL_TOOL_PROGRAMS,
  globalToolVerbs: GLOBAL_TOOL_VERBS,
  machineWideKillers: MACHINE_WIDE_KILLERS,
  launchctlVerbs: LAUNCHCTL_VERBS,
  systemctlVerbs: SYSTEMCTL_VERBS,
  discardGitStash: DISCARD_GIT_STASH,
  discardGitReflog: DISCARD_GIT_REFLOG,
});

export type StopTables = typeof STOP_TABLES;

/**
 * The closed list of what `auto` runs without a card (the `auto` column of the reference, [command-permissions.md](../../../../docs/reference/cli/command-permissions.md#the-auto-column-after-unit-9)):
 * the governed actions it approves unasked once the person has accepted its risks. A tool or action ADDED to this list widens `auto`, so it needs a
 * new `AUTO_RISKS_VERSION`; the pins test hashes it beside {@link STOP_TABLES} and the acceptance text.
 */
export const AUTO_UNASKED_ACTIONS: readonly string[] = Object.freeze([
  'fs_write: ordinary file edits in scope, not protected, not an instruction path',
  'fs_write: make_directory, move_file and delete_file, covered or not by undo',
  'fs_write: a delivered saved result',
  'process: a command with no hard stop and no protected path, of any class',
  'process: a delivered saved-result command with no hard stop',
  'egress: built-in interactive GET for up to five routine public page reads per turn including queued turns',
  'egress: interactive public Exa MCP or selected project search, including up to three paid searches per turn with an approved key, including queued turns',
  'os: every granted OS action',
  'mcp: disclosed stdio or authored MCP tools',
  'mcp: a built-in network tool in its approved Auto subset and recipient plan, including guided search',
]);

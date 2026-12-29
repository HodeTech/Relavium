import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { UpdateError, type Release } from './release.js';

declare const __RELAVIUM_INSTALL_UNIX__: string;
declare const __RELAVIUM_INSTALL_WINDOWS__: string;

function smallFile(path: string) {
  const file = lstatSync(path);
  if (!file.isFile() || file.size > 4096) throw new UpdateError('changed');
  return readFileSync(path, 'utf8');
}

/** Only the active website installation may replace its own launcher. Never infer
 * ownership from PATH, the working directory, or a project configuration file. */
export function managedStage(
  moduleFile = import.meta.filename,
  home = homedir(),
  windows = process.platform === 'win32',
  appData = process.env['APPDATA'],
): string | undefined {
  try {
    const stage = resolve(dirname(moduleFile), '../../..');
    if (
      !/^install-[a-zA-Z0-9]{6}$/u.test(basename(stage)) ||
      dirname(moduleFile) !== join(stage, 'node_modules', 'relavium', 'dist') ||
      realpathSync(stage) !== stage
    )
      return undefined;
    const marker = smallFile(join(stage, '.relavium-install'));
    if (windows) {
      if (!appData || !isAbsolute(appData)) return undefined;
      const bin = join(realpathSync(appData), 'npm');
      return dirname(stage) === join(bin, 'relavium-cli') &&
        marker.includes(win32.join('relavium-cli', basename(stage), 'relavium.mjs')) &&
        marker === smallFile(join(bin, 'relavium.cmd'))
        ? stage
        : undefined;
    }
    const local = join(realpathSync(home), '.local');
    if (dirname(stage) !== join(local, 'share', 'relavium-cli')) return undefined;
    return readlinkSync(join(local, 'bin', 'relavium')) === join(stage, 'relavium.mjs')
      ? stage
      : undefined;
  } catch {
    return undefined;
  }
}

export function installerEnvironment(
  env: NodeJS.ProcessEnv,
  node: string,
  home: string,
  stage: string,
  release: Release,
) {
  const path = (env['PATH'] ?? '').split(delimiter).filter((dir) => isAbsolute(dir));
  const child: NodeJS.ProcessEnv = {
    PATH: [dirname(node), ...path].join(delimiter),
    HOME: home,
    RELAVIUM_UPDATE_REQUEST: JSON.stringify({
      stage,
      version: release.version,
      integrity: release.integrity,
    }),
  };
  for (const [key, value] of Object.entries(env)) {
    const name = key.toLowerCase().replaceAll('-', '_');
    if (!value && !(value === '' && name === 'npm_config_allow_scripts')) continue;
    if (/^(?:(?:https?|all|no)_proxy|node_use_(?:env_proxy|system_ca))$/iu.test(key))
      child[key] = value;
    else if (/^npm_config_(?:ignore_scripts|strict_allow_scripts|allow_scripts)$/u.test(name))
      child[name] = value;
    else if (/^npm_config_(?:prefix|userconfig|globalconfig)$/u.test(name))
      child[name] = resolve(value);
    else if (['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'PREFIX', 'DESTDIR'].includes(key))
      child[key] = resolve(value);
    else if (key === 'SSL_CERT_DIR')
      child[key] = value
        .split(delimiter)
        .filter(Boolean)
        .map((v) => resolve(v))
        .join(delimiter);
  }
  if (process.platform === 'win32') {
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'TEMP', 'TMP'])
      child[key] = env[key];
    child['USERPROFILE'] = home;
  }
  return child;
}

export async function stageRelease(
  release: Release,
  signal: AbortSignal | undefined,
  authorized: () => boolean,
  locate: () => string | undefined = managedStage,
): Promise<void> {
  if (signal?.aborted) throw new UpdateError('cancelled');
  const stage = locate();
  if (!stage || process.env['SUDO_USER'] || !authorized()) throw new UpdateError('changed');
  const program =
    process.platform === 'win32' ? __RELAVIUM_INSTALL_WINDOWS__ : __RELAVIUM_INSTALL_UNIX__;
  const child = spawn(
    process.execPath,
    ['--input-type=commonjs', '-', '--version', release.version],
    {
      cwd: stage,
      env: installerEnvironment(process.env, process.execPath, homedir(), stage, release),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore', 'ipc'],
    },
  );
  const cancel = () => {
    if (child.connected) child.disconnect();
  };
  const deadline = setTimeout(cancel, 10 * 60_000);
  let changed = false;
  let activated = false;
  const result = new Promise<boolean>((done) => {
    child.once('error', () => done(false));
    // There is no piped output to drain. Node can omit close after the
    // parent disconnects IPC. Keep the install claim until the process exits.
    child.once('exit', (code) => done(activated && code === 0));
    // Recheck authority immediately before activation, including a revocation
    // from another Home while npm was staging a candidate.
    child.once('message', (message: unknown) => {
      try {
        if (
          message === 'ready' &&
          child.connected &&
          !signal?.aborted &&
          authorized() &&
          stage === locate()
        ) {
          child.send('activate', (error) => {
            if (error) {
              activated = false;
              cancel();
            }
          });
          activated = true;
          return;
        }
      } catch {
        // A lost preference store cannot grant permission.
      }
      changed = true;
      cancel();
    });
  });
  signal?.addEventListener('abort', cancel, { once: true });
  child.stdin?.on('error', cancel);
  child.stdin?.end(program);
  try {
    if (!(await result)) {
      if (signal?.aborted) throw new UpdateError('cancelled');
      throw new UpdateError(changed ? 'changed' : 'installer');
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    clearTimeout(deadline);
  }
}

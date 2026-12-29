/* global switchCommand, HOME, PATH, authorizeActivation, check, entry, fs, install, launcher, marker, path, release, stopped, updateRequest */
const dirs = PATH.split(path.delimiter);

function directory(parent, name, privateOnly = false) {
  const dir = path.join(parent, name);
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) fs.mkdirSync(dir, { mode: 0o700 });
  else
    check(
      stat.isDirectory() &&
        stat.uid === process.getuid() &&
        !(stat.mode & (privateOnly ? 0o077 : 0o022)),
      'Check ownership and permissions under ~/.local or use the npm installation.',
    );
  return dir;
}

function previous(bin, store) {
  const stat = fs.lstatSync(bin, { throwIfNoEntry: false });
  if (!stat) return;
  const conflict = '~/.local/bin/relavium already exists. Keep it or move it before installing.';
  check(stat.isSymbolicLink(), conflict);
  const target = fs.readlinkSync(bin);
  const [folder] = path.relative(store, target).split('/');
  const stage = path.join(store, folder);
  const proof = path.join(stage, marker);
  check(
    /^install-[a-zA-Z0-9]{6}$/.test(folder) &&
      [entry, launcher].some((name) => target === path.join(store, folder, name)) &&
      fs.lstatSync(stage, { throwIfNoEntry: false })?.isDirectory() &&
      fs.lstatSync(proof, { throwIfNoEntry: false })?.isFile() &&
      fs.lstatSync(target, { throwIfNoEntry: false })?.isFile() &&
      fs.realpathSync(target) === target,
    conflict,
  );
  return target;
}

function commandOnPath() {
  for (const dir of dirs) {
    try {
      const file = path.join(dir, 'relavium');
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return fs.realpathSync(file);
    } catch {
      /* Skip missing or inaccessible PATH entries. */
    }
  }
}

function reportInstallation(version, file, before, existing) {
  console.log('Installed Relavium ' + version + ' in ~/.local/bin.');
  const first = commandOnPath();
  const onPath = first === file;
  if (!onPath) {
    console.log(first ? 'Another relavium comes first on PATH.' : 'Add ~/.local/bin to PATH.');
    console.log(
      process.env.SHELL?.endsWith('/fish')
        ? '  fish_add_path --move "$HOME/.local/bin"'
        : 'For this terminal or your shell startup file:\n  export PATH="$HOME/.local/bin:$PATH"',
    );
  }
  if (existing && existing !== before && onPath) {
    console.log(
      'Reopen your terminal or run hash -r in Bash or Zsh, then check command -v relavium.',
    );
  }
  if (before || existing || fs.existsSync(path.join(HOME, '.relavium'))) {
    console.log('Before opening, close other sessions and back up ~/.relavium.');
  }
  if (before)
    console.log('Previous build retained. Cleanup: https://relavium.ai/docs#installation');
  const command = onPath ? 'relavium' : '"$HOME/.local/bin/relavium"';
  console.log(/^0\.[01]\./.test(version) ? 'Run: ' + command + ' --help' : 'Open Home: ' + command);
}

async function main() {
  const args = process.argv.slice(2);
  check(
    !args.length || (args.length === 2 && args[0] === '--version' && release.test(args[1])),
    'Usage: bash install.sh [--version X.Y.Z]',
  );
  check(
    ['darwin', 'linux'].includes(process.platform) && ['x64', 'arm64'].includes(process.arch),
    'Use the npm installation for this platform. See https://relavium.ai/docs#installation',
  );
  check(HOME && path.isAbsolute(HOME) && HOME !== '/', 'Set HOME to your home directory.');
  process.umask(0o077);
  const local = directory(fs.realpathSync(HOME), '.local');
  const store = directory(directory(local, 'share'), 'relavium-cli', true);
  const bin = path.join(directory(local, 'bin'), 'relavium');
  const before = previous(bin, store);
  if (updateRequest) {
    check(before === path.join(updateRequest.stage, launcher), 'The active installation changed.');
  }
  const existing = commandOnPath();
  const stage = fs.mkdtempSync(path.join(store, 'install-'));
  let activated = false;
  try {
    const scratch = directory(stage, 'temporary', true);
    const version = await install(stage, scratch, args[1] || 'latest');
    fs.rmSync(scratch, { recursive: true });
    fs.writeFileSync(path.join(stage, marker), version + '\n', { flag: 'wx' });
    const file = path.join(stage, launcher);
    await authorizeActivation();
    await switchCommand(stage, before, () => {
      check(
        !stopped && previous(bin, store) === before,
        'Installation interrupted or launcher changed. Please try again.',
      );
      if (before) {
        const link = path.join(stage, 'launcher');
        fs.symlinkSync(file, link);
        fs.renameSync(link, bin);
      } else {
        try {
          fs.symlinkSync(file, bin);
        } catch (error) {
          if (error.code === 'EEXIST')
            throw new Error(
              '~/.local/bin/relavium appeared during setup. Check it before retrying.',
            );
          throw error;
        }
      }
      activated = true;
    });
    reportInstallation(version, file, before, existing);
  } finally {
    if (!activated) fs.rmSync(stage, { recursive: true, force: true });
  }
}

main()
  .catch((error) => {
    console.error(
      'Relavium: ' +
        (error.code
          ? 'Check npm, free space and write access to ~/.local (' + error.code + ').'
          : error.message),
    );
    process.exitCode ||= 1;
  })
  .finally(() => {
    if (updateRequest && process.connected) process.disconnect();
  });

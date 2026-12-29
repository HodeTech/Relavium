/* global switchCommand, HOME, authorizeActivation, check, env, fs, install, launcher, marker, path, run, stagingHome, stopped, updateRequest, windows */
function directory(parent, name) {
  const dir = path.join(parent, name);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })) fs.mkdirSync(dir);
  check(
    fs.lstatSync(dir).isDirectory() && fs.realpathSync(dir) === dir,
    'The installation directory must be a local folder. See https://relavium.ai/docs#installation',
  );
  return dir;
}

function launcherText(folder) {
  // Keep batch source ASCII regardless of the user's active console code page.
  // Resolve via PATH only for paths which cannot be represented literally.
  const executable =
    /^[\x20-\x7e]+$/.test(process.execPath) && !/[%"]/.test(process.execPath)
      ? 'set "RELAVIUM_NODE=' + process.execPath + '"'
      : 'for %%N in (node.exe) do set "RELAVIUM_NODE=%%~$PATH:N"';
  return (
    '@echo off\r\nsetlocal DisableDelayedExpansion\r\nset "RELAVIUM_NODE="\r\n' +
    executable +
    '\r\nif not defined RELAVIUM_NODE (echo Install Node.js 22 or newer and reopen this terminal. 1>&2 & exit /b 1)\r\n' +
    '"%RELAVIUM_NODE%" "%~dp0relavium-cli\\' +
    folder +
    '\\' +
    launcher +
    '" %*\r\n'
  );
}

function previous(bin, store) {
  const stat = fs.lstatSync(bin, { throwIfNoEntry: false });
  if (!stat) return;
  const conflict =
    'A different relavium.cmd already exists in the npm folder. Keep it or uninstall it first.';
  check(stat.isFile() && stat.size <= 4096, conflict);
  const content = fs.readFileSync(bin, 'utf8');
  const match = /relavium-cli\\(install-[a-zA-Z0-9]{6})\\(?:node_modules|relavium\.mjs)/.exec(
    content,
  );
  check(match, conflict);
  const dir = path.join(store, match[1]);
  check(
    fs.lstatSync(dir).isDirectory() && fs.readFileSync(path.join(dir, marker), 'utf8') === content,
    conflict,
  );
  return content;
}

async function main() {
  check(windows && ['x64', 'arm64'].includes(process.arch), 'Use x64 or arm64 Node.js on Windows.');
  check(path.isAbsolute(process.env.APPDATA), 'Check your Windows user profile.');
  const folder = directory(fs.realpathSync(process.env.APPDATA), 'npm');
  const store = directory(folder, 'relavium-cli');
  const bin = path.join(folder, 'relavium.cmd');
  const before = previous(bin, store);
  if (updateRequest) {
    check(
      before && before === fs.readFileSync(path.join(updateRequest.stage, marker), 'utf8'),
      'The active installation changed.',
    );
  }
  for (const name of ['relavium', 'relavium.exe', 'relavium.ps1', 'relavium.bat']) {
    check(
      !fs.existsSync(path.join(folder, name)),
      'An npm installation already exists. Use npm to update it.',
    );
  }
  const stage = fs.mkdtempSync(path.join(store, 'install-'));
  let active = false;
  try {
    const scratch = directory(stage, 'temporary');
    const version = await install(stage, scratch, updateRequest?.version ?? 'latest');
    const command = launcherText(path.basename(stage));
    // Test the exact batch file beside its destination so %~dp0 resolves as it will after activation.
    // Pass only a generated ASCII basename to cmd.exe, never the user's profile path.
    const name = 'relavium-' + path.basename(stage) + '.cmd';
    const next = path.join(folder, name);
    fs.writeFileSync(path.join(stage, marker), command, { flag: 'wx' });
    fs.writeFileSync(next, command, { flag: 'wx' });
    try {
      const hint = 'The Windows launcher could not start. Check Node.js on PATH and try again.';
      const reported = await run(
        env.ComSpec,
        ['/d', '/c', '.\\' + name, '--version'],
        folder,
        stagingHome(scratch),
        hint,
      );
      check(reported === version, hint);
      fs.rmSync(scratch, { recursive: true });
      await authorizeActivation();
      await switchCommand(stage, before, () => {
        check(
          !stopped && previous(bin, store) === before && fs.readFileSync(next, 'utf8') === command,
          'The launcher changed. Please retry.',
        );
        if (before) fs.renameSync(next, bin);
        else fs.linkSync(next, bin);
        active = true;
      });
    } finally {
      if (!active || !before) fs.unlinkSync(next);
    }
    console.log('Installed Relavium ' + version + String.raw` in %APPDATA%\npm.`);
    if (before || fs.existsSync(path.join(HOME, '.relavium'))) {
      console.log(
        String.raw`Close other sessions and back up %USERPROFILE%\.relavium before opening Home.`,
      );
    }
    console.log('Open Home: relavium');
  } finally {
    if (!active) fs.rmSync(stage, { recursive: true, force: true });
  }
}

main()
  .catch((error) => {
    console.error(
      'Relavium: ' +
        (error.code
          ? 'Check write access to %APPDATA% and available disk space (' + error.code + ').'
          : error.message),
    );
    process.exitCode ||= 1;
  })
  .finally(() => {
    if (updateRequest && process.connected) process.disconnect();
  });

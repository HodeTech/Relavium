# Install the CLI

Use [Node.js](https://nodejs.org/) 22 or newer with npm. Install from a terminal under your usual user account. Shell examples use Bash or Zsh unless stated otherwise.

**Upgrading from 0.1.x?** Finish or cancel all runs and close the old CLI on this account first. Back up the closed `~/.relavium` directory privately. Opening Home in 0.2.0 can mark a still-running older workflow as crashed. History upgrades on first database access. Keep the original backup if you need to go back.

All methods install the [CLI](../../../../apps/cli/README.md) published on npm as `relavium`. After installation, check that `relavium --version` prints `0.2.0`. If you still see an older version, reopen the terminal and check which installation comes first on PATH.

For Node.js 22.0 through 22.11, use the website installer below. It selects a compatible MCP dependency. A global installation with strict engine checks can fail on those versions. Use a current Node.js LTS release for global npm.

## macOS and Linux

On macOS or Linux with x64 or arm64 Node.js, use Bash or Zsh with curl. [Review the script](../../../../site/install.sh) first. The command downloads and runs it with your account’s permissions. Never use `sudo`.

```bash
curl -fsS https://relavium.ai/install.sh | bash
```

For automation, use `(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)` in Bash or Zsh. The short interactive command can return success when curl fails and Bash receives no input. Always check `relavium --version`.

The installer uses public npm packages, disables scripts during installation and prepares only the SQLite driver. It can download a native binary or require local build tools. It checks SQLite and the CLI version before switching `~/.local/bin/relavium`. It leaves your shell profile and global npm packages alone. If your npm policy blocks scripts, use your approved installation process.

If the installer reports a PATH problem, run `export PATH="$HOME/.local/bin:$PATH"` for this Bash or Zsh terminal. To keep the change, add that line to your shell startup file. In fish use `fish_add_path --move "$HOME/.local/bin"`. Check `command -v relavium`. You can also run `"$HOME/.local/bin/relavium"` directly. For an exact release, download the reviewed file and run `bash install.sh --version X.Y.Z` with the published version.

When switching from another installation, reopen the terminal or run `hash -r` in Bash or Zsh. If a shell alias or function still takes precedence, use the full launcher path.

## Windows

Use x64 or arm64 Node.js with the bundled npm. Review the [PowerShell installer](../../../../site/install.ps1) before running this command in PowerShell as your usual user. It downloads the script and runs it immediately.

```powershell
irm https://relavium.ai/install.ps1 | iex
```

In Command Prompt, the following command runs the same PowerShell download directly. You can also download and review [install.cmd](../../../../site/install.cmd) before opening it. That file checks the downloaded PowerShell script against its expected SHA-256 digest. If the files no longer match, download both again from the current site.

```text
powershell.exe -NoProfile -Command "irm https://relavium.ai/install.ps1 | iex"
```

Both Windows methods use the same npm and SQLite checks as Bash. They create `%APPDATA%\npm\relavium.cmd` using the Node.js installation you selected. Rerun the installer if you move Node.js. If a global npm installation already exists, update it with npm. Follow your organization’s policy if it blocks scripts.

If `relavium` is missing, add `%APPDATA%\npm` to your user PATH and reopen the terminal. Check `Get-Command relavium` in PowerShell or `where relavium` in Command Prompt. To open Home directly from PowerShell, run `& "$env:APPDATA\npm\relavium.cmd"`.

## Install with npm

Use this option if you manage global npm packages. If PowerShell blocks npm.ps1, use `npm.cmd`. npm 12 needs permission to prepare the SQLite driver. Older versions can run other dependency scripts even with this option.

```bash
node --version
npm --version
npm install -g relavium --allow-scripts=better-sqlite3
relavium --version
```

npm 12 may report `npm warn install-scripts` for other dependencies. The command above allows only the SQLite driver to run installation scripts. If the install succeeded, check the version and [run the sample](first-run.md) before considering any change to script permissions.

If your terminal cannot find the command, check npm’s global executable directory on PATH. Use `Get-Command relavium` in PowerShell or `command -v relavium` in Bash.

## Open a practice folder

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Use a new folder outside an existing project. Version 0.2.0 opens [Home](home.md) in an interactive terminal. Exit with `/exit` before typing a shell command. The [sample](first-run.md) checks the engine. Run a saved example to check history too.

## Update or uninstall

For the latest version, repeat the installation method you used, omitting `--version` in Bash. To stay on a specific release, change the version number explicitly. Confirm `relavium --version` and [run a saved example](first-run.md) to check history.

- For a global npm installation, use `npm uninstall -g relavium`.
- For Bash, close running sessions first. Check `readlink "$HOME/.local/bin/relavium"`. The installer keeps previous builds for open sessions. You can remove inactive `install-*` folders marked with `.relavium-install` under `~/.local/share/relavium-cli`. To uninstall fully, remove the installer’s link and its remaining marked builds.
- For the Windows installer, close all sessions. Confirm that `%APPDATA%\npm\relavium.cmd` points inside `%APPDATA%\npm\relavium-cli`. To uninstall, remove only that launcher and the `install-*` folders marked with `.relavium-install` in that directory.

Manage your [keys, project files and history](../reference/privacy.md) separately.

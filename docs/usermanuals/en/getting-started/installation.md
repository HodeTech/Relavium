# Install the CLI

Use [Node.js](https://nodejs.org/) 22 or newer with npm. Install from a terminal under your usual user account. Shell examples use Bash or Zsh unless stated otherwise.

Choose the command for your terminal. Each installer sets up the [CLI](../../../../apps/cli/README.md) for your account. After installation, check that `relavium --version` prints `0.2.0`. If you still see an older version, reopen the terminal and check which installation comes first on PATH.

## macOS and Linux

On macOS or Linux with x64 or arm64 Node.js, use Bash or Zsh with curl. [Review the script](../../../../site/install.sh) first. The command downloads and runs it with your account’s permissions. Never use `sudo`.

```bash
(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)
```

The installer uses public npm packages, disables scripts during installation and prepares only the SQLite driver. It can download a native binary or require local build tools. It checks SQLite and the CLI version before switching `~/.local/bin/relavium`. It leaves your shell profile and global npm packages alone. If your npm policy blocks scripts, use your approved installation process.

If the installer reports a PATH problem, run `export PATH="$HOME/.local/bin:$PATH"` for this Bash or Zsh terminal. To keep the change, add that line to your shell startup file. In fish use `fish_add_path --move "$HOME/.local/bin"`. Check `command -v relavium`. You can also run `"$HOME/.local/bin/relavium"` directly. For an exact release, download the reviewed file and run `bash install.sh --version X.Y.Z` with the published version.

When switching from another installation, reopen the terminal or run `hash -r` in Bash or Zsh. If a shell alias or function still takes precedence, use the full launcher path.

## Windows

Use x64 or arm64 Node.js with the bundled npm. Review the [PowerShell installer](../../../../site/install.ps1) before running this command in PowerShell as your usual user. It downloads the script and runs it immediately.

```powershell
irm https://relavium.ai/install.ps1 | iex
```

In Command Prompt (CMD), run the same installer through Windows PowerShell.

```cmd
powershell -NoProfile -c "irm https://relavium.ai/install.ps1 | iex"
```

To check the PowerShell script against an embedded SHA-256 digest before running it, download and run [install.cmd](../../../../site/install.cmd).

Both Windows methods use the same npm and SQLite checks as Bash. They create `%APPDATA%\npm\relavium.cmd` using the Node.js installation you selected. Rerun the installer if you move Node.js. If a global npm installation already exists, update it with npm. Follow your organization’s policy if it blocks scripts.

If `relavium` is missing, add `%APPDATA%\npm` to your user PATH and reopen the terminal. Check `Get-Command relavium` in PowerShell or `where relavium` in Command Prompt. To open Home directly from PowerShell, run `& "$env:APPDATA\npm\relavium.cmd"`.

## Open a practice folder

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Use a new folder outside an existing project. Version 0.2.0 opens [Home](home.md) in an interactive terminal. Exit with `/exit` before typing a shell command. The [sample](first-run.md) checks the engine. Run a saved example to check history too.

## Update or uninstall

The published 0.2.0 CLI needs a manual update. In builds that include `/update`, open it on Home to see the running version. For npm installations, **Check now** contacts npm. From a shell, use `relavium update --check` to check without installing.

By default the CLI checks only when asked. In `/settings updates`, choose **Notify me** for a daily check when Home opens. **Automatic patches** can install a patch from the same release line for website installations. Review larger updates yourself. Restart to use the new version.

Before updating, finish active runs, close the CLI and back up `~/.relavium` privately. To get the latest release, repeat the installation command for your terminal. Confirm `relavium --version` and [run a saved example](first-run.md) to check history.

**Using the private preview?** Remove it first, as described below. Keep the original npm package, its installation folder and the command backup intact, even if the old installation looks inactive.

- For a global npm installation, use `npm uninstall -g relavium`.
- For Bash, close running sessions first. Check `readlink "$HOME/.local/bin/relavium"`. The installer keeps previous builds for open sessions. You can remove inactive `install-*` folders marked with `.relavium-install` under `~/.local/share/relavium-cli`. To uninstall fully, remove the installer’s link and its remaining marked builds.
- For the Windows installer, close all sessions. Confirm that `%APPDATA%\npm\relavium.cmd` points inside `%APPDATA%\npm\relavium-cli`. To uninstall, remove only that launcher and the `install-*` folders marked with `.relavium-install` in that directory.

**Self-contained installer (private preview)**

The public commands above still use npm. In the preview, close all Relavium sessions and back up your history. A verified installer can replace a recognized personal Relavium command after testing the new version. It keeps the npm package and a backup of the old command. If another command conflicts, check its location before continuing. Do not run the installer as administrator.

Open a new terminal, run `relavium --version` and type `relavium` to open Home. Use `/update` to check the signed release channel. The preview starts in **Manual** and has separate settings. A downloaded update waits until your sessions close. You can cancel the pending switch in `/update`. To remove the preview, close all sessions and run the separately verified installer with `remove --confirm`. It restores the previous command. If the package or backup is missing or changed, removal stops. Restore the matching files from your backup before retrying.

Manage your [keys, project files and history](../reference/privacy.md) separately.

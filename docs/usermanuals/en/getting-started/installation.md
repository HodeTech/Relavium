# Install the CLI

Use [Node.js](https://nodejs.org/) 22 or newer with npm. Install from a terminal under your usual user account. Shell examples use Bash or Zsh unless stated otherwise.

**Upgrading from 0.1.x?** Finish or cancel all runs and close the old CLI on this account first. Back up the closed `~/.relavium` directory privately. Opening Home in 0.2.0 can mark a still-running older workflow as crashed. History upgrades on first database access. Keep the original backup if you need to go back.

Check `relavium --version`. This guide describes 0.2.0. If you see 0.1.1, use [a source build](source.md) to try Home before the release. Both installation methods below use the [published npm package](https://www.npmjs.com/package/relavium).

## Install with npm

```bash
node --version
npm --version
npm install -g relavium
relavium --version
relavium --help
```

## Install with Bash

If you have Bash and curl, you can use the website installer instead. The pipeline executes downloaded code. [Review the script](../../../../site/install.sh) before using it. It checks Node.js and npm and runs the same global installation. It never installs Node.js or asks for administrator access.

```bash
curl -fsSL https://relavium.ai/install.sh | bash
```

On Windows with PowerShell, use the npm command above. If the shell cannot find `relavium`, reopen your terminal and check that npm's global executable directory is on PATH. Use `command -v relavium` in Bash or `Get-Command relavium` in PowerShell.

## Open a practice folder

```bash
mkdir relavium-lab
cd relavium-lab
relavium
```

Use a new folder outside an existing project. Version 0.2.0 opens [Home](home.md) in an interactive terminal. Exit with `/exit` before typing a shell command. The [sample](first-run.md) checks the engine. Run a saved example to check history too.

## Update or uninstall

Run `npm install -g relavium` again to install the current package. Check `relavium --version` and `relavium --help`. To uninstall the global package, run `npm uninstall -g relavium`. Manage your [keys, project files and history](../reference/privacy.md) separately.

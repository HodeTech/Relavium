#!/usr/bin/env bash
# Run the installation only once Bash has read the entire function.
install_relavium() {
  set -eu
  if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
    printf '%s\n' 'Relavium requires Node.js 22 or newer. Install it from https://nodejs.org/ and try again.' >&2
    return 1
  fi
  if ! command -v npm >/dev/null || ! npm --version >/dev/null; then
    printf '%s\n' 'A working npm installation is required. Check npm --version and your PATH.' >&2
    return 1
  fi
  npm install -g relavium </dev/null
  printf '%s\n' 'Installed Relavium. Run relavium --help to check your installation.'
}
install_relavium

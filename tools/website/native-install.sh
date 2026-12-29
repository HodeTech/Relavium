#!/usr/bin/env bash
# Private preview. The helper verifies the application independently.
(
  set -euo pipefail
  umask 077
  fail() { printf 'Relavium: %s\n' "$1" >&2; exit 1; }
  case "$(uname -m)" in
    arm64|aarch64) arch=aarch64 ;;
    x86_64|amd64) arch=x86_64 ;;
    *) fail 'Unsupported CPU. Check the installation guide for alternatives.' ;;
  esac
  case "$(uname -s)" in
    Darwin)
      if [[ "$arch" == x86_64 && "$(sysctl -in sysctl.proc_translated 2>/dev/null || :)" == 1 ]]; then
        arch=aarch64
      fi
      target="$arch-apple-darwin" ;;
    Linux)
      libc=$(LC_ALL=C getconf GNU_LIBC_VERSION 2>/dev/null || :)
      if [[ "$libc" =~ ^glibc[[:space:]]([0-9]+)\.([0-9]+)$ ]]; then
        (( BASH_REMATCH[1] > 2 || (BASH_REMATCH[1] == 2 && BASH_REMATCH[2] >= 34) )) ||
          fail 'This build needs glibc 2.34 or newer. See the installation guide.'
        target="$arch-unknown-linux-gnu"
      elif [[ "$(LC_ALL=C ldd --version 2>&1 || :)" == *"musl libc"* ]]; then
        target="$arch-unknown-linux-musl"
      else
        fail 'Cannot identify the Linux C library. See the installation guide.'
      fi ;;
    *) fail 'Unsupported operating system. Check the installation guide.' ;;
  esac

  team=""
  case "$target" in
# @PINS@
    *) fail 'No approved build for this platform. See the installation guide.' ;;
  esac
  [[ $EUID -ne 0 ]] || fail 'Run the installer as your regular user.'
  if command -v sha256sum >/dev/null; then
    checksum=(sha256sum)
  elif command -v shasum >/dev/null; then
    checksum=(shasum -a 256)
  else
    fail 'Install sha256sum or shasum and try again.'
  fi
  [[ ${TMPDIR:-/tmp} == /* ]] || fail 'Choose an absolute temporary directory.'
  dir=$(mktemp -d "${TMPDIR:-/tmp}/relavium.XXXXXXXX") || fail 'Cannot create a temporary folder.'
  [[ "$dir" == /* && -d "$dir" ]] || fail 'Choose an absolute temporary directory.'
  file="$dir/setup"
  trap 'rm -f "$file"; rmdir "$dir"' EXIT
  if [[ -t 2 ]]; then printf 'Relavium (%s) - Downloading installer...\n' "$target" >&2; fi
  # Older curl versions only enforce --max-filesize for known lengths.
  # Constrain writes in the download subshell even for a chunked response.
  status=$(ulimit -f "$(( (size + 511) / 512 ))" &&
    curl -q -fsS --proto '=https' --connect-timeout 10 --max-time 180 --max-filesize "$size" \
      "@DOWNLOADS@/targets/$hash.relavium-installer-1-$target" \
      -o "$file" -w '%{http_code}') ||
    fail 'Download failed. Check your connection or use an offline kit.'
  [[ "$status" == 200 ]] || fail 'Unexpected download response. Get a fresh installer.'
  [[ $(wc -c <"$file") -eq $size ]] || fail 'Incomplete download. Download the installer again.'
  actual=$("${checksum[@]}" <"$file") || fail 'Cannot verify the installer.'
  [[ "${actual%% *}" == "$hash" ]] || fail 'Verification failed. Get a fresh installer from the official site.'
  chmod 700 "$file"
  if [[ -n "$team" ]]; then
    requirement="anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$team\" and notarized"
    if ! /usr/bin/codesign --verify --strict --all-architectures "-R=$requirement" "$file" ||
        ! /usr/sbin/spctl --assess --type execute "$file"; then
      fail 'Cannot verify the notarized Relavium publisher. Stop and get a fresh installer.'
    fi
  fi
  "$file" setup
)

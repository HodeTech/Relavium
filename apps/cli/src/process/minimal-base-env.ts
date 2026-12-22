/** The audited platform-minimal base env: only these ambient keys reach a subprocess (never the full env). */
const POSIX_ENV_KEYS = [
  'PATH',
  'HOME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TMPDIR',
  'TERM',
] as const;
const WINDOWS_ENV_KEYS = [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'SystemDrive',
  'ComSpec',
  'windir',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'NUMBER_OF_PROCESSORS',
  'OS',
] as const;

// Only foreground UI and the fixed OS clipboard / notification programs need
// access to the local display and desktop bus. Never add these to tool commands.
const DISPLAY_KEYS = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS',
] as const;
const EDITOR_KEYS = [
  'COLORTERM',
  'TERM_PROGRAM',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
  'VSCODE_IPC_HOOK_CLI',
] as const;

/** The audited platform-minimal base env: only the allowlisted ambient keys (never the full `process.env`). */
export function minimalBaseEnv(target?: 'desktop' | 'editor'): Record<string, string> {
  const keys = process.platform === 'win32' ? WINDOWS_ENV_KEYS : POSIX_ENV_KEYS;
  const base: Record<string, string> = {};
  const allowed = target ? [...keys, ...DISPLAY_KEYS] : keys;
  for (const key of target === 'editor' ? [...allowed, ...EDITOR_KEYS] : allowed) {
    const value = process.env[key];
    if (value !== undefined) base[key] = value;
  }
  return base;
}

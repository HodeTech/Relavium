import type { CliIo } from './io.js';

const TITLE = 'Relavium';
const SAVE_AND_SET = `\x1b[22;2t\x1b]2;${TITLE}\x1b\\`;
const RESTORE = '\x1b[23;2t';

type TitleIo = Pick<CliIo, 'writeOut' | 'env'>;
type TitleHost = Pick<NodeJS.Process, 'platform' | 'title'> & {
  once(event: 'exit', listener: () => void): void;
};

// A title belongs to the native process, across all of its Ink mounts.
// Embedders never acquire it. Do not register additional job-control listeners.
let owner: { io: TitleIo; active: boolean } | undefined;

function write(io: TitleIo, control: string): boolean {
  try {
    io.writeOut(control);
    return true;
  } catch {
    // A title is advisory. The renderer owns failures of regular output.
    return false;
  }
}

/** Hand the title back while an editor or the job-control shell owns the terminal. */
export function suspendTerminalTitle(): (() => void) | undefined {
  const current = owner;
  if (!current?.active || !write(current.io, RESTORE)) return undefined;
  current.active = false;
  return () => {
    if (owner === current && !current.active) current.active = write(current.io, SAVE_AND_SET);
  };
}

/** Once per admitted native screen, independent of Ink remounts and chat titles. */
export function setTerminalTitle(io: TitleIo, host: TitleHost): void {
  if (owner) return;
  const windows = host.platform === 'win32';
  try {
    // On Windows libuv calls SetConsoleTitleW. Windows restores the console title
    // on exit. Replaying process.title could put the path to node.exe in the tab
    // (libuv can return the executable path or a cached title).
    host.title = TITLE;
    if (windows && host.title === TITLE) return;
  } catch {
    // A pseudo-terminal can support OSC even without native process titles.
  }
  const term = io.env['TERM']?.trim();
  if (!term && !io.env['WT_SESSION'] && io.env['TERM_PROGRAM'] !== 'vscode') return;
  if (/^(?:linux|vt\d+|ansi|dumb|unknown|cons25|sun)(?:-|$)/iu.test(term ?? '')) return;

  // Save only the window title. Never query the terminal or send user-controlled text.
  if (!write(io, SAVE_AND_SET)) return;
  owner = { io, active: true };
  host.once('exit', () => {
    if (owner?.active) write(io, RESTORE);
    owner = undefined;
  });
}

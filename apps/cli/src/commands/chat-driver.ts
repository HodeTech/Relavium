import { driveInk } from '../render/tui/chat-ink.js';
import { driveJson, drivePlain, chatIsInteractive, type ChatDriver } from './chat.js';

/**
 * Select the chat driver by surface (2.Q): `--json` ⇒ the headless NDJSON `SessionEvent` stream (machine
 * output wins over the TTY); else a real TTY outside CI ⇒ the ink REPL; else the plain line loop.
 */
export const selectChatDriver: ChatDriver = (ctx) => {
  if (ctx.global.json) return driveJson(ctx); // machine output wins over the TTY
  return chatIsInteractive(ctx.io, ctx.global) ? driveInk(ctx) : drivePlain(ctx);
};

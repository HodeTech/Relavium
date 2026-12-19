/** One scrollable report for all interactive hosts, from their own
 * placements, cached availability and keys. Only product copy below
 * can introduce shortcut labels, never arbitrary text from a port.
 */
import { keyToken } from '../render/tui/legend.js';
import {
  commandHeadings,
  commandExamples,
  type PaletteSurface,
} from '../commands/repl-commands.js';
import type { PaletteContext } from '../render/tui/palette-entries.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { blankHostGlyphs } from '../render/tui/glyphs.js';
import { inertLegendText } from '../render/tui/legend.js';
import { buildPaletteEntries } from '../render/tui/palette-entries.js';
import type { PopupContent, PopupOrigin } from './frame-model.js';
import { copyControlsFor } from './popup-copy.js';
import type { PopupSpec } from './popup-reducer.js';
import { POPUP_TEXT_COLUMNS, scrubPopupText, wrapHanging } from './popup-text.js';
import type { HelpPort, ReportSurface } from './report-port.js';

/**
 * A key's name as the list draws it: what a person presses, such as `Ctrl+J`, which the full scrub would take for an answer chord and replace.
 * It is the host's own word, but the port hands it in, so it takes the floor that keeps a name from being something else: secrets scrubbed, one
 * line, a forged bracketed key token or separator made inert and the host's glyphs blanked.
 */
function keyLabel(keys: string): string {
  return blankHostGlyphs(inertLegendText(sanitizeUntrustedInline(keys)));
}

/** A row of a two-column list: the label padded to `width`, two spaces, the words, continued indented under themselves. */
function labelled(label: string, width: number, words: string): string[] {
  const lead = `  ${label.padEnd(width)}  `;
  return wrapHanging(`${lead}${words}`, POPUP_TEXT_COLUMNS, lead.length);
}

function paragraph(words: string): string[] {
  return wrapHanging(words, POPUP_TEXT_COLUMNS, 0);
}

function commandLines(surface: PaletteSurface, availability: PaletteContext): string[] {
  const entries = buildPaletteEntries(surface, availability);
  const width = Math.max(0, ...entries.map((entry) => entry.command.name.length + 1));
  const lines = ['Commands'];
  for (const entry of entries) {
    if (entry.group === 'skills') continue;
    if (entry.groupStart) lines.push(commandHeadings[entry.group]);
    const words = entry.enabled ? entry.description : 'Unavailable · ' + entry.reason;
    lines.push(...labelled('/' + entry.command.name, width, words));
    if (entry.enabled)
      for (const example of commandExamples(entry.command))
        lines.push(...wrapHanging('    ' + example, POPUP_TEXT_COLUMNS, 4));
  }
  return lines;
}

export function helpLines(
  surface: PaletteSurface,
  keys: HelpPort['keys'],
  availability: PaletteContext = {
    hasSession: surface !== 'home',
    hasKey: true,
    turnRunning: false,
  },
): readonly string[] {
  const home = surface === 'home';
  const labels = keys.map((key) => keyLabel(key.keys));
  const keyWidth = Math.max(0, ...labels.map((label) => label.length));
  return [
    'Keys',
    home
      ? `${keyToken('Tab')} fills the example. ${keyToken('@')} adds a file. / finds commands.`
      : `${keyToken('Esc')} stops the current turn. /cancel ends the chat.`,
    'In the palette, Home and End jump to the first and last rows.',
    `${keyToken('PgDn')} and ${keyToken('PgUp')} move through Help. ${keyToken('Esc')} goes back.`,
    'Screen reader · restart with --no-alt-screen',
    'Keep native scrollback and hear each new question once.',
    ...keys.flatMap((key, index) =>
      labelled(labels[index] ?? '', keyWidth, scrubPopupText(key.verb)),
    ),
    ...(home ? ['Forced exit loses unsent work.'] : []),
    '',
    ...commandLines(surface, availability),
    '',
    'Elsewhere',
    ...paragraph(
      'In Resume use ' +
        keyToken('Ctrl+X') +
        ' for Actions or ' +
        keyToken('Ctrl+R') +
        ' to rename the selected chat.',
    ),
    ...(!home
      ? paragraph(
          'Use /rename or ' +
            keyToken('Ctrl+X') +
            ' then ' +
            keyToken('r') +
            ' to edit the chat name without sending a message.',
        )
      : []),
    ...(home
      ? [
          'Resume · Down crosses six-row pages. Up returns.',
          `${keyToken('Tab')} includes all folders. ${keyToken('PgDn')} reaches older chats.`,
          'Stop at the last result, even on a shorter final page.',
          'Use ! commands inside a chat. Plain input stays literal.',
          'Use /skills here to browse. Use a skill by name in chat.',
        ]
      : [
          ...paragraph(
            `Open /workflows on Home for ${keyToken('h')} Runs and history. Home also has /agents, /providers and /import.`,
          ),
          ...paragraph('This install and Maintenance are in Home Settings only.'),
          ...paragraph(
            'Use /settings maintenance on Home for Chat history, Workflow runs and Agent & inline runs. Choose Resume on Home in this folder to return to a saved chat.',
          ),
          ...(surface === 'standalone-chat'
            ? ['Start Relavium without arguments for Home.']
            : ['/exit goes back to Home.']),
          ...paragraph(
            'In a chat with local commands, ! runs a command. Its output goes to the model with your next message.',
          ),
          '',
          'Inspecting a tool request',
          ...labelled('v', 8, 'Open the full view from the card.'),
          ...labelled('Esc', 8, 'Close search first, then return to the pending card.'),
          ...labelled('b', 8, 'Return to the card outside search.'),
          ...labelled('Ctrl+N', 8, 'Deny the request. The model may continue.'),
          ...labelled('Ctrl+C', 8, 'Deny the request and stop this turn.'),
          '',
          'Start with relavium --no-alt-screen for static progress markers.',
          '',
          'Copying',
          ...wrapHanging(
            'tmux and remote terminals may block clipboard requests. Paste to check, or use /scrollback or /edit.',
            POPUP_TEXT_COLUMNS,
            0,
          ),
        ]),
  ];
}

/** The content of the one step. */
export function helpContent(
  surface: ReportSurface,
  keys: HelpPort['keys'],
  hasPermissions?: boolean,
): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: helpLines(surface, keys, {
      hasSession: true,
      hasKey: true,
      turnRunning: false,
      hasPermissions,
    }),
  };
}

/** The popup's spec: one read-only step whose only control is `[c] copy`, kept on the legend row ahead of the scroll hint. */
export function helpSpec(origin: PopupOrigin, content: PopupContent): PopupSpec {
  return {
    id: 'help',
    title: '/help',
    origin,
    steps: [{ name: 'Help', content, controls: copyControlsFor(content), legendKeep: ['c'] }],
  };
}

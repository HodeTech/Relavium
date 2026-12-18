/** Home supplies landing keys and cached availability to the shared Help report. */
import type { PaletteContext } from '../render/tui/palette-entries.js';
import { helpLines } from './help-popup.js';
import { HOME_EXIT_VERB, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { HomeHelpPort } from './home-port.js';
import { copyControlsFor } from './popup-copy.js';
import type { PopupSpec } from './popup-reducer.js';

export function homeHelpLines(
  keys: HomeHelpPort['keys'],
  availability?: PaletteContext,
): readonly string[] {
  return helpLines('home', keys, availability);
}

export function homeHelpContent(
  keys: HomeHelpPort['keys'],
  availability?: PaletteContext,
): PopupContent {
  return { kind: 'report', page: true, lines: homeHelpLines(keys, availability) };
}

/** The popup's spec: one read-only step whose only control is `[c] copy`, with its way back naming the Home. */
export function homeHelpSpec(origin: PopupOrigin, content: PopupContent): PopupSpec {
  return {
    id: 'help',
    title: '/help',
    origin,
    steps: [
      {
        name: 'Help',
        content,
        controls: copyControlsFor(content),
        legendKeep: ['c'],
        exitVerb: HOME_EXIT_VERB,
      },
    ],
  };
}

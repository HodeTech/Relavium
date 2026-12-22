import { exactReviewPath } from '../popups/settings-path.js';
import { flowLine } from '../render/tui/flow-text.js';
import { popupText } from '../popups/frame-model.js';
import { inertLegendText } from '../render/tui/legend.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import type { TitleRecipient } from '../providers/route-spending.js';

/** The consent view must show the exact bytes to be disclosed. A masked,
 * normalized or cut recipient or excerpt cannot authorize an extra request. */
export function reviewableTitleLine(text: string) {
  return (
    !!text &&
    text.trim() === text &&
    !looksLikeProviderKey(text) &&
    sanitizeUntrustedInline(text) === text &&
    flowLine(text) === text &&
    inertLegendText(popupText(text)) === text
  );
}

export function titleDestination(target: TitleRecipient) {
  const { provider, model, route } = target.deployment;
  if (![provider, model, route, target.address].every(reviewableTitleLine)) return undefined;
  // No unencoded spaces at a soft wrap, including long model IDs.
  const [service, name, path, address] = [provider, model, route, target.address].map(
    exactReviewPath,
  );
  if (!service || !name || !path || !address) return undefined;
  return [
    'Provider  ' + service + '   Route  ' + path,
    'Model  ' + name,
    'Account  Local, no key',
    'Address  ' + address,
    'One extra request. Reviewed price $0. Uses tokens.',
  ];
}

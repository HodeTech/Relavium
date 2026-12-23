import { wrapLogicalLine as wrapReviewLine } from '../render/tui/viewport.js';
import type { ProviderRouteReview } from './route-preview.js';

export function routeReviewPages(
  provider: string,
  review: ProviderRouteReview,
  columns: number,
  rows: number,
  mode: 'technical' | 'guided' = 'technical',
): readonly string[] | undefined {
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 40 || rows < 14)
    return undefined;
  const width = columns - 1;
  // Reserve room for the bordered selector, its options and navigation hint.
  const available = rows - 9;
  const guided = mode === 'guided';
  const header = guided
    ? []
    : wrapReviewLine(`Route review for ${provider} / ${review.route}`, width);
  const protocol = guided
    ? []
    : wrapReviewLine(`Protocol ${review.protocol} · Authentication ${review.authMode}`, width);
  const target = guided
    ? ['API address', ...wrapReviewLine(review.target, width)]
    : wrapReviewLine(`Target ${review.target}`, width);
  const notice = guided
    ? []
    : wrapReviewLine('Approval records your choice. Connection activation is pending.', width);
  const discovery: string[] = [];
  if (review.discoveryPath !== undefined) {
    const line = guided
      ? `Account models are checked at ${review.discoveryPath} under this API.`
      : `Account discovery GET ${review.discoveryPath} under the API base`;
    discovery.push(...wrapReviewLine(line, width));
  }
  const local = (review.localExecutionModels ?? []).flatMap((id) => {
    const exact = JSON.stringify(id).replace(/[^\x20-\x7e]/gu, (character) =>
      character
        .split('')
        .map((unit) => String.raw`\u${(unit.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`)
        .join(''),
    );
    return wrapReviewLine(`On-device model without upstream charges ${exact}`, width);
  });
  const facts = (review.metadata ?? []).flatMap((line) => wrapReviewLine(line, width));
  const single = [...header, ...target, ...protocol, ...discovery, ...local, ...facts, ...notice];
  if (single.length <= available) return [single.join('\n') + '\n'];

  const origin = wrapReviewLine(`Origin ${review.origin}`, width);
  const path = [
    ...wrapReviewLine(`API path ${review.apiPath || '/'}`, width),
    ...discovery,
    ...local,
    ...facts,
  ];
  const perPage = available - header.length - origin.length - protocol.length - 1;
  if (perPage < 1) return undefined;
  const pageCount = Math.ceil(path.length / perPage);
  return Array.from(
    { length: pageCount },
    (_, index) =>
      [
        ...header,
        ...origin,
        ...protocol,
        `API path review · page ${index + 1} of ${pageCount}`,
        ...path.slice(index * perPage, (index + 1) * perPage),
      ].join('\n') + '\n',
  );
}

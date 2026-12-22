import { withRowKeys } from './row-keys.js';
import { ROLE_COLOUR } from './display-colours.js';
import type { ReactElement } from 'react';
import { emphasisDescription, type EmphasisSet } from './emphasis.js';
import { EmphText } from './emphasis-view.js';
import { rowSegments } from './legend-row.js';
import type { LegendRender } from './legend.js';
import type { SheetRole } from './sheet-frame.js';
import { Text } from './text.js';

const KEY_COLOURS = {
  ok: ROLE_COLOUR.success,
  danger: ROLE_COLOUR.failure,
  warn: ROLE_COLOUR.attention,
  strong: undefined,
  body: undefined,
  accent: ROLE_COLOUR.accent,
  code: ROLE_COLOUR.code,
  dim: undefined,
} as const satisfies Record<SheetRole, string | undefined>;

function keyColour(role: SheetRole, color: boolean): { color?: string } {
  const foreground = color ? KEY_COLOURS[role] : undefined;
  return foreground === undefined ? {} : { color: foreground };
}
function keyEmphasis(role: SheetRole): EmphasisSet | undefined {
  return role === 'dim' || role === 'body' ? undefined : 'bold';
}

export function keyTone(role: SheetRole, color: boolean): Record<string, unknown> {
  return { ...keyColour(role, color), ...emphasisDescription(keyEmphasis(role)) };
}

/** Only host-authored legend items supply key spans. Do not infer a key from displayed text. */
export function DecisionLegend({
  row,
  color,
  question = false,
}: Readonly<{ row: LegendRender; color: boolean; question?: boolean }>): ReactElement {
  if (question)
    return (
      <EmphText wrap="truncate-end" emphasis="bold">
        {row.text}
      </EmphText>
    );
  return (
    <Text wrap="truncate-end">
      {withRowKeys(rowSegments(row), (segment) => segment.text).map(({ row: segment, key }) => (
        <EmphText
          key={key}
          {...keyColour(segment.role, color)}
          emphasis={keyEmphasis(segment.role)}
        >
          {segment.text}
        </EmphText>
      ))}
    </Text>
  );
}

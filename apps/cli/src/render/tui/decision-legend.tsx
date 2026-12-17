import type { ReactElement } from 'react';
import { emphasisDescription, type EmphasisSet } from './emphasis.js';
import { EmphText } from './emphasis-view.js';
import { rowSegments } from './legend-row.js';
import type { LegendRender } from './legend.js';
import type { SheetRole } from './sheet-frame.js';
import { Text } from './text.js';

// "dim" in the legacy span grammar includes the verb and the wait
// explanation. Both need the terminal's full foreground on a decision.
const KEY_COLOURS = {
  ok: 'green',
  danger: 'red',
  warn: 'yellow',
  strong: 'cyan',
  dim: undefined,
} as const satisfies Record<SheetRole, string | undefined>;

function keyColour(role: SheetRole, color: boolean): { color?: string } {
  const foreground = color ? KEY_COLOURS[role] : undefined;
  return foreground === undefined ? {} : { color: foreground };
}
function keyEmphasis(role: SheetRole): EmphasisSet | undefined {
  return role === 'dim' ? undefined : 'bold';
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
      {rowSegments(row).map((segment, index) => (
        <EmphText
          key={index}
          {...keyColour(segment.role, color)}
          emphasis={keyEmphasis(segment.role)}
        >
          {segment.text}
        </EmphText>
      ))}
    </Text>
  );
}

import { estimateTextTokens } from '@relavium/llm';
import { sanitizeModelBoundText } from '@relavium/shared';
import type { SessionActiveContextItem } from '@relavium/db';

import { clipInstructionText } from '../instructions/budget.js';
import type { InstructionSource, InstructionSubject } from '../instructions/discover.js';

import type { BuiltinSkillEntry } from './inventory.js';
import type { CheckedRuleEntry, CheckedSkillEntry } from './files.js';

export type ActiveKind = SessionActiveContextItem['kind'];

export interface ActiveSource extends InstructionSubject {
  readonly kind: ActiveKind;
  readonly label: string;
  readonly relPath: string;
  readonly rootKey: string;
  readonly sha256: string;
  readonly realDigest: string;
}

export interface ActiveBody extends ActiveSource {
  readonly text: string;
  readonly tokens: number;
  readonly cut: boolean;
  readonly totalTokens: number;
  readonly incomplete?: true;
  readonly included: readonly {
    readonly label: string;
    readonly from: string;
    readonly text: string;
    readonly tokens: number;
    readonly cut: boolean;
    readonly subject: InstructionSubject;
    readonly sha256: string;
    readonly realDigest: string;
  }[];
}

export function activeKey(item: Pick<ActiveSource, 'relPath' | 'kind'>): string {
  return item.kind + '\0' + item.relPath;
}

export function activeSource(
  entry: CheckedSkillEntry | BuiltinSkillEntry | CheckedRuleEntry | InstructionSource,
): ActiveSource {
  return {
    kind: 'manifest' in entry ? 'skill' : 'file' in entry ? 'rule' : 'nested_instruction',
    label: 'name' in entry ? entry.name : 'modelLabel' in entry ? entry.modelLabel : entry.path,
    path: entry.path,
    layer:
      'builtin' in entry
        ? 'global'
        : 'layer' in entry
          ? entry.layer
          : 'scope' in entry
            ? entry.scope === 'global'
              ? 'global'
              : 'skill'
            : 'rule',
    ledgerPath: entry.ledgerPath,
    relPath: entry.ledgerPath,
    rootKey: entry.rootKey,
    sha256: entry.sha256,
    realDigest: entry.realDigest,
  };
}

export function activeBody(
  source: ActiveSource,
  body: string,
  maxFileTokens: number,
  projection?: {
    readonly model: InstructionSource['model'];
    readonly incomplete?: true;
    readonly children: readonly InstructionSource[];
  },
): ActiveBody {
  const modelText = projection?.model.text ?? sanitizeModelBoundText(body).text;
  const clipped = clipInstructionText(modelText, estimateTextTokens(modelText), maxFileTokens);
  const included = (projection?.children ?? []).map((child) => {
    const part = clipInstructionText(child.model.text, child.tokens, maxFileTokens);
    return {
      label: child.modelLabel,
      from: child.includedFrom ?? '',
      text: part.text,
      tokens: part.textTokens,
      cut: part.cut,
      subject: {
        path: child.path,
        layer: child.layer,
        rootKey: child.rootKey,
        ledgerPath: child.ledgerPath,
        ...(child.includedFrom === undefined ? {} : { includedFrom: child.includedFrom }),
      },
      sha256: child.sha256,
      realDigest: child.realDigest,
    };
  });
  return {
    ...source,
    ...(projection?.incomplete || (!projection && body.includes('@include '))
      ? { incomplete: true as const }
      : {}),
    text: clipped.text,
    tokens: clipped.textTokens,
    cut: clipped.cut,
    totalTokens: clipped.textTokens + included.reduce((total, item) => total + item.tokens, 0),
    included,
  };
}

export function sameActiveVersion(
  a: Pick<ActiveSource, 'rootKey' | 'sha256' | 'realDigest'>,
  b: Pick<ActiveSource, 'rootKey' | 'sha256' | 'realDigest'>,
): boolean {
  return a.rootKey === b.rootKey && a.realDigest === b.realDigest && a.sha256 === b.sha256;
}

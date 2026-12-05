import { dirname, relative, sep } from 'node:path';

import { instructionDisplayPath } from '../render/tui/instruction-consent-card.js';
import {
  skillImportPathKey,
  type SkillImportCandidate,
  type SkillImportReview,
} from '../skills/import-candidates.js';
import type { SkillsInventory } from '../skills/inventory.js';
import { wrapHanging } from './popup-text.js';

export interface SkillImportRefusal {
  readonly candidate: SkillImportCandidate;
  readonly reason: string;
  readonly conflict: boolean;
}

function reviewLine(text: string, indent = 0): readonly string[] {
  return wrapHanging(' '.repeat(indent) + text, undefined, indent + 2);
}

function relativePath(root: string, path: string): string {
  return instructionDisplayPath(relative(root, path).split(sep).join('/'));
}

function groupBy<Entry>(
  entries: readonly Entry[],
  keyOf: (entry: Entry) => string,
): Map<string, Entry[]> {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [entry]);
    else group.push(entry);
  }
  return groups;
}

function importPrecedence(
  review: SkillImportReview,
  inventory: SkillsInventory | undefined,
): readonly string[] {
  const { candidate } = review;
  const current = inventory?.skills.find(
    (entry) => entry.name === candidate.name && entry.status !== 'shadowed',
  );
  if (current === undefined) return [];
  const destination = relative(review.work.root, candidate.destination).split(sep);
  const replacesLookup =
    current.scope === 'global' || current.path.split('/').length < destination.length + 1;
  const source = instructionDisplayPath(current.path);
  return reviewLine(
    replacesLookup
      ? `This copy will take precedence over ${source}.`
      : `The closer source ${source} keeps precedence in this folder.`,
    4,
  );
}

function copyLines(
  review: SkillImportReview,
  inventory: SkillsInventory | undefined,
): readonly string[] {
  const { candidate, entries, existingDestination } = review;
  const manifest = entries[0];
  if (
    entries.length === 1 &&
    manifest?.kind === 'file' &&
    manifest.parts.length === 1 &&
    manifest.parts[0] === 'SKILL.md' &&
    !manifest.executable
  ) {
    return [
      ...reviewLine(
        existingDestination === undefined
          ? `${candidate.name} · SKILL.md`
          : `${candidate.name} · Add SKILL.md to existing folder`,
        2,
      ),
      ...importPrecedence(review, inventory),
      ...keepLines(review),
    ];
  }
  const kept = new Set(existingDestination?.kept.map(({ parts }) => skillImportPathKey(parts)));
  return [
    ...reviewLine(
      candidate.name + (existingDestination === undefined ? '' : ' · Complete existing folder'),
      2,
    ),
    ...entries
      .filter(({ parts }) => !kept.has(skillImportPathKey(parts)))
      .flatMap((entry) => {
        const path = instructionDisplayPath(entry.parts.join('/'));
        if (entry.kind === 'directory') return reviewLine(`Folder · ${path}/`, 4);
        const kind = entry.executable || entry.parts[0] === 'scripts' ? 'Script' : 'File';
        return reviewLine(`${kind} · ${path}`, 4);
      }),
    ...keepLines(review),
    ...importPrecedence(review, inventory),
  ];
}

function keepLines(review: SkillImportReview): readonly string[] {
  return (
    review.existingDestination?.kept.flatMap(({ parts, kind, stat }) => {
      const path = instructionDisplayPath(parts.join('/'));
      if (kind === 'directory') return reviewLine(`Keep folder · ${path}/`, 4);
      const label =
        (stat.mode & 0o111n) !== 0n || parts[0] === 'scripts' ? 'Keep script' : 'Keep file';
      return reviewLine(`${label} · ${path}`, 4);
    }) ?? []
  );
}

function skippedLines(refused: readonly SkillImportRefusal[]): readonly string[] {
  if (refused.length === 0) return [];
  const projects = groupBy(refused, ({ candidate }) => candidate.projectDir);
  return [
    '',
    'Skipped',
    ...Array.from(projects).flatMap(([project, entries]) => [
      ...reviewLine(instructionDisplayPath(project)),
      ...entries.flatMap(({ candidate, reason, conflict }) => [
        ...reviewLine(relativePath(project, candidate.source), 2),
        ...reviewLine(reason, 4),
        ...(conflict
          ? reviewLine(`Existing · ${relativePath(project, candidate.destination)}`, 4)
          : []),
      ]),
    ]),
  ];
}

export function skillImportReviewLines(
  ready: readonly SkillImportReview[],
  refused: readonly SkillImportRefusal[],
  inventory: SkillsInventory | undefined,
): readonly string[] {
  const projects = groupBy(ready, ({ candidate }) => candidate.projectDir);
  return [
    `${ready.length} ready to copy · ${refused.length} skipped`,
    ...(ready.length > 0
      ? reviewLine('Copies go to .agents/skills. Originals stay in place.')
      : []),
    ...skippedLines(refused),
    ...(ready.length === 0 ? [] : ['', 'Copy plan']),
    ...Array.from(projects).flatMap(([project, reviews]) => [
      ...reviewLine(`Project · ${instructionDisplayPath(project)}`),
      ...Array.from(groupBy(reviews, ({ candidate }) => candidate.sourceKind).values()).flatMap(
        (group) => {
          const candidate = group[0]?.candidate;
          if (candidate === undefined) return [];
          const source = relativePath(project, dirname(candidate.source));
          const destination = relativePath(project, dirname(candidate.destination));
          return [
            ...reviewLine(`From ${source}/ → To ${destination}/`),
            ...group.flatMap((review) => copyLines(review, inventory)),
          ];
        },
      ),
      '',
    ]),
  ];
}

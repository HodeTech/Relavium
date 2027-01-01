/** Read the existing approved inventory and active bodies. A recommendation
 * never activates a skill or approves a companion. */
import { LOCAL_INSTRUCTION_FILE } from '../instructions/path-names.js';
import type { InstructionLoader, InstructionSnapshot } from '../instructions/loader.js';
import { activeBody, activeSource, sameActiveVersion, type ActiveBody } from '../skills/active.js';
import type { ChatSkills } from '../skills/session.js';
import type { ReviewGuidance } from './review-guidance.js';

function projectBodies(snapshot: InstructionSnapshot): ActiveBody[] {
  const { budget, off, chainCut } = snapshot;
  if (off || chainCut || !budget) return [];
  const files = budget.parts.filter(
    ({ source }) => source.layer !== 'global' && source.layer !== 'local',
  );
  return files.flatMap(({ source, cut, text }) => {
    if (cut || source.includedFrom !== undefined || text.includes('[relavium: include not loaded:'))
      return [];
    const descendants = new Set([source.path]);
    const belongs = (item: typeof source) =>
      item.includedFrom !== undefined &&
      descendants.has(item.includedFrom) &&
      item.rootKey === source.rootKey;
    for (const part of files) if (belongs(part.source)) descendants.add(part.source.path);
    const included = files.filter((part) => belongs(part.source));
    if (
      budget.omitted.some(belongs) ||
      budget.parentSkipped.some(belongs) ||
      included.some((part) => part.cut || part.text.includes('[relavium: include not loaded:')) ||
      included.length !== descendants.size - 1
    )
      return [];
    const children = included.map((part) => part.source);
    return [
      activeBody(activeSource(source), text, Number.MAX_SAFE_INTEGER, {
        model: source.model,
        children,
      }),
    ];
  });
}

/** A reload replaces the snapshot. An old body cannot regain eligibility
 * through a path or label match. The caller still checks audience and scope. */
export function reviewSources(
  loader: Pick<InstructionLoader, 'current'>,
  skills: Pick<ChatSkills, 'projection'>,
) {
  let previous: InstructionSnapshot | undefined;
  let project: readonly ActiveBody[] = [];
  return {
    projection() {
      const snapshot = loader.current();
      if (snapshot !== previous) {
        previous = snapshot;
        project = snapshot ? projectBodies(snapshot) : [];
      }
      return snapshot && !snapshot.off ? [...project, ...skills.projection()] : [];
    },
  };
}

export interface ReviewedMethod {
  readonly body: ActiveBody;
  readonly audience: ReviewGuidance['audience'];
  readonly requiredTools: readonly string[];
  readonly readOnly: boolean;
  readonly description: string;
}

function local(path: string) {
  return (
    path.split('/').at(-1)?.normalize('NFKC').toLowerCase() === LOCAL_INSTRUCTION_FILE.toLowerCase()
  );
}

export function completeReviewBody(body: ActiveBody) {
  return (
    !body.cut &&
    !body.incomplete &&
    (body.kind === 'skill' ||
      (body.layer !== 'global' && body.layer !== 'local' && !local(body.path))) &&
    body.included.every((item) => !item.cut && !local(item.subject.path))
  );
}

export function catalogMethod(
  skills: Pick<ChatSkills, 'inventory'>,
  review: Omit<ReviewedMethod, 'description'>,
): ReviewedMethod | undefined {
  const inventory = skills.inventory;
  if (!inventory || inventory.skillsLimited || !review.readOnly || !completeReviewBody(review.body))
    return;
  for (const entry of [...inventory.builtins, ...inventory.skills]) {
    if (
      entry.status !== 'available' ||
      entry.ledgerPath !== review.body.relPath ||
      !sameActiveVersion(review.body, entry)
    )
      continue;
    return { ...review, description: entry.header.description };
  }
  return undefined;
}

export function reviewedMethod(host: ReviewGuidance, body: ActiveBody) {
  const method = host.method(body);
  if (
    !method ||
    method.body !== body ||
    !method.readOnly ||
    method.audience !== host.audience ||
    !completeReviewBody(body)
  )
    return;
  const names = new Set(host.tools.map((tool) => tool.name));
  if (!method.requiredTools.every((name) => names.has(name))) return;
  return method;
}

export function recommendReviewMethod(host: ReviewGuidance, checks: readonly string[]) {
  try {
    return matchReviewMethod(host, checks);
  } catch {
    return { state: 'unavailable' } as const;
  }
}
function matchReviewMethod(host: ReviewGuidance, checks: readonly string[]) {
  if (
    !host.enabled() ||
    !host.memory() ||
    !host.instructions() ||
    !host.skills() ||
    !host.current() ||
    !checks.length ||
    checks.length > 16 ||
    checks.some((word) => !/^\p{L}{2,40}$/u.test(word))
  )
    return { state: 'unavailable' } as const;
  const active = host.active.projection();
  if (active.length > 32) return { state: 'unavailable' } as const;
  let selected: ReviewedMethod | undefined;
  for (const body of active) {
    if (body.kind !== 'skill' || !host.authorized(body, host.reader)) continue;
    const method = reviewedMethod(host, body);
    if (!method) continue;
    const words = new Set(
      method.description
        .normalize('NFKC')
        .toLowerCase()
        .split(/[^\p{L}]+/u),
    );
    if (!checks.every((word) => words.has(word.normalize('NFKC').toLowerCase()))) continue;
    if (selected) return { state: 'conflict' } as const;
    selected = method;
  }
  if (!selected) return { state: 'no-match' } as const;
  return {
    state: 'suggested',
    selection: {
      body: selected.body,
      targets: host.targets,
      requiredTools: selected.requiredTools,
      mandatory: false,
    },
  } as const;
}

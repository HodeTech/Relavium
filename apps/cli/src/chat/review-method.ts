/** Read the existing approved inventory and active bodies. A recommendation
 * never activates a skill or approves a companion. */
import type { InstructionLoader, InstructionSnapshot } from '../instructions/loader.js';
import { activeBody, activeSource, sameActiveVersion, type ActiveBody } from '../skills/active.js';
import type { ChatSkills } from '../skills/session.js';
import type { ReviewGuidance } from './review-guidance.js';

function projectBodies(snapshot: InstructionSnapshot): ActiveBody[] {
  const { budget, off, chainCut, includeIssues } = snapshot;
  if (off || chainCut || includeIssues || !budget) return [];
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

interface Candidate {
  readonly body: ActiveBody;
  readonly audience: ReviewGuidance['audience'];
  readonly requiredTools: readonly string[];
  /** Supplied by the host after checking the procedure and its companions. */
  readonly readOnly: boolean;
}

export function recommendReviewMethod(
  host: ReviewGuidance,
  skills: Pick<ChatSkills, 'inventory'>,
  checks: readonly string[],
  reviewed: readonly Candidate[],
) {
  const inventory = skills.inventory;
  if (
    !inventory ||
    inventory.skillsLimited ||
    !host.enabled() ||
    !host.memory() ||
    !host.instructions() ||
    !host.skills() ||
    !host.current() ||
    !checks.length ||
    checks.length > 16 ||
    checks.some((word) => !/^\p{L}{2,40}$/u.test(word)) ||
    reviewed.length > 32
  )
    return { state: 'unavailable' } as const;
  const offered = new Set(host.tools.map((tool) => tool.name));
  const active = host.active.projection();
  const candidates = reviewed.filter(({ body, audience, requiredTools, readOnly }) => {
    if (
      !readOnly ||
      body.kind !== 'skill' ||
      audience !== host.audience ||
      body.cut ||
      body.included.some((part) => part.cut) ||
      !active.includes(body) ||
      !host.authorized(body, host.reader) ||
      !requiredTools.every((name) => offered.has(name))
    )
      return false;
    return [...inventory.builtins, ...inventory.skills].some((entry) => {
      if (
        entry.status !== 'available' ||
        entry.ledgerPath !== body.relPath ||
        !sameActiveVersion(body, entry)
      )
        return false;
      const words = new Set(
        entry.header.description
          .normalize('NFKC')
          .toLowerCase()
          .split(/[^\p{L}]+/u),
      );
      return checks.every((word) => words.has(word.normalize('NFKC').toLowerCase()));
    });
  });
  if (!candidates.length) return { state: 'no-match' } as const;
  const [selected] = candidates;
  if (!selected || candidates.length !== 1) return { state: 'conflict' } as const;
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

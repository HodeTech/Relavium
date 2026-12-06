import { isBuiltInSlashName } from '../commands/repl-commands.js';
import { resolveWorkRoot } from '../config/work-root.js';
import type { InstructionConsentDelegate } from '../instructions/loader.js';
import type {
  BuiltinSkillEntry,
  SkillInventoryEntry,
  RuleInventoryEntry,
  SkillsInventory,
} from '../skills/inventory.js';
import type {
  SkillImportCandidate,
  SkillImportOutcome,
  SkillImportReview,
} from '../skills/import-candidates.js';
import type { PopupOrigin } from './frame-model.js';
import type { PopupHost } from './popup-host.js';
import type { PopupPortBase } from './popup-work.js';

export type SkillPopupRow = SkillInventoryEntry | RuleInventoryEntry | BuiltinSkillEntry;

export interface SkillInvocation {
  readonly name: string;
  readonly input: string;
  readonly display?: string;
}

export function parseSkillInvocation(input: string): SkillInvocation | undefined {
  const name = /^([a-z0-9-]{1,64})(?=\s|$)/u.exec(input)?.[1];
  return name === undefined ? undefined : { name, input };
}

export function visibleSkill(entry: SkillInventoryEntry | BuiltinSkillEntry): boolean {
  return entry.status === 'available' || entry.status === 'not_approved';
}

export function skillInvocationFromLine(
  line: string,
  skills: SkillsInventory | undefined,
): SkillInvocation | undefined {
  const slash = line.trim();
  if (!slash.startsWith('/')) return;
  const explicit = /^\/skills\s+([\s\S]+)$/u.exec(slash)?.[1];
  const parsed = parseSkillInvocation(explicit ?? slash.slice(1));
  if (parsed === undefined) return;
  if (explicit !== undefined) return parsed;
  if (isBuiltInSlashName(parsed.name)) return;
  if (
    skills?.skills.some((entry) => entry.name === parsed.name && visibleSkill(entry)) !== true &&
    skills?.builtins.some((entry) => entry.name === parsed.name && visibleSkill(entry)) !== true
  )
    return;
  return { ...parsed, display: slash };
}

export interface SkillsPort {
  readonly read: () => SkillsInventory | undefined | Promise<SkillsInventory | undefined>;
  readonly peek?: () => SkillsInventory | undefined;
  readonly imports?: SkillImportPort;
  readonly isActive?: (entry: SkillPopupRow) => boolean;
  readonly isSuppressed?: (entry: SkillPopupRow) => boolean;
  readonly use?: (entry: SkillPopupRow) => { readonly used: boolean; readonly text: string };
  readonly stop?: (entry: SkillPopupRow) => string;
  readonly needsApproval?: (name: string) => boolean;
  readonly approve?: (
    path: string,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
  ) => Promise<{ readonly saved: boolean; readonly text: string }>;
}

export interface SkillImportPort {
  readonly read: () => Promise<readonly SkillImportCandidate[]>;
  readonly review: (
    candidate: SkillImportCandidate,
    signal: AbortSignal,
  ) => Promise<SkillImportReview>;
  readonly publish: (
    reviews: readonly SkillImportReview[],
    signal: AbortSignal,
  ) => Promise<readonly SkillImportOutcome[]>;
  readonly refresh?: (beforeConsent: () => void) => Promise<void>;
}

export function createSkillImportPort(
  cwd: string,
  home: string,
  refresh?: SkillImportPort['refresh'],
): SkillImportPort {
  return {
    read: async () =>
      (await import('../skills/import-candidates.js')).scanSkillImports(
        resolveWorkRoot(cwd, home),
        home,
      ),
    review: async (candidate, signal) =>
      (await import('../skills/import-publication.js')).reviewSkillImport(
        resolveWorkRoot(cwd, home),
        home,
        candidate,
        signal,
      ),
    publish: async (reviews, signal) =>
      (await import('../skills/import-publication.js')).publishReviewedSkillImports(
        reviews,
        signal,
      ),
    ...(refresh === undefined ? {} : { refresh }),
  };
}

export interface SkillsOpenRequest extends PopupPortBase {
  readonly host: PopupHost;
  readonly skills: SkillsPort;
  readonly origin: PopupOrigin;
  readonly turnInFlight: () => boolean;
  readonly invocation?: SkillInvocation;
  readonly submitApproved?: (line: string) => void | Promise<void>;
}

export async function openSkills(request: SkillsOpenRequest): Promise<void> {
  const { openSkillsPopup } = await import('./skills-session.js');
  openSkillsPopup(request);
}

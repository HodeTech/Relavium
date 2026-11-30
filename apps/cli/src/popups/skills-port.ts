import type { InstructionConsentDelegate } from '../instructions/loader.js';
import type {
  SkillInventoryEntry,
  RuleInventoryEntry,
  SkillsInventory,
} from '../skills/inventory.js';
import type { PopupOrigin } from './frame-model.js';
import type { PopupHost } from './popup-host.js';
import type { PopupPortBase } from './popup-work.js';

export type SkillPopupRow = SkillInventoryEntry | RuleInventoryEntry;

export interface SkillInvocation {
  readonly name: string;
  readonly input: string;
}

export function parseSkillInvocation(input: string): SkillInvocation | undefined {
  const name = /^([a-z0-9-]{1,64})(?=\s|$)/u.exec(input)?.[1];
  return name === undefined ? undefined : { name, input };
}

export interface SkillsPort {
  readonly read: () => SkillsInventory | undefined | Promise<SkillsInventory | undefined>;
  readonly isActive?: (entry: SkillPopupRow) => boolean;
  readonly isSuppressed?: (entry: SkillPopupRow) => boolean;
  readonly use?: (entry: SkillPopupRow) => { readonly used: boolean; readonly text: string };
  readonly stop?: (entry: SkillPopupRow) => string;
  readonly needsApproval?: (name: string) => boolean;
  readonly invoke?: (input: string) => void | Promise<void>;
  readonly approve?: (
    path: string,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
  ) => Promise<{ readonly saved: boolean; readonly text: string }>;
}

export interface SkillsOpenRequest extends PopupPortBase {
  readonly host: PopupHost;
  readonly skills: SkillsPort;
  readonly origin: PopupOrigin;
  readonly turnInFlight: () => boolean;
  readonly invocation?: SkillInvocation;
}

export async function openSkills(request: SkillsOpenRequest): Promise<void> {
  const { openSkillsPopup } = await import('./skills-session.js');
  openSkillsPopup(request);
}

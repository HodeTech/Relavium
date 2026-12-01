import type { ChatUndo } from '../undo/session.js';
import type { UndoResult } from '../undo/revert.js';

export interface UndoPort {
  readonly session: ChatUndo;
  readonly canSendNotice?: true;
  readonly markMutation: () => void;
  readonly beginPublication?: () => (changed: boolean) => void;
  readonly applied: (result: UndoResult) => void;
  readonly needsInspection: () => void;
}

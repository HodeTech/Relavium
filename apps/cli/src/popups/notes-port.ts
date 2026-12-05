import type { NotesExportAttention } from '../notes/notices.js';
import type { ChatNotes } from '../notes/port.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import type { NativeChordPort, NativePromptFlow } from '../render/tui/native-prompt-channel.js';

import type { PopupOrigin } from './frame-model.js';
import type { PopupHost } from './popup-host.js';
import type { PopupPortBase } from './popup-work.js';

export interface NotesPort {
  readonly notes: ChatNotes;
  readonly cwd: string;
  readonly home: string;
  readonly extraInstructions: () => readonly string[];
  readonly nativeProcesses?: NativeProcessController | undefined;
  readonly onInterruptedExport?: ((message: NotesExportAttention) => void) | undefined;
  readonly modelContextEnabled?: boolean | undefined;
  readonly flow?: (NativePromptFlow & NativeChordPort) | undefined;
  readonly changed?: (() => void) | undefined;
}

export interface NotesOpenRequest extends PopupPortBase {
  readonly host: PopupHost;
  readonly notes: NotesPort;
  readonly origin: PopupOrigin;
  readonly turnInFlight: () => boolean;
  readonly tab?: 'Inbox' | 'Project' | 'Global';
}

export async function openNotes(request: NotesOpenRequest): Promise<void> {
  const { openNotesPopup } = await import('./notes-session.js');
  openNotesPopup(request);
}

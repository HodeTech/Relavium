import { TEXT_PERSPECTIVE_MAX_INPUT_BYTES, type TextPerspectiveTurnOptions } from '@relavium/core';
import type { Agent, ChatMode } from '@relavium/shared';
import type { ProviderResolver } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import type { SubmittedNoteSource } from '../notes/quote-sources.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { isBuiltInChatAgent } from './default-agent.js';

/** This port is constructed only by the interactive host, from editor facts.
 * Neither a model tool argument nor a context entry can select worker data. */
export function textPerspectiveTurnOptions(input: {
  readonly interactive: boolean;
  readonly mode: ChatMode;
  readonly agent: Agent;
  readonly line: string;
  readonly display: string | undefined;
  readonly source: SubmittedNoteSource | undefined;
  readonly queued: boolean;
  readonly skill: boolean;
  readonly providers: ProviderResolver | undefined;
  readonly notice: (text: string) => void;
}): TextPerspectiveTurnOptions | undefined {
  const { interactive, mode, agent, line, display, source, queued, skill, providers, notice } =
    input;
  if (!interactive || mode !== 'auto' || queued || skill || !isBuiltInChatAgent(agent))
    return undefined;
  if (
    source?.text.trim() !== line ||
    (source.reviewerEligible === false &&
      (source.literalEligible !== true || source.noteEligible !== false)) ||
    (display !== undefined && display.trim() !== line) ||
    (source.fileMarkers?.length ?? 0) !== 0 ||
    (source.fileTouches?.length ?? 0) !== 0
  )
    return undefined;
  if (
    providers === undefined ||
    verifiedOfficialTextRoute(providers, agent.provider, agent.model) === undefined ||
    Buffer.byteLength(line, 'utf8') > TEXT_PERSPECTIVE_MAX_INPUT_BYTES ||
    redactSourceExcerpt(line) !== line
  )
    return undefined;
  return {
    onProgress(event) {
      if (event.kind === 'started')
        notice(
          `Independent text perspectives · ${event.count} additional same-model requests · current text only · Esc stop`,
        );
      else if (event.kind === 'running')
        notice(`Perspective ${event.index}/${event.count} · ${event.perspective} · working`);
      else if (event.kind === 'settled')
        notice(
          `Perspective ${event.index}/${event.count} · ${event.perspective} · ${event.status.replace('_', ' ')}`,
        );
      else {
        const remaining = event.notStarted === 0 ? '' : ` · ${event.notStarted} not started`;
        notice(
          `Text perspectives · ${event.status} · ${event.completed}/${event.count} complete${remaining}`,
        );
      }
    },
  };
}

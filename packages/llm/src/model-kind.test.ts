import { describe, expect, it } from 'vitest';

import { isNonChatModelId } from './model-kind.js';

describe('the picker and catalog non-chat filter', () => {
  it.each([
    'text-embedding-3-large',
    'tts-1',
    'whisper-1',
    'gpt-image-1',
    'omni-moderation',
    'gpt-realtime',
    'gpt_4o_AUDIO_preview',
    'dall-e-3',
    'gpt-4o-transcribe',
    'gpt-4o-search-preview',
    'gpt-3.5-turbo-instruct',
    'ocr',
    'davinci-002',
    'babbage-002',
  ])('excludes %s', (id) => {
    expect(isNonChatModelId(id)).toBe(true);
  });

  it.each(['o3-deep-research', 'imageable', 'readaloud', 'gpt-4o', 'noocr', 'gpt-searcher'])(
    'keeps %s because the entire segment must match',
    (id) => {
      expect(isNonChatModelId(id)).toBe(false);
    },
  );
});

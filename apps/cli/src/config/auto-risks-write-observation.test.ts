import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readStartingMode,
  StartingModeAuthority,
  startingModeConfigObserver,
} from '../chat/starting-mode.js';
import {
  ConfigRevisionChangedError,
  prepareAutoRisksAccepted,
  prepareAutoRisksWithdrawn,
  type ConfigReadObserver,
  type PreparedConfigWrite,
} from './write.js';

/**
 * The two closed setters of the auto acceptance tell the host which startup mode their ACTUAL source holds, at preparation and again when the file
 * changed before the publication, exactly as every other operator writer does (see `write-observation.test.ts`): the host's startup authority
 * is revoked by it, so a chat that started in `auto` stops being one when the file no longer says so.
 */
interface Writer {
  readonly name: string;
  readonly prepare: (
    home: string,
    target: string,
    observer: ConfigReadObserver,
  ) => PreparedConfigWrite;
}

const writers: readonly Writer[] = [
  {
    name: 'the acceptance',
    prepare: (home, target, observer) =>
      prepareAutoRisksAccepted(1, home, target, observer, undefined),
  },
  {
    name: 'the acceptance with a startup default',
    prepare: (home, target, observer) =>
      prepareAutoRisksAccepted(1, home, target, observer, undefined, 'auto'),
  },
  {
    name: 'the withdrawal',
    prepare: (home, target, observer) => prepareAutoRisksWithdrawn(home, target, observer),
  },
];

const AUTO = '[preferences]\ndefault_mode = "auto"\n';

describe('the auto acceptance setters tell the host what their source holds', () => {
  let root: string;
  let home: string;
  let cwd: string;
  let target: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-observation-'));
    home = join(root, 'operator');
    cwd = join(root, 'workspace');
    target = join(root, 'selected-config.toml');
    mkdirSync(home);
    mkdirSync(cwd);
    writeFileSync(target, AUTO);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function spy() {
    return {
      observed: vi.fn<(mode: string) => void>(),
      failed: vi.fn<() => void>(),
    } satisfies ConfigReadObserver;
  }

  describe.each(writers)('$name', ({ prepare }) => {
    it.each([
      { state: 'auto', content: AUTO, mode: 'auto' },
      { state: 'ask', content: '[preferences]\ndefault_mode = "ask"\n', mode: 'ask' },
      { state: 'plan', content: '[preferences]\ndefault_mode = "plan"\n', mode: 'plan' },
      { state: 'unset', content: '[preferences]\ntheme = "kept"\n', mode: 'ask' },
    ])('is told the mode of a source that is $state when it prepares', ({ content, mode }) => {
      writeFileSync(target, content);
      const observer = spy();
      prepare(home, target, observer);
      expect(observer.observed).toHaveBeenCalledTimes(1);
      expect(observer.observed).toHaveBeenCalledWith(mode);
      expect(observer.failed).not.toHaveBeenCalled();
    });

    it('is told the mode of an absent source (`ask`) when it prepares', () => {
      rmSync(target);
      const observer = spy();
      prepare(home, target, observer);
      expect(observer.observed).toHaveBeenCalledWith('ask');
    });

    it('is told when its source cannot be read, and publishes nothing', () => {
      writeFileSync(target, '[preferences\nthis is not toml');
      const observer = spy();
      expect(() => prepare(home, target, observer)).toThrow();
      expect(observer.failed).toHaveBeenCalledTimes(1);
      expect(observer.observed).not.toHaveBeenCalled();
      expect(readFileSync(target, 'utf8')).toBe('[preferences\nthis is not toml');
    });

    it('is told the NEWER mode when a narrower file replaced the one it read, and refuses to publish over it', () => {
      const observer = spy();
      const prepared = prepare(home, target, observer);
      expect(observer.observed).toHaveBeenLastCalledWith('auto');

      // Another process narrowed the startup default after the person confirmed and before the publication.
      const narrower = '[preferences]\ndefault_mode = "plan"\ntheme = "other process"\n';
      writeFileSync(target, narrower);
      expect(() => prepared.publish()).toThrow(ConfigRevisionChangedError);

      expect(observer.observed).toHaveBeenLastCalledWith('plan');
      expect(readFileSync(target, 'utf8')).toBe(narrower);
    });

    it('is told `ask` when the file it read was removed before the publication', () => {
      const observer = spy();
      const prepared = prepare(home, target, observer);
      rmSync(target);
      expect(() => prepared.publish()).toThrow(ConfigRevisionChangedError);
      expect(observer.observed).toHaveBeenLastCalledWith('ask');
    });

    it('is told the file became unreadable when it was replaced by one that does not parse', () => {
      const observer = spy();
      const prepared = prepare(home, target, observer);
      writeFileSync(target, '[preferences\nthis is not toml');
      expect(() => prepared.publish()).toThrow(ConfigRevisionChangedError);
      expect(observer.failed).toHaveBeenCalledTimes(1);
    });
  });

  describe.each(writers)('$name, with the host authority as the observer', ({ prepare }) => {
    it('keeps a startup `auto` admitted while the file still says `auto`, and revokes it once a narrower file appears', () => {
      const initial = readStartingMode({ home, cwd, configPath: target });
      const authority = new StartingModeAuthority(true, initial);
      const retained = authority.resolve(() => initial);
      const prepared = prepare(home, target, startingModeConfigObserver(authority));
      expect(() => authority.assertDispatch(retained, 'write_file')).not.toThrow();

      writeFileSync(target, '[preferences]\ndefault_mode = "plan"\n');
      expect(() => prepared.publish()).toThrow(ConfigRevisionChangedError);
      expect(() => authority.assertDispatch(retained, 'write_file')).toThrow('revoked');
    });
  });
});

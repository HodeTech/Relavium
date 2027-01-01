import { setImmediate } from 'node:timers/promises';
import type { ToolHost } from '@relavium/core';
import { guardsReleaseRead, type ReleaseInput } from './release-input.js';

type Scope = ReturnType<ReleaseInput['scope']>;
// The @ prefix cannot occur in an original member identifier.
const filename = '@originals.json';
function unavailable(): never {
  throw new Error('Unavailable release set.');
}

/** ADR-0305. A single-use view, never a filesystem alias. Each actual
 * read still owns a separate original receipt in this exact scope. */
export function releaseBatch(scope: Scope) {
  const paths = [...scope.paths];
  if (paths.length !== 5 || new Set(paths).size !== 5 || paths.includes(filename)) unavailable();
  let used = false;
  let invalid = false;
  let delivered = false;
  return {
    filename,
    usable: () => delivered && !invalid && (scope.complete() || scope.omission()),
    bind(host: ToolHost | undefined): ToolHost {
      const fs = host?.fs;
      if (!fs) return unavailable();
      const guarded = guardsReleaseRead(scope, fs);
      return {
        fs: {
          listDirectory: () => Promise.reject(new Error('No directory access.')),
          writeFile: () => Promise.reject(new Error('No write access.')),
          async readFile(path, options, signal) {
            if (used || path !== filename || options.glob !== undefined || options.range) {
              invalid = true;
              return unavailable();
            }
            used = true;
            const open = () => !invalid && !signal?.aborted;
            // Original readFile, complete and omission each synchronously
            // check the live owner on both sides of the member grants.
            const ready = () => open() && (guarded || scope.current()) && open();
            const slots = [];
            let count = 0;
            for (const original of paths) {
              // An immediately fulfilled read yields only to microtasks.
              // Give input and deadlines a turn before the next live check.
              if (slots.length) await setImmediate();
              if (!ready()) return unavailable();
              let text: string;
              try {
                text = (await fs.readFile(original, {}, signal)).content;
              } catch {
                // A revoked read or one with an ambiguous receipt is never
                // an ordinary missing slot. Do not publish a partial view.
                if (guarded || !open() || !scope.current() || scope.observations().length !== count)
                  return unavailable();
                slots.push(null);
                continue;
              }
              const observation = scope.observations()[count++];
              if (
                !observation ||
                observation.member + '.json' !== original ||
                JSON.stringify(observation) !== text
              )
                return unavailable();
              slots.push(observation);
            }
            if (!ready() || !(scope.complete() || scope.omission()) || !open())
              return unavailable();
            const content = JSON.stringify(slots);
            delivered = true;
            return {
              content,
              mimeType: 'application/json',
              sizeBytes: Buffer.byteLength(content),
              lastModified: '1970-01-01T00:00:00.000Z',
            };
          },
        },
      };
    },
  };
}

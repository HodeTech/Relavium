import { CatalogWireError, wireCheck } from './wire-json.js';

export class CatalogUpgradeRequiredError extends CatalogWireError {
  constructor() {
    super('Client upgrade required');
  }
}

function compatible(condition: boolean): asserts condition {
  if (!condition) throw new CatalogUpgradeRequiredError();
}

interface Version {
  readonly number: readonly string[];
  readonly prerelease: readonly string[] | undefined;
}

const IDENTIFIER = /^(?:0|[1-9][0-9]*)$/u;
const DIGITS = /^[0-9]+$/u;

function parseVersion(value: unknown): Version {
  const numeric = '(0|[1-9][0-9]*)';
  const parts = '[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*';
  const format = new RegExp(
    '^' +
      numeric +
      '\\.' +
      numeric +
      '\\.' +
      numeric +
      '(?:-(' +
      parts +
      '))?(?:\\+' +
      parts +
      ')?$',
    'u',
  );
  wireCheck(typeof value === 'string' && value.length <= 128, 'Invalid client version');
  const match = format.exec(value);
  wireCheck(match !== null && match[0] === value, 'Invalid client version');
  const [, major, minor, patch, qualifier] = match;
  wireCheck(
    major !== undefined && minor !== undefined && patch !== undefined,
    'Invalid client version',
  );
  const prerelease = qualifier?.split('.');
  wireCheck(
    prerelease === undefined ||
      prerelease.every((part) => !DIGITS.test(part) || IDENTIFIER.test(part)),
    'Invalid client version',
  );
  return { number: [major, minor, patch], prerelease };
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareNumber(left: string, right: string): number {
  return left.length - right.length || compareText(left, right);
}

export function requireCompatibleClient(client: string, minimum: unknown): void {
  const got = parseVersion(client);
  const required = parseVersion(minimum);
  for (const [index, part] of got.number.entries()) {
    const limit = required.number[index];
    wireCheck(limit !== undefined, 'Invalid client version');
    const comparison = compareNumber(part, limit);
    if (comparison !== 0) {
      compatible(comparison > 0);
      return;
    }
  }

  if (got.prerelease === undefined) return;
  compatible(required.prerelease !== undefined);
  for (const [index, part] of got.prerelease.entries()) {
    const limit = required.prerelease[index];
    if (limit === undefined) return;
    const partIsNumber = IDENTIFIER.test(part);
    const limitIsNumber = IDENTIFIER.test(limit);
    const comparison =
      partIsNumber && limitIsNumber
        ? compareNumber(part, limit)
        : partIsNumber === limitIsNumber
          ? compareText(part, limit)
          : partIsNumber
            ? -1
            : 1;
    if (comparison !== 0) {
      compatible(comparison > 0);
      return;
    }
  }
  compatible(got.prerelease.length >= required.prerelease.length);
}

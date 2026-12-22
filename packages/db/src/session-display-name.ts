import { chatName, RelaviumError } from '@relavium/shared';
import { sql } from 'drizzle-orm';
import { agentSessions, sessionNames } from './schema.js';

/** A damaged value cannot be allowed to masquerade as a verified prefix.
 * Check byte length and storage type before the driver decodes any text.
 * The seed itself is never returned to a discovery reader. */
export const displayNameColumns = {
  title: sql<string | null>`case when typeof(${sessionNames.value}) = 'text'
      and length(cast(${sessionNames.value} as blob)) between 1 and 512
      and typeof(${sessionNames.revision})='integer' and ${sessionNames.revision} between 1 and 9007199254740991
      and ${sessionNames.source} in ('local','user','model')
      and (${sessionNames.seed}='fixed' or
        (${sessionNames.seed}='legacy' and ${sessionNames.source}<>'model') or
        (${sessionNames.seed}='pending' and ${sessionNames.source}='user'))
      and (${sessionNames.source}<>'local' or ${agentSessions.title} is null
        or (${sessionNames.seed}='fixed' and ${agentSessions.title}=${sessionNames.value}))
      and (${sessionNames.clipped}=0 or (${sessionNames.clipped}=1 and ${sessionNames.source}='local'))
    then ${sessionNames.value} end`,
  nameComparison: sql<string | null>`case when typeof(${sessionNames.comparison}) = 'text'
    and length(cast(${sessionNames.comparison} as blob)) between 1 and 1024 then ${sessionNames.comparison} end`,
  nameClipped: sessionNames.clipped,
};

/** SQL selects literal matches first. Validate only the bounded result,
 * including its lookahead, before publishing any page or cursor. */
export function displayName(
  row: { readonly title: string | null; readonly nameComparison: string | null },
  acceptTitle?: (value: string) => boolean,
): string | null {
  if (row.title === null || row.nameComparison === null) return null;
  const checked = chatName(row.title, (text) => text);
  if (
    checked?.value !== row.title ||
    checked.comparison !== row.nameComparison ||
    acceptTitle?.(checked.value) === false
  )
    return null;
  return checked.value;
}

export interface NameBoundary {
  readonly time: number;
  readonly id: string;
}

export interface TitlePolicy {
  readonly acceptTitle?: (value: string) => boolean;
  /** The host can identify an otherwise valid but withheld name by
   * reference on unfiltered pages. A filtered page must omit it. */
  readonly withholdRejectedTitle?: true;
}

// Hidden candidates still consume title validation and a WAL snapshot.
// Reserve one extra SQL row to distinguish exactly-at-limit exhaustion.
const MAX_NAME_CANDIDATES = 5_000;

export class SessionNameSearchLimitError extends RelaviumError {
  readonly code = 'session_name_search_limit';
  constructor() {
    super('Too many matching chat names. Try a more specific search.');
    this.name = 'SessionNameSearchLimitError';
  }
}

/** The caller owns a single read snapshot. Filter the literal SQL
 * candidates before counting either a match or the next-page witness.
 * Hidden names can consume several bounded reads without entering the
 * returned page or cursor. Never step past damaged metadata. */
export function matchingNamePage<
  T extends Parameters<typeof displayName>[0] & { readonly id: string },
>(
  fetch: (after: NameBoundary | undefined, size: number) => readonly T[],
  timeOf: (row: T) => number,
  policy: TitlePolicy,
  limit: number,
  invalid: () => never,
): T[] {
  const visible: T[] = [];
  let after: NameBoundary | undefined;
  let remaining = MAX_NAME_CANDIDATES;
  for (;;) {
    const size = Math.min(remaining + 1, after ? Math.max(32, limit + 1) : limit + 1);
    const rows = fetch(after, size);
    const includeVisibleRows = () => {
      for (const row of rows) {
        if (remaining === 0) throw new SessionNameSearchLimitError();
        remaining--;
        const name = displayName(row);
        if (name === null) return invalid();
        if (policy.acceptTitle?.(name) === false) {
          if (!policy.withholdRejectedTitle) return invalid();
          continue;
        }
        visible.push(row);
        if (visible.length > limit) return true;
      }

      return false;
    };
    if (includeVisibleRows()) return visible;
    const last = rows.at(-1);
    if (!last || rows.length < size) return visible;
    const nextBoundary = () => {
      const time = timeOf(last);
      if (
        !Number.isSafeInteger(time) ||
        typeof last.id !== 'string' ||
        !last.id ||
        last.id.includes('\0') ||
        (after?.time === time && after.id === last.id)
      )
        return invalid();
      return { time, id: last.id };
    };
    after = nextBoundary();
  }
}

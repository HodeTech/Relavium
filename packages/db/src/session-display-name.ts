import { chatName } from '@relavium/shared';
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
      and (${sessionNames.seed} in ('legacy','fixed') or
        (${sessionNames.seed}='pending' and ${sessionNames.source}='user' and ${agentSessions.title} is null))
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
    !checked ||
    checked.value !== row.title ||
    checked.comparison !== row.nameComparison ||
    acceptTitle?.(checked.value) === false
  )
    return null;
  return checked.value;
}

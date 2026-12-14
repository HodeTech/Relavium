import type { ChatMode, WebTurnLimits } from '@relavium/shared';

type Capability = 'search' | 'page';
type Allowance = 'available' | 'busy' | 'expired' | 'limit';
export function webGuidance(limits: WebTurnLimits) {
  const search = limits.web_searches_per_turn;
  const page = limits.web_page_reads_per_turn;
  return {
    search:
      'Start with one focused query. Refine only if necessary.' +
      (search === undefined
        ? ''
        : ` At most ${String(search)} ${search === 1 ? 'search' : 'searches'} per user message. At the limit, answer from available results and state any gaps.`),
    page:
      'Read only relevant pages.' +
      (page === undefined
        ? ''
        : ` At most ${String(page)} ${page === 1 ? 'page' : 'pages'} per user message. At the limit, use the evidence already available.`),
  };
}

/** One instance per root chat. Only a new user submission starts a turn.
 * A cancelled operation still occupies the slot until its own cleanup. */
export function createWebTurns(settings: WebTurnLimits = {}) {
  const limits = { search: settings.web_searches_per_turn, page: settings.web_page_reads_per_turn };
  let current: object | undefined;
  let active: object | undefined;
  return {
    begin() {
      const turn = {};
      current = turn;
      const attempts = { search: 0, page: 0 };
      const exhausted = (kind: Capability) => {
        const cap = limits[kind];
        return cap !== undefined && attempts[kind] >= cap;
      };
      const status = (kind: Capability): Allowance => {
        if (current !== turn) return 'expired';
        if (active) return 'busy';
        if (exhausted(kind)) return 'limit';
        return 'available';
      };
      return {
        status,
        reserve(kind: Capability) {
          if (status(kind) !== 'available') return undefined;
          const token = {};
          active = token;
          let sent = false;
          return {
            /** Synchronous with native admission. A late failure still costs one attempt. */
            admit() {
              if (active !== token || current !== turn || sent) return false;
              sent = true;
              attempts[kind]++;
              return true;
            },
            exhausted: () => exhausted(kind),
            release() {
              if (active === token) active = undefined;
            },
          };
        },
      };
    },
    invalidate() {
      current = undefined;
    },
  };
}

type SearchSelection =
  | { readonly route: 'exa-mcp'; readonly id: string; readonly approvedInAuto: boolean }
  | { readonly route: 'exa-api' };

export interface SearchFacts {
  readonly choice: SearchSelection | 'off' | 'review';
  readonly mode: ChatMode;
  readonly authored: boolean;
  readonly publicWeb?: boolean;
  readonly granted: boolean;
  readonly qualified: boolean;
  readonly recipientsCurrent: boolean;
  readonly toolModel: boolean;
  readonly inRegistry: boolean;
  readonly autoAccepted: boolean;
  readonly automaticDelivery: boolean;
  readonly interactive: boolean;
  readonly allowance: Allowance;
}

/** Display and offer only. Dispatch needs the original live authority again. */
export function searchReadiness(facts: SearchFacts) {
  const { choice, mode } = facts;
  if (choice === 'off') return { state: 'off' } as const;
  if (choice === 'review') return { state: 'review' } as const;
  if (!facts.qualified || !facts.interactive) return { state: 'unavailable' } as const;
  if (!facts.granted || (facts.authored && choice.route === 'exa-mcp'))
    return { state: 'not-granted' } as const;
  if (mode === 'plan' && !(facts.publicWeb && !facts.authored && choice.route === 'exa-api'))
    return { state: 'plan' } as const;
  if (!facts.toolModel) return { state: 'model' } as const;
  if (!facts.recipientsCurrent) return { state: 'review' } as const;
  if (
    mode === 'auto' &&
    (facts.automaticDelivery ||
      !facts.autoAccepted ||
      (choice.route === 'exa-mcp' && !choice.approvedInAuto))
  )
    return { state: 'auto-blocked' } as const;
  if (!facts.inRegistry) return { state: 'refresh' } as const;
  if (facts.allowance !== 'available') return { state: facts.allowance } as const;
  return choice.route === 'exa-mcp'
    ? ({ state: 'ready', route: 'exa-mcp', id: choice.id } as const)
    : ({ state: 'ready', route: 'exa-api', id: 'web_search' } as const);
}

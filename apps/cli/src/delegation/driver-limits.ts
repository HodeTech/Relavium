import type { ResolvedChatConfig } from '../config/resolve.js';

/** Capture the same resolved limits for child sessions and their parent
 * governor when a driver is built. Chat token admission separately re-reads
 * policy at each user turn. */
export function delegationLimits(chat: ResolvedChatConfig) {
  return {
    parentMaxCostMicrocents: chat.maxCostMicrocents,
    strictCostCap: chat.strictCostCap,
    parentCostWarn: chat.onExceed === 'warn',
    maxTotalTokens: chat.maxTotalTokens,
    maxActive: chat.delegationMaxActive,
    maxDepth: chat.delegationMaxDepth,
    childMaxCostMicrocents: chat.delegationChildMaxCostMicrocents,
    childMaxTotalTokens: chat.delegationChildMaxTotalTokens,
  };
}

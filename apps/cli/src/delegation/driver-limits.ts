import type { LoadedConfig } from '../config/load.js';
import {
  describeBudget,
  describeLiveWorkers,
  describeChatLimit,
  type BudgetKey,
  type ResolvedChatConfig,
} from '../config/resolve.js';

/** Capture only effective limits and their provenance. The current project can
 * change on disk before a failed attempt is displayed. Nothing here is an
 * authority to start a request or edit a setting. */
export function driverSources(
  loaded: Pick<LoadedConfig, 'projectConfig' | 'workspaceConfig' | 'globalConfig'>,
) {
  const layers = [
    loaded.projectConfig?.chat,
    loaded.workspaceConfig?.chat,
    loaded.globalConfig,
  ] as const;
  const budget = (name: BudgetKey) => describeBudget(name, ...layers);
  const strictSource = () => {
    const project = loaded.projectConfig?.chat?.strict_cost_cap;
    if (project === true) return 'Project' as const;
    return project === undefined && loaded.workspaceConfig?.chat?.strict_cost_cap === true
      ? ('Workspace' as const)
      : undefined;
  };
  return {
    delegation_max_active: describeLiveWorkers(...layers),
    chat_max_cost_microcents: budget('chat_max_cost_microcents'),
    delegation_child_max_cost_microcents: budget('delegation_child_max_cost_microcents'),
    delegation_child_max_total_tokens: budget('delegation_child_max_total_tokens'),
    max_turns: describeChatLimit('max_turns', ...layers),
    max_tool_turns: describeChatLimit('max_tool_turns', ...layers),
    strict: strictSource(),
  };
}
export type DriverSources = ReturnType<typeof driverSources>;

/** Capture the same resolved limits for child sessions and their parent
 * governor when a driver is built. Chat token admission separately re-reads
 * policy at each user turn. */
export function delegationLimits(chat: ResolvedChatConfig, loaded?: LoadedConfig) {
  return {
    ...(loaded ? { sources: driverSources(loaded) } : {}),
    parentMaxCostMicrocents: chat.maxCostMicrocents,
    strictCostCap: chat.strictCostCap,
    parentCostWarn: chat.onExceed === 'warn',
    maxTotalTokens: chat.maxTotalTokens,
    childTurns: { max: chat.maxTurns, tools: chat.maxToolTurns },
    maxActive: chat.delegationMaxActive,
    maxDepth: chat.delegationMaxDepth,
    childMaxCostMicrocents: chat.delegationChildMaxCostMicrocents,
    childMaxTotalTokens: chat.delegationChildMaxTotalTokens,
  };
}

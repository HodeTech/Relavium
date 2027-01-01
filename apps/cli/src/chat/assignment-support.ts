export function hasRelayTools(tools: readonly string[]): boolean {
  return tools.includes('ask_user') && tools.includes('delegation_control');
}

/** Only host-known facts travel into reports. Never carry names from the catalog,
 * a request, a prompt or a provider into a capability explanation. */
export function assignmentSupport(wired: readonly string[], offered: readonly string[] = wired) {
  return {
    catalog: offered.includes('invoke_agent'),
    temporary: offered.includes('delegate_task'),
    relay: hasRelayTools(offered),
    save: offered.includes('save_agent'),
    modeLimited: ['invoke_agent', 'delegate_task'].some(
      (id) => wired.includes(id) && !offered.includes(id),
    ),
    inline: offered.includes('run_workflow'),
    publish: offered.includes('author_workflow'),
  };
}
export type AssignmentSupport = ReturnType<typeof assignmentSupport>;

function workers(s: AssignmentSupport) {
  if (s.catalog && s.temporary) return 'Catalog and temporary workers';
  if (s.catalog) return 'Catalog workers only';
  if (s.temporary) return 'Temporary workers only';
  return s.modeLimited
    ? 'No worker launch in this mode. Work directly within scope'
    : 'No worker launch in this chat. Work directly within scope';
}
function workflowTools(s: AssignmentSupport) {
  if (s.inline && s.publish) return 'Workflow tools connected.';
  if (s.inline) return 'Run only. No workflow publishing.';
  return s.publish ? 'Publish only. No workflow runs.' : 'No workflow tools here.';
}
export function assignmentFacts(s: AssignmentSupport) {
  const relay = s.relay ? 'Relay available where granted.' : 'No question relay.';
  return {
    launch: workers(s) + '.',
    relay: s.catalog || s.temporary ? relay : undefined,
    workflows: workflowTools(s),
    save: s.save ? undefined : 'Save agents through operator-reviewed authoring.',
  };
}

export function assignmentWords(s: AssignmentSupport): string {
  const facts = assignmentFacts(s);
  return [facts.launch, facts.relay, facts.workflows, facts.save].filter(Boolean).join(' ');
}

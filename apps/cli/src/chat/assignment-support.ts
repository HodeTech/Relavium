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

export function assignmentWords(s: AssignmentSupport): string {
  const launch =
    s.catalog && s.temporary
      ? 'Catalog and temporary workers'
      : s.catalog
        ? 'Catalog workers only'
        : s.temporary
          ? 'Temporary workers only'
          : s.modeLimited
            ? 'No worker launch in this mode. Work directly within scope'
            : 'No worker launch in this chat. Work directly within scope';
  const relay =
    s.catalog || s.temporary
      ? s.relay
        ? ' Relay available where granted.'
        : ' No question relay.'
      : '';
  const workflows =
    s.inline && s.publish
      ? 'Workflow tools connected.'
      : s.inline
        ? 'Run only. No workflow publishing.'
        : s.publish
          ? 'Publish only. No workflow runs.'
          : 'No workflow tools here.';
  return (
    launch +
    '.' +
    relay +
    ' ' +
    workflows +
    (s.save ? '' : ' Save agents through operator-reviewed authoring.')
  );
}

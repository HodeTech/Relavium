import { describe, expect, it, vi } from 'vitest';

const expectedBuiltinIds = [
  'ask_user',
  'author_workflow',
  'delegate_task',
  'delegation_control',
  'delegation_status',
  'delete_file',
  'edit_file',
  'find_files',
  'git_commit',
  'git_inspect',
  'git_status',
  'http_request',
  'invoke_agent',
  'list_agents',
  'list_directory',
  'list_workflows',
  'make_directory',
  'mcp_call',
  'move_file',
  'notify',
  'propose_note',
  'read_clipboard',
  'read_file',
  'read_media',
  'read_skill_file',
  'recall_note',
  'run_command',
  'run_workflow',
  'save_agent',
  'search_files',
  'text_perspectives',
  'use_skill',
  'web_search',
  'write_file',
];

describe('built-in catalog identifier ordering (#259)', () => {
  it('preserves the fixed thirty-four-ID catalog through actual module evaluation', async () => {
    const catalog = await import('./builtins.js');
    expect(catalog.BUILTIN_TOOL_IDS, 'fixed built-in catalog preservation').toEqual(
      expectedBuiltinIds,
    );
    expect(catalog.BUILTIN_TOOLS).toHaveLength(34);
    expect(catalog.BUILTIN_TOOLS.every((tool) => tool.source === 'builtin')).toBe(true);
    expect(new Set(catalog.BUILTIN_TOOLS.map((tool) => tool.id))).toEqual(
      new Set(expectedBuiltinIds),
    );
  });

  it('fresh catalog import never calls ambient locale collation', async () => {
    vi.resetModules();
    const ambient = vi.spyOn(String.prototype, 'localeCompare');
    try {
      const catalog = await import('./builtins.js');
      expect(
        catalog.BUILTIN_TOOL_IDS,
        'import-time builtin sort is independent of ambient collation',
      ).toEqual(expectedBuiltinIds);
      expect(ambient).not.toHaveBeenCalled();
    } finally {
      ambient.mockRestore();
      vi.resetModules();
    }
  });
});

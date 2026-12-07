import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { McpServerRegistration } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { prepareMcpRegistration } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { readMcpRegistrations } from '../mcp/registrations.js';
import { popupBody } from './frame-model.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { currentStep } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';

async function withEditor(
  run: (home: string, editor: ReturnType<typeof openEditor>) => Promise<void> | void,
) {
  await preparePermissionState();
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-editor-'));
  const editor = openEditor(home);
  try {
    await vi.waitFor(() => expect(editor.rows().all).toContain('Add MCP server'));
    editor.enter();
    await run(home, editor);
  } finally {
    editor.host.dispose();
    rmSync(home, { force: true, recursive: true });
  }
}

function openEditor(home: string) {
  const mcpTest = vi.fn();
  const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd: home, home }), true);
  const operator = {
    ...createOperatorSettingsPort(runtime, home, { configPath: undefined }, () => undefined),
    mcpTest,
  };
  const rig = settingsRig();
  expect(rig.open({ operator }, 'mcp', 'home').opened).toBe(true);
  const key = (input: string, event: Parameters<typeof rig.press>[1]) => {
    rig.settle();
    rig.press(input, event);
  };
  const step = () => {
    const frame = rig.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('Missing the MCP editor.');
    return currentStep(frame);
  };
  return {
    ...rig,
    mcpTest,
    step,
    enter: () => key('', ENTER),
    down: () => key('', DOWN),
    back: () => key('', ESC),
    clear: () => {
      const count = [...step().state.filter].length;
      for (let at = 0; at < count; at++) key('', { backspace: true });
    },
    approve: () => key('y', { ctrl: true }),
    paste: (text: string) => {
      rig.settle();
      rig.host.paste(text);
    },
    body: () => {
      const { spec, state } = step();
      return popupBody(
        state.content,
        {
          ...state,
          filter: spec.filter === true ? state.filter : undefined,
          entryLabel: spec.entryLabel,
          entryDisplay: spec.entryDisplay,
        },
        { bodyRows: 8, listRows: 8, innerWidth: 66 },
      ).lines.map(({ text }) => text);
    },
  };
}

async function editExisting(
  registration: Omit<McpServerRegistration, 'name'>,
  run: (home: string, editor: ReturnType<typeof openEditor>) => Promise<void>,
) {
  await preparePermissionState();
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-edit-existing-'));
  try {
    prepareMcpRegistration(
      { cwd: home, home },
      {
        action: 'add',
        registration: { ...registration, name: 'existing-fixture' },
      },
    ).publish();
    const editor = openEditor(home);
    try {
      await vi.waitFor(() =>
        expect(editor.rows().highlighted).toBe('server/operator/existing-fixture'),
      );
      editor.enter();
      for (let tries = 0; editor.rows().highlighted !== 'edit' && tries < 20; tries++)
        editor.down();
      expect(editor.rows().highlighted).toBe('edit');
      editor.enter();
      await run(home, editor);
    } finally {
      editor.host.dispose();
    }
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
}

describe.skipIf(process.platform === 'win32')('MCP registration editor', () => {
  it('shows a live name field, reviews a remote reference and saves only after confirmation', async () => {
    await withEditor(async (home, editor) => {
      editor.enter();
      expect(editor.body()[0]).toContain('Registration name: ');
      editor.paste('remote-fixture');
      expect(editor.body()[0]).toContain('Registration name: remote-fixture');
      editor.enter();
      expect(editor.body()[0]).toContain('Server URL: ');
      editor.paste('https://fixture.invalid/mcp');
      editor.enter();
      expect(editor.body()[0]).toContain('Credential reference: ');
      editor.paste('fixture-reference');
      editor.enter();
      expect(editor.body()[0]).toContain('Timeout: ');
      editor.paste('4500');
      editor.enter();
      await vi.waitFor(() =>
        expect(editor.body().join('\n')).toContain('Connection deadline: 4500 ms'),
      );
      expect(readMcpRegistrations({ cwd: home, home })).toEqual([]);
      editor.enter();
      editor.approve();
      await vi.waitFor(() =>
        expect(editor.rows().highlighted).toBe('server/operator/remote-fixture'),
      );
      expect(readMcpRegistrations({ cwd: home, home })[0]?.registration).toMatchObject({
        name: 'remote-fixture',
        transport: 'http',
        url: 'https://fixture.invalid/mcp',
        auth: { mode: 'bearer', secret: 'fixture-reference' },
        connect_timeout_ms: 4500,
      });
      expect(editor.mcpTest).not.toHaveBeenCalled();
    });
  });

  it('rebuilds a stale review without saving or losing the candidate fields', async () => {
    await withEditor(async (home, editor) => {
      editor.enter();
      editor.paste('pending-fixture');
      editor.enter();
      editor.paste('https://fixture.invalid/path');
      editor.enter();
      editor.enter();
      editor.paste('5600');
      editor.enter();
      await vi.waitFor(() =>
        expect(editor.body().join('\n')).toContain('Connection deadline: 5600 ms'),
      );
      editor.enter();
      prepareMcpRegistration(
        { cwd: home, home },
        {
          action: 'add',
          registration: { name: 'other-fixture', transport: 'stdio', command: 'fixture' },
        },
      ).publish();
      editor.approve();
      expect(
        readMcpRegistrations({ cwd: home, home }).map(({ registration }) => registration.name),
      ).toEqual(['other-fixture']);
      await vi.waitFor(() =>
        expect(editor.body().join('\n')).toContain('Connection deadline: 5600 ms'),
      );
      expect(editor.body().join('\n')).toContain('https://fixture.invalid/path');
      editor.enter();
      editor.approve();
      await vi.waitFor(() =>
        expect(editor.rows().highlighted).toBe('server/operator/pending-fixture'),
      );
      expect(editor.mcpTest).not.toHaveBeenCalled();
    });
  });

  it('asks for the rest of the registration review before arming confirmation', async () => {
    await withEditor(async (home, editor) => {
      editor.enter();
      editor.paste('paged-fixture');
      editor.enter();
      editor.paste('https://fixture.invalid/' + 'a'.repeat(320));
      editor.enter();
      editor.enter();
      editor.enter();
      await vi.waitFor(() => expect(editor.body().join('\n')).toContain('Registration name'));
      editor.host.bindPageRows(() => 4);
      editor.enter();
      expect(editor.host.getSnapshot().notice).toBe(
        'Read the full registration review before confirming.',
      );
      expect(editor.step().state.content.kind).toBe('report');
      expect(readMcpRegistrations({ cwd: home, home })).toEqual([]);
      for (let at = 0; at < 30; at++) editor.down();
      editor.enter();
      expect(editor.body().join('\n')).toContain('Save this reviewed change');
      editor.approve();
      await vi.waitFor(() =>
        expect(editor.rows().highlighted).toBe('server/operator/paged-fixture'),
      );
    });
  });

  it('keeps credential fields out of the local access preview', async () => {
    await withEditor((home, editor) => {
      editor.enter();
      editor.paste('local-fixture');
      editor.enter();
      editor.paste('http://127.0.0.1:8453/mcp#%74oken=fixture-opaque');
      expect(editor.body()[0]).toContain('[credential withheld]');
      expect(editor.body()[0]).not.toContain('fixture-opaque');
      editor.enter();
      expect(editor.step().spec.name).toBe('Server URL');
      expect(editor.host.getSnapshot().notice).toBe(
        'Remove credential fields from the server URL.',
      );
      expect(readMcpRegistrations({ cwd: home, home })).toEqual([]);
      editor.clear();
      editor.paste('http://127.0.0.1:8453/mcp#section');
      editor.enter();
      expect(editor.rows().all).toContain('Allow local endpoint http://127.0.0.1:8453/mcp#section');
    });
  });

  it('withholds a key-shaped reference while keeping the draft editable', async () => {
    await withEditor((home, editor) => {
      editor.enter();
      editor.paste('name-fixture');
      editor.enter();
      editor.paste('https://fixture.invalid/mcp');
      editor.enter();
      const credential = 'sk-proj-' + 'a'.repeat(52);
      editor.paste(credential);
      expect(editor.step().state.filter).toBe(credential);
      expect(editor.body()[0]).toContain('[credential withheld]');
      expect(editor.body().join('\n')).not.toContain(credential);
      editor.enter();
      expect(editor.step().spec.name).toBe('Credential reference');
      editor.clear();
      editor.paste('safe-reference');
      expect(editor.body()[0]).toContain('safe-reference');
      expect(readMcpRegistrations({ cwd: home, home })).toEqual([]);
    });
  });

  it('refuses to paste a clipped URL or append a suffix beyond the field limit', async () => {
    await withEditor((home, editor) => {
      editor.enter();
      editor.paste('long-url-fixture');
      editor.enter();
      const base = 'https://fixture.invalid/';
      const atLimit = base + 'a'.repeat(4096 - base.length);
      editor.paste(atLimit + '/different-target');
      expect(editor.step().state.filter).toBe('');
      expect(editor.host.getSnapshot().notice).toBe(
        'Text is too long. The previous entry was kept.',
      );
      editor.enter();
      expect(editor.step().spec.name).toBe('Server URL');
      editor.paste(atLimit);
      expect(editor.step().state.filter).toBe(atLimit);
      editor.paste('/');
      expect(editor.step().state.filter).toBe(atLimit);
      expect(readMcpRegistrations({ cwd: home, home })).toEqual([]);
    });
  });

  it('goes back through stdio arguments and keeps exact arguments and named references', async () => {
    await withEditor(async (home, editor) => {
      editor.down();
      editor.enter();
      editor.paste('local-program');
      editor.enter();
      editor.paste('mcp-fixture');
      editor.enter();
      editor.paste('["serve","argument with spaces"]');
      editor.enter();
      expect(editor.body()[0]).toContain('Environment: ');
      editor.back();
      expect(editor.body()[0]).toContain('Arguments: ["serve","argument with spaces"]');
      editor.clear();
      editor.paste('["--accessToken", "fixture-opaque"]');
      expect(editor.body()[0]).toContain('[credential withheld]');
      expect(editor.body().join('\n')).not.toContain('fixture-opaque');
      editor.clear();
      editor.paste('["serve","argument with spaces"]');
      editor.enter();
      editor.paste('{"TOKEN":"fixture-ref"}');
      editor.enter();
      editor.enter();
      await vi.waitFor(() => expect(editor.body().join('\n')).toContain('fixture-ref'));
      editor.enter();
      editor.approve();
      await vi.waitFor(() =>
        expect(editor.rows().highlighted).toBe('server/operator/local-program'),
      );
      expect(readMcpRegistrations({ cwd: home, home })[0]?.registration).toMatchObject({
        name: 'local-program',
        transport: 'stdio',
        command: 'mcp-fixture',
        args: ['serve', 'argument with spaces'],
        env: { TOKEN: '{{secrets.fixture-ref}}' },
      });
      expect(editor.mcpTest).not.toHaveBeenCalled();
    });
  });

  it('keeps a saved destination and credential when restoring the default timeout', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-edit-'));
    try {
      prepareMcpRegistration(
        { cwd: home, home },
        {
          action: 'add',
          registration: {
            name: 'existing-fixture',
            transport: 'http',
            url: 'https://fixture.invalid/api/long/path/mcp',
            auth: { mode: 'bearer', secret: 'saved-reference' },
            connect_timeout_ms: 6000,
          },
        },
      ).publish();
      const editor = openEditor(home);
      try {
        await vi.waitFor(() =>
          expect(editor.rows().highlighted).toBe('server/operator/existing-fixture'),
        );
        editor.enter();
        for (let tries = 0; editor.rows().highlighted !== 'edit' && tries < 20; tries++)
          editor.down();
        expect(editor.rows().highlighted).toBe('edit');
        editor.enter();
        expect(editor.body().join('\n')).toContain(
          'Current: https://fixture.invalid/api/long/path/mcp',
        );
        editor.enter();
        editor.enter();
        expect(editor.body().join('\n')).toContain('keep 6000 ms');
        editor.paste('default');
        editor.enter();
        await vi.waitFor(() => expect(editor.body().join('\n')).toContain('saved-reference'));
        editor.enter();
        editor.approve();
        await vi.waitFor(() =>
          expect(editor.rows().highlighted).toBe('server/operator/existing-fixture'),
        );
        const registration = readMcpRegistrations({ cwd: home, home })[0]?.registration;
        expect(registration).toMatchObject({
          url: 'https://fixture.invalid/api/long/path/mcp',
          auth: { mode: 'bearer', secret: 'saved-reference' },
        });
        expect(registration?.connect_timeout_ms).toBeUndefined();
        expect(editor.mcpTest).not.toHaveBeenCalled();
      } finally {
        editor.host.dispose();
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

  it('shows the saved local endpoint after discarding an alternate draft', async () => {
    await editExisting(
      { transport: 'http', url: 'http://127.0.0.1:8453/saved', allow_local_endpoint: true },
      async (home, editor) => {
        editor.paste('http://127.0.0.1:8464/alternate');
        editor.enter();
        expect(editor.rows().all).toContain('Allow local endpoint http://127.0.0.1:8464/alternate');
        editor.back();
        editor.clear();
        editor.enter();
        expect(editor.rows().all).toEqual(['Allow local endpoint http://127.0.0.1:8453/saved']);
        editor.enter();
        editor.enter();
        await vi.waitFor(() => expect(editor.body().join('\n')).toContain('8453/saved'));
        editor.enter();
        editor.approve();
        expect(readMcpRegistrations({ cwd: home, home })[0]?.registration.url).toBe(
          'http://127.0.0.1:8453/saved',
        );
      },
    );
  });

  it('requires a new Bearer decision for a query and explains removal on moving to local', async () => {
    await editExisting(
      {
        transport: 'http',
        url: 'https://fixture.invalid/mcp',
        auth: { mode: 'bearer', secret: 'saved-reference' },
      },
      async (home, editor) => {
        editor.paste('http://127.0.0.1:8464/local');
        editor.enter();
        expect(editor.body().join(' ')).toContain('removes the Bearer reference');
        editor.back();
        editor.clear();
        editor.paste('https://fixture.invalid/mcp?view=2');
        editor.enter();
        editor.enter();
        expect(editor.step().spec.name).toBe('Credential reference');
        expect(readMcpRegistrations({ cwd: home, home })[0]?.registration.auth?.secret).toBe(
          'saved-reference',
        );
        editor.paste('-');
        editor.enter();
        editor.enter();
        await vi.waitFor(() => expect(editor.body().join(' ')).toContain('Authentication: none'));
        editor.enter();
        editor.approve();
        expect(readMcpRegistrations({ cwd: home, home })[0]?.registration).toMatchObject({
          url: 'https://fixture.invalid/mcp?view=2',
        });
        expect(readMcpRegistrations({ cwd: home, home })[0]?.registration.auth).toBeUndefined();
      },
    );
  });

  it('requires a local endpoint decision and skips the Bearer reference field', async () => {
    await withEditor(async (home, editor) => {
      editor.enter();
      editor.paste('local-http');
      editor.enter();
      editor.paste('http://127.0.0.1:8453/mcp');
      editor.enter();
      expect(editor.rows().all).toContain('Allow local endpoint http://127.0.0.1:8453/mcp');
      expect(readMcpRegistrations({ cwd: home, home })).toEqual([]);
      editor.enter();
      expect(editor.body()[0]).toContain('Timeout: ');
      editor.enter();
      await vi.waitFor(() =>
        expect(editor.body().join('\n')).toContain('Allow the reviewed local endpoint.'),
      );
      editor.enter();
      editor.approve();
      await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/local-http'));
      expect(readMcpRegistrations({ cwd: home, home })[0]?.registration).toMatchObject({
        name: 'local-http',
        transport: 'http',
        url: 'http://127.0.0.1:8453/mcp',
        allow_local_endpoint: true,
      });
      expect(editor.mcpTest).not.toHaveBeenCalled();
    });
  });
});

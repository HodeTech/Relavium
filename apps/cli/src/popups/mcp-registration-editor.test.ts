import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { McpServerRegistration } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { McpRegistrationRestrictedError, prepareMcpRegistration } from '../config/write.js';
import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import * as consent from '../engine/mcp-consent.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { appendGrant, readGrants } from '../engine/mcp-consent.js';
import { mcpConsentPath } from '../engine/mcp-consent-gate.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { approveMcpAttachment, withdrawMcpAttachment } from '../mcp/attachment-authority.js';
import { prepareMcpAttachmentTarget } from '../mcp/attachment-target.js';
import { readMcpManagementView } from '../mcp/management-view.js';
import { readMcpRegistrations } from '../mcp/registrations.js';
import { popupBody } from './frame-model.js';
import { createOperatorSettingsPort, type OperatorSettingsPort } from './operator-settings-port.js';
import { currentStep } from './popup-reducer.js';
import type { PopupWorkOwner } from './popup-work.js';
import { DOWN, ENTER, ESC, settingsRig, UP } from './settings.test-support.js';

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

function openEditor(
  home: string,
  options: {
    readonly cwd?: string;
    readonly mcpPrepare?: OperatorSettingsPort['mcpPrepare'];
    readonly mcpRead?: OperatorSettingsPort['mcp'];
    readonly mcpTest?: OperatorSettingsPort['mcpTest'];
    readonly workOwner?: PopupWorkOwner;
  } = {},
) {
  const mcpTest = vi.fn(options.mcpTest);
  const cwd = options.cwd ?? home;
  const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
  const operator = {
    ...createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => undefined),
    ...(options.mcpPrepare ? { mcpPrepare: options.mcpPrepare } : {}),
    ...(options.mcpRead === undefined ? {} : { mcp: options.mcpRead }),
    mcpTest,
  };
  const rig = settingsRig();
  expect(
    rig.open(
      { operator, ...(options.workOwner === undefined ? {} : { workOwner: options.workOwner }) },
      'mcp',
      'home',
    ).opened,
  ).toBe(true);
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
    up: () => key('', UP),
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

function discoveryPage(home: string, name: string, savedTools: () => number) {
  return vi.fn<NonNullable<OperatorSettingsPort['mcp']>>(async (signal, request) => {
    signal.throwIfAborted();
    const page = await readMcpManagementView({ home, cwd: home }, request);
    return {
      ...page,
      registrations: page.registrations.map((row) =>
        row.serverId === name
          ? { ...row, lastCheck: 'complete' as const, tools: savedTools() }
          : row,
      ),
    };
  });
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
  async function reviewWithdrawal(interrupt?: 'write' | 'read' | 'early' | 'held' | 'expired') {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'mcp-approval-popup-'));
    try {
      prepareMcpRegistration(
        { home, cwd: home },
        {
          action: 'add',
          registration: { name: 'local', transport: 'stdio', command: 'missing-program' },
        },
      ).publish();
      const path = mcpConsentPath(home);
      const digest = 'v1:' + 'b'.repeat(64);
      appendGrant(path, {
        v: 1,
        command: '/elsewhere/other',
        args: ['hidden-phrase'],
        envNames: ['PRIVATE'],
        cwd: '/elsewhere',
        grantedAt: new Date().toISOString(),
        digest,
      });
      const editor = openEditor(home);
      try {
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/local'));
        editor.enter();
        for (let i = 0; i < 15 && editor.rows().highlighted !== 'programs'; i++) editor.down();
        expect(editor.rows().highlighted).toBe('programs');
        editor.enter();
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe(digest));
        editor.enter();
        expect(editor.body().join(' ')).not.toMatch(/hidden-phrase|PRIVATE/u);
        editor.enter();
        expect(editor.rows().highlighted).toBe('keep');
        editor.down();
        editor.enter();
        editor.back();
        editor.enter();
        expect(editor.rows().highlighted).toBe('keep');
        editor.down();
        editor.enter();
        editor.enter();
        expect(readGrants(path)?.has(digest)).toBe(true);
        if (interrupt === 'early' || interrupt === 'held' || interrupt === 'expired') {
          expect(editor.step().state.chordArmed).toBe(true);
          editor.host.shown(editor.host.getSnapshot());
          if (interrupt === 'expired') editor.clock.advance(10001);
          else editor.press('y', { ctrl: true });
          if (interrupt === 'held') editor.press('y', { ctrl: true, eventType: 'repeat' });
          expect(editor.step().spec.name).toBe('Approval details');
          expect(editor.host.getSnapshot().notice).toContain(
            interrupt === 'expired' ? 'time ran out' : 'too soon',
          );
          expect(readGrants(path)?.has(digest)).toBe(true);
        } else if (interrupt) {
          if (interrupt === 'read') writeFileSync(path, '{PRIVATE_UNREADABLE');
          const append = vi.spyOn(consent, 'appendRevocation').mockImplementationOnce((file) => {
            appendFileSync(file, '\n{PRIVATE_INCOMPLETE');
            throw new Error('PRIVATE_WRITE');
          });
          try {
            editor.approve();
            await vi.waitFor(() => expect(editor.rows().highlighted).toBe('reload'));
            expect(append).toHaveBeenCalledTimes(interrupt === 'read' ? 0 : 1);
            editor.enter();
            await vi.waitFor(() => expect(editor.rows().highlighted).toBe('reload'));
          } finally {
            append.mockRestore();
          }
        } else {
          editor.approve();
          expect(readGrants(path)?.has(digest)).toBe(false);
          expect(editor.host.getSnapshot().notice).toContain('Approval forgotten');
        }
        expect(editor.mcpTest).not.toHaveBeenCalled();
      } finally {
        editor.host.dispose();
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  }
  it.each(['early', 'held', 'expired'] as const)(
    'explains a refused %s MCP withdrawal without forgetting a grant',
    reviewWithdrawal,
  );
  it('opens device approvals independently of the current registration and defaults to Keep', () =>
    reviewWithdrawal());
  recordingCase(
    'distinguishes automatic withdrawal refresh from a later explicit retry',
    async () => {
      await verifyRecording(['mcp_consent_unconfirmed', 'mcp_consent_unreadable'], () =>
        reviewWithdrawal('write'),
      );
      await verifyRecording(['mcp_consent_unreadable', 'mcp_consent_unreadable'], () =>
        reviewWithdrawal('read'),
      );
    },
  );
  it('reads saved tool evidence through the host without connecting or granting access', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'mcp-saved-tools-'));
    try {
      prepareMcpRegistration(
        { home, cwd: home },
        {
          action: 'add',
          registration: { name: 'fixture', transport: 'http', url: 'https://fixture.invalid/mcp' },
        },
      ).publish();
      const checkedAt = Date.now();
      const generation = 'a'.repeat(64);
      const editor = openEditor(home, {
        mcpRead: async (_signal, request) => {
          const page = await readMcpManagementView({ home, cwd: home }, request);
          return {
            ...page,
            registrations: page.registrations.map((row) => ({
              ...row,
              lastCheck: 'complete' as const,
              checkedAt,
              tools: 2,
              display: {
                generation,
                checkedAt,
                rows: [
                  { digest: 'b'.repeat(64), id: 'fixture__docs', name: 'docs' },
                  { digest: 'c'.repeat(64), reason: 'withheld' as const },
                ],
              },
            })),
          };
        },
      });
      try {
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/fixture'));
        editor.enter();
        for (let i = 0; i < 10 && editor.rows().highlighted !== 'tools'; i++) editor.down();
        expect(editor.rows().highlighted).toBe('tools');
        editor.enter();
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('tool/' + generation + '/0'));
        expect(editor.rows().all.join(' ')).toContain('Name withheld');
        editor.enter();
        expect(editor.step().spec.name).toBe('Tool details');
        const detail = editor.body().join(' ');
        expect(detail).toMatch(/Checked - \d{4}-\d\d-\d\d \d\d:\d\d UTC/u);
        expect(detail).toContain('Not attached');
        editor.back();
        editor.down();
        editor.enter();
        expect(editor.body().join(' ')).toContain('No selection from this row');
        expect(editor.mcpTest).not.toHaveBeenCalled();
      } finally {
        editor.host.dispose();
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });
  it('distinguishes saved local tools from the effective project selection after withdrawal', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'mcp-scopes-'));
    try {
      const context = { home, cwd: join(home, 'project') };
      mkdirSync(context.cwd);
      prepareMcpRegistration(context, {
        action: 'add',
        registration: { name: 'local', transport: 'stdio', command: process.execPath },
      }).publish();
      const [row] = readMcpRegistrations(context);
      if (!row) throw new Error('Expected a local registration');
      const attach = async (scope: 'project' | 'operator') => {
        const target = await prepareMcpAttachmentTarget(context, row, scope);
        if (!target) throw new Error('Expected a reviewable local registration');
        return approveMcpAttachment(
          target,
          {
            identity: {
              protocolVersion: '2025-11-25',
              peerVersion: 'offline',
              toolListRevision: 0,
            },
            tools: [{ name: scope, inputSchema: { type: 'object' } }],
          },
          ['mcp_local_' + scope],
          undefined,
          () => undefined,
        );
      };
      await attach('operator');
      for (const disabled of [false, true]) {
        const editor = openEditor(home, {
          ...context,
          mcpRead: async (_signal, request) => {
            const page = await readMcpManagementView(context, request);
            return disabled
              ? {
                  ...page,
                  registrations: page.registrations.map((row) => ({
                    ...row,
                    state: 'disabled' as const,
                    attachment: 'review_required' as const,
                  })),
                }
              : page;
          },
        });
        try {
          await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/local'));
          const visible = editor.body().find((line) => line.includes('local'));
          expect(visible).toContain(disabled ? 'disabled' : 'approved');
          if (disabled) expect(visible).toContain('review required');
        } finally {
          editor.host.dispose();
        }
      }
      const revision = await attach('project');
      const inspect = async () => {
        const editor = openEditor(home, context);
        try {
          await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/local'));
          editor.enter();
          editor.enter();
          const content = editor.step().state.content;
          if (content.kind !== 'report') throw new Error('Expected registration details');
          expect(editor.mcpTest).not.toHaveBeenCalled();
          return content.lines.join(' ');
        } finally {
          editor.host.dispose();
        }
      };
      const before = await inspect();
      expect(before).toContain('Effective scope');
      expect(before).toContain('this project');
      expect(before).toContain('mcp_local_project');
      expect(before).toContain('mcp_local_operator');
      expect(before).not.toContain('Auto');
      withdrawMcpAttachment(context, 'local', 'project', revision, () => undefined);
      const after = await inspect();
      expect(after).toContain('Saved attachment: detached');
      expect(after).not.toContain('Effective scope');
      expect(after).not.toContain('mcp_local_project');
      expect(after).toContain('mcp_local_operator');
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

  it.each([
    ['approved', false, 'Auto saved'],
    ['none', false, 'Auto off'],
    ['approved', true, 'disabled'],
  ] as const)(
    'keeps network Auto state %s on a narrow terminal (disabled=%s)',
    async (unattended, disabled, expected) => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'mcp-network-'));
      try {
        prepareMcpRegistration(
          { cwd: home, home },
          {
            action: 'add',
            registration: {
              name: 'support-mcp-prod',
              transport: 'http',
              url: 'https://fixture.invalid/mcp',
            },
          },
        ).publish();
        const editor = openEditor(home, {
          mcpRead: async (_signal, request) => {
            const page = await readMcpManagementView({ cwd: home, home }, request);
            return {
              ...page,
              registrations: page.registrations.map((row) => ({
                ...row,
                ...(disabled ? { state: 'disabled' as const } : {}),
                attachment: 'approved' as const,
                attachmentScope: 'project' as const,
                unattended,
              })),
            };
          },
        });
        try {
          await vi.waitFor(() =>
            expect(editor.rows().highlighted).toBe('server/operator/support-mcp-prod'),
          );
          const line = editor.body().find((line) => line.includes('support-mcp-prod'));
          expect(line).toContain(expected);
          if (disabled) {
            expect(line).not.toContain('Auto allowed');
            editor.enter();
            editor.enter();
            const content = editor.step().state.content;
            if (content.kind !== 'report') throw new Error('Expected registration details');
            expect(content.lines.join(' ')).not.toContain('Auto allowed');
          }
        } finally {
          editor.host.dispose();
        }
      } finally {
        rmSync(home, { force: true, recursive: true });
      }
    },
  );

  it.each(['existing', 'fixture', 'retry'])(
    'reveals a new server after filtering by %s and preserves a matching search',
    async (filter) => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'mcp-filter-'));
      try {
        prepareMcpRegistration(
          { cwd: home, home },
          {
            action: 'add',
            registration: { name: 'existing-fixture', transport: 'stdio', command: 'fixture' },
          },
        ).publish();
        let fail = filter === 'retry';
        const editor = openEditor(home, {
          mcpRead: async (_signal, request) => {
            if (fail && request?.selection?.namespace === 'remote-fixture') {
              fail = false;
              throw new Error('offline');
            }
            return readMcpManagementView({ home, cwd: home }, request);
          },
        });
        try {
          await vi.waitFor(() =>
            expect(editor.rows().highlighted).toBe('server/operator/existing-fixture'),
          );
          const query = filter === 'retry' ? 'existing' : filter;
          editor.paste(query);
          editor.down();
          expect(editor.rows().highlighted).toBe('add');
          editor.enter();
          editor.back();
          expect(editor.step().state.filter).toBe(query);
          expect(editor.rows().highlighted).toBe('add');
          editor.enter();
          editor.enter();
          editor.paste('remote-fixture');
          editor.enter();
          editor.paste('https://fixture.invalid/mcp');
          editor.enter();
          editor.enter();
          await vi.waitFor(() => expect(editor.body().join(' ')).toContain('remote-fixture'));
          editor.enter();
          editor.approve();
          if (filter === 'retry') {
            await vi.waitFor(() => expect(editor.body().join(' ')).toContain('Retry'));
            editor.enter();
          }
          await vi.waitFor(() =>
            expect(editor.rows().highlighted).toBe('server/operator/remote-fixture'),
          );
          expect(editor.step().state.filter).toBe(filter === 'fixture' ? filter : '');
          expect(editor.rows().all.join(' ')).toContain('Review connection test');
          expect(editor.mcpTest).not.toHaveBeenCalled();
        } finally {
          editor.host.dispose();
        }
      } finally {
        rmSync(home, { force: true, recursive: true });
      }
    },
  );

  it.each(['withdrawn', 'suspended'] as const)(
    'fits the %s outcome and recovery after a failed save in both renderers',
    async (disposition) => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'mcp-partial-'));
      try {
        const registration = {
          name: 'team',
          transport: 'http',
          url: 'https://docs.example/mcp',
        } as const;
        prepareMcpRegistration({ cwd: home, home }, { action: 'add', registration }).publish();
        for (const auto of [false, true]) {
          const editor = openEditor(home, {
            mcpPrepare: () =>
              Promise.resolve({
                namespace: 'team',
                lines: ['Review change'],
                publish() {
                  throw new McpRegistrationRestrictedError(
                    home,
                    disposition,
                    new Error('fixture'),
                    auto,
                  );
                },
              }),
          });
          try {
            await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/team'));
            editor.enter();
            const action = disposition === 'withdrawn' ? 'remove' : 'disable';
            for (let n = 0; editor.rows().highlighted !== action && n < 20; n++) editor.down();
            expect(editor.rows().highlighted).toBe(action);
            editor.enter();
            if (action === 'remove') {
              expect(editor.rows().highlighted).toBe('keep');
              editor.down();
              editor.enter();
            }
            await vi.waitFor(() => expect(editor.body().join(' ')).toContain('Review change'));
            editor.enter();
            editor.approve();
            const { frame, notice } = editor.host.getSnapshot();
            expect(notice).toContain(disposition);
            if (auto) expect(notice).toContain('Auto');
            for (const renderer of ['alt', 'inline'] as const) {
              const drawn = popupBoxOf(
                frame,
                { renderer, color: false, size: { cols: 80, rows: 24 } },
                notice,
              ).rows.join(' ');
              expect(drawn).toContain(notice);
              expect(drawn).toContain('/mcp');
            }
          } finally {
            editor.host.dispose();
          }
        }
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
  it('lets an open popup remove the operator entry after a project collision', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-collision-popup-'));
    try {
      const cwd = join(home, 'project');
      const state = join(cwd, '.relavium');
      mkdirSync(state, { recursive: true });
      prepareMcpRegistration(
        { cwd, home },
        {
          action: 'add',
          registration: { name: 'files', transport: 'stdio', command: '/bin/echo' },
        },
      ).publish();
      const editor = openEditor(home, { cwd });
      try {
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/files'));
        const authored = join(state, 'project.toml');
        const text =
          '[[mcp_servers]]\nname = "files"\ntransport = "stdio"\ncommand = "/bin/echo"\n';
        writeFileSync(authored, text);
        editor.down();
        editor.down();
        expect(editor.rows().highlighted).toBe('refresh');
        editor.enter();
        await vi.waitFor(() =>
          expect(editor.rows().highlighted).toMatch(/^server\/operator\/legacy\//u),
        );
        expect(editor.body().join('\n')).toContain('MCP registration collision.');
        editor.enter();
        expect(editor.rows().all).toEqual([
          'Connection details',
          'Disable registration',
          'Remove registration',
        ]);
        editor.down();
        editor.down();
        editor.enter();
        expect(editor.rows().highlighted).toBe('keep');
        editor.down();
        editor.enter();
        await vi.waitFor(() =>
          expect(editor.body().join('\n')).toContain('remove - files - operator'),
        );
        editor.enter();
        editor.approve();
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/project/files'));
        expect(editor.host.getSnapshot().notice).toContain('MCP registration removed');
        expect(editor.mcpTest).not.toHaveBeenCalled();
        expect(readFileSync(authored, 'utf8')).toBe(text);
      } finally {
        editor.host.dispose();
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });
  it('cancels an entered test without rejecting invocation-owned work', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-test-cancel-'));
    try {
      prepareMcpRegistration(
        { cwd: home, home },
        {
          action: 'add',
          registration: { name: 'fixture', transport: 'http', url: 'https://fixture.invalid/mcp' },
        },
      ).publish();
      const failure = vi.fn();
      const runEntered = vi.fn();
      const runCancelled = vi.fn();
      const mcpRead = discoveryPage(home, 'fixture', () => 1);
      const editor = openEditor(home, {
        mcpRead,
        workOwner: {
          enter: (operation) =>
            operation().catch((error: unknown) => {
              failure(error);
              throw error;
            }),
          failure,
        },
        mcpTest: () =>
          Promise.resolve({
            lines: ['Review this test fixture.'],
            destinationLines: ['Test fixture.'],
            run: (signal) =>
              new Promise<never>((_resolve, reject) => {
                runEntered();
                signal.addEventListener(
                  'abort',
                  () => {
                    runCancelled();
                    const reason: unknown = signal.reason;
                    reject(
                      reason instanceof Error ? reason : new Error('Expected an abort reason.'),
                    );
                  },
                  { once: true },
                );
              }),
          }),
      });
      try {
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('server/operator/fixture'));
        editor.enter();
        editor.down();
        editor.enter();
        await vi.waitFor(() => expect(editor.body()).toContain('Review this test fixture.'));
        editor.enter();
        editor.approve();
        await vi.waitFor(() => expect(runEntered).toHaveBeenCalledOnce());
        editor.back();
        await vi.waitFor(() => expect(runCancelled).toHaveBeenCalledOnce());
        expect(editor.step().spec.name).toBe('Registration');
        expect(failure).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(mcpRead).toHaveBeenCalledTimes(2));
        await vi.waitFor(() => expect(editor.rows().highlighted).toBe('overview'));
        editor.enter();
        expect(editor.body()).toContain('Discovered tools: 1');
      } finally {
        editor.host.dispose();
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

  it.each([false, true])('refreshes the tested row (retry=%s)', async (retry) => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-test-refresh-'));
    try {
      for (const name of ['other-fixture', 'tested-fixture'])
        prepareMcpRegistration(
          { cwd: home, home },
          {
            action: 'add',
            registration: { name, transport: 'http', url: 'https://fixture.invalid/mcp' },
          },
        ).publish();
      let saved = 1;
      const mcpRead = discoveryPage(home, 'tested-fixture', () => saved);
      const editor = openEditor(home, {
        mcpRead,
        mcpTest: () =>
          Promise.resolve({
            lines: ['Review this test fixture.'],
            destinationLines: ['Test fixture.'],
            run: () => {
              saved = 2;
              return Promise.resolve({
                discovery: 'complete',
                authentication: 'none',
                tools: 3,
                skipped: 0,
                cached: true,
              });
            },
          }),
      });
      try {
        await vi.waitFor(() =>
          expect(editor.rows().highlighted).toBe('server/operator/other-fixture'),
        );
        editor.paste('fixture');
        editor.down();
        editor.enter();
        expect(editor.rows().all).toContain(
          'Connection and discovery details Discovery complete · 1 tool',
        );
        editor.down();
        editor.enter();
        await vi.waitFor(() => expect(editor.body()).toContain('Review this test fixture.'));
        editor.enter();
        editor.approve();
        await vi.waitFor(() =>
          expect(editor.body()).toContain('Complete discovery saved locally.'),
        );
        expect(mcpRead).toHaveBeenCalledOnce();

        if (retry) mcpRead.mockRejectedValueOnce(new Error('offline'));
        editor.back();
        if (retry) {
          await vi.waitFor(() => expect(editor.rows().all).toContain('Retry local read'));
          editor.enter();
          await vi.waitFor(() =>
            expect(editor.rows().highlighted).toBe('server/operator/tested-fixture'),
          );
          editor.enter();
        }
        await vi.waitFor(() =>
          expect(editor.rows().all).toContain(
            'Connection and discovery details Discovery complete · 2 tools',
          ),
        );
        expect(mcpRead).toHaveBeenLastCalledWith(expect.any(AbortSignal), {
          inspectRetired: true,
          offset: 0,
          selection: { namespace: 'tested-fixture', source: 'operator' },
        });
        expect(editor.rows().highlighted).toBe('overview');
        editor.enter();
        expect(editor.step().spec.name).toBe('Details');
        expect(editor.body()).toContain('Discovered tools: 2');
        editor.back();
        editor.back();
        expect(editor.step().state.filter).toBe('fixture');
        expect(editor.rows().highlighted).toBe('server/operator/tested-fixture');
      } finally {
        editor.host.dispose();
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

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
      expect(editor.rows().highlighted).toBe('default');
      editor.down();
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
      editor.down();
      editor.down();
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
      expect(editor.rows().highlighted).toBe('default');
      editor.down();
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

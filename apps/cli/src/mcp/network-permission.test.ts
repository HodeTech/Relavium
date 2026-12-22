import {
  symlinkSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { reviewScreen } from '../render/tui/tool-review-view.js';
import { networkDisclosure } from './network-disclosure.js';
import { offlineMcpEndpoint } from './network-fixture.test-support.js';
import { startMcpClient, type McpDiscovery } from '@relavium/mcp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { createOperatorSettingsPort } from '../popups/operator-settings-port.js';
import { ENTER, DOWN, settingsRig } from '../popups/settings.test-support.js';
import { currentStep } from '../popups/popup-reducer.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import * as discoveryCache from './discovery-cache.js';
import * as authority from './authority-store.js';
import * as config from '../config/load.js';
import * as custody from './network-custody.js';
import * as servers from '../engine/mcp-servers.js';
import * as owned from '../instructions/owned-state.js';
import { browseTools } from '../popups/mcp-tool-browser.js';
import { mcpDiscoveryKey, readMcpToolDisplay, retainMcpDiscovery } from './discovery-cache.js';
import { readMcpManagementView } from './management-view.js';
import { prepareMcpConnectionReview } from './connection-review.js';
import { prepareMcpAttachmentReview } from './attachment-review.js';
import { captureChatAccess } from './chat-access.js';
import { networkScopeLines, prepareMcpAutoReview, networkReviewTools } from './network-review.js';
import {
  prepareSearchChoice,
  projectSearch,
  selectedSearchCurrent,
} from '../web/project-search.js';
import { prepareMcpRegistration } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  approveMcpAttachment,
  mcpAttachmentVersion,
  inspectMcpAttachment,
  mcpLiveToolProofs,
  withdrawMcpAttachment,
} from './attachment-authority.js';
import {
  currentMcpAttachmentTarget,
  GUIDED_SEARCH_ENDPOINT,
  prepareNetworkAttachmentTarget,
  type NetworkMcpProfiles,
  type NetworkMcpPurpose,
} from './attachment-target.js';
import {
  networkAutoPermission,
  permittedNetworkTools,
  prepareNetworkAuto,
  withdrawNetworkAuto,
} from './network-permission.js';
import { prepareMcpRegistrationReview } from './registration-review.js';
import { readMcpRegistrations } from './registrations.js';
import { autoSubject } from './attachment-records.js';
import { mcpToolRetirements } from './tool-retirement.js';

const discovery: McpDiscovery = {
  identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
  tools: ['lookup', 'publish', 'web_search_exa'].map((name) => ({
    name,
    inputSchema: { type: 'object' },
  })),
};
const accept = () => {};
const recipients = { proof: 'f'.repeat(64), current: () => true };
const registration = { name: 'team', transport: 'http', url: 'https://docs.example/mcp' } as const;
const lookup = 'mcp_team_lookup';
const publish = 'mcp_team_publish';
const search = 'mcp_team_web_search_exa';

describe.skipIf(process.platform === 'win32')(
  'independent network MCP decisions in the owned operator store',
  () => {
    let home: string;
    let context: { home: string; cwd: string };
    let profiles: NetworkMcpProfiles;
    beforeEach(async () => {
      await preparePermissionState();
      home = mkdtempSync(join(tmpdir(), 'network-permission-'));
      context = { home, cwd: join(home, 'work') };
      mkdirSync(context.cwd);
      profiles = {
        current: () => true,
        enabled: (transport, local, bearer) => transport === 'http' && !local && !bearer,
        guidedSchema:
          mcpLiveToolProofs('team', discovery).find((t) => t.id === search)?.schema ?? '',
      };
      prepareMcpRegistration(context, { action: 'add', registration }).publish();
    });
    afterEach(() => {
      vi.restoreAllMocks();
      rmSync(home, { recursive: true, force: true });
    });
    const target = (
      scope: 'project' | 'operator' = 'project',
      purpose: NetworkMcpPurpose = 'tools',
    ) => {
      const [entry] = readMcpRegistrations(context);
      if (!entry) throw new Error('missing fixture');
      const value = prepareNetworkAttachmentTarget(context, entry, scope, profiles, purpose);
      if (!value) throw new Error('no target');
      return value;
    };
    it('discloses exact-only SSE POST when Bearer has no separate path', () => {
      const base = target();
      const endpoint = 'https://team.example/events';
      const selected: typeof base = {
        ...base,
        entry: {
          ...base.entry,
          registration: { ...registration, transport: 'sse', url: endpoint },
        },
        network: { ...base.network, endpoint, bindingVersion: 'a'.repeat(64) },
      };
      expect(networkScopeLines(selected).join(' ')).toContain('SSE POST · Exact stream URL only.');
      const preview = networkDisclosure(
        lookup,
        selected,
        'lookup',
        {},
        { ...recipients, labels: ['Approved model'] },
      );
      if (preview.kind !== 'operation') throw new Error('missing private review');
      expect(preview.fields).toContainEqual({
        name: 'Send',
        value: 'POST ' + endpoint + ' (exact URL only)',
      });
    });
    it.each([true, false])(
      'separates the SSE stream from the POST route in private review (bound %s)',
      (bound) => {
        const base = target();
        const endpoint = 'https://team.example/events';
        const selected: typeof base = {
          ...base,
          entry: {
            ...base.entry,
            registration: { ...registration, transport: 'sse', url: endpoint },
          },
          network: {
            ...base.network,
            endpoint,
            ...(bound ? { bindingVersion: 'a'.repeat(64), continuationPath: '/messages' } : {}),
          },
        };
        const lines = networkScopeLines(selected).join(' ');
        expect(lines).toContain(
          bound ? 'SSE POST · "/messages"' : 'SSE POST · Server selects a path on the same origin.',
        );
        const preview = networkDisclosure(
          lookup,
          selected,
          'lookup',
          { query: 'release notes' },
          { ...recipients, labels: ['Approved model'] },
        );
        if (preview.kind !== 'operation') throw new Error('missing private review');
        expect(preview.fields).toEqual(
          expect.arrayContaining([
            { name: 'Stream', value: endpoint },
            {
              name: 'Send',
              value: bound
                ? 'POST https://team.example/messages (approved path)'
                : 'POST to a server-selected path on https://team.example',
            },
          ]),
        );
        expect(JSON.stringify(preview)).not.toContain('a'.repeat(64));
      },
    );
    it('pins the send origin, effect and recipients on later MCP approval pages', async () => {
      const base = target();
      const endpoint = 'https://team.example:8443/mcp';
      const privateReview = networkDisclosure(
        lookup,
        {
          ...base,
          entry: { ...base.entry, registration: { ...registration, url: endpoint } },
          network: { ...base.network, endpoint },
        },
        'lookup',
        { query: 'guide '.repeat(300) },
        { ...recipients, labels: ['Main', 'Fallback'] },
      );
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const answer = store.requestApproval(
        { toolId: lookup, action: 'egress', preview: {} },
        false,
        undefined,
        { callId: 'long', preview: { kind: 'operation', fields: [] }, privateReview },
      );
      const snapshot = store.getSnapshot();
      if (!snapshot.review) throw new Error('missing review');
      const view = reviewScreen(
        {
          ...snapshot,
          review: { ...snapshot.review, screen: 'full', cursor: { line: 5, offset: 0 } },
        },
        { cols: 80, rows: 24 },
        false,
      );
      const title = view.chrome?.header.join(' ');
      expect(title).toContain('2 models');
      expect(title).toContain('team.example:8443');
      expect(title).toContain('May change remote data');
      store.answerApproval({ outcome: 'reject' });
      await answer;
    });
    it('limits complete network IDs to 64 in attachment, Auto and existing grants without truncation', () => {
      const selected = target();
      const prefix = 'mcp_team_';
      const name = 'find_' + 'a'.repeat(64 - prefix.length - 5);
      const listing = {
        ...discovery,
        tools: [name, name + 'a'].map((name) => ({ name, inputSchema: { type: 'object' } })),
      };
      const allowed = prefix + name;
      const review = networkReviewTools(selected, listing);
      expect(review.omitted).toBe(1);
      expect(review.tools.map((t) => t.id)).toEqual([allowed]);
      const revision = approveMcpAttachment(
        selected,
        listing,
        [allowed, allowed + 'a'],
        undefined,
        accept,
      );
      expect(permittedNetworkTools(selected, revision)).toEqual([allowed]);
      expect(prepareNetworkAuto(selected, revision, recipients, { isTTY: true }).offered).toEqual([
        allowed,
      ]);
    });
    const grant = () => {
      const selected = target();
      const version = approveMcpAttachment(
        selected,
        discovery,
        [lookup, publish],
        undefined,
        accept,
      );
      const prepare = () => prepareNetworkAuto(selected, version, recipients, { isTTY: true });
      const auto = prepare().review([lookup]).publish(accept);
      return {
        selected,
        version,
        prepare,
        auto,
        read: () =>
          permittedNetworkTools(selected, version, { version: auto, recipients: recipients.proof }),
      };
    };
    it('admits the first project-only attachment listing without creating operator state during review', async () => {
      const fresh = join(home, 'fresh');
      mkdirSync(fresh, { mode: 0o700 });
      const project = join(context.cwd, '.relavium');
      mkdirSync(project);
      writeFileSync(
        join(project, 'project.toml'),
        '[[mcp_servers]]\nname="team"\ntransport="http"\nurl="https://docs.example/mcp"\n',
      );
      const { resolve, start, methods } = offlineMcpEndpoint(discovery);
      const review = await prepareMcpAttachmentReview(
        { cwd: context.cwd, home: fresh },
        { source: 'project', namespace: 'team' },
        'project',
        { assertAdmitting: accept },
        profiles,
      );
      const root = join(fresh, '.relavium');
      expect(existsSync(root)).toBe(false);
      await expect(review.discover(new AbortController().signal)).resolves.toEqual([
        lookup,
        publish,
        search,
      ]);
      expect(resolve).toHaveBeenCalled();
      expect(start).toHaveBeenCalled();
      expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/list']);
      expect(existsSync(root)).toBe(true);
      expect(existsSync(join(root, 'config.toml'))).toBe(false);
    });
    it('keeps an exact subset and checks both approvals after a second terminal changes it', () => {
      const { selected, version, prepare, auto, read } = grant();
      expect(read()).toEqual([lookup]);
      expect(permittedNetworkTools(selected, version)).toEqual([lookup, publish]);
      expect(
        permittedNetworkTools(selected, version, { version: auto, recipients: 'e'.repeat(64) }),
      ).toEqual([]);
      expect(() => prepareNetworkAuto(selected, version, recipients, {})).toThrow();
      for (const ids of [[], [search], [lookup, lookup]])
        expect(() => prepare().review(ids)).toThrow();
      const original = [publish];
      const pending = prepare().review(original);
      original.push(lookup);
      expect(pending.selected).toEqual([publish]);
      const off = withdrawNetworkAuto({ ...context }, 'team', 'project', auto, accept);
      expect(read()).toEqual([]);
      expect(permittedNetworkTools(selected, version)).toEqual([lookup, publish]);
      expect(() => pending.publish(accept)).toThrow();
      expect(() => withdrawNetworkAuto(context, 'team', 'project', auto, accept)).toThrow();
      expect(networkAutoPermission(context, 'team', 'project')).toMatchObject({
        state: 'off',
        version: off,
      });
      const second = prepare().review([lookup]).publish(accept);
      expect(read()).toEqual([]);
      expect(
        permittedNetworkTools(selected, version, { version: second, recipients: recipients.proof }),
      ).toEqual([lookup]);
    });
    it.each(['attachment', 'auto', 'attachment-oversize', 'auto-oversize', 'unsafe'] as const)(
      'isolates a corrupt %s marker and allows safe withdrawal',
      async (kind) => {
        const { selected, version, auto, read } = grant();
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { ...registration, name: 'other' },
        }).publish();
        const folder = join(home, '.relavium', 'mcp-attachment-anchors-v1');
        const path = join(
          folder,
          kind.startsWith('auto') ? autoSubject(selected.subject).subject : selected.subject,
        );
        if (kind === 'unsafe') {
          rmSync(path);
          symlinkSync(join(folder, autoSubject(selected.subject).subject), path);
        } else if (kind.endsWith('-oversize')) writeFileSync(path, 'a'.repeat(64) + '\n');
        else writeFileSync(path, 'broken');
        const view = await readMcpManagementView(
          context,
          {},
          {
            profiles,
            tty: { isTTY: true },
            recipients: () => ({ ...recipients, labels: ['Model'] }),
          },
        );
        expect(view.registrations.find((r) => r.serverId === 'other')?.attachment).toBe('detached');
        const row = view.registrations.find((r) => r.serverId === 'team');
        if (kind === 'unsafe') {
          expect(row?.attachment).toBe('repair_required');
          expect(() =>
            withdrawMcpAttachment(context, 'team', 'project', version, accept),
          ).toThrow();
          return;
        }
        expect(read()).toEqual([]);
        const saved = row?.attachments[0];
        if (!saved?.auto) throw new Error('Missing withdrawal details');
        expect(saved.auto.state).toBe('review_required');
        if (kind.startsWith('auto')) {
          expect(saved.auto.version).not.toBe(auto);
          expect(() => withdrawNetworkAuto(context, 'team', 'project', auto, accept)).toThrow();
          withdrawNetworkAuto(context, 'team', 'project', saved.auto.version, accept);
          expect(permittedNetworkTools(selected, version)).toEqual([lookup, publish]);
        } else {
          expect(saved.revision).not.toBe(version);
          expect(() =>
            withdrawMcpAttachment(context, 'team', 'project', version, accept),
          ).toThrow();
          withdrawMcpAttachment(context, 'team', 'project', saved.revision, accept);
          expect(inspectMcpAttachment(context, 'team', 'project')?.state).toBe('withdrawn');
        }
        expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
      },
    );
    it('reads an approved page as a batch and refreshes every proof on the next view', async () => {
      for (const name of ['second', 'third', 'fourth'])
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { ...registration, name },
        }).publish();
      const access = {
        profiles,
        tty: { isTTY: true },
        recipients: () => ({ ...recipients, labels: ['Approved model'] }),
      };
      for (const row of readMcpRegistrations(context)) {
        const selected = prepareNetworkAttachmentTarget(context, row, 'project', profiles, 'tools');
        if (!selected) throw new Error('missing attachment');
        const tool = 'mcp_' + selected.id + '_lookup';
        const version = approveMcpAttachment(selected, discovery, [tool], undefined, accept);
        prepareNetworkAuto(selected, version, recipients, access.tty)
          .review([tool])
          .publish(accept);
      }
      const store = vi.spyOn(authority, 'withLocalMcpAuthority');
      const load = vi.spyOn(config, 'readConfigRevision');
      const view = () =>
        readMcpManagementView(context, {}, access).then((v) =>
          v.registrations.map((r) => r.unattended),
        );
      expect(await view()).toEqual(Array(4).fill('approved'));
      expect(store).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledTimes(1);
      const file = join(home, '.relavium', 'config.toml');
      writeFileSync(file, readFileSync(file, 'utf8').replace('docs.example', 'other.example'));
      expect(await view()).toEqual(['review_required', 'approved', 'approved', 'approved']);
      expect(store).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenCalledTimes(2);
    });
    it('keeps saved Auto withdrawable when recipients or profile cannot be verified', async () => {
      const { selected, version, auto } = grant();
      const unavailable = (): never => {
        throw new Error('unavailable');
      };
      const plan = { ...recipients, labels: ['Approved model'] };
      for (const access of [
        { profiles, recipients: unavailable },
        { profiles, recipients: () => ({ ...plan, current: unavailable }) },
        { profiles, recipients: () => ({ ...plan, labels: [] }) },
        { profiles, recipients: () => ({ ...plan, labels: [' '] }) },
        { profiles: { ...profiles, current: unavailable }, recipients: () => plan },
        { profiles: { ...profiles, enabled: unavailable }, recipients: () => plan },
      ]) {
        const view = await readMcpManagementView(context, {}, { ...access, tty: { isTTY: true } });
        expect(view.registrations[0]).toMatchObject({
          unattended: 'review_required',
          attachments: [
            { revision: version, auto: { state: 'review_required', version: auto, ids: [lookup] } },
          ],
        });
      }
      withdrawNetworkAuto(context, selected.name, 'project', auto, accept);
      expect(permittedNetworkTools(selected, version)).toEqual([lookup, publish]);
    });
    it('binds MCP Auto grants to the reviewed model labels and a fresh reader', () => {
      const { version } = grant();
      const plan = { ...recipients, labels: ['Provider'] };
      let current: typeof plan | undefined;
      const review = () =>
        prepareMcpAutoReview(
          context,
          { namespace: 'team', source: 'operator', scope: 'project', revision: version },
          { profiles, tty: { isTTY: true }, recipients: () => current },
        );
      current = { ...plan, labels: [' '] };
      expect(review).toThrow();
      for (const next of [
        undefined,
        { ...plan, labels: ['Other'] },
        { ...plan, current: () => false },
      ]) {
        current = plan;
        const edit = review().review([lookup]);
        current = next;
        expect(() => edit.publish(accept)).toThrow();
      }
    });
    it('invalidates stale consent, retired tools, disabled registrations and changed policy', () => {
      const { selected, version, read, prepare } = grant();
      const pending = prepare().review([lookup]);
      mcpToolRetirements(context, { subject: selected.subject, token: version }).record(
        [lookup],
        accept,
      );
      expect(read()).toEqual([]);
      expect(permittedNetworkTools(selected, version)).toEqual([publish]);
      expect(() => pending.publish(accept)).toThrow();
      prepareMcpRegistration(context, { action: 'disable', name: 'team' }).publish();
      expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
      prepareMcpRegistration(context, { action: 'enable', name: 'team' }).publish();
      expect(currentMcpAttachmentTarget(selected)).toBe(false);
      expect(permittedNetworkTools(selected, version)).toEqual([]);
      profiles = { ...profiles, current: () => false };
      expect(() => target()).toThrow('no target');
    });
    it('never exposes the operator fallback through project withdrawal or a restored database', () => {
      const global = target('operator');
      const wider = approveMcpAttachment(global, discovery, [publish], undefined, accept);
      expect(permittedNetworkTools(global, wider)).toEqual([publish]);
      const { selected, version, read } = grant();
      expect(permittedNetworkTools(global, wider)).toEqual([]);
      const db = join(home, '.relavium', 'mcp-authority.db');
      const snapshot = readFileSync(db);
      const withdrawn = withdrawMcpAttachment(context, 'team', 'project', version, accept);
      expect(read()).toEqual([]);
      expect(permittedNetworkTools(global, wider)).toEqual([]);
      const next = approveMcpAttachment(selected, discovery, [lookup, publish], withdrawn, accept);
      expect(permittedNetworkTools(selected, next)).toEqual([lookup, publish]);
      const stale = networkAutoPermission(context, 'team', 'project');
      expect(stale.state).toBe('off');
      expect(
        permittedNetworkTools(selected, next, {
          version: stale.version,
          recipients: recipients.proof,
        }),
      ).toEqual([]);
      writeFileSync(db, snapshot);
      expect(read()).toEqual([]);
      expect(permittedNetworkTools(global, wider)).toEqual([]);
    });
    it('refuses alternate sources, renamed projects and changes after a review', () => {
      const { selected, version, read, prepare } = grant();
      const pending = prepare().review([lookup]);
      const entry = selected.entry;
      expect(
        prepareNetworkAttachmentTarget(
          { ...context, configPath: join(home, '.relavium', 'config.toml') },
          entry,
          'project',
          profiles,
          'tools',
        ),
      ).toBeUndefined();
      expect(() =>
        pending.publish(() => {
          throw new Error('closed');
        }),
      ).toThrow('closed');
      expect(read()).toEqual([lookup]);
      renameSync(context.cwd, join(home, 'renamed'));
      mkdirSync(context.cwd);
      expect(read()).toEqual([]);
      expect(() => pending.publish(accept)).toThrow();
      expect(permittedNetworkTools(selected, version)).toEqual([]);
      expect(mcpAttachmentVersion(target())).toBeUndefined();
    });
    it('offers only unique supported tools and derives summaries without using descriptions', () => {
      const selected = target();
      const review = networkReviewTools(selected, {
        ...discovery,
        tools: [
          {
            name: 'lookup',
            description: 'untrusted',
            inputSchema: {
              type: 'object',
              properties: { topic: { type: 'string' } },
              required: ['topic'],
            },
          },
          { name: 'publish', inputSchema: { type: 'object' } },
          { name: 'publish', inputSchema: { type: 'object' } },
          { name: 'invalid', inputSchema: { type: 'object', oneOf: [] } },
        ],
      });
      expect(review.tools.map((tool) => tool.id)).toEqual([lookup]);
      expect(review.summaries.get(lookup)).toBe('1 input field, 1 required');
      expect(review.omitted).toBe(3);
    });
    it('separates original names from normalized IDs when reviewing Auto', () => {
      const selected = target();
      const listing = {
        ...discovery,
        tools: [{ name: 'docs.lookup', inputSchema: { type: 'object' } }],
      };
      const revision = approveMcpAttachment(
        selected,
        listing,
        ['mcp_team_docs_lookup'],
        undefined,
        accept,
      );
      const auto = prepareMcpAutoReview(
        context,
        { namespace: 'team', source: 'operator', scope: 'project', revision },
        {
          profiles,
          tty: { isTTY: true },
          recipients: () => ({ ...recipients, labels: ['Approved model'] }),
        },
      );
      expect(auto.describe('mcp_team_docs_lookup')).toContain('"docs.lookup"');
      expect(auto.lines.join(' ')).toContain('server may charge');
    });
    it.each(['duplicate', 'empty', 'unsupported', 'partial'] as const)(
      'handles %s through captured manager discovery',
      async (kind) => {
        const { read } = grant();
        const tools =
          kind === 'empty'
            ? []
            : kind === 'unsupported'
              ? [{ name: 'unsupported', inputSchema: { type: 'object', oneOf: [] } }]
              : [
                  { name: 'lookup', inputSchema: { type: 'object' } },
                  { name: 'lookup', inputSchema: { type: 'object', additionalProperties: false } },
                  { name: 'unsupported', inputSchema: { type: 'object', oneOf: [] } },
                  { name: 'publish', inputSchema: { type: 'object' } },
                ];
        vi.spyOn(servers, 'connectAgentMcp').mockImplementation(async () => {
          const client = await startMcpClient([
            {
              id: 'team',
              captureDiscovery: true,
              open: () =>
                Promise.resolve({
                  listTools: () => Promise.resolve(tools),
                  discoverTools: () => Promise.resolve({ tools, complete: kind !== 'partial' }),
                  discoveryIdentity: () => discovery.identity,
                  callTool: () => Promise.reject(new Error('unexpected call')),
                  close: () => Promise.resolve(),
                }),
            },
          ]);
          return { ...client, childPids: [] };
        });
        const review = await prepareMcpAttachmentReview(
          context,
          { namespace: 'team', source: 'operator' },
          'project',
          { assertAdmitting: accept },
          profiles,
        );
        const checked = review.discover(new AbortController().signal);
        if (kind === 'duplicate') {
          expect(await checked).toEqual([publish]);
          expect(review.omitted()).toBe(3);
        } else
          await expect(checked).rejects.toMatchObject({
            reason: kind === 'partial' ? 'discovery_incomplete' : 'no_eligible_tools',
            omitted: kind === 'unsupported' ? 1 : 0,
          });
        expect(read()).toEqual(kind === 'partial' ? [lookup] : []);
      },
    );

    it('keeps saved Auto separate from current chat eligibility on every browser read', async () => {
      const { selected } = grant();
      const entry = selected.entry;
      const partition = await mcpDiscoveryKey(context, entry);
      if (!partition) throw new Error('Missing fixture partition');
      expect(
        await retainMcpDiscovery(
          context,
          entry,
          partition,
          discovery,
          Date.now(),
          accept,
          () => true,
        ),
      ).toBe(true);
      const page = {
        selection: { namespace: 'team', source: entry.source },
        browser: true as const,
      };
      const ready = {
        mode: 'auto' as const,
        toolModel: true,
        autoAccepted: true,
        inRegistry: true,
      };
      const access = {
        profiles,
        tty: { isTTY: true },
        recipients: () => ({ ...recipients, labels: ['Model'] }),
      };
      const read = async (
        chat: Pick<
          import('./network-review.js').NetworkReviewAccess,
          'chat' | 'chatSnapshot' | 'networkTool' | 'guidedVersion'
        >,
      ) => {
        const item = (await readMcpManagementView(context, page, { ...access, ...chat }))
          .registrations[0];
        expect(item?.unattended).toBe('approved');
        if (!item) throw new Error('Missing fixture');
        const tools = browseTools(item);
        expect(tools.find((tool) => tool.id === publish)).toMatchObject({
          attached: true,
          auto: false,
          autoState: 'Off',
        });
        return tools.find((tool) => tool.id === lookup);
      };
      for (const [facts, reason] of [
        [
          { ...ready, mode: 'plan', toolModel: false, autoAccepted: false, inRegistry: false },
          'Plan mode',
        ],
        [{ ...ready, mode: 'ask' }, 'Ask mode'],
        [{ ...ready, mode: 'accept-edits' }, 'Accept edits mode'],
        [{ ...ready, toolModel: false }, 'Model lacks tools'],
        [{ ...ready, autoAccepted: false }, 'Review Auto risks'],
        [{ ...ready, inRegistry: false }, 'Refresh tools'],
      ] as const) {
        expect(await read({ chat: () => facts })).toMatchObject({
          auto: true,
          autoState: 'Saved',
          chatState: reason,
        });
      }
      expect(await read({ chat: () => ready, networkTool: () => false })).toMatchObject({
        autoState: 'Saved',
        chatState: 'Refresh tools',
      });
      expect(await read({ chat: () => ready, guidedVersion: () => 'guided' })).toMatchObject({
        autoState: 'Saved',
        chatState: 'Refresh tools',
      });
      let accepted = true;
      const advertise = vi.fn(() => [lookup]);
      const host = {
        get wiredTools() {
          return advertise();
        },
      };
      const chatSnapshot = vi.fn(() =>
        captureChatAccess(host, {
          mode: ready.mode,
          toolModel: true,
          autoAccepted: accepted,
        }),
      );
      await readMcpManagementView(context, {}, { ...access, chatSnapshot });
      expect(chatSnapshot).not.toHaveBeenCalled();
      expect(await read({ chatSnapshot })).toMatchObject({
        autoState: 'Allowed',
        chatState: 'Auto mode',
      });
      accepted = false;
      expect(await read({ chatSnapshot })).toMatchObject({
        autoState: 'Saved',
        chatState: 'Review Auto risks',
      });
      expect(chatSnapshot).toHaveBeenCalledTimes(2);
      expect(advertise).toHaveBeenCalledTimes(2);
      const fail = () => {
        throw new Error('Unavailable chat');
      };
      expect(await read({ chatSnapshot: fail, chat: () => ready })).toMatchObject({
        autoState: 'Saved',
      });
      expect(await read({ chat: fail })).toMatchObject({ autoState: 'Saved' });
      expect(await read({})).toMatchObject({ autoState: 'Saved' });
    });

    it.each([
      ['opaque', '2 known · 1 unknown', '1 known · 1 unknown', 'Unknown', 'Unknown'],
      ['attachment', 'Unknown', 'Unknown', 'Unknown', 'Unknown'],
      ['auto', '2', 'Unknown', 'Attached', 'Unknown'],
      ['off', '2', '0', 'Attached', 'Off'],
      ['detached', '0', '0', 'Not attached', 'Off'],
    ] as const)(
      'keeps unknown and verified tool decisions distinct in details and filters (%s)',
      async (scenario, attachedCount, autoCount, attachedState, autoState) => {
        const { selected, auto, version } = grant();
        const partition = await mcpDiscoveryKey(context, selected.entry);
        if (!partition) throw new Error('Missing fixture partition');
        const observation =
          scenario === 'opaque'
            ? {
                ...discovery,
                tools: [{ name: '[Ctrl+Y]', inputSchema: { type: 'object' } }, ...discovery.tools],
              }
            : discovery;
        expect(
          await retainMcpDiscovery(
            context,
            selected.entry,
            partition,
            observation,
            Date.now(),
            accept,
            () => true,
          ),
        ).toBe(true);
        if (scenario === 'off') withdrawNetworkAuto(context, 'team', 'project', auto, accept);
        if (scenario === 'detached')
          withdrawMcpAttachment(context, 'team', 'project', version, accept);
        if (scenario === 'attachment' || scenario === 'auto') {
          const folder = join(home, '.relavium', 'mcp-attachment-anchors-v1');
          const marker = join(
            folder,
            scenario === 'auto' ? autoSubject(selected.subject).subject : selected.subject,
          );
          if (scenario === 'auto') writeFileSync(marker, 'broken');
          else {
            rmSync(marker);
            symlinkSync(join(folder, autoSubject(selected.subject).subject), marker);
          }
        }
        const operator = createOperatorSettingsPort(
          createStartingModeRuntime(loadResolvedConfig(context), true),
          context.cwd,
          { configPath: undefined },
          accept,
          undefined,
          {
            network: {
              profiles,
              tty: { isTTY: true },
              recipients: () => ({ ...recipients, labels: ['Model'] }),
            },
          },
        );
        const rig = settingsRig();
        const key = (button: Parameters<typeof rig.press>[1] = ENTER) => {
          rig.settle();
          rig.press('', button);
        };
        try {
          rig.open({ operator }, 'mcp', 'home');
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe('server/operator/team'));
          key();
          key(DOWN);
          key(DOWN);
          key();
          await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('lookup'));
          const rows = rig.rows().all;
          expect(rows).toContain('Filter · Attached ' + attachedCount);
          expect(rows).toContain('Filter · Auto ' + autoCount);
          key();
          const frame = rig.host.getSnapshot().frame;
          const content = frame && currentStep(frame).state.content;
          const lines = content?.kind === 'report' ? content.lines.join(' ') : '';
          expect(lines).toContain('Saved - ' + attachedState);
          expect(lines).toContain('Auto - ' + autoState);
        } finally {
          rig.host.dispose();
        }
      },
    );
    it.each(['home', 'home-chat', 'standalone-chat'] as const)(
      '%s browses twelve saved tools, two attachments and one Auto choice without a connection',
      async (surface) => {
        const selected = target();
        const observed: McpDiscovery = {
          ...discovery,
          tools: [
            ...discovery.tools,
            ...Array.from({ length: 9 }, (_, i) => ({
              name: 'extra_' + i,
              inputSchema: { type: 'object' },
            })),
          ],
        };
        const token = approveMcpAttachment(
          selected,
          observed,
          [lookup, publish],
          undefined,
          accept,
        );
        prepareNetworkAuto(selected, token, recipients, { isTTY: true })
          .review([lookup])
          .publish(accept);
        const entry = selected.entry;
        const partition = await mcpDiscoveryKey(context, entry);
        if (!partition) throw new Error('missing partition');
        expect(
          await retainMcpDiscovery(
            context,
            entry,
            partition,
            observed,
            Date.now(),
            accept,
            () => true,
          ),
        ).toBe(true);
        const connect = vi
          .spyOn(servers, 'connectAgentMcp')
          .mockRejectedValue(new Error('unexpected connection'));
        const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
        const operator = createOperatorSettingsPort(
          runtime,
          context.cwd,
          { configPath: undefined },
          accept,
          undefined,
          {
            network: {
              profiles,
              tty: { isTTY: true },
              recipients: () => ({ ...recipients, labels: ['Approved model'] }),
            },
          },
        );
        const rig = settingsRig();
        const key = (button: Parameters<typeof rig.press>[1] = ENTER) => {
          rig.settle();
          rig.press('', button);
        };
        const details = () => {
          const frame = rig.host.getSnapshot().frame;
          if (!frame) return '';
          const content = currentStep(frame).state.content;
          return content.kind === 'report' ? content.lines.join(' ') : '';
        };
        try {
          rig.open({ operator }, 'mcp', surface);
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe('server/operator/team'));
          key();
          key(DOWN);
          key(DOWN);
          expect(rig.rows().highlighted).toBe('tools');
          key();
          await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('Filter · All 12'));
          expect(rig.rows().all.join(' ')).toContain('Filter · Attached 2');
          expect(rig.rows().all.join(' ')).toContain('Filter · Auto 1');
          key();
          expect(details()).toContain('mcp_team_lookup');
          expect(details()).toContain('Auto - Saved');
          expect(details()).not.toContain('Allowed');
          expect(details()).toContain('Check when connecting');
          key({ escape: true });
          rig.settle();
          rig.host.paste('extra_8');
          expect(rig.rows().all.join(' ')).toContain('extra_8');
          expect(rig.rows().all.join(' ')).not.toContain('lookup');
          key({ escape: true });
          expect(rig.rows().all.join(' ')).toContain('lookup');
          key({ escape: true });
          expect(rig.rows().all.join(' ')).toContain('Attach tools');
          expect(connect).not.toHaveBeenCalled();
          expect(permittedNetworkTools(selected, token)).toEqual([lookup, publish]);
        } finally {
          rig.host.dispose();
        }
      },
    );
    it.each(['home', 'home-chat', 'standalone-chat'] as const)(
      '%s manages distinct Auto consent without another connection',
      async (surface) => {
        const selected = target();
        const token = approveMcpAttachment(
          selected,
          discovery,
          [lookup, publish],
          undefined,
          accept,
        );
        const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
        const operator = createOperatorSettingsPort(
          runtime,
          context.cwd,
          { configPath: undefined },
          accept,
          undefined,
          {
            network: {
              profiles,
              tty: { isTTY: true },
              recipients: () => ({ ...recipients, labels: ['Approved model'] }),
            },
          },
        );
        const rig = settingsRig();
        const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
          rig.settle();
          rig.press(input, button);
        };
        const choose = (id: string) => {
          for (let n = 0; n < rig.rows().all.length && rig.rows().highlighted !== id; n++)
            key(DOWN);
          expect(rig.rows().highlighted).toBe(id);
          key();
        };
        const confirm = () => {
          const frame = rig.host.getSnapshot().frame;
          if (!frame) throw new Error('missing review');
          expect(currentStep(frame).state.content.kind).toBe('report');
          for (let i = 0; i < 8; i++) key(DOWN);
          key();
          key({ ctrl: true }, 'y');
        };
        try {
          expect(rig.open({ operator }, 'mcp', surface).opened).toBe(true);
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe('server/operator/team'));
          key();
          expect(rig.rows().all.join(' ')).toContain('this project');
          choose('auto/project');
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe(lookup));
          expect(rig.rows().all.join(' ')).toContain('0 selected');
          choose(lookup);
          choose('review');
          key({ escape: true });
          expect(rig.rows().all.join(' ')).toContain('1 selected');
          key({ ctrl: true }, 'y');
          expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
          expect(permittedNetworkTools(selected, token)).toEqual([lookup, publish]);
          choose('review');
          confirm();
          expect(rig.notifications.getSnapshot().current?.text).toContain('Refresh tools');
          await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('Stop Auto use'));
          expect(networkAutoPermission(context, 'team', 'project').value?.ids).toEqual([lookup]);
          choose('stop/project');
          confirm();
          await vi.waitFor(() =>
            expect(networkAutoPermission(context, 'team', 'project').state).toBe('off'),
          );
          expect(permittedNetworkTools(selected, token)).toEqual([lookup, publish]);
          await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('project · Auto off'));
          key();
          expect(rig.rows().highlighted).toBe('overview');
        } finally {
          rig.host.dispose();
        }
      },
    );
    it('starts a new discovery review after a conflicting publication without repeating discovery', async () => {
      const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
      const operator = createOperatorSettingsPort(
        runtime,
        context.cwd,
        { configPath: undefined },
        accept,
        undefined,
        {
          network: {
            profiles,
            tty: { isTTY: true },
            recipients: () => ({ ...recipients, labels: ['Approved model'] }),
          },
        },
      );
      const rig = settingsRig();
      const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
        rig.settle();
        rig.press(input, button);
      };
      const choose = (id: string) => {
        for (let i = 0; i < rig.rows().all.length && rig.rows().highlighted !== id; i++) key(DOWN);
        expect(rig.rows().highlighted).toBe(id);
        key();
      };
      const report = () => {
        const frame = rig.host.getSnapshot().frame;
        const content = frame && currentStep(frame).state.content;
        return content?.kind === 'report' ? content.lines.join(' ') : '';
      };
      const confirm = () => {
        for (let i = 0; i < 24; i++) key(DOWN);
        key();
        key({ ctrl: true }, 'y');
      };
      const endpoint = offlineMcpEndpoint(discovery);
      try {
        rig.open({ operator }, 'mcp', 'home');
        await vi.waitFor(() => expect(rig.rows().highlighted).toBe('server/operator/team'));
        key();
        choose('attach');
        choose('project');
        await vi.waitFor(() => expect(report()).toContain('grants no tool access'));
        expect(report()).toContain('This project only');
        confirm();
        await vi.waitFor(() => expect(rig.rows().highlighted).toBe(lookup));
        choose(lookup);
        choose('review');
        expect(report()).toContain(lookup);
        key({ escape: true });
        key({ ctrl: true }, 'y');
        expect(inspectMcpAttachment(context, 'team', 'project')).toBeUndefined();
        expect(endpoint.methods.filter((m) => m === 'tools/list')).toHaveLength(1);
        choose('review');
        const { version } = grant();
        confirm();
        await vi.waitFor(() => expect(report()).toContain('changed'));
        key({ escape: true });
        await vi.waitFor(() => expect(report()).toContain('grants no tool access'));
        expect(endpoint.methods.filter((m) => m === 'tools/list')).toHaveLength(2);
        const current = inspectMcpAttachment(context, 'team', 'project');
        expect(current).toMatchObject({ token: version });
        confirm();
        await vi.waitFor(() => expect(rig.rows().highlighted).toBe(lookup));
        choose(lookup);
        choose('review');
        expect(report()).toContain('End its dependent Auto access.');
        confirm();
        await vi.waitFor(() =>
          expect(networkAutoPermission(context, 'team', 'project').state).toBe('off'),
        );
      } finally {
        rig.host.dispose();
      }
    });
    it.each(['attach', 'test', 'first'] as const)(
      'reloads the parent after uncached discovery changes a grant via %s',
      async (action) => {
        const selected = target();
        const approve = () => {
          const revision = approveMcpAttachment(
            selected,
            discovery,
            [lookup, publish],
            undefined,
            accept,
          );
          prepareNetworkAuto(selected, revision, recipients, { isTTY: true })
            .review([lookup])
            .publish(accept);
        };
        if (action !== 'first') approve();
        const listing = {
          identity: discovery.identity,
          tools: action === 'first' ? discovery.tools : [],
          hasUnadmittedTools: true as const,
          omittedCount: 1,
        };
        const connect = vi.spyOn(servers, 'connectAgentMcp').mockImplementation(() => {
          if (action === 'first') approve();
          return Promise.resolve({
            capability: { call: () => Promise.reject(new Error('unexpected tool call')) },
            childPids: [],
            toolDefs: [],
            skipped: [{ server: 'team', name: 'unsupported', reason: 'unsupported' }],
            toolIdsByServer: new Map(),
            readDiscovery: () => listing,
            close: () => Promise.resolve(),
          });
        });
        const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
        const operator = createOperatorSettingsPort(
          runtime,
          context.cwd,
          { configPath: undefined },
          accept,
          undefined,
          {
            network: {
              profiles,
              tty: { isTTY: true },
              recipients: () => ({ ...recipients, labels: ['Approved model'] }),
            },
          },
        );
        const rig = settingsRig();
        const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
          rig.settle();
          rig.press(input, button);
        };
        const report = () => {
          const frame = rig.host.getSnapshot().frame;
          if (!frame) return '';
          const content = currentStep(frame).state.content;
          return content.kind === 'report' ? content.lines.join(' ') : '';
        };
        try {
          rig.open({ operator }, 'mcp', 'home');
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe('server/operator/team'));
          key();
          if (action !== 'first') expect(rig.rows().all.join(' ')).toContain('Allow in Auto ·');
          const open = action === 'first' ? 'test' : action;
          for (let i = 0; i < rig.rows().all.length && rig.rows().highlighted !== open; i++)
            key(DOWN);
          expect(rig.rows().highlighted).toBe(open);
          key();
          if (action === 'attach') {
            vi.spyOn(discoveryCache, 'mcpDiscoveryInvalidation').mockReturnValue(() => false);
            key();
          }
          await vi.waitFor(() => expect(report()).toContain('grants no tool access'));
          for (let i = 0; i < 24; i++) key(DOWN);
          key();
          key({ ctrl: true }, 'y');
          await vi.waitFor(() =>
            expect(report()).toContain(
              action === 'attach' ? 'No eligible tools. 1 unavailable' : 'Discovery: partial',
            ),
          );
          if (action === 'attach') {
            expect(rig.notifications.getSnapshot().current?.text).toContain('Older MCP check');
            key({ escape: true });
            key({ escape: true });
          }
          key({ escape: true });
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe('overview'));
          if (action === 'first') {
            expect(rig.rows().all.join(' ')).toContain('Stop Auto use');
            key();
            expect(report()).toContain('Auto saved');
            expect(report()).not.toContain('Effective');
            return;
          }
          expect(rig.rows().all.join(' ')).not.toContain('Allow in Auto ·');
          key();
          expect(report()).not.toContain('Auto allowed');
          expect(report()).toMatch(/mcp_team_publish . Auto off/u);
          expect(report()).toMatch(/mcp_team_lookup . Auto needs review/u);
          expect(report()).toContain('needs review');
          key({ escape: true });
          for (
            let i = 0;
            i < rig.rows().all.length && rig.rows().highlighted !== 'stop/project';
            i++
          )
            key(DOWN);
          key();
          key();
          key({ ctrl: true }, 'y');
          await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('Auto off'));
          key();
          expect(rig.rows().highlighted).toBe('overview');
          key();
          expect(report()).toContain('Auto off');
          expect(report()).not.toContain('Auto needs review');
          expect(connect).toHaveBeenCalledOnce();
        } finally {
          rig.host.dispose();
        }
      },
    );

    it.each(['disable', 'remove', 'add'] as const)(
      'checks saved network decisions on %s after a direct config edit',
      (action) => {
        const { prepare } = grant();
        const file = join(home, '.relavium', 'config.toml');
        const local = { name: 'team', transport: 'stdio', command: process.execPath } as const;
        writeFileSync(
          file,
          action === 'add'
            ? ''
            : '[[mcp_servers]]\nname="team"\ntransport="stdio"\ncommand=' +
                JSON.stringify(process.execPath) +
                '\n',
        );
        const change =
          action === 'add' ? { action, registration: local } : { action, name: 'team' };
        const draft = () => prepareMcpRegistration(context, change);
        const review = () =>
          prepareMcpRegistrationReview(
            context,
            action === 'add'
              ? {
                  action,
                  name: 'team',
                  transport: 'stdio',
                  target: process.execPath,
                }
              : { action, selection: { namespace: 'team', source: 'operator' } },
          );
        const dry = draft();
        const pending = review();
        expect(pending.lines.join(' ')).toContain('withdraws dependent Auto');
        const saved = networkAutoPermission(context, 'team', 'project');
        withdrawNetworkAuto(context, 'team', 'project', saved.version, accept);
        expect(draft().revision).not.toBe(dry.revision);
        expect(() => pending.publish(accept)).toThrow();
        expect(() => prepare()).toThrow();
      },
    );
    it.each(['disable', 'edit', 'add'] as const)(
      'withdraws a prior network grant on managed %s despite a manual transport change',
      (action) => {
        grant();
        const file = join(home, '.relavium', 'config.toml');
        writeFileSync(
          file,
          action === 'add'
            ? ''
            : '[[mcp_servers]]\nname="team"\ntransport="stdio"\ncommand="program"\n',
        );
        const draft = prepareMcpRegistration(
          context,
          action === 'disable'
            ? { action, name: 'team' }
            : {
                action,
                registration: { name: 'team', transport: 'stdio', command: process.execPath },
              },
        );
        draft.publish();
        expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
      },
    );
    it.each([false, true])(
      'reconciles a completed listing only against its original binding (rotated=%s)',
      async (rotated) => {
        prepareMcpRegistration(context, {
          action: 'edit',
          registration: { ...registration, auth: { mode: 'bearer', secret: 'offline' } },
        }).publish();
        profiles = { ...profiles, enabled: () => true };
        let version = 'a'.repeat(64);
        vi.spyOn(custody, 'inspectMcpNetworkCredential').mockImplementation(() => ({
          destinationApproved: true,
          revision: 1,
          ready: true,
          cleanupPending: false,
          bindingVersion: version,
          mutationVersion: version,
        }));
        const check = await prepareMcpConnectionReview(
          context,
          { namespace: 'team', source: 'operator' },
          { assertAdmitting: accept },
        );
        let current: ReturnType<typeof grant> | undefined;
        const observed = {
          ...discovery,
          tools: discovery.tools.filter((t) => t.name !== 'lookup'),
        };
        vi.spyOn(servers, 'connectAgentMcp').mockImplementation(() => {
          if (rotated) version = 'b'.repeat(64);
          current = grant();
          return Promise.resolve({
            capability: { call: () => Promise.reject(new Error('unexpected call')) },
            childPids: [],
            toolDefs: [],
            skipped: [],
            toolIdsByServer: new Map(),
            readDiscovery: () => observed,
            close: () => Promise.resolve(),
          });
        });
        const result = check.run(new AbortController().signal);
        if (rotated) await expect(result).rejects.toMatchObject({ reason: 'conflict' });
        else await result;
        expect(current?.read()).toEqual(rotated ? [lookup] : []);
      },
    );
    it.each(['add', 'disable', 'remove'] as const)(
      'reports the durable restriction when %s loses a late config race',
      (action) => {
        grant();
        const file = join(home, '.relavium', 'config.toml');
        if (action === 'add') writeFileSync(file, '');
        const draft = prepareMcpRegistration(
          context,
          action === 'add' ? { action, registration } : { action, name: 'team' },
        );
        const competing = '# another operator saved during publication\n';
        let written = false;
        const change = () =>
          draft.publish(() => {
            if (!written && networkAutoPermission(context, 'team', 'project').state === 'off') {
              written = true;
              writeFileSync(file, competing);
            }
          });
        let failure: unknown;
        try {
          change();
        } catch (error) {
          failure = error;
        }
        expect(failure).toMatchObject({
          attachmentDisposition: action === 'remove' ? 'withdrawn' : 'suspended',
          autoWithdrawn: true,
        });
        expect(written).toBe(true);
        expect(readFileSync(file, 'utf8')).toBe(competing);
        expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
      },
    );
    it.each(['never', 'stopped'] as const)(
      'keeps Auto off without reporting a withdrawal (%s)',
      (state) => {
        if (state === 'never')
          approveMcpAttachment(target(), discovery, [lookup], undefined, accept);
        else {
          const { auto } = grant();
          withdrawNetworkAuto(context, 'team', 'project', auto, accept);
        }
        const saved = networkAutoPermission(context, 'team', 'project');
        const preview = prepareMcpRegistrationReview(context, {
          action: 'remove',
          selection: { source: 'operator', namespace: 'team' },
        });
        let failure: unknown;
        try {
          preview.publish(() => {
            if (inspectMcpAttachment(context, 'team', 'project')?.state === 'withdrawn')
              writeFileSync(join(home, '.relavium', 'config.toml'), '# concurrent save');
          });
        } catch (error) {
          failure = error;
        }
        expect(failure).toMatchObject({ attachmentDisposition: 'withdrawn', autoWithdrawn: false });
        expect(preview.lines.join(' ')).not.toContain('withdraws dependent Auto');
        expect(networkAutoPermission(context, 'team', 'project')).toEqual(saved);
      },
    );
    it('keeps an explicit disable effective when the operator restores a manually disabled file', () => {
      const { selected, version, read } = grant();
      const file = join(home, '.relavium', 'config.toml');
      const original = readFileSync(file, 'utf8');
      writeFileSync(file, original + '\ndisabled = true\n');
      expect(readMcpRegistrations(context)[0]?.registration.disabled).toBe(true);
      expect(read()).toEqual([]);
      const draft = prepareMcpRegistration(context, { action: 'disable', name: 'team' });
      draft.publish();
      writeFileSync(file, original);
      expect(read()).toEqual([]);
      expect(permittedNetworkTools(selected, version)).toEqual([]);
      expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
    });
    it('reviews Auto impact and compares the saved revision when local tools replace network tools', async () => {
      const { auto } = grant();
      const file = join(home, '.relavium', 'config.toml');
      writeFileSync(
        file,
        '[[mcp_servers]]\nname="team"\ntransport="stdio"\ncommand=' +
          JSON.stringify(process.execPath) +
          '\n',
      );
      const owner = {
        assertAdmitting: accept,
        native: {
          reserve: vi.fn<NativeProcessController['reserve']>(),
          observeMcp: vi.fn<NativeProcessController['observeMcp']>(),
        },
      };
      const prepare = () =>
        prepareMcpAttachmentReview(
          context,
          { source: 'operator', namespace: 'team' },
          'project',
          owner,
        );
      const review = await prepare();
      expect(review.attachLines.join(' ')).toContain('dependent Auto');
      vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
        capability: { call: () => Promise.reject(new Error('unexpected call')) },
        childPids: [],
        toolDefs: [],
        skipped: [],
        toolIdsByServer: new Map(),
        readDiscovery: () => discovery,
        close: () => Promise.resolve(),
      });
      const signal = new AbortController().signal;
      await review.discover(signal);
      withdrawNetworkAuto(context, 'team', 'project', auto, accept);
      await expect(review.publish([lookup], signal)).rejects.toMatchObject({ reason: 'conflict' });
      const fresh = await prepare();
      await fresh.discover(signal);
      await fresh.publish([lookup], signal);
      expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
    });
    it('compares a registration preview with the current Auto decision', () => {
      const { prepare, read } = grant();
      const preview = prepareMcpRegistrationReview(context, {
        action: 'disable',
        selection: { source: 'operator', namespace: 'team' },
      });
      expect(preview.lines.join(' ')).toContain('withdraws dependent Auto');
      expect(read()).toEqual([lookup]);
      const next = prepare().review([publish]).publish(accept);
      expect(() => preview.publish(accept)).toThrow();
      expect(networkAutoPermission(context, 'team', 'project')).toMatchObject({
        version: next,
        state: 'approved',
      });
    });
    it('keeps a renewed Auto selection when an older attachment review reaches confirmation', async () => {
      const { prepare } = grant();
      vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
        capability: { call: () => Promise.reject(new Error('unexpected')) },
        toolDefs: [],
        childPids: [],
        skipped: [],
        toolIdsByServer: new Map(),
        readDiscovery: () => discovery,
        close: () => Promise.resolve(),
      });
      const pending = await prepareMcpAttachmentReview(
        context,
        { namespace: 'team', source: 'operator' },
        'project',
        { assertAdmitting: accept },
        profiles,
      );
      const signal = new AbortController().signal;
      await pending.discover(signal);
      const newer = prepare().review([publish]).publish(accept);
      await expect(pending.publish([lookup], signal)).rejects.toMatchObject({ reason: 'conflict' });
      expect(networkAutoPermission(context, 'team', 'project').version).toBe(newer);
    });
    it.each(['link', 'shared-folder', 'project', 'workspace'] as const)(
      'keeps keyless tests available for a read-only %s config without granting access',
      async (kind) => {
        const operator = join(home, '.relavium');
        const config = join(operator, 'config.toml');
        if (kind === 'link') {
          const destination = join(home, 'dotfiles.toml');
          renameSync(config, destination);
          symlinkSync(destination, config);
        } else {
          if (kind === 'project' || kind === 'workspace') {
            const dir = join(context.cwd, '.relavium');
            mkdirSync(dir);
            renameSync(config, join(dir, kind + '.toml'));
          }
          chmodSync(operator, 0o755);
        }
        const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
          capability: { call: () => Promise.reject(new Error('unexpected')) },
          childPids: [],
          toolDefs: [],
          skipped: [],
          toolIdsByServer: new Map(),
          readDiscovery: () => discovery,
          close: () => Promise.resolve(),
        });
        const review = await prepareMcpConnectionReview(
          context,
          {
            namespace: 'team',
            source: kind === 'project' || kind === 'workspace' ? kind : 'operator',
          },
          { assertAdmitting: accept },
        );
        await expect(review.run(new AbortController().signal)).resolves.toMatchObject({
          authentication: 'none',
        });
        expect(connect).toHaveBeenCalledOnce();
        expect(existsSync(join(operator, 'mcp-authority.db'))).toBe(false);
      },
    );
    it('resolves a public endpoint independently of the local exception flag in both management and admission', async () => {
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { ...registration, allow_local_endpoint: true },
      }).publish();
      const access = {
        profiles,
        tty: { isTTY: true },
        recipients: () => ({ ...recipients, labels: ['Approved model'] }),
      };
      expect(target().network.local).toBe(false);
      expect(
        (await readMcpManagementView(context, {}, access)).registrations[0]?.networkAvailable,
      ).toBe(true);
      profiles = { ...profiles, enabled: (_transport, local) => local };
      expect(() => target()).toThrow('no target');
      expect(
        (await readMcpManagementView(context, {}, { ...access, profiles })).registrations[0]
          ?.networkAvailable,
      ).toBeUndefined();
    });
    it('observes approvals made while a complete connection check is running', async () => {
      let active: () => readonly string[] = () => [];
      const observed = { ...discovery, tools: discovery.tools.filter((t) => t.name !== 'lookup') };
      vi.spyOn(servers, 'connectAgentMcp').mockImplementation(() => {
        const { selected, version, read } = grant();
        expect(read()).toEqual([lookup]);
        active = () => permittedNetworkTools(selected, version);
        return Promise.resolve({
          capability: { call: () => Promise.reject(new Error('unexpected')) },
          toolDefs: [],
          childPids: [],
          skipped: [],
          toolIdsByServer: new Map(),
          readDiscovery: () => observed,
          close: () => Promise.resolve(),
        });
      });
      const operation = await prepareMcpConnectionReview(
        context,
        { namespace: 'team', source: 'operator' },
        { assertAdmitting: accept },
      );
      await operation.run(new AbortController().signal);
      expect(active()).toEqual([publish]);
    });
    it.each([
      'index',
      'record',
      'superseded index',
      'unconfirmed cleanup',
      'late failure',
      'cancel during close',
    ] as const)(
      'reports the Test connection outcome when storage is unavailable (%s)',
      async (failure) => {
        const operator = createOperatorSettingsPort(
          createStartingModeRuntime(loadResolvedConfig(context), true),
          context.cwd,
          { configPath: undefined },
          accept,
        );
        const endpoint = offlineMcpEndpoint(discovery);
        const uncertain =
          failure === 'unconfirmed cleanup' ||
          failure === 'late failure' ||
          failure === 'cancel during close';
        if (uncertain)
          vi.spyOn(discoveryCache, 'mcpDiscoveryInvalidation').mockReturnValue(() => false);
        if (failure === 'late failure' || failure === 'cancel during close') {
          const close = servers.closePreparedMcp;
          vi.spyOn(servers, 'closePreparedMcp').mockImplementation(async (...args) => {
            await close(...args);
            if (failure === 'cancel during close') {
              key({ escape: true });
              return;
            }
            throw new servers.McpConnectionFailedError(true, 'private display detail');
          });
        }
        const append = owned.appendStateFile;
        if (!uncertain)
          vi.spyOn(owned, 'appendStateFile').mockImplementation((file, ...rest) => {
            if (
              file.folder.path.endsWith(
                join('.relavium', 'mcp-cache', failure === 'record' ? 'v1' : ''),
              )
            )
              throw new Error('unwritable');
            return append(file, ...rest);
          });
        const rig = settingsRig();
        const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
          rig.settle();
          rig.press(input, button);
        };
        const report = () => {
          const frame = rig.host.getSnapshot().frame;
          const content = frame && currentStep(frame).state.content;
          return content?.kind === 'report' ? content.lines.join(' ') : '';
        };
        try {
          rig.open({ operator }, 'mcp', 'home');
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe('server/operator/team'));
          key();
          key(DOWN);
          key();
          await vi.waitFor(() => expect(report()).toContain('grants no tool access'));
          for (let i = 0; i < 24; i++) key(DOWN);
          key();
          key({ ctrl: true }, 'y');
          if (failure === 'cancel during close') {
            await vi.waitFor(() => expect(rig.rows().highlighted).toBe('overview'));
            expect(rig.announced).toEqual(['Older MCP check may appear elsewhere. Test again.']);
            expect(endpoint.methods.filter((m) => m === 'tools/list')).toHaveLength(1);
            expect(endpoint.methods).not.toContain('tools/call');
            return;
          }
          await vi.waitFor(() =>
            expect(report()).toContain(
              failure === 'late failure' ? 'Connection test timed out.' : 'Discovery: complete',
            ),
          );
          if (uncertain) {
            expect(report()).toContain('Older MCP check may appear elsewhere. Test again.');
            expect(report()).not.toMatch(/private display detail|saved locally|Inspect the last/u);
            key();
            expect(report()).toContain('Older MCP check');
          } else if (failure === 'record') {
            expect(report()).toContain('Names unavailable for this check');
          } else {
            expect(report()).toContain('Available this time only');
            const entry = target().entry;
            expect(await readMcpToolDisplay(context, entry)).toBeUndefined();
            if (failure === 'superseded index') {
              const partition = await mcpDiscoveryKey(context, entry);
              if (!partition) throw new Error('Missing fixture partition');
              const published = vi.fn();
              await retainMcpDiscovery(
                context,
                entry,
                partition,
                discovery,
                Date.now(),
                accept,
                () => true,
                false,
                published,
              );
              expect(published).toHaveBeenCalledOnce();
              key();
            } else {
              key();
              await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('lookup'));
              key();
              expect(report()).toContain(lookup);
              key({ escape: true });
              key({ escape: true });
              await vi.waitFor(() => expect(rig.rows().highlighted).toBe('overview'));
              key(DOWN);
              key(DOWN);
              expect(rig.rows().highlighted).toBe('tools');
              key();
            }
            await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('Filter · All 0'));
            expect(rig.rows().all.join(' ')).not.toContain('lookup');
          }
          expect(endpoint.methods.filter((m) => m === 'tools/list')).toHaveLength(1);
          expect(endpoint.methods).not.toContain('tools/call');
        } finally {
          rig.host.dispose();
        }
      },
    );
    it('preserves explicit keyless connection checks when ownership verification is unsupported', async () => {
      const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
        capability: { call: () => Promise.reject(new Error('unexpected')) },
        toolDefs: [],
        childPids: [],
        skipped: [],
        toolIdsByServer: new Map(),
        readDiscovery: () => discovery,
        close: () => Promise.resolve(),
      });
      const operation = await prepareMcpConnectionReview(
        context,
        { namespace: 'team', source: 'operator' },
        { assertAdmitting: accept },
      );
      const original = Object.getOwnPropertyDescriptor(process, 'geteuid');
      if (!original) throw new Error('missing platform control');
      try {
        Object.defineProperty(process, 'geteuid', { value: undefined, configurable: true });
        await operation.run(new AbortController().signal);
        expect(connect).toHaveBeenCalledOnce();
      } finally {
        Object.defineProperty(process, 'geteuid', original);
      }
    });
    it('binds the displayed scope to the canonical root and fences targets across project changes', () => {
      mkdirSync(join(context.cwd, '.relavium'));
      const parent = context.cwd;
      context = { home, cwd: join(parent, 'nested') };
      mkdirSync(context.cwd);
      const global = target('operator');
      const wider = approveMcpAttachment(global, discovery, [lookup], undefined, accept);
      const { selected, version } = grant();
      const lines = networkScopeLines(selected).join(' ');
      expect(lines).toContain('work"');
      expect(lines).not.toContain('nested');
      expect(lines).toContain('terminal scrollback');
      withdrawMcpAttachment(context, 'team', 'project', version, accept);
      expect(permittedNetworkTools(global, wider)).toEqual([]);
      renameSync(parent, join(home, 'previous'));
      expect(permittedNetworkTools(global, wider)).toEqual([]);
      mkdirSync(context.cwd, { recursive: true });
      expect(permittedNetworkTools(global, wider)).toEqual([]);
      expect(permittedNetworkTools(target('operator'), wider)).toEqual([lookup]);
    });

    it.each(['test', 'cancel', 'recheck'] as const)(
      'retires changed tools at %s and keeps a surviving subset editable',
      async (stage) => {
        const global = target('operator');
        const wider = approveMcpAttachment(global, discovery, [lookup, publish], undefined, accept);
        const { selected, version, read } = grant();
        const changed = {
          ...discovery,
          tools: discovery.tools.map((t) =>
            t.name === 'publish'
              ? { ...t, inputSchema: { type: 'object', additionalProperties: false } }
              : t,
          ),
        };
        let listing: McpDiscovery = stage === 'recheck' ? discovery : changed;
        const call = vi.fn(() => Promise.resolve('unexpected'));
        const connect = vi.spyOn(servers, 'connectAgentMcp').mockImplementation(() => {
          const observed = listing;
          return Promise.resolve({
            capability: { call },
            toolDefs: [],
            skipped: [],
            childPids: [],
            toolIdsByServer: new Map(),
            hasToolsCapability: () => true,
            readDiscovery: () => observed,
            close: () => Promise.resolve(),
          });
        });
        const selection = { namespace: 'team', source: 'operator' };
        const signal = new AbortController().signal;
        const owner = { assertAdmitting: accept };
        const test = () =>
          prepareMcpConnectionReview(context, selection, owner).then((operation) =>
            operation.run(signal),
          );
        if (stage === 'test') await test();
        else {
          const review = await prepareMcpAttachmentReview(
            context,
            selection,
            'project',
            owner,
            profiles,
          );
          expect(review.lines.join(' ')).toContain('grants no tool access');
          expect(review.attachLines.join(' ')).not.toContain('grants no tool access');
          expect(review.attachLines.join(' ')).toContain('Replace any previous selection');
          expect(connect).not.toHaveBeenCalled();
          await review.discover(signal);
          if (stage === 'recheck') {
            expect(await readMcpToolDisplay(context, selected.entry)).toBeDefined();
            listing = changed;
            await expect(review.publish([publish], signal)).rejects.toMatchObject({
              reason: 'conflict',
            });
            expect(await readMcpToolDisplay(context, selected.entry)).toBeUndefined();
          }
        }
        listing = discovery;
        await test();
        expect(read()).toEqual([lookup]);
        expect(permittedNetworkTools(selected, version)).toEqual([lookup]);
        expect(
          mcpToolRetirements(context, { subject: global.subject, token: wider }).read(),
        ).toEqual([publish]);
        const access = {
          profiles,
          tty: { isTTY: true },
          recipients: () => ({ ...recipients, labels: ['Approved model'] }),
        };
        const status = await readMcpManagementView(context, { selection, browser: true }, access);
        expect(status.registrations[0]?.unattended).toBe('approved');
        const item = status.registrations[0];
        if (!item) throw new Error('Missing fixture');
        const tools = browseTools(item);
        expect(tools.find((t) => t.id === lookup)).toMatchObject({
          review: false,
          autoState: 'Saved',
        });
        expect(tools.find((t) => t.id === publish)).toMatchObject({
          review: true,
          status: 'Changed · Review',
          autoState: 'Off',
        });
        expect(
          status.registrations[0]?.attachments.find((att) => att.scope === 'project'),
        ).toMatchObject({
          activeToolIds: [lookup],
          retiredToolIds: [publish],
          auto: { state: 'approved', ids: [lookup] },
        });
        const auto = prepareMcpAutoReview(
          context,
          { ...selection, scope: 'project', revision: version },
          access,
        );
        expect(auto.offered).toEqual([lookup]);
        expect(auto.lines.join(' ')).toContain('terminal scrollback');
        expect(call).not.toHaveBeenCalled();
      },
    );

    it('transfers from empty permissions to add the first registration and back', async () => {
      prepareMcpRegistration(context, { action: 'remove', name: 'team' }).publish();
      const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
      const operator = createOperatorSettingsPort(
        runtime,
        context.cwd,
        { configPath: undefined },
        accept,
      );
      const rig = settingsRig();
      const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
        rig.settle();
        rig.press(input, button);
      };
      try {
        expect(
          rig.open(
            {
              operator,
              permissions: {
                port: {
                  surface: 'chat',
                  load: () => ({ session: [] }),
                  withdraw: () => ({ tone: 'done', text: 'Done' }),
                },
                mode: () => 'ask',
              },
            },
            'permissions',
          ).opened,
        ).toBe(true);
        key({}, 'm');
        await vi.waitFor(() => expect(rig.rows().highlighted).toBe('manage'));
        key();
        await vi.waitFor(() => expect(rig.rows().highlighted).toBe('add'));
        key();
        key({ escape: true });
        key({ escape: true });
        await vi.waitFor(() => expect(rig.rows().highlighted).toBe('manage'));
      } finally {
        rig.host.dispose();
      }
    });
    it.each(['home', 'standalone-chat'] as const)(
      'returns to the same limited permissions row after full management on %s',
      async (surface) => {
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { ...registration, name: 'other' },
        }).publish();
        const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
        const operator = createOperatorSettingsPort(
          runtime,
          context.cwd,
          { configPath: undefined },
          accept,
        );
        const closed = vi.fn();
        const rig = settingsRig();
        const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
          rig.settle();
          rig.press(input, button);
        };
        const choose = (id: string) => {
          for (let n = 0; n < rig.rows().all.length && rig.rows().highlighted !== id; n++)
            key(DOWN);
          expect(rig.rows().highlighted).toBe(id);
          key();
        };
        try {
          expect(
            rig.open(
              {
                operator,
                permissions: {
                  port: {
                    surface: surface === 'home' ? 'project' : 'chat',
                    load: () => ({ session: [] }),
                    withdraw: () => ({ tone: 'done', text: 'Done' }),
                  },
                  mode: () => 'ask',
                },
              },
              'permissions',
              surface,
              surface === 'home' ? { closed } : {},
            ).opened,
          ).toBe(true);
          key({}, 'm');
          await vi.waitFor(() => expect(rig.rows().all.length).toBeGreaterThan(2));
          const frame = rig.host.getSnapshot().frame;
          if (!frame) throw new Error('missing frame');
          key(DOWN);
          const selected = rig.rows().highlighted;
          expect(selected).toContain('server/operator/');
          key();
          expect(rig.rows().all.join(' ')).not.toContain('Test connection');
          const limited = rig.host.getSnapshot().frame;
          const actions = limited && currentStep(limited).state.content;
          if (actions?.kind !== 'list') throw new Error('missing permissions actions');
          expect(actions.rows.find((row) => row.id === 'auto-unavailable')).toMatchObject({
            enabled: false,
            reason: 'Open Manage in /mcp',
          });
          choose('manage');
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe(selected));
          key({ upArrow: true });
          expect(rig.rows().highlighted).not.toBe(selected);
          key();
          expect(rig.rows().all.join(' ')).toContain('Test connection');
          key({ escape: true });
          key({ escape: true });
          await vi.waitFor(() => expect(rig.rows().highlighted).toBe(selected));
          key();
          expect(rig.rows().all.join(' ')).toContain('Manage in /mcp');
          expect(closed).not.toHaveBeenCalled();
          key({ escape: true });
          key({ escape: true });
          expect(rig.rows().all.join(' ')).toContain('Repository commands');
          await vi.waitFor(() => expect(rig.rows().all.join()).toContain('Search · Unavailable'));
          expect(rig.rows().highlighted).toBe('mcp');
          expect(closed).not.toHaveBeenCalled();
          key({ escape: true });
          expect(closed).toHaveBeenCalledTimes(surface === 'home' ? 1 : 0);
        } finally {
          rig.host.dispose();
        }
      },
    );
    it('shows a paused guided decision and lets the user stop it before choosing Search', async () => {
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { ...registration, url: GUIDED_SEARCH_ENDPOINT },
      }).publish();
      const selected = target('project', 'guided-search');
      const attachment = approveMcpAttachment(selected, discovery, [search], undefined, accept);
      const network = {
        profiles,
        tty: { isTTY: true },
        recipients: () => ({ ...recipients, labels: ['Approved model'] }),
      };
      prepareNetworkAuto(selected, attachment, network.recipients(), network.tty)
        .review([search])
        .publish(accept);
      const runtime = createStartingModeRuntime(loadResolvedConfig(context), true);
      const operator = createOperatorSettingsPort(
        runtime,
        context.cwd,
        { configPath: undefined },
        accept,
        undefined,
        { network },
      );
      const rig = settingsRig();
      const key = (button: Parameters<typeof rig.press>[1] = ENTER, input = '') => {
        rig.settle();
        rig.press(input, button);
      };
      try {
        expect(rig.open({ operator }, 'mcp', 'home-chat').opened).toBe(true);
        await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('project · Auto paused'));
        key();
        expect(rig.rows().all.join(' ')).toContain('Stop Auto use');
        for (let n = 0; n < rig.rows().all.length && rig.rows().highlighted !== 'stop/project'; n++)
          key(DOWN);
        expect(rig.rows().highlighted).toBe('stop/project');
        key();
        for (let n = 0; n < 8; n++) key(DOWN);
        key();
        key({ ctrl: true }, 'y');
        await vi.waitFor(() => expect(rig.rows().all.join(' ')).toContain('project · Auto off'));
        expect(networkAutoPermission(context, 'team', 'project').state).toBe('off');
        expect(projectSearch(context).state).toBe('off');
      } finally {
        rig.host.dispose();
      }
    });
    it('publishes one exact project choice and rejects a stale review across routes', async () => {
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { ...registration, url: GUIDED_SEARCH_ENDPOINT },
      }).publish();
      const selected = target('project', 'guided-search');
      const attachment = approveMcpAttachment(selected, discovery, [search], undefined, accept);
      const live = { route: 'exa-mcp', target: selected, attachment } as const;
      let valid = true;
      const key = { route: 'exa-api', version: 'a'.repeat(64), current: () => valid } as const;
      const plan = { ...recipients, labels: ['Approved model'] };
      const off = projectSearch(context);
      expect(off.state).toBe('off');
      const enable = (version: string) =>
        prepareSearchChoice(context, version, { source: live, recipients: plan });
      const change = (version: string) =>
        prepareSearchChoice(context, version, { source: key, recipients: plan });
      const active = (revision: string) => selectedSearchCurrent(context, revision, live, plan);
      const status = async () =>
        (
          await readMcpManagementView(
            context,
            {},
            {
              profiles,
              tty: { isTTY: true },
              recipients: () => plan,
            },
          )
        ).registrations[0];
      const pending = enable(off.version);
      expect(active(off.version)).toBe(false);
      const first = pending.publish(accept);
      expect(active(first)).toBe(true);
      expect(selectedSearchCurrent(context, first, key, plan)).toBe(false);
      expect(selectedSearchCurrent(context, first, live, { ...plan, proof: '0'.repeat(64) })).toBe(
        false,
      );
      const outdated = change(first);
      prepareNetworkAuto(selected, attachment, plan, { isTTY: true })
        .review([search])
        .publish(accept);
      expect(
        prepareSearchChoice(context, first, {
          source: live,
          recipients: { ...plan, proof: '0'.repeat(64) },
        }).nextAuto,
      ).toBe('review_required');
      expect(() => outdated.publish(accept)).toThrow();
      expect(active(first)).toBe(true);
      expect(await status()).toMatchObject({ unattended: 'approved' });
      const interrupted = change(first);
      expect(interrupted.previousAuto).toBe('approved');
      expect(() =>
        interrupted.publish(() => {
          throw new Error('closed');
        }),
      ).toThrow('closed');
      expect(active(first)).toBe(true);
      const other = change(first).publish(accept);
      expect(() => interrupted.publish(accept)).toThrow();
      expect(active(first)).toBe(false);
      expect(active(other)).toBe(false);
      expect(selectedSearchCurrent(context, other, key, plan)).toBe(true);
      expect(await status()).toMatchObject({
        unattended: 'paused',
        attachments: [{ auto: { state: 'paused', ids: [search] } }],
      });
      valid = false;
      expect(selectedSearchCurrent(context, other, key, plan)).toBe(false);
      expect(active(other)).toBe(false);
      const renew = enable(other);
      expect(renew.nextAuto).toBe('approved');
      const again = renew.publish(accept);
      expect(active(first)).toBe(false);
      expect(active(again)).toBe(true);
      expect(await status()).toMatchObject({ unattended: 'approved' });
      const db = join(home, '.relavium', 'mcp-authority.db');
      const snapshot = readFileSync(db);
      const stopped = prepareSearchChoice(context, again, null).publish(accept);
      expect(active(again)).toBe(false);
      expect(await status()).toMatchObject({ unattended: 'paused' });
      expect(projectSearch(context)).toMatchObject({ state: 'off', version: stopped });
      expect(networkAutoPermission(context, 'team', 'project').state).toBe('approved');
      writeFileSync(db, snapshot);
      expect(active(again)).toBe(false);
      expect(projectSearch(context).state).toBe('review_required');
      expect(() => projectSearch({ ...context, configPath: 'other' })).toThrow();
    });
    it('does not attribute a later Auto approval to a replaced or retired Search tool', () => {
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { ...registration, url: GUIDED_SEARCH_ENDPOINT },
      }).publish();
      const plan = { ...recipients, labels: ['Approved model'] };
      const guided = target('project', 'guided-search');
      const attach = (expected?: string) => {
        const attachment = approveMcpAttachment(guided, discovery, [search], expected, accept);
        prepareNetworkAuto(guided, attachment, plan, { isTTY: true })
          .review([search])
          .publish(accept);
        return { route: 'exa-mcp', target: guided, attachment } as const;
      };
      const first = attach();
      const active = prepareSearchChoice(context, projectSearch(context).version, {
        source: first,
        recipients: plan,
      }).publish(accept);
      const stop = () => prepareSearchChoice(context, active, null);
      const pending = stop();
      expect(pending.previousAuto).toBe('approved');
      mcpToolRetirements(context, { subject: guided.subject, token: first.attachment }).record(
        [search],
        accept,
      );
      expect(stop().previousAuto).toBe('review_required');
      expect(() => pending.publish(accept)).toThrow();
      const replacement = attach(first.attachment);
      expect(stop().previousAuto).toBe('review_required');
      const renew = prepareSearchChoice(context, active, { source: replacement, recipients: plan });
      expect(renew).toMatchObject({ previousAuto: 'review_required', nextAuto: 'approved' });
      const detached = withdrawMcpAttachment(
        context,
        'team',
        'project',
        replacement.attachment,
        accept,
      );
      const general = target();
      const revision = approveMcpAttachment(general, discovery, [lookup], detached, accept);
      prepareNetworkAuto(general, revision, plan, { isTTY: true }).review([lookup]).publish(accept);
      expect(stop().previousAuto).toBe('review_required');
      stop().publish(accept);
      expect(networkAutoPermission(context, 'team', 'project').value?.ids).toEqual([lookup]);
    });
    it('pins the guided profile to one project tool and the entire reviewed schema', async () => {
      expect(() => target('project', 'guided-search')).toThrow('no target');
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { ...registration, url: GUIDED_SEARCH_ENDPOINT },
      }).publish();
      expect(() => target('operator', 'guided-search')).toThrow('no target');
      const selected = target('project', 'guided-search');
      expect(() =>
        approveMcpAttachment(selected, discovery, [lookup, search], undefined, accept),
      ).toThrow();
      const changed = {
        ...discovery,
        tools: [
          { name: 'web_search_exa', inputSchema: { type: 'object', additionalProperties: false } },
        ],
      };
      expect(() => approveMcpAttachment(selected, changed, [search], undefined, accept)).toThrow();
      const version = approveMcpAttachment(selected, discovery, [search], undefined, accept);
      expect(() => approveMcpAttachment(target(), discovery, [publish], version, accept)).toThrow();
      expect(permittedNetworkTools(target(), version)).toEqual([]);
      await expect(
        prepareMcpAttachmentReview(
          context,
          { source: 'operator', namespace: 'team' },
          'project',
          { assertAdmitting: accept },
          profiles,
        ),
      ).rejects.toThrow('Detach the current tools');
    });
  },
);

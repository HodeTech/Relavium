import { randomUUID } from 'node:crypto';
import { resolveReviewerSettings } from '@relavium/shared';
import { createReviewerControl } from '../chat/reviewer-control.js';
import { consultReviewer, reviewerPersistence } from '../chat/reviewer.test-support.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { noInstructions } from '../instructions/options.js';
import { resolveConfig } from '../config/resolve.js';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BudgetGovernor } from '@relavium/core';
import {
  createModelDiagnosticStore,
  createSessionStore,
  createSessionUsageStore,
  createRouteSpendStore,
  spendOwnerSha256,
  createModelPickerPreferenceStore,
  createProviderObservationStore,
  createRunHistoryReader,
  nodeEgressDeps,
  openExistingRegistryWriter,
  openReadOnlyClient,
} from '@relavium/db';
import { CostTracker, FallbackChain } from '@relavium/llm';
import { describe, expect, it, vi } from 'vitest';

import { loadResolvedConfig } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { projectModelKey, readProjectModelDefault } from '../config/project-model-default.js';
import * as metadata from '../engine/tool-host/fs-native-metadata.js';
import { createProviderResolver } from '../engine/providers.js';
import { createModelCatalogPort } from '../engine/model-catalog-port.js';
import { readReviewedModelChoices } from '../engine/reviewed-model-catalog-view.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import { readProviderDefinition } from '../providers/definition-file.js';
import { buildProviderRouteAdapter, runProviderTextProbe } from '../providers/route-adapter.js';
import { previewProviderRoute } from '../providers/route-preview.js';
import { createGovernedRouteAdapter } from '../providers/route-spending.js';
import {
  assertNoRunRouteRedispatch,
  restoreRunRouteExposure,
  restoreSessionRouteExposure,
} from '../providers/route-spend-replay.js';
import { captureIo } from '../test-support.js';
import type { CommandInput } from './input.js';
import { executeLazyCommand } from './lazy-dispatch.js';

describe.skipIf(process.platform === 'win32')('approved local provider journey', () => {
  it('imports and approves the literal route, probes real chat, and preserves last good discovery', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-approved-discovery-'));
    const workspace = join(home, 'work');
    const directory = globalConfigDir(home);
    mkdirSync(join(workspace, '.git'), { recursive: true });
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const provider = 'local-fixture';
    const managedProvider = 'managed-fixture';
    const model = 'Lab/Chat-V1';
    const observedModel = 'Lab/Observed-Only';
    const ambient = 'synthetic-never-forwarded';
    const seen: {
      method: string | undefined;
      path: string | undefined;
      auth: string | undefined;
    }[] = [];
    const requests: unknown[] = [];
    let invalidList = false;
    let outputTokens = 3;
    let refusal: 401 | 402 | 403 | 404 | 429 | undefined;
    const server = createServer((request, response) => {
      seen.push({ method: request.method, path: request.url, auth: request.headers.authorization });
      if (request.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            data: invalidList
              ? [{ id: 'Lab/Partial' }, { id: '../unsafe' }]
              : [
                  {
                    id: model,
                    display_name: 'Local fixture',
                    limits: { context: 4096, output: 256 },
                  },
                  { id: observedModel, limits: { context: 512, output: 128 } },
                ],
          }),
        );
        return;
      }
      if (request.url === '/v1/chat/completions') {
        const frames: Buffer[] = [];
        request.on('data', (chunk: Buffer) => frames.push(chunk));
        request.on('end', () => {
          const parsed: unknown = JSON.parse(Buffer.concat(frames).toString('utf8'));
          requests.push(parsed);
          if (refusal !== undefined) {
            response.writeHead(refusal, { 'content-type': 'application/json' }).end('{}');
            return;
          }
          const usage = {
            prompt_tokens: 8,
            prompt_tokens_details: { cached_tokens: 0 },
            completion_tokens: outputTokens,
            completion_tokens_details: { reasoning_tokens: 0 },
            total_tokens: 8 + outputTokens,
          };
          if (
            typeof parsed === 'object' &&
            parsed !== null &&
            'stream' in parsed &&
            parsed.stream === true
          ) {
            response.writeHead(200, { 'content-type': 'text/event-stream' });
            const chunks = [
              { choices: [{ index: 0, delta: { content: 'ready' }, finish_reason: 'stop' }] },
              { choices: [], usage },
            ];
            for (const chunk of chunks)
              response.write(
                `data: ${JSON.stringify({ id: 'fixture-stream', model, ...chunk })}\n\n`,
              );
            response.end('data: [DONE]\n\n');
            return;
          }
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({
              id: 'fixture-reply',
              model,
              choices: [
                {
                  index: 0,
                  finish_reason: 'stop',
                  message: { role: 'assistant', content: requests.length === 1 ? 'pong' : 'ready' },
                },
              ],
              usage,
            }),
          );
        });
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const run = async (
      id: string,
      value: string,
      options: CommandInput['options'] = {},
      configPath?: string,
    ) => {
      const captured = captureIo({
        RELAVIUM_PROVIDER_LOCAL_FIXTURE_API_KEY: ambient,
        RELAVIUM_PROVIDER_MANAGED_FIXTURE_API_KEY: ambient,
      });
      const code = await executeLazyCommand(
        id,
        { positionals: [value], options },
        {
          io: captured.io,
          global: {
            cwd: workspace,
            json: true,
            color: false,
            configPath,
            verbosity: 'normal',
          },
        },
      );
      if (id === 'provider.probe')
        expect(captured.err()).toContain('One potentially paid text generation');
      else expect(captured.err()).toBe('');
      expect(captured.out()).not.toContain(ambient);
      const result: unknown = JSON.parse(captured.out());
      return { code, result };
    };
    try {
      const address = server.address();
      if (address === null || typeof address === 'string')
        throw new Error('Missing local fixture.');
      const file = join(workspace, 'provider.toml');
      writeFileSync(
        file,
        `schema_version = 1
id = "${provider}"
name = "Local fixture"
protocol = "openai-chat"
base_url = "http://127.0.0.1:${address.port}/v1"
[compat]
reasoning_control = "openai-effort"
[auth]
mode = "none"
[discovery]
enabled = true
[discovery.field_map]
context_tokens = "/limits/context"
max_output_tokens = "/limits/output"
[[models]]
id = "${model}"
kind = "chat"
[models.limits]
context_tokens = 4096
max_output_tokens = 256
[models.capabilities]
streaming = true
reasoning = true
[models.reasoning]
effortValues = ["high"]
[[models]]
id = "Lab/Retired"
kind = "chat"
status = "retired"
[models.limits]
context_tokens = 4096
max_output_tokens = 256
[[routes]]
id = "secondary"
protocol = "openai-chat"
base_url = "http://127.0.0.1:${address.port}/v1"
[routes.auth]
mode = "none"
[routes.discovery]
enabled = true
`,
        { mode: 0o600 },
      );
      const recipe = readProviderDefinition(file, workspace);
      if (!recipe.valid) throw new Error('Invalid fixture definition.');
      const route = previewProviderRoute(recipe.definition);
      const secondary = previewProviderRoute(recipe.definition, 'secondary');
      if (route === undefined || secondary === undefined)
        throw new Error('Missing reviewed destination.');
      const policyFile = join(home, 'binding.toml');
      writeFileSync(
        policyFile,
        `schema_version = 1
[[bindings]]
provider = "${provider}"
route = "default"
route_key = "${route.routeKey}"
definition_sha256 = "${recipe.definitionSha256}"
credential_source = "none"
expires_at = "2090-01-01T00:00:00Z"
allow_operations = ["bind", "discover", "probe", "generate"]
[[bindings]]
provider = "${provider}"
route = "secondary"
route_key = "${secondary.routeKey}"
definition_sha256 = "${recipe.definitionSha256}"
credential_source = "none"
expires_at = "2090-01-01T00:00:00Z"
allow_operations = ["bind", "discover"]
`,
        { mode: 0o600 },
      );
      const options = { bindingPolicy: policyFile };
      async function enter(id: string, input: CommandInput, configPath?: string) {
        const captured = captureIo({
          RELAVIUM_PROVIDER_BINDING_POLICY: policyFile,
          RELAVIUM_PROVIDER_MANAGED_FIXTURE_API_KEY: ambient,
        });
        const code = await executeLazyCommand(id, input, {
          io: captured.io,
          global: {
            cwd: workspace,
            json: true,
            color: false,
            configPath,
            verbosity: 'normal',
          },
        });
        return { code, diagnostic: captured.err() + captured.out() };
      }
      expect(
        await run('provider.add', 'local-manual', {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          protocol: 'openai-chat',
          authMode: 'none',
        }),
      ).toMatchObject({ code: 0, result: { state: 'draft', revision: 1, modelCount: 0 } });
      expect(await run('provider.enable', 'local-manual')).toMatchObject({
        code: 2,
        result: { reason: 'needs_review' },
      });
      expect(
        await run('models.add', 'local-manual/Lab/Manual-Case', {
          contextTokens: '4096',
          maxOutputTokens: '512',
        }),
      ).toMatchObject({ code: 0, result: { state: 'draft', revision: 2, modelCount: 1 } });
      expect(await run('models.explain', 'local-manual/Lab/Manual-Case')).toMatchObject({
        code: 0,
        result: { model: 'Lab/Manual-Case' },
      });
      async function checkProgress(id: string, approved: boolean) {
        const captured = captureIo({
          TERM: 'xterm',
          RELAVIUM_PROVIDER_LOCAL_FIXTURE_API_KEY: ambient,
        });
        const code = await executeLazyCommand(
          id,
          { positionals: [provider], options },
          {
            io: { ...captured.io, stdinIsTty: true, stdoutIsTty: true },
            global: {
              cwd: workspace,
              json: false,
              color: false,
              configPath: undefined,
              verbosity: 'normal',
            },
          },
        );
        expect(code).toBe(approved ? 0 : 2);
        expect(captured.err()).toBe(
          approved
            ? 'Checking available models with connected providers...\n'
            : 'Review the route with relavium provider rebind.\n',
        );
        expect(captured.out()).not.toContain(ambient);
      }
      expect(await run('provider.import', file)).toMatchObject({ code: 0 });
      await checkProgress('provider.refresh', false);
      expect(await run('provider.refresh', provider, options)).toMatchObject({
        code: 2,
        result: { reason: 'route_not_approved' },
      });
      expect(seen).toHaveLength(0);
      expect(await run('provider.rebind', provider, options)).toMatchObject({ code: 0 });
      expect(await run('provider.test', provider)).toMatchObject({
        code: 2,
        result: { reason: 'policy_required' },
      });
      expect(seen).toHaveLength(0);
      const previous = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        previous.sqlite.exec('DROP TABLE operator_provider_lifecycle');
        previous.sqlite.exec('DROP TABLE project_chat_model_defaults');
        previous.sqlite.exec('DROP TABLE model_picker_preferences');
        previous.sqlite.exec('DROP TABLE signed_catalog_withdrawals');
        previous.sqlite.exec('DROP TABLE catalog_retry_windows');
        previous.sqlite.exec('DROP TABLE route_unpriced_grants');
        previous.sqlite.exec('DROP TABLE catalog_price_history');
        previous.sqlite.exec('DROP TABLE catalog_price_admissions');
        previous.sqlite.exec('DROP TABLE route_price_overrides');
        previous.sqlite.exec('DROP TABLE route_spend_attempts');
        previous.sqlite.exec('DROP TABLE signed_catalog_heads');
        previous.sqlite.exec('DROP TABLE signed_catalog_provider_ids');
        previous.sqlite.exec('DROP TABLE signed_catalog_receipts');
        previous.sqlite.exec('DROP TABLE signed_catalog_key_sets');
        previous.sqlite.exec('DROP TABLE provider_model_observations');
        previous.sqlite.exec('DROP TABLE provider_discovery_refreshes');
        previous.sqlite.exec('ALTER TABLE provider_definition_drafts DROP COLUMN catalog_managed');
        previous.sqlite.exec(
          readFileSync(
            new URL(
              '../../../../tools/test-support/rewind-selection-migration.sql',
              import.meta.url,
            ),
            'utf8',
          ),
        );
        previous.sqlite.exec('DELETE FROM __drizzle_migrations WHERE created_at >= 1796612496976');
      } finally {
        previous.sqlite.close();
      }
      expect(await run('provider.refresh', provider, options)).toMatchObject({
        code: 1,
        result: { reason: 'cache_unavailable' },
      });
      expect(seen).toHaveLength(0);
      expect(await run('provider.import', file)).toMatchObject({ code: 0 });
      await expect(
        enter('chat', {
          positionals: [],
          options: { provider, model: 'Lab/Retired', route: 'default', print: 'offline fixture' },
        }),
      ).rejects.toThrow('no usable connection');
      expect(seen).toHaveLength(0);
      expect(await run('provider.test', provider, options)).toMatchObject({
        code: 0,
        result: { status: 'ok', modelCount: 1 },
      });
      expect(await run('provider.refresh', provider, options)).toMatchObject({
        code: 0,
        result: {
          status: 'ok',
          saved: true,
          models: [
            {
              id: model,
              name: 'Local fixture',
              contextTokens: 4096,
              maxOutputTokens: 256,
            },
          ],
        },
      });

      const qualified = `${provider}/${model}`;
      expect(
        await enter('models.alias', {
          positionals: [qualified, 'Local chat'],
          options: { route: 'default' },
        }),
      ).toMatchObject({ code: 0 });
      for (const action of ['favorite', 'hide', 'show'] as const) {
        expect(await run(`models.${action}`, qualified, { route: 'default' })).toMatchObject({
          code: 0,
          result: { status: 'ok', route: 'default', model },
        });
      }
      expect(await run('provider.probe', provider, { ...options, model })).toMatchObject({
        code: 2,
        result: {
          status: 'refused',
          reason: 'price_admission_unavailable',
          provider,
          model,
          route: 'default',
          evidence: { text: { status: 'skipped_budget' } },
        },
      });
      expect(seen).toHaveLength(2);
      const admitted = admitProviderRoute({
        provider,
        route: 'default',
        home,
        directory,
        cwd: workspace,
        operation: 'generate',
        policyFile,
        env: { RELAVIUM_PROVIDER_LOCAL_FIXTURE_API_KEY: ambient },
      });
      const competitor = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        const entered = await probeDispatchFence();
        expect(entered).toBe('entered');
        competitor.sqlite.exec('BEGIN IMMEDIATE; ROLLBACK');
      } finally {
        competitor.sqlite.close();
      }
      function probeDispatchFence() {
        return admitted.startConnection(new AbortController().signal, () => {
          expect(() => competitor.sqlite.exec('BEGIN IMMEDIATE')).toThrow(/locked/u);
          return Promise.resolve('entered');
        });
      }
      expect(buildProviderRouteAdapter(admitted, 'Lab/Retired')).toBeUndefined();
      const adapter = buildProviderRouteAdapter(admitted, model);
      if (adapter === undefined) throw new Error('Fixture adapter is unavailable.');
      expect(adapter.contextLimit?.(model)).toBe(4096);
      const req = {
        model,
        messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'ping' }] }],
        maxTokens: 16,
      };
      await expect(adapter.generate({ ...req, maxTokens: 257 }, ambient)).rejects.toMatchObject({
        llmError: { kind: 'bad_request' },
      });
      await expect(adapter.generate(req, ambient)).resolves.toMatchObject({
        content: [{ type: 'text', text: 'pong' }],
        stopReason: 'stop',
      });
      expect(requests).toEqual([
        {
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 16,
          stream: false,
        },
      ]);

      const probe = admitProviderRoute({
        provider,
        route: 'default',
        home,
        directory,
        cwd: workspace,
        operation: 'probe',
        policyFile,
        env: {},
      });
      expect(buildProviderRouteAdapter(probe, model)).toBeUndefined();
      const lease = {
        markDispatch: vi.fn(),
        assertCurrent: vi.fn(),
        finish: vi.fn(() => 'settled' as const),
      };
      const authorize = vi.fn(() => Promise.resolve(lease));
      await expect(runProviderTextProbe(probe, model, { authorize })).resolves.toMatchObject({
        status: 'pass',
      });
      expect(lease.markDispatch).toHaveBeenCalledOnce();
      expect(lease.assertCurrent).toHaveBeenCalledOnce();
      expect(lease.finish).toHaveBeenCalledOnce();
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          maxRequests: 1,
          maxInputTokens: 256,
          maxOutputTokens: 128,
        }),
      );
      expect(requests[1]).toMatchObject({
        model,
        max_tokens: 128,
        messages: [{ role: 'user', content: 'Reply with the word ready.' }],
      });

      const cancelling = new AbortController();
      let answer: (value: typeof lease) => void = () => undefined;
      let admissionStarted: () => void = () => undefined;
      const waiting = new Promise<void>((resolve) => {
        admissionStarted = resolve;
      });
      const delayedProbe = runProviderTextProbe(probe, model, {
        signal: cancelling.signal,
        authorize: () =>
          new Promise<typeof lease>((resolve) => {
            answer = resolve;
            admissionStarted();
          }),
      });
      await waiting;
      cancelling.abort();
      await expect(delayedProbe).resolves.toEqual({ status: 'fail', reason: 'cancelled' });
      answer(lease);
      await Promise.resolve();
      expect(requests).toHaveLength(2);
      expect(lease.finish).toHaveBeenLastCalledWith({ kind: 'unsent' });

      const cappedConfig = join(workspace, 'capped.toml');
      writeFileSync(cappedConfig, '[preferences]\nchat_max_cost_microcents = 1\n');
      const rateFile = join(workspace, 'route-price.json');
      writeFileSync(
        rateFile,
        JSON.stringify({
          provider,
          route: 'default',
          model,
          effectiveFrom: '2026-01-01T00:00:00Z',
          unit: 'USD',
          scale: 8,
          rates: [
            { meter: 'input_tokens', amount: '1', per: 1_000_000, quantityUnit: 'tokens' },
            { meter: 'output_tokens', amount: '2', per: 1_000_000, quantityUnit: 'tokens' },
          ],
          evidenceRef: 'controlled-route-rate',
          contextTiers: [],
        }),
        { mode: 0o600 },
      );
      const preview = await run('models.pricing', model, {
        ...options,
        provider,
        rateFile,
        dryRun: true,
      });
      expect(preview).toMatchObject({
        code: 0,
        result: {
          preview: true,
          revision: 0,
          previous: null,
          proposed: { unit: 'USD' },
          effective: { after: { unit: 'USD' } },
        },
      });
      expect(
        await run('models.pricing', model, { ...options, provider, rateFile, ifRevision: '1' }),
      ).toMatchObject({ code: 2, result: { reason: 'override_changed' } });
      expect(
        await run('models.pricing', model, { ...options, provider, rateFile, ifRevision: '0' }),
      ).toMatchObject({
        code: 0,
        result: { status: 'ok', source: 'operator', unit: 'USD', revision: 1 },
      });
      // A fresh process cannot depend on pricing, binding or discovery having loaded
      // the macOS adapter. The synchronous permission read must follow preparation.
      const unavailable = vi
        .spyOn(metadata, 'checkedPermissionStateSync')
        .mockImplementation(() => {
          throw new Error('Unavailable native metadata');
        });
      try {
        for (const scope of ['user', 'project']) {
          expect(
            await enter('models.default', {
              positionals: [qualified],
              options: { route: 'default', scope },
            }),
          ).toMatchObject({ code: 2 });
        }
        expect(unavailable).toHaveBeenCalled();
      } finally {
        unavailable.mockRestore();
      }
      const prepare = metadata.preparePermissionState;
      const preparation = vi.spyOn(metadata, 'preparePermissionState');
      const permissionRead = vi.spyOn(metadata, 'checkedPermissionStateSync');
      try {
        for (const scope of ['user', 'project']) {
          permissionRead.mockClear();
          preparation.mockClear();
          let release = () => {};
          const ready = new Promise<void>((resolve) => {
            release = resolve;
          });
          preparation.mockImplementationOnce(async () => {
            await ready;
            await prepare();
          });
          const save = enter('models.default', {
            positionals: [qualified],
            options: { route: 'default', scope },
          });
          try {
            await vi.waitFor(() => expect(preparation).toHaveBeenCalled());
            expect(permissionRead).not.toHaveBeenCalled();
          } finally {
            release();
          }
          expect(await save).toMatchObject({ code: 0 });
          expect(permissionRead).toHaveBeenCalled();
        }
      } finally {
        preparation.mockRestore();
        permissionRead.mockRestore();
      }
      const preferencesReader = openReadOnlyClient(join(directory, 'history.db'));
      try {
        const saved = createModelPickerPreferenceStore(preferencesReader.db);
        expect(saved.list()).toContainEqual(
          expect.objectContaining({
            provider,
            model,
            route: 'default',
            alias: 'Local chat',
            favorite: true,
            hidden: false,
          }),
        );
        const project = projectModelKey(workspace, home);
        if (project === undefined) throw new Error('Expected a project identity.');
        expect(saved.readProject(project)).toMatchObject({
          provider,
          model,
          deployment: { route: 'default', routeKey: route.routeKey },
        });
      } finally {
        preferencesReader.sqlite.close();
      }

      expect(
        await run('provider.probe', provider, { ...options, model }, cappedConfig),
      ).toMatchObject({
        code: 2,
        result: { status: 'refused', reason: 'diagnostic_cap_unavailable' },
      });
      expect(requests).toHaveLength(2);
      expect(await run('provider.probe', provider, { ...options, model })).toMatchObject({
        code: 0,
        result: { status: 'ok', evidence: { text: { status: 'pass' } } },
      });
      expect(requests).toHaveLength(3);

      const resolver = createProviderResolver({}, undefined, {
        reviewedRoutes: { home, cwd: workspace, bindingPolicy: policyFile },
      });
      const currentInspection = resolver.inspectReviewedRoute?.(provider, 'default');
      if (currentInspection === undefined) throw new Error('Expected a reviewed route.');
      const pickerDb = openReadOnlyClient(join(directory, 'history.db'));
      try {
        expect(createModelDiagnosticStore(pickerDb.db).recent()).toMatchObject([
          {
            operation: 'probe',
            provider,
            model,
            status: 'complete',
            billing: 'priced',
            attempt: { status: 'settled' },
          },
        ]);
        const localModel = (providers: Parameters<typeof readReviewedModelChoices>[1]) =>
          readReviewedModelChoices(pickerDb.db, providers, Date.now()).find(
            (row) => row.modelId === model && row.routeId === 'default',
          );
        expect(localModel(resolver)).toMatchObject({
          available: true,
          destination: `http://127.0.0.1:${address.port}/v1`,
          deployment: { routeKey: route.routeKey },
        });
        const moved = localModel({
          inspectReviewedRoute: () => ({
            ...currentInspection,
            routeKey: 'b'.repeat(64),
            approvalRevision: currentInspection.approvalRevision + 1,
          }),
        });
        expect(moved?.available).toBe(false);
        expect(moved?.deployment).toBeUndefined();
        expect(moved?.destination).toBeUndefined();
      } finally {
        pickerDb.sqlite.close();
      }

      const governed = resolver.resolveProvider(provider, model);
      if (governed === undefined) throw new Error('The approved and priced model did not resolve.');
      await expect(governed.generate(req, ambient)).rejects.toMatchObject({
        llmError: { kind: 'bad_request' },
      });

      const tracker = new CostTracker();
      const pricedChain = (cap: number) => {
        const governor = new BudgetGovernor({
          budget: { max_cost_microcents: cap, on_exceed: 'fail' },
          emit: () => Promise.resolve(),
        });
        return new FallbackChain([{ provider: governed, model, maxAttempts: 1 }], {
          keyFor: resolver.keyFor,
          costTracker: tracker,
          sleep: () => Promise.resolve(),
          async preAttempt(info) {
            expect(info.scopedSpend).toMatchObject({ unit: 'USD', reserved: 412_800 });
            await governor.checkPreEgress({
              ...info,
              route: 'text',
              inputTokensEstimate: 1,
              maxTokensEstimate: 16,
            });
          },
        });
      };
      await expect(pricedChain(400_000).generate(req)).rejects.toThrow();
      expect(requests).toHaveLength(3);
      expect(tracker.cumulativeCostMicrocents).toBe(0);
      await pricedChain(420_000).generate(req);
      expect(requests).toHaveLength(4);
      expect(tracker.cumulativeCostMicrocents).toBe(1400);

      const workflowFile = join(workspace, 'approved-workflow.yaml');
      writeFileSync(
        workflowFile,
        `schema_version: '1.0'
workflow:
  id: approved-provider-workflow
  budget: {max_cost_microcents: 500000, on_exceed: fail, strict_cost_cap: true}
  agents:
    - {id: worker, model: '${model}', provider: ${provider}, system_prompt: go}
  nodes:
    - {id: task, type: agent, agent_ref: worker, prompt_template: hello}
    - {id: out, type: output}
  edges:
    - {from: task, to: out}
`,
      );
      const workflow = await enter('run', { positionals: [workflowFile], options: {} });
      expect(workflow.code, workflow.diagnostic).toBe(0);
      expect(requests).toHaveLength(5);
      expect(requests.at(-1)).toMatchObject({ model, stream: false, max_tokens: 256 });

      const project = projectModelKey(workspace, home);
      if (project === undefined) throw new Error('Expected a project identity.');
      const settings = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        expect(
          createModelPickerPreferenceStore(settings.db).setProject(project, {
            provider,
            model,
            reasoningEffort: 'high',
            deployment: { provider, model, route: 'default', routeKey: route.routeKey },
          }),
        ).toBe(true);
      } finally {
        settings.sqlite.close();
      }
      expect(
        readProjectModelDefault(loadResolvedConfig({ cwd: workspace, home })).config.chat
          .reasoningEffort,
      ).toBe('high');
      expect(
        resolver.inspectModelEffort?.({
          provider,
          model,
          route: 'default',
          routeKey: route.routeKey,
        }),
      ).toContain('high');
      const chat = await enter('chat', {
        positionals: [],
        options: { model, provider, route: 'default', print: 'hello', instructions: false },
      });
      expect(chat.code, chat.diagnostic).toBe(0);
      expect(requests).toHaveLength(6);
      expect(requests.at(-1)).toMatchObject({
        model,
        stream: false,
        max_tokens: 256,
        reasoning_effort: 'high',
      });

      outputTokens = 500;
      await expect(pricedChain(420_000).generate(req)).rejects.toMatchObject({
        llmError: { code: 'route_spend_uncertain', retryable: false },
      });
      expect(requests).toHaveLength(7);
      expect(tracker.cumulativeCostMicrocents).toBe(1400);

      invalidList = true;
      expect(await run('provider.refresh', provider, options)).toMatchObject({
        code: 1,
        result: { status: 'partial', reason: 'invalid_response' },
      });
      const read = openReadOnlyClient(join(directory, 'history.db'));
      try {
        expect(
          read.sqlite
            .prepare(
              'SELECT provider, route, model, unit, status, reserved, realized FROM route_spend_attempts ORDER BY reserved, status',
            )
            .all(),
        ).toEqual([
          {
            provider,
            route: 'default',
            model,
            unit: 'USD',
            status: 'settled',
            reserved: 51200,
            realized: 1400,
          },
          {
            provider,
            route: 'default',
            model,
            unit: 'USD',
            status: 'settled',
            reserved: 412800,
            realized: 1400,
          },
          {
            provider,
            route: 'default',
            model,
            unit: 'USD',
            status: 'uncertain',
            reserved: 412800,
            realized: null,
          },
          {
            provider,
            route: 'default',
            model,
            unit: 'USD',
            status: 'settled',
            reserved: 460800,
            realized: 1400,
          },
          {
            provider,
            route: 'default',
            model,
            unit: 'USD',
            status: 'settled',
            reserved: 460800,
            realized: 1400,
          },
        ]);
        const row: unknown = read.sqlite
          .prepare('SELECT id FROM runs ORDER BY started_at LIMIT 1')
          .get();
        if (row === null || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string')
          throw new Error('The workflow did not persist an owner.');
        const runOwnerId = row.id;
        expect(restoreRunRouteExposure(read.db, runOwnerId, 0)).toBe(1400);
        expect(() =>
          assertNoRunRouteRedispatch(read.db, runOwnerId, { nodeStates: new Map() }),
        ).toThrow('may already have been charged');
        expect(() =>
          assertNoRunRouteRedispatch(read.db, runOwnerId, {
            nodeStates: new Map([['task', { status: 'completed' }]]),
          }),
        ).not.toThrow();
        expect(restoreRunRouteExposure(read.db, row.id, Number.MAX_SAFE_INTEGER)).toBe(0);
        const stored = createProviderObservationStore(read.db).load({
          providerUuid: admitted.providerUuid,
          routeId: 'default',
          approvalRevision: admitted.approvalRevision,
          bindingRevision: 0,
        });
        expect(stored).toMatchObject({
          refresh: { status: 'partial', coverage: 'inventory' },
          models: [
            { id: model, contextTokens: 4096 },
            { id: observedModel, contextTokens: 512 },
          ],
        });
        expect(typeof stored?.refresh.lastCompleteAt).toBe('number');
      } finally {
        read.sqlite.close();
      }
      expect(await run('models.explain', `${provider}/${observedModel}`)).toMatchObject({
        code: 2,
        result: { reason: 'model_not_found' },
      });
      expect(seen).toEqual([
        { method: 'GET', path: '/v1/models', auth: undefined },
        { method: 'GET', path: '/v1/models', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'POST', path: '/v1/chat/completions', auth: undefined },
        { method: 'GET', path: '/v1/models', auth: undefined },
      ]);

      outputTokens = 3;
      writeFileSync(
        workflowFile,
        readFileSync(workflowFile, 'utf8').replace(
          'max_cost_microcents: 500000, on_exceed: fail',
          'max_cost_microcents: 1, on_exceed: pause_for_approval',
        ),
      );
      const pause = await enter('run', { positionals: [workflowFile], options: {} });
      expect(pause.code, pause.diagnostic).toBe(3);
      expect(requests).toHaveLength(7);
      const parked = openReadOnlyClient(join(directory, 'history.db'));
      let runId: string;
      try {
        const history = createRunHistoryReader(parked.db);
        const selected = history.listRuns({ status: 'paused' })[0];
        if (selected === undefined) throw new Error('Expected a paused run.');
        runId = selected.id;
        const quote = history
          .loadRunStateEvents(runId)
          .find(
            (event) =>
              event.type === 'budget:authorization' && event.authorization.state === 'paused',
          );
        expect(quote).toMatchObject({
          authorization: {
            allowance: {
              kind: 'frozen',
              quote: {
                kind: 'quoted',
                quote: {
                  amount: { kind: 'representable', microcents: 921600 },
                  provenance: {
                    entries: [
                      { provider, model, estimate: { kind: 'scoped_route', microcents: 460800 } },
                    ],
                  },
                },
              },
            },
          },
        });
      } finally {
        parked.sqlite.close();
      }
      const resumed = await enter('budget.resume', {
        positionals: [runId],
        options: { approveAmount: '921600' },
      });
      expect(resumed.code, resumed.diagnostic).toBe(0);
      expect(requests).toHaveLength(8);

      invalidList = false;
      const secondRoute = { ...options, route: 'secondary' };
      expect(await run('provider.rebind', provider, secondRoute)).toMatchObject({ code: 0 });
      expect(await run('provider.refresh', provider, secondRoute)).toMatchObject({
        code: 0,
        result: { status: 'ok', modelCount: 0, saved: true },
      });
      const inventory = await enter('models', { positionals: [], options: {} });
      expect(inventory.code).toBe(0);
      expect(inventory.diagnostic).not.toContain('"source":"account-observation"');
      expect(inventory.diagnostic).not.toContain('"route":"secondary"');
      expect(inventory.diagnostic).toContain('"modelId":"Lab/Retired"');

      expect(
        await run('models.explain', `${provider}/${model}`, { route: 'secondary' }),
      ).toMatchObject({
        code: 2,
        result: { reason: 'model_route_not_found', routes: ['default'] },
      });
      expect(await run('models.explain', `${provider}/${model}`)).toMatchObject({
        code: 0,
        result: { source: 'operator-draft', route: 'default', model },
      });

      // Exercise the same approved transport through real child sessions.
      // One full reservation fits alongside the first charge, but two do not.
      const rootDb = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        const sessions = createSessionStore(rootDb.db);
        const deployment = { provider, model, route: 'default', routeKey: route.routeKey };
        const agent = { id: 'worker', provider, model, system_prompt: 'Reply briefly.' };
        const common = {
          cwd: workspace,
          projectConfigDir: undefined,
          providers: resolver,
          now: Date.now,
          chat: { ...resolveConfig({}).chat, maxCostMicrocents: 922000, onExceed: 'fail' as const },
        };
        const parent = await buildChatSession({
          ...common,
          agent: { ...agent, id: 'root' },
          agentRef: undefined,
          modelDeployment: deployment,
          uuid: randomUUID,
          requestContext: 'none',
          instructions: noInstructions,
          outputStoreFactory: () => Promise.resolve(undefined),
        });
        const persistence = createSessionPersister({
          store: sessions,
          usageStore: createSessionUsageStore(rootDb.db),
          mode: 'fresh',
          sessionId: parent.sessionId,
          agent: parent.agent,
          context: parent.context,
          handle: parent.handle,
          governor: parent.governor,
          attachUsageWriter: parent.attachUsageWriter,
          attachDurabilityProbe: parent.attachDurabilityProbe,
          attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
          now: Date.now,
          uuid: randomUUID,
        });
        persistence.start();
        parent.session.start();
        try {
          const buildWorker = createDelegationSessionFactory({
            ...common,
            buildSession: buildChatSession,
            parentUsage: parent.delegatedUsage,
            homeDir: home,
            uuid: randomUUID,
          });
          for (const [cap, expected] of [
            [1, 'budget_exceeded'],
            [500000, 'stop'],
            [500000, 'validation'],
            [500000, 'budget_exceeded'],
          ] as const) {
            outputTokens = expected === 'validation' ? 500 : 3;
            const child = await buildWorker(agent, {
              modelDeployment: deployment,
              maxCostMicrocents: cap,
              onListenerError: vi.fn(),
            });
            const results: string[] = [];
            const unsubscribe = child.handle.subscribe((event) => {
              if (event.type === 'session:turn_completed')
                results.push(event.error?.code ?? event.stopReason);
            });
            try {
              child.session.start();
              await child.session.sendMessage('hello');
              expect(results).toEqual([expected]);
              expect(sessions.loadSession(child.sessionId)).toBeUndefined();
            } finally {
              unsubscribe();
              child.session.cancel();
              await child.whenHostSafeToClose();
              await child.closeMcp?.();
              await child.closeOutputStore?.();
            }
          }
          const breakdown = sessions.loadSessionCostBreakdown(parent.sessionId);
          expect(breakdown.totalCostMicrocents).toBe(1400);
          expect(breakdown.coverage.pendingInvocations).toBe(0);
          expect(parent.governor?.realizedCostMicrocents).toBe(1400);
          const exposure = createRouteSpendStore(rootDb.db).readUsdExposure(
            spendOwnerSha256({ kind: 'session', id: parent.sessionId }),
          );
          expect(exposure).toHaveLength(2);
          expect(
            exposure.find((row) => row.status === 'settled')?.sessionCostAcknowledgedAt,
          ).toBeTypeOf('number');
          expect(exposure.find((row) => row.status === 'uncertain')).toMatchObject({
            reserved: 460800,
            sessionCostAcknowledgedAt: null,
          });
          expect(parent.governor?.conservativeState()).toMatchObject({
            microcents: 460800,
            routeHeldMicrocents: 460800,
          });
          expect(sessions.loadSession(parent.sessionId)?.totalConservativeMicrocents).toBe(0);
          const reader = openReadOnlyClient(join(directory, 'history.db'));
          try {
            expect(restoreSessionRouteExposure(reader.db, parent.sessionId)).toBe(460800);
          } finally {
            reader.sqlite.close();
          }
        } finally {
          parent.session.cancel();
          await parent.whenHostSafeToClose();
          persistence.close();
          await parent.closeMcp?.();
          await parent.closeOutputStore?.();
        }
      } finally {
        rootDb.sqlite.close();
      }
      expect(requests).toHaveLength(10);

      const originalPolicy = readFileSync(policyFile, 'utf8');
      writeFileSync(policyFile, '# replaced policy\n', { mode: 0o600 });
      await expect(adapter.generate(req, ambient)).rejects.toMatchObject({
        llmError: { kind: 'bad_request', code: 'policy_changed', retryable: false },
      });
      expect(seen).toHaveLength(14);

      const creditUnit = provider + ':fixture-credit';
      writeFileSync(
        policyFile,
        originalPolicy.replace(
          'expires_at = "2090-01-01T00:00:00Z"',
          `expires_at = "2090-01-01T00:00:00Z"
credit_cap = { provider = "${provider}", unit = "${creditUnit}", scale = 3, max_minor_units = 4352 }`,
        ),
        { mode: 0o600 },
      );
      expect(await run('provider.rebind', provider, options)).toMatchObject({ code: 0 });
      writeFileSync(
        rateFile,
        JSON.stringify({
          provider,
          route: 'default',
          model,
          effectiveFrom: '2026-01-01T00:00:00Z',
          unit: creditUnit,
          scale: 3,
          rates: [
            { meter: 'input_tokens', amount: '1000', per: 1_000_000, quantityUnit: 'tokens' },
            { meter: 'output_tokens', amount: '1000', per: 1_000_000, quantityUnit: 'tokens' },
          ],
          evidenceRef: 'controlled-native-credit-rate',
          contextTiers: [],
        }),
        { mode: 0o600 },
      );
      expect(await run('models.pricing', model, { ...options, provider, rateFile })).toMatchObject({
        code: 0,
        result: { status: 'ok', source: 'operator', unit: creditUnit },
      });
      const approvalWorkflow = readFileSync(workflowFile, 'utf8');
      for (const scope of ['user', 'project']) {
        const refused = await enter(
          'models.default',
          { positionals: [qualified], options: { route: 'default', scope } },
          cappedConfig,
        );
        expect(refused.code).toBe(2);
        expect(JSON.parse(refused.diagnostic)).toMatchObject({
          status: 'refused',
          reason: 'verified_price_required',
        });
      }
      for (const maximum of [4000, 4500]) {
        writeFileSync(
          workflowFile,
          approvalWorkflow.replace(
            'max_cost_microcents: 1, on_exceed: pause_for_approval',
            `credit_caps: [{provider: ${provider}, unit: '${creditUnit}', scale: 3, max_minor_units: ${maximum}}], on_exceed: fail`,
          ),
        );
        const credit = await enter('run', { positionals: [workflowFile], options: {} });
        expect(credit.code, credit.diagnostic).toBe(maximum === 4000 ? 1 : 0);
        expect(requests).toHaveLength(maximum === 4000 ? 10 : 11);
      }
      // The workflow spent 11 credits. A second 4,352-credit reservation
      // no longer fits. Local refusals cannot spend calls or trip the breaker.
      const reviewerDb = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        const parent = await buildChatSession({
          cwd: workspace,
          projectConfigDir: undefined,
          agentRef: undefined,
          chat: {
            ...resolveConfig({}).chat,
            defaultModel: model,
            defaultProvider: provider,
            defaultModelSource: 'global',
            defaultDeployment: { provider, model, route: 'default', routeKey: route.routeKey },
            reviewer: resolveReviewerSettings({ mode: 'on' }),
          },
          providers: resolver,
          now: Date.now,
          uuid: randomUUID,
          requestContext: 'none',
          instructions: noInstructions,
          outputStoreFactory: () => Promise.resolve(undefined),
        });
        const { persistence, store } = reviewerPersistence(parent, reviewerDb.db);
        try {
          persistence.start();
          parent.session.start();
          const control = createReviewerControl({
            built: parent,
            interactive: true,
            store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
          });
          for (let attempt = 0; attempt < 3; attempt++) {
            control.typedTurn([{ text: 'rebase onto main and force-push my branch' }]);
            expect(await consultReviewer(control, workspace)).toEqual({
              kind: 'skip',
              reason: 'budget',
            });
          }
          expect(control.state.tally()).toMatchObject({ calls: 0, failures: 0 });
          expect(control.state.breakerTripped).toBe(false);
          expect(store.loadSessionCostBreakdown(parent.sessionId).coverage).toMatchObject({
            pendingInvocations: 0,
            unknownCalls: 0,
          });
          expect(requests).toHaveLength(11);
        } finally {
          parent.session.cancel();
          await parent.whenHostSafeToClose();
          persistence.close();
          await parent.closeMcp?.();
          await parent.closeOutputStore?.();
        }
      } finally {
        reviewerDb.sqlite.close();
      }
      const ledger = openReadOnlyClient(join(directory, 'history.db'));
      try {
        expect(
          ledger.sqlite
            .prepare(
              'SELECT unit, status, reserved, realized FROM route_spend_attempts WHERE unit = ?',
            )
            .all(creditUnit),
        ).toEqual([{ unit: creditUnit, status: 'settled', reserved: 4352, realized: 11 }]);
      } finally {
        ledger.sqlite.close();
      }

      writeFileSync(
        policyFile,
        originalPolicy.replace(
          'expires_at = "2090-01-01T00:00:00Z"',
          `expires_at = "2090-01-01T00:00:00Z"
unpriced_grant = { model = "${model}", max_input_tokens = 1024, max_output_tokens = 256 }`,
        ),
        { mode: 0o600 },
      );
      expect(await run('provider.rebind', provider, options)).toMatchObject({ code: 0 });
      const unpricedRoute = admitProviderRoute({
        provider,
        route: 'default',
        home,
        directory,
        cwd: workspace,
        operation: 'generate',
        policyFile,
        env: {},
      });
      // A text-only worker must not consume the replacement account's
      // one-use grant while its root still holds the previous connection.
      const replacement = createGovernedRouteAdapter(unpricedRoute, model, {
        directory,
        ownerScopeSha256: 'a'.repeat(64),
      });
      if (!replacement) throw new Error('Missing replacement connection.');
      const staleWorker = new FallbackChain([{ provider: replacement, model, maxAttempts: 1 }], {
        keyFor: resolver.keyFor,
        costTracker: tracker,
        sleep: () => Promise.resolve(),
        scopedSpendOwner: {
          kind: 'session',
          id: 'worker',
          inlineSessionId: 'parent',
          chatTurn: true,
          rootChatDeployment: {
            provider,
            model,
            route: 'default',
            routeKey: unpricedRoute.routeKey,
            connectionId: 'previous-connection',
          },
        },
      });
      await expect(staleWorker.generate(req)).rejects.toThrow('connection changed');
      expect(requests).toHaveLength(11);
      const beforeRetirement = Date.now();
      const retirement = beforeRetirement + 86_400_000;
      let dispatchClockReads: number | undefined;
      const retiringUnpriced = createGovernedRouteAdapter(
        {
          ...unpricedRoute,
          definition: {
            ...unpricedRoute.definition,
            models: (unpricedRoute.definition.models ?? []).map((entry) =>
              entry.id === model
                ? { ...entry, retires_at: new Date(retirement).toISOString() }
                : entry,
            ),
          },
          startConnection: (signal, start) =>
            unpricedRoute.startConnection(signal, () => {
              dispatchClockReads = 0;
              try {
                return start();
              } finally {
                dispatchClockReads = undefined;
              }
            }),
        },
        model,
        {
          directory,
          ownerScopeSha256: 'a'.repeat(64),
          clock: () => {
            if (dispatchClockReads === undefined) return beforeRetirement;
            dispatchClockReads += 1;
            return dispatchClockReads === 1 ? beforeRetirement : retirement;
          },
        },
      );
      if (retiringUnpriced === undefined) throw new Error('No adapter for the unpriced route.');
      const retirementChain = new FallbackChain(
        [{ provider: retiringUnpriced, model, maxAttempts: 1 }],
        {
          keyFor: resolver.keyFor,
          costTracker: tracker,
          sleep: () => Promise.resolve(),
          scopedSpendOwner: {
            kind: 'run',
            id: 'inline-test',
            inlineSessionId: 'parent',
            runNodeId: 'review',
            runStartedAt: beforeRetirement,
          },
        },
      );
      await expect(retirementChain.generate(req)).rejects.toMatchObject({
        llmError: { code: 'model_retired' },
      });
      expect(requests).toHaveLength(11);
      const grants = openReadOnlyClient(join(directory, 'history.db'));
      try {
        expect(
          grants.sqlite
            .prepare(
              "SELECT parent_session_scope_sha256 AS parent FROM route_unpriced_grants WHERE status='released'",
            )
            .all(),
        ).toContainEqual({ parent: spendOwnerSha256({ kind: 'session', id: 'parent' }) });
      } finally {
        grants.sqlite.close();
      }
      // The same grant remains usable because the refused call never dispatched.
      writeFileSync(workflowFile, approvalWorkflow.replace(/^ {2}budget:.*\n/mu, ''));
      const first = await enter('run', { positionals: [workflowFile], options: {} });
      expect(first.code, first.diagnostic).toBe(0);
      expect(requests).toHaveLength(12);
      const reused = await enter('run', { positionals: [workflowFile], options: {} });
      expect(reused.code, reused.diagnostic).toBe(1);
      expect(requests).toHaveLength(12);
      const refusalProbe = admitProviderRoute({
        provider,
        route: 'default',
        home,
        directory,
        cwd: workspace,
        operation: 'probe',
        policyFile,
        env: {},
      });
      for (const [status, reason] of [
        [401, 'invalid_key'],
        [402, 'quota_exhausted'],
        [403, 'permission_denied'],
        [404, 'model_unavailable'],
        [429, 'outcome_unknown'],
      ] as const) {
        refusal = status;
        const finish = vi.fn(() => 'uncertain' as const);
        await expect(
          runProviderTextProbe(refusalProbe, model, {
            authorize: () =>
              Promise.resolve({
                markDispatch: () => undefined,
                assertCurrent: () => undefined,
                finish,
              }),
          }),
        ).resolves.toMatchObject({ status: 'fail', reason });
        expect(finish).toHaveBeenCalledExactlyOnceWith({ kind: 'uncertain' });
      }
      refusal = undefined;
      // A reviewed BYOK route can run with neither a one-use grant nor an approved price.
      const managedFile = join(workspace, 'managed.toml');
      writeFileSync(
        managedFile,
        readFileSync(file, 'utf8')
          .replace(`id = "${provider}"`, `id = "${managedProvider}"`)
          .replace('http://127.0.0.1:', 'https://127.0.0.1:')
          .replace('mode = "none"', 'mode = "bearer"'),
        { mode: 0o600 },
      );
      const managedRecipe = readProviderDefinition(managedFile, workspace);
      if (!managedRecipe.valid) throw new Error('Invalid managed fixture.');
      const managedRoute = previewProviderRoute(managedRecipe.definition);
      if (managedRoute === undefined) throw new Error('Missing managed route.');
      const legacyPolicy = readFileSync(policyFile, 'utf8');
      writeFileSync(
        policyFile,
        legacyPolicy +
          `
[[bindings]]
provider = "${managedProvider}"
route = "default"
route_key = "${managedRoute.routeKey}"
definition_sha256 = "${managedRecipe.definitionSha256}"
credential_source = "environment"
expires_at = "2090-01-01T00:00:00Z"
allow_operations = ["bind", "generate"]
`,
        { mode: 0o600 },
      );
      expect(await run('provider.import', managedFile)).toMatchObject({ code: 0 });
      expect(await run('provider.rebind', managedProvider, options)).toMatchObject({ code: 0 });
      // Keep the anonymous server plaintext. Intercept the separately reviewed
      // HTTPS hop at the socket boundary so no credential reaches that server.
      const mockTls = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((request) => {
        expect(request.scheme).toBe('https');
        expect(request.pinnedIp).toBe('127.0.0.1');
        expect(request.headers?.['authorization']).toBe('Bearer ' + ambient);
        requests.push(request.body);
        const usage = {
          prompt_tokens: 8,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens: 3,
          completion_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 11,
        };
        const stream = request.body?.includes('"stream":true') === true && refusal === undefined;
        const choice = {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'ready' },
        };
        const reply = stream
          ? [
              { choices: [{ index: 0, delta: choice.message, finish_reason: 'stop' }] },
              { choices: [], usage },
            ]
              .map(
                (chunk) =>
                  'data: ' + JSON.stringify({ id: 'fixture-stream', model, ...chunk }) + '\n\n',
              )
              .join('') + 'data: [DONE]\n\n'
          : JSON.stringify(
              refusal === undefined ? { id: 'fixture-reply', model, choices: [choice], usage } : {},
            );
        return Promise.resolve({
          status: refusal ?? 200,
          headers: { 'content-type': stream ? 'text/event-stream' : 'application/json' },
          location: undefined,
          body: {
            async *[Symbol.asyncIterator]() {
              yield await Promise.resolve(Buffer.from(reply));
            },
          },
          dispose: () => {},
        });
      });
      const managedWorkflow = approvalWorkflow.replace(
        `provider: ${provider}`,
        `provider: ${managedProvider}`,
      );
      writeFileSync(workflowFile, managedWorkflow.replace(/^ {2}budget:.*\n/mu, ''));
      const sends = requests.length;
      const uncapped = await enter('run', { positionals: [workflowFile], options: {} });
      expect(mockTls).toHaveBeenCalledTimes(1);
      expect(uncapped.code, uncapped.diagnostic).toBe(0);
      expect(requests).toHaveLength(sends + 1);
      const unpricedHistory = openReadOnlyClient(join(directory, 'history.db'));
      try {
        const history = createRunHistoryReader(unpricedHistory.db);
        const runId = history.listRuns({ status: 'completed' })[0]?.id;
        if (runId === undefined) throw new Error('Missing workflow usage history.');
        expect(history.loadRunStateEvents(runId)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: 'cost:usage_pending', providerManaged: true }),
            expect.objectContaining({
              type: 'cost:attempt_settled',
              model,
              inputTokens: 8,
              outputTokens: 3,
              priced: false,
            }),
          ]),
        );
      } finally {
        unpricedHistory.sqlite.close();
      }
      writeFileSync(workflowFile, managedWorkflow);
      const capped = await enter('run', { positionals: [workflowFile], options: {} });
      expect(capped.code, capped.diagnostic).not.toBe(0);
      expect(requests).toHaveLength(sends + 1);

      const uncappedRoute = admitProviderRoute({
        provider: managedProvider,
        route: 'default',
        home,
        directory,
        cwd: workspace,
        operation: 'generate',
        policyFile,
        env: { RELAVIUM_PROVIDER_MANAGED_FIXTURE_API_KEY: ambient },
      });
      const uncappedAdapter = createGovernedRouteAdapter(uncappedRoute, model, {
        directory,
        ownerScopeSha256: '1'.repeat(64),
      });
      if (uncappedAdapter === undefined) throw new Error('Uncapped route was not loaded.');
      const nextRoute = vi.fn(adapter.generate.bind(adapter));
      const unpricedChain = new FallbackChain(
        [
          { provider: uncappedAdapter, model, maxAttempts: 2 },
          { provider: { ...adapter, generate: nextRoute }, model, maxAttempts: 1 },
        ],
        { keyFor: resolver.keyFor, sleep: () => Promise.resolve() },
      );
      refusal = 402;
      await expect(unpricedChain.generate(req)).rejects.toMatchObject({
        llmError: { status: 402, code: 'quota_exhausted', retryable: false },
      });
      refusal = 429;
      await expect(unpricedChain.generate(req)).rejects.toMatchObject({
        llmError: { status: 429, code: 'outcome_unknown', retryable: false },
      });
      refusal = undefined;
      expect(nextRoute).not.toHaveBeenCalled();
      expect(requests).toHaveLength(sends + 3);
      mockTls.mockRestore();
      writeFileSync(policyFile, legacyPolicy, { mode: 0o600 });
      // The popup's shared refresh action reaches this reviewed account and updates its freshness.
      const catalogDb = openExistingRegistryWriter(join(directory, 'history.db'));
      try {
        const picker = createModelCatalogPort({
          db: catalogDb.db,
          providers: resolver,
          directory,
          now: Date.now,
          uuid: () => 'fixture-model',
        });
        const before = seen.length;
        const refreshed = await picker.refresh();
        expect(
          refreshed.providers.find((row) => row.provider === provider && row.route === 'default'),
        ).toMatchObject({ status: 'refreshed' });
        expect(seen.slice(before)).toContainEqual({
          method: 'GET',
          path: '/v1/models',
          auth: undefined,
        });
        expect(picker.load('connected').refreshedAt).toBeGreaterThan(0);
      } finally {
        catalogDb.sqlite.close();
      }
      await checkProgress('provider.test', true);
      await checkProgress('provider.refresh', true);
      const beforeLifecycleChange = admitProviderRoute({
        provider,
        route: 'default',
        home,
        directory,
        cwd: workspace,
        operation: 'generate',
        policyFile,
        env: {},
      });
      const priorRequestCount = seen.length;
      expect(await run('provider.disable', provider)).toMatchObject({
        code: 2,
        result: { reason: 'confirmation_required' },
      });
      expect(await run('provider.disable', provider, { force: true })).toMatchObject({
        code: 0,
        result: { state: 'disabled', revision: 1 },
      });
      expect(await run('provider.refresh', provider, options)).toMatchObject({
        code: 2,
        result: { reason: 'provider_inactive' },
      });
      expect(await run('provider.enable', provider)).toMatchObject({
        code: 0,
        result: { state: 'enabled', revision: 2 },
      });
      expect(() => beforeLifecycleChange.assertCurrent(new AbortController().signal)).toThrow(
        ProviderRouteAdmissionError,
      );
      expect(await run('provider.remove', provider, { force: true })).toMatchObject({
        code: 0,
        result: { state: 'removed', revision: 3 },
      });
      expect(await run('provider.enable', provider)).toMatchObject({
        code: 2,
        result: { reason: 'removed' },
      });
      expect(await run('provider.explain', provider)).toMatchObject({ code: 0 });
      expect(seen).toHaveLength(priorRequestCount);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

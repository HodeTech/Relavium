import { createClient, runMigrations } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { it, expect, vi } from 'vitest';
import type { ReviewedRouteInspection } from '../providers/reviewed-model-resolver.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { fakeModels, modelsRig, settleWork } from '../popups/models.test-support.js';
import { popupBody } from '../popups/frame-model.js';
import { currentStep, visibleRows } from '../popups/popup-reducer.js';
import { createModelCatalogPort } from './model-catalog-port.js';

// Keep the workload identical on each revision. The local benchmark expands the
// correctness case to the 300-provider distribution in provider-model-evidence.md.
const dense = process.env['RELAVIUM_CATALOG_BENCH'] === '1';
it(
  'preserves every repeated upstream id across sparse and approved catalogs',
  async () => {
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const now = () => Date.UTC(2026, 11, 12, 9);
      const drafts = createProviderDraftStore(client.db, now);
      const approved = new Map<string, ReviewedRouteInspection>();
      let keyChecks = 0;
      let inspections = 0;
      const port = createModelCatalogPort({
        db: client.db,
        now,
        uuid: () => 'unused',
        providers: {
          hasKey: () => {
            keyChecks++;
            return false;
          },
          keyFor: () => {
            throw new Error('Unexpected credential lookup');
          },
          resolveProvider: () => undefined,
          inspectReviewedRoute: (id) => {
            inspections++;
            return approved.get(id);
          },
        },
      });
      const expected = new Set<string>();
      const count = dense ? 300 : 3;
      for (let i = 0; i < count; i++) {
        const id = 'fixture-' + i;
        const models = Array.from({ length: i < count / 3 ? 34 : 33 }, (_, index) => {
          const model = 'Model/' + index;
          expected.add(id + '/' + model);
          return {
            id: model,
            kind: 'chat',
            capabilities: { streaming: true },
            limits: { context_tokens: 8192, max_output_tokens: 1024 },
          };
        });
        const result = drafts.stage({
          schema_version: 1,
          id,
          name: 'Fixture ' + i,
          protocol: 'openai-chat',
          base_url: 'https://' + id + '.example.org/v1',
          auth: { mode: 'bearer' },
          models,
        });
        expect(result.kind).toBe('created');
      }
      function sample<T extends readonly unknown[]>(name: string, read: () => T): T {
        if (!dense) return read();
        for (let i = 0; i < 3; i++) read();
        const values = Array.from({ length: 30 }, () => {
          const start = performance.now();
          read();
          return performance.now() - start;
        }).sort((a, b) => a - b);
        process.stdout.write(
          JSON.stringify({ name, unit: 'ms', p50: values[14], p95: values[28] }) + '\n',
        );
        return read();
      }
      async function measurePicker(label: string, provider: string) {
        if (dense) globalThis.gc?.();
        const baseline = process.memoryUsage();
        const reference = provider + '/Model/32';
        const times = {
          open: new Array<number>(),
          paste: new Array<number>(),
          type: new Array<number>(),
          rss: new Array<number>(),
          heap: new Array<number>(),
        };
        for (let trial = dense ? -3 : 0; trial < (dense ? 30 : 1); trial++) {
          const fake = fakeModels({ current: 'Model/0', provider });
          const rig = modelsRig({
            ...fake.member,
            load: port.load,
            changePreference: port.changePreference,
            now,
          });
          const paint = () => {
            const frame = rig.host.getSnapshot().frame;
            if (frame === undefined) throw new Error('Picker did not open');
            const { state } = currentStep(frame);
            const body = popupBody(state.content, state, {
              innerWidth: 66,
              listRows: 10,
              bodyRows: 16,
            });
            const row = visibleRows(state)[state.selected];
            if (row === undefined || !body.lines.some((line) => line.text.includes(row.label)))
              throw new Error('Missing highlighted result');
            return row;
          };
          const statements = dense && trial !== -3 ? undefined : vi.spyOn(client.sqlite, 'prepare');
          const begin = performance.now();
          rig.open();
          const initial = paint();
          const opened = performance.now();
          rig.settle();
          const reads = statements?.mock.calls.length;
          const checked = keyChecks;
          const inspected = inspections;
          const start = performance.now();
          rig.host.paste(reference.slice(0, -1));
          paint();
          const pasted = performance.now();
          rig.press('2');
          const chosen = paint();
          const finished = performance.now();
          expect(statements?.mock.calls.length).toBe(reads);
          statements?.mockRestore();
          expect(keyChecks).toBe(checked);
          expect(inspections).toBe(inspected);
          expect(initial?.exactMatch).toBe(provider + '/Model/0');
          expect(chosen?.exactMatch).toBe(reference);
          rig.host.dispose();
          await settleWork();
          if (dense && trial === -3)
            process.stdout.write(
              JSON.stringify({
                name: label + '-first-render',
                ms: opened - begin,
                statements: reads,
              }) + '\n',
            );
          if (trial >= 0) {
            times.open.push(opened - begin);
            times.paste.push(pasted - start);
            times.type.push(finished - pasted);
            const usage = process.memoryUsage();
            times.rss.push(usage.rss / 1048576);
            times.heap.push(usage.heapUsed / 1048576);
          }
        }
        if (dense && globalThis.gc) {
          globalThis.gc();
          const usage = process.memoryUsage();
          process.stdout.write(
            JSON.stringify({
              name: label + '-retained',
              heapMiB: (usage.heapUsed - baseline.heapUsed) / 1048576,
              rssMiB: (usage.rss - baseline.rss) / 1048576,
            }) + '\n',
          );
        }
        if (dense)
          for (const [operation, timings] of Object.entries(times)) {
            timings.sort((a, b) => a - b);
            process.stdout.write(
              JSON.stringify({
                name: label + '-' + operation,
                unit: ['heap', 'rss'].includes(operation) ? 'MiB' : 'ms',
                p50: timings[14],
                p95: timings[28],
                max: timings.at(-1),
              }) + '\n',
            );
          }
      }
      expect(sample('draft-connected', () => port.load('connected').entries)).toHaveLength(0);
      const all = sample('draft-all', () => port.load().entries);
      expect(all.filter((entry) => entry.provider.startsWith('fixture-'))).toHaveLength(
        expected.size,
      );
      for (const { draft } of drafts.list('all')) {
        const provider = draft.definition.id;
        const route = prepareProviderRouteReview(draft.definition, 'default');
        if (route === undefined) throw new Error('Expected fixture route');
        const facts = {
          routeKey: route.routeKey,
          definitionSha256: draft.definitionSha256,
          draftRevision: draft.revision,
        };
        const result = await drafts.approveRoute({
          ...facts,
          provider,
          route: 'default',
          expectedApprovalRevision: null,
          authority: { kind: 'interactive', credentialSource: 'keychain' },
        });
        const providerUuid = drafts.inspect(provider)?.providerUuid;
        if (result.kind !== 'approved' || providerUuid === undefined)
          throw new Error('Missing fixture approval');
        approved.set(provider, {
          ...facts,
          providerUuid,
          approvalRevision: result.approval.revision,
          routeId: 'default',
          bindingRevision: 1,
        });
        if (approved.size === 1) await measurePicker('sparse', provider);
      }
      expect(sample('approved-list', () => drafts.list('approved'))).toHaveLength(count);
      await measurePicker('approved', 'fixture-' + (count - 1));
      const rows = sample('approved-connected', () => port.load('connected').entries);
      expect(rows).toHaveLength(expected.size);
      expect(new Set(rows.map((entry) => entry.provider + '/' + entry.modelId))).toEqual(expected);
    } finally {
      client.sqlite.close();
    }
  },
  dense ? 180_000 : 10_000,
);

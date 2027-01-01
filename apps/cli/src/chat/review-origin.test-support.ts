import {
  ReviewRecord,
  ReviewExchange,
  ToolDeniedByUserError,
  unwiredEffectJournal,
  type ToolDispatchContext,
} from '@relavium/core';
import { EvidenceTools } from './evidence-tools.js';
import { expect } from 'vitest';
import type { LiveEvidence } from './live-evidence.js';

// Isolated ports only. The source owner lends the original's audience
// decision, never an identity or destination chosen from the text.
export function checkDerivedAudience(live: LiveEvidence, summary: string, share: boolean) {
  const reader = {},
    producer = {},
    operator = {};
  if (!share) {
    for (const purpose of ['turn', 'summary'] as const) {
      const model = 'claude-sonnet-4-6';
      expect(live.boundRequest(purpose, model, 'anthropic', { model })).toBe(true);
      expect(live.boundRequest(purpose, model, 'anthropic', { model: 'claude-haiku-4-5' })).toBe(
        false,
      );
    }
  }
  const audience = () => live.grants.allows(live.grants.base, 'delegate', 'inherit');
  const record = new ReviewRecord({
    reader,
    objective: 'Check the threshold',
    current: () => true,
    supported: audience,
    resolve: () => false,
    remaining: () => 1,
  });
  const source = { member: 'threshold', version: 'v1' };
  const fact = { id: 'limit', kind: 'observation', sources: [source], text: summary };
  expect(record.apply(reader, { base: 0, put: [fact], resolved: [], next: 'Verify' })).toBe(
    share ? 'applied' : 'unsupported',
  );
  expect(record.view(reader)?.facts).toEqual(share ? [fact] : []);
  expect(record.view(producer)).toBeUndefined();
  record.close();

  const exchange = new ReviewExchange(
    {
      project: 'local',
      chat: 'session',
      operation: 'review',
      generation: 1,
      expires: 5000,
      peers: ['owner', 'reader'].map((position) => ({
        position,
        role: 'reader',
        execution: 'run-' + position,
        occurrence: 1,
        attempt: 1,
        assignment: 1,
        destination: 'claude-sonnet-4-6',
        method: 'independent',
        blind: false,
        after: [],
      })),
      channels: [
        {
          publisher: 'owner',
          reader: 'reader',
          purpose: 'inspect',
          source: source.member,
          version: source.version,
          evidence: 'original',
          fields: 'member-version-unit-value',
          ask: false,
          reply: false,
          expires: 5000,
        },
      ],
    },
    {
      operator,
      profile: 'pilot',
      now: () => 1,
      receipts: 1,
      bytes: 8192,
      questions: 0,
      qualify: (plan) => plan.chat === 'session',
      identity: (p) => (p.position === 'owner' ? producer : reader),
      check: () => true,
      allow: audience,
      originals: () => [
        { ...source, unit: 'ms', value: 42, origin: 'file', conclusive: true },
        {
          member: 'second',
          version: 'v1',
          unit: 'ms',
          value: 42,
          origin: 'test',
          conclusive: true,
        },
      ],
    },
  );
  const value = Number(/(?<!\d)(\d+) ms/u.exec(summary)?.[1]);
  expect(value).toBe(42);
  const publication = { ...source, unit: 'ms', value, report: 1, content: 1 };
  expect(exchange.publish(producer, publication)).toEqual({
    admitted: Number(share),
    blocked: Number(!share),
  });
  const pending = exchange.pending(reader);
  expect(pending).toHaveLength(Number(share));
  if (pending[0])
    expect(exchange.preview(reader, pending[0])).toEqual({
      kind: 'observation',
      ...source,
      unit: 'ms',
      value,
    });
  expect(exchange.inspect(operator)?.exposures).toBe(0);
  expect(live.grants.mayPlan(live.current(), 'review')).toBe(share);
  // Exercise the disclosure check before proposal validation or any write.
  const ctx: ToolDispatchContext = {
    nodeId: 'parent',
    grantedToolIds: new Set(['author_workflow', 'run_workflow']),
    config: {},
    toolPolicy: {},
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: unwiredEffectJournal(),
    effectSlot: 0,
  };
  const tools = new EvidenceTools(new Set(), undefined, 'session');
  for (const name of ctx.grantedToolIds) {
    const offer = () =>
      tools.context(
        {
          type: 'tool_call',
          id: 'offer',
          name,
          args: { yaml: '# ' + summary },
        },
        ctx,
        live,
      );
    if (share) expect(offer()).toBe(ctx);
    else expect(offer).toThrow(ToolDeniedByUserError);
  }
}

import { describe, expect, it } from 'vitest';

import { WORKFLOW_NODE_TYPES } from './constants.js';
import {
  ConditionNodeSchema,
  HumanGateNodeSchema,
  NodeSchema,
  NodeSnapshotSchema,
  ParallelNodeSchema,
} from './node.js';

describe.each([
  ['parallel leaf', ParallelNodeSchema],
  ['node union', NodeSchema],
] as const)('%s membership admission', (_label, schema) => {
  it('refuses a repeated branch without echoing the branch identity', () => {
    const member = 'private-branch-sentinel';
    const result = schema.safeParse({
      id: 'fan',
      type: 'parallel',
      parallel_of: [member, 'other', member],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      expect(result.error.issues[0]?.path).toEqual(['parallel_of']);
      expect(result.error.issues[0]?.message).toContain('duplicate');
      expect(result.error.message).not.toContain(member);
    }
  });

  it('retains declared order for distinct branches', () => {
    const node = { id: 'fan', type: 'parallel', parallel_of: ['z-last', 'a-first'] };
    expect(schema.parse(node)).toEqual(node);
  });
});

describe.each([
  ['condition leaf', ConditionNodeSchema],
  ['node union', NodeSchema],
] as const)('%s branch admission', (_label, schema) => {
  const condition = { id: 'choose', type: 'condition', expression: 'inputs.choice' };

  it.each([true, false, 0, 7, 'private-when-sentinel'])(
    'refuses duplicate typed when value (%s)',
    (when) => {
      const result = schema.safeParse({
        ...condition,
        branches: [
          { when, target_node: 'first' },
          { when, target_node: 'second' },
        ],
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues).toHaveLength(1);
        expect(result.error.issues[0]?.path).toEqual(['branches']);
        expect(result.error.issues[0]?.message).toContain('duplicate');
        expect(result.error.message).not.toContain('private-when-sentinel');
      }
    },
  );

  it('refuses -0 and 0 as the same numeric branch match', () => {
    const result = schema.safeParse({
      ...condition,
      branches: [
        { when: -0, target_node: 'first' },
        { when: 0, target_node: 'second' },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues.map((issue) => issue.path)).toEqual([['branches']]);
  });

  it('preserves boolean/string and number/string distinctions and permits a shared target', () => {
    const node = {
      ...condition,
      branches: [
        { when: true, target_node: 'same' },
        { when: 'true', target_node: 'same' },
        { when: 0, target_node: 'same' },
        { when: '0', target_node: 'same' },
      ],
    };
    expect(schema.parse(node)).toEqual(node);
  });
});

describe.each([
  ['human gate leaf', HumanGateNodeSchema],
  ['node union', NodeSchema],
] as const)('%s timeout admission', (_label, schema) => {
  const gate = { id: 'approval', type: 'human_gate', gate_type: 'approval' };

  it.each(['approve', 'reject'])(
    'refuses orphan timeout_action=%s at the action field',
    (timeout_action) => {
      const result = schema.safeParse({ ...gate, timeout_action });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues).toEqual([
          expect.objectContaining({
            path: ['timeout_action'],
            message: 'timeout_action requires timeout_ms',
          }),
        ]);
    },
  );

  it('permits an untimed gate and timeout without an explicit action', () => {
    expect(schema.parse(gate)).toEqual(gate);
    expect(schema.parse({ ...gate, timeout_ms: 1 })).toEqual({ ...gate, timeout_ms: 1 });
  });

  it.each(['approve', 'reject'])(
    'permits timeout_action=%s with a valid timeout',
    (timeout_action) => {
      const node = { ...gate, timeout_action, timeout_ms: 1 };
      expect(schema.parse(node)).toEqual(node);
    },
  );
});

describe.each([
  ['human gate leaf', HumanGateNodeSchema],
  ['node union', NodeSchema],
] as const)('%s input-gate timeout action', (_label, schema) => {
  const input = { id: 'ask', type: 'human_gate', gate_type: 'input', timeout_ms: 1 };

  it('refuses timeout_action=approve on an input gate, at the action field', () => {
    const result = schema.safeParse({ ...input, timeout_action: 'approve' });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues).toEqual([
        expect.objectContaining({
          path: ['timeout_action'],
          message:
            'an input gate cannot approve on timeout — it takes its input or is rejected; use timeout_action: reject',
        }),
      ]);
  });

  it('permits an input gate that rejects on timeout or names no action', () => {
    expect(schema.parse({ ...input, timeout_action: 'reject' })).toEqual({
      ...input,
      timeout_action: 'reject',
    });
    expect(schema.parse(input)).toEqual(input);
  });
});

it('the frozen snapshot reader still loads an input gate that approves on timeout', () => {
  const parked = {
    id: 'ask',
    type: 'human_gate',
    gate_type: 'input',
    timeout_ms: 1,
    timeout_action: 'approve',
  };
  expect(NodeSnapshotSchema.parse(parked)).toEqual(parked);
});

describe('NodeSchema', () => {
  it('the union has exactly the eight authored node types', () => {
    // Each type's acceptance is proven by "accepts a minimal valid node of each type"
    // below (so a rename fails there); the count catches an extra/missing variant without
    // reading Zod internals.
    expect(NodeSchema.options).toHaveLength(WORKFLOW_NODE_TYPES.length);
  });

  it('accepts a minimal valid node of each authored type', () => {
    const samples: unknown[] = [
      { id: 'in', type: 'input' },
      { id: 'a', type: 'agent', agent_ref: 'my-agent' },
      { id: 'g', type: 'human_gate', gate_type: 'approval' },
      {
        id: 'c',
        type: 'condition',
        expression: 'x > 1',
        branches: [{ when: true, target_node: 'a' }],
      },
      { id: 't', type: 'transform', transform: '{ x: 1 }' },
      { id: 'p', type: 'parallel', parallel_of: ['a'] },
      { id: 'm', type: 'merge', merge_strategy: 'concat' },
      { id: 'o', type: 'output' },
    ];
    for (const sample of samples) {
      expect(NodeSchema.safeParse(sample).success).toBe(true);
    }
  });

  it('rejects a reserved/engine-only type that is not authorable in v1.0', () => {
    expect(NodeSchema.safeParse({ id: 'l', type: 'loop' }).success).toBe(false);
    expect(NodeSchema.safeParse({ id: 's', type: 'subworkflow' }).success).toBe(false);
    expect(NodeSchema.safeParse({ id: 't', type: 'tool' }).success).toBe(false);
  });

  it('rejects a non-kebab-case node id', () => {
    expect(NodeSchema.safeParse({ id: 'My_Node', type: 'input' }).success).toBe(false);
  });

  it('accepts an above-chain retry budget on condition / transform / merge (ADR-0040)', () => {
    const retry = { max: 3, backoff: 'exponential', backoff_ms: 500, retry_on: ['tool_failed'] };
    const samples: unknown[] = [
      {
        id: 'c',
        type: 'condition',
        expression: 'x',
        branches: [{ when: true, target_node: 'a' }],
        retry,
      },
      { id: 't', type: 'transform', transform: '1', retry },
      { id: 'm', type: 'merge', merge_strategy: 'concat', retry },
    ];
    for (const sample of samples) {
      expect(NodeSchema.safeParse(sample).success).toBe(true);
    }
  });

  it('accepts output_modalities on an agent node and rejects document/empty/unknown (1.AF, ADR-0044)', () => {
    const ok = { id: 'a', type: 'agent', agent_ref: 'x', output_modalities: ['text', 'image'] };
    expect(NodeSchema.safeParse(ok).success).toBe(true);
    // `document` is input-only — not an output modality; `audio`/`video` are valid.
    expect(
      NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'x', output_modalities: ['audio'] })
        .success,
    ).toBe(true);
    expect(
      NodeSchema.safeParse({
        id: 'a',
        type: 'agent',
        agent_ref: 'x',
        output_modalities: ['document'],
      }).success,
    ).toBe(false);
    // an empty array is rejected (omit the field for text-only)
    expect(
      NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'x', output_modalities: [] })
        .success,
    ).toBe(false);
    // an unknown value is rejected
    expect(
      NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'x', output_modalities: ['gif'] })
        .success,
    ).toBe(false);
  });

  it('accepts the generative media-volume knobs count/duration_seconds on an agent node (1.AG/ADR-0045 §1)', () => {
    expect(
      NodeSchema.safeParse({
        id: 'a',
        type: 'agent',
        agent_ref: 'x',
        output_modalities: ['image'],
        count: 4,
      }).success,
    ).toBe(true);
    expect(
      NodeSchema.safeParse({
        id: 'a',
        type: 'agent',
        agent_ref: 'x',
        output_modalities: ['audio'],
        duration_seconds: 12.5,
      }).success,
    ).toBe(true);
    // non-positive / non-integer count is rejected
    expect(NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'x', count: 0 }).success).toBe(
      false,
    );
    expect(
      NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'x', count: 1.5 }).success,
    ).toBe(false);
    expect(
      NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'x', duration_seconds: -1 })
        .success,
    ).toBe(false);
  });

  it('accepts a relative save_to on an output node, rejects absolute/traversal/unknown-key (1.AF, A9)', () => {
    expect(
      NodeSchema.safeParse({ id: 'o', type: 'output', save_to: 'out/{{ run.id }}/image.png' })
        .success,
    ).toBe(true);
    expect(NodeSchema.safeParse({ id: 'o', type: 'output', save_to: '/etc/passwd' }).success).toBe(
      false,
    );
    expect(
      NodeSchema.safeParse({ id: 'o', type: 'output', save_to: '../escape/x.png' }).success,
    ).toBe(false);
    expect(
      NodeSchema.safeParse({ id: 'o', type: 'output', save_to: String.raw`C:\win.png` }).success,
    ).toBe(false);
    // both drive-letter forms and a UNC path are rejected
    expect(NodeSchema.safeParse({ id: 'o', type: 'output', save_to: 'C:/win.png' }).success).toBe(
      false,
    );
    expect(
      NodeSchema.safeParse({ id: 'o', type: 'output', save_to: String.raw`\\server\share\x.png` })
        .success,
    ).toBe(false);
    // strict objects still reject an unknown key, and output_modalities is agent-only
    expect(NodeSchema.safeParse({ id: 'o', type: 'output', bogus: 1 }).success).toBe(false);
    expect(
      NodeSchema.safeParse({ id: 'o', type: 'output', output_modalities: ['image'] }).success,
    ).toBe(false);
  });

  it('save_to enforces the run.id-only interpolation restriction at parse (1.AF, ADR-0044 §2)', () => {
    const parse = (save_to: string): boolean =>
      NodeSchema.safeParse({ id: 'o', type: 'output', save_to }).success;
    // A literal (no interpolation) and a `{{ run.id }}`-only template (with/without spaces) are accepted.
    expect(parse('output.png')).toBe(true);
    expect(parse('out/{{run.id}}/image.png')).toBe(true);
    expect(parse('{{ run.id }}/image.png')).toBe(true);
    // A non-run.id reference — or a filtered / trailing-path run.id — is rejected at parse, not only at runtime.
    expect(parse('{{ inputs.name }}/x.png')).toBe(false);
    expect(parse('out/{{ ctx.dir }}/x.png')).toBe(false);
    expect(parse('{{ run.outputs.node.path }}')).toBe(false);
    expect(parse('{{ run.id | upper }}/x.png')).toBe(false);
    expect(parse('{{ run.id.x }}/x.png')).toBe(false);
    // A mix that includes one disallowed reference alongside run.id is still rejected.
    expect(parse('{{ run.id }}/{{ inputs.x }}.png')).toBe(false);
    // The strip-and-check shares no grammar with the engine lexer, so a brace-in-string reference (which the
    // prior naive `{{[^}]*}}` regex wrongly ACCEPTED, since the inner `}` stopped it from matching the ref) is
    // still rejected — the exact load-vs-runtime gap this guards. The adjacency case is the sharpest: the old
    // regex matched the leading `{{ run.id }}`, failed to match the brace-in-string ref, and so passed.
    expect(parse('{{ run.outputs["a}b"] }}/x.png')).toBe(false);
    expect(parse('{{ run.id }}{{ run.outputs["x}y"] }}.png')).toBe(false);
    // A degenerate / empty interpolation is rejected (it is not `{{ run.id }}`, so it survives the strip).
    expect(parse('{{}}/x.png')).toBe(false);
    expect(parse('{{   }}/x.png')).toBe(false);
    // A bare `}}` with no opening `{{` is literal text to BOTH the schema strip and the engine lexer — accepted.
    expect(parse('out/}} literal.png')).toBe(true);
  });

  it('rejects a retry_on listing a non-retryable error code (ADR-0040 A.4)', () => {
    // `tool_denied` is fatal — retrying it just re-denies; the subset enum rejects it at parse.
    const bad = {
      id: 't',
      type: 'transform',
      transform: '1',
      retry: { max: 2, backoff: 'linear', retry_on: ['tool_denied'] },
    };
    expect(NodeSchema.safeParse(bad).success).toBe(false);
    // …and an empty retry_on (a budget that retries on nothing) is rejected too.
    const empty = {
      id: 't',
      type: 'transform',
      transform: '1',
      retry: { max: 2, backoff: 'linear', retry_on: [] },
    };
    expect(NodeSchema.safeParse(empty).success).toBe(false);
  });

  it('rejects an agent node missing agent_ref', () => {
    expect(NodeSchema.safeParse({ id: 'a', type: 'agent' }).success).toBe(false);
  });

  it('rejects a human_gate with an invalid timeout_action', () => {
    expect(
      NodeSchema.safeParse({
        id: 'g',
        type: 'human_gate',
        gate_type: 'approval',
        timeout_action: 'fail',
      }).success,
    ).toBe(false);
  });

  // Each case omits exactly one required field; the error must land on THAT field, so a
  // reject can't pass for an unrelated reason.
  const missingRequired: [string, unknown][] = [
    ['gate_type', { id: 'g', type: 'human_gate' }],
    ['expression', { id: 'c', type: 'condition', branches: [{ when: true, target_node: 'a' }] }],
    ['branches', { id: 'c', type: 'condition', expression: 'x > 1' }],
    ['transform', { id: 't', type: 'transform' }],
    ['parallel_of', { id: 'p', type: 'parallel' }],
    ['merge_strategy', { id: 'm', type: 'merge' }],
    ['agent_ref', { id: 'a', type: 'agent' }],
  ];
  it.each(missingRequired)(
    'rejects a node missing required %s, with the error on that field',
    (field, node) => {
      const result = NodeSchema.safeParse(node);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path.includes(field))).toBe(true);
      }
    },
  );

  it('rejects empty / reserved control-node values', () => {
    // condition needs >= 1 branch; parallel needs >= 1 branch; best_of_n is reserved.
    expect(
      NodeSchema.safeParse({ id: 'c', type: 'condition', expression: 'x', branches: [] }).success,
    ).toBe(false);
    expect(NodeSchema.safeParse({ id: 'p', type: 'parallel', parallel_of: [] }).success).toBe(
      false,
    );
    expect(
      NodeSchema.safeParse({ id: 'm', type: 'merge', merge_strategy: 'best_of_n' }).success,
    ).toBe(false);
  });

  it('accepts a custom merge with no merge_fn at the node level (the cross-field rule lives at WorkflowSchema)', () => {
    // This existing exception is deliberate: `merge_strategy:custom` without `merge_fn`
    // remains accepted here and is rejected at the complete WorkflowSchema boundary.
    expect(NodeSchema.safeParse({ id: 'm', type: 'merge', merge_strategy: 'custom' }).success).toBe(
      true,
    );
  });

  it('pins condition default + when invariants', () => {
    const cond = {
      id: 'c',
      type: 'condition',
      expression: 'x > 1',
      branches: [{ when: true, target_node: 'a' }],
    };
    expect(NodeSchema.safeParse({ ...cond, default: 'Not Kebab' }).success).toBe(false); // default is a kebab node id
    expect(NodeSchema.safeParse({ ...cond, default: 'fallback-node' }).success).toBe(true);
    // a when value may be a string expression or a literal (string | number | boolean)
    expect(
      NodeSchema.safeParse({ ...cond, branches: [{ when: 'foo', target_node: 'a' }] }).success,
    ).toBe(true);
    expect(
      NodeSchema.safeParse({ ...cond, branches: [{ when: 7, target_node: 'a' }] }).success,
    ).toBe(true);
  });

  it('rejects an empty transform expression', () => {
    expect(NodeSchema.safeParse({ id: 't', type: 'transform', transform: '' }).success).toBe(false);
  });

  it('accepts an agent node with optional overrides, and a minimal one without', () => {
    expect(NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'ag' }).success).toBe(true);
    expect(
      NodeSchema.safeParse({
        id: 'a',
        type: 'agent',
        agent_ref: 'ag',
        prompt_template: 'p',
        model: 'gpt-4o',
        temperature: 0.5,
        max_tokens: 500,
        tools: ['read_file'],
        timeout_ms: 30000,
        retry: { max: 2, backoff: 'linear' },
      }).success,
    ).toBe(true);
  });

  it('rejects a condition branch with a non-kebab target_node', () => {
    expect(
      NodeSchema.safeParse({
        id: 'c',
        type: 'condition',
        expression: 'x > 1',
        branches: [{ when: true, target_node: 'Not Kebab' }],
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown / typo key on a node — strict authored YAML (ADR-0023)', () => {
    expect(NodeSchema.safeParse({ id: 'in', type: 'input', extra: 1 }).success).toBe(false);
    expect(
      NodeSchema.safeParse({ id: 'a', type: 'agent', agent_ref: 'ag', temprature: 0.5 }).success,
    ).toBe(false);
  });

  it('rejects a non-finite / out-of-range agent-node temperature', () => {
    const node = { id: 'a', type: 'agent', agent_ref: 'ag' };
    expect(NodeSchema.safeParse({ ...node, temperature: Infinity }).success).toBe(false);
    expect(NodeSchema.safeParse({ ...node, temperature: 3 }).success).toBe(false);
    expect(NodeSchema.safeParse({ ...node, temperature: 0.5 }).success).toBe(true);
  });

  it('rejects the reserved timeout_action escalate (v1.0 allows only reject / approve)', () => {
    const gate = { id: 'g', type: 'human_gate', gate_type: 'approval', timeout_ms: 1 };
    expect(NodeSchema.safeParse({ ...gate, timeout_action: 'escalate' }).success).toBe(false);
    expect(NodeSchema.safeParse({ ...gate, timeout_action: 'reject' }).success).toBe(true);
    expect(NodeSchema.safeParse({ ...gate, timeout_action: 'approve' }).success).toBe(true);
  });

  it('rejects the reserved expression_type jmespath / jsonlogic (v1.0 allows only js)', () => {
    const cond = {
      id: 'c',
      type: 'condition',
      expression: 'x > 1',
      branches: [{ when: true, target_node: 'a' }],
    };
    expect(NodeSchema.safeParse({ ...cond, expression_type: 'jmespath' }).success).toBe(false);
    expect(NodeSchema.safeParse({ ...cond, expression_type: 'jsonlogic' }).success).toBe(false);
    expect(NodeSchema.safeParse({ ...cond, expression_type: 'js' }).success).toBe(true);
  });

  it('accepts only a boolean declaration for a required answer', () => {
    const node = { id: 'review', type: 'agent', agent_ref: 'writer' };
    for (const value of ['true', 0, 1, null, {}, []])
      expect(NodeSchema.safeParse({ ...node, require_answer: value }).success).toBe(false);
    for (const value of [true, false])
      expect(NodeSchema.safeParse({ ...node, require_answer: value }).success).toBe(true);
  });
  it('accepts system_prompt_append + output_schema on an agent node, and output_schema on transform', () => {
    expect(
      NodeSchema.safeParse({
        id: 'a',
        type: 'agent',
        agent_ref: 'ag',
        system_prompt_append: 'Focus on auth issues.',
        output_schema: {
          type: 'object',
          required: ['score'],
          properties: { score: { type: 'number' } },
        },
      }).success,
    ).toBe(true);
    expect(
      NodeSchema.safeParse({
        id: 't',
        type: 'transform',
        transform: '{ x: 1 }',
        output_schema: { type: 'object' },
      }).success,
    ).toBe(true);
  });
});

describe('media-volume knobs are bounded (`CR-55` review)', () => {
  const agent = (extra: Record<string, unknown>): unknown => ({
    id: 'n',
    type: 'agent',
    agent_ref: 'a',
    prompt_template: 'go',
    ...extra,
  });

  it('rejects a non-finite duration and an overflowing count', () => {
    // Both feed `units × rate`. Unbounded, the schema admitted these and the resulting `cost:updated` was
    // rejected by the run-event schema AFTER the provider had been called and billed.
    expect(
      NodeSchema.safeParse(agent({ duration_seconds: Number.POSITIVE_INFINITY })).success,
    ).toBe(false);
    expect(NodeSchema.safeParse(agent({ count: 2 ** 53 })).success).toBe(false);
  });

  it('still accepts realistic volumes', () => {
    expect(NodeSchema.safeParse(agent({ count: 4 })).success).toBe(true);
    expect(NodeSchema.safeParse(agent({ duration_seconds: 12.5 })).success).toBe(true); // fractional by contract
  });
});

it('admits only literal whole-read contracts on required answers', () => {
  const base = { type: 'agent', id: 'read', agent_ref: 'reader', require_answer: true };
  const file = { tool: 'read_file', path: 'order.csv', snapshot_input: 'expected' };
  const listing = { tool: 'list_directory', path: '.' };
  for (const require_read of [file, listing])
    expect(NodeSchema.parse({ ...base, require_read })).toEqual({ ...base, require_read });
  for (const require_read of [
    { ...file, tool: 'find_files' },
    { ...file, path: '.' },
    { ...listing, glob: '*' },
    { ...listing, path: '../etc' },
    { ...listing, path: '/absolute' },
    { ...listing, path: '{{inputs.path}}' },
    { ...file, snapshot_input: '' },
  ])
    expect(NodeSchema.safeParse({ ...base, require_read }).success).toBe(false);
  expect(NodeSchema.safeParse({ ...base, require_answer: false, require_read: file }).success).toBe(
    false,
  );
});

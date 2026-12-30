import { describe, expect, it } from 'vitest';
import { WorkflowSchema, WorkflowSnapshotSchema } from './workflow.js';
import { SCHEMA_VERSION } from './constants.js';

const call = {
  type: 'subworkflow',
  id: 'call',
  workflow_id: { file: 'daily/news.relavium.yaml' },
  input_mapping: [
    { input: 'first', from: { input: 'source_1' } },
    { input: 'second', from: { node: 'prepare' } },
  ],
  output_mapping: [{ output: 'done', as: 'summary' }],
};

function doc(node: unknown = call, schema_version = '1.1') {
  return {
    schema_version,
    workflow: {
      id: 'brief',
      inputs: [{ name: 'source_1', type: 'string' }],
      nodes: [{ id: 'prepare', type: 'input' }, node],
      edges: [{ from: 'prepare', to: 'call' }],
    },
  };
}
describe.each([WorkflowSchema, WorkflowSnapshotSchema])(
  'versioned workflow reader %#',
  (reader) => {
    it('preserves 1.0 documents, accepts ordinary 1.1, and keeps 1.0 the default', () => {
      expect(SCHEMA_VERSION).toBe('1.0');
      for (const version of ['1.0', '1.1']) {
        const old = doc({ id: 'call', type: 'output' }, version);
        expect(reader.parse(old)).toEqual(old);
      }
    });
    it('round trips a direct path and a catalog reference', () => {
      for (const workflow_id of [call.workflow_id, { catalog: 'daily' }]) {
        const source = doc({ ...call, workflow_id });
        expect(reader.parse(source)).toEqual(source);
      }
    });
    it('rejects a call with the required version in its diagnostic', () => {
      expect(() => reader.parse(doc(call, '1.0'))).toThrow(/requires schema_version.*1\.1/u);
    });
    it('keeps loop reserved and rejects unknown versions', () => {
      expect(reader.safeParse(doc({ type: 'loop', id: 'call' })).success).toBe(false);
      expect(reader.safeParse(doc(call, '1.2')).success).toBe(false);
    });
    it.each([
      { workflow_id: 'daily' },
      { workflow_id: { ...call.workflow_id, catalog: 'daily' } },
      { workflow_id: { file: 'https://example.invalid/daily.relavium.yaml' } },
      { workflow_id: { file: '{{inputs.name}}.relavium.yaml' } },
      { workflow_id: { file: '/daily.relavium.yaml' } },
      { workflow_id: { file: 'D:\\daily.relavium.yaml' } },
      { workflow_id: { file: 'daily.agent.yaml' } },
      { workflow_id: { catalog: '{{node.name}}' } },
      { input_mapping: [{ input: 'n', from: { node: 'prepare', input: 'z' } }] },
      { input_mapping: [{ input: 'n', from: { node: 'prepare', path: 'a' } }] },
      {
        input_mapping: [
          { input: 'n', from: { input: 'source_1' } },
          { input: 'n', from: { node: 'prepare' } },
        ],
      },
      { input_mapping: [{ input: 'n', from: '{{inputs.name}}' }] },
      { output_mapping: [] },
      {
        output_mapping: [
          { output: 'done', as: 'x' },
          { output: 'other', as: 'x' },
        ],
      },
      {
        output_mapping: [
          { output: 'done', as: 'x' },
          { output: 'done', as: 'y' },
        ],
      },
      { output_mapping: [{ output: 'done', as: '{{inputs.name}}' }] },
      { retry: { max_attempts: 2 } },
    ])('rejects ambiguous, computed and unsupported bindings %#', (change) => {
      expect(reader.safeParse(doc({ ...call, ...change })).success).toBe(false);
    });
  },
);

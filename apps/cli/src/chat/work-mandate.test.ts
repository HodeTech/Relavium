import type { ToolCallPart } from '@relavium/core';
import { expect, it } from 'vitest';

import type { DelegationDelegates } from '../delegation/port.js';
import type { WorkTarget } from '../delegation/report-selection.js';
import { WorkMandate } from './work-mandate.js';

const call = (name: string, args: unknown = {}): ToolCallPart => ({
  type: 'tool_call',
  id: 'tool',
  name,
  args,
});
const send = (id = 'w1', assignmentRevision = 3) =>
  call('delegation_control', { action: 'send', id, message: 'continue', assignmentRevision });

function observations(revision: () => number): DelegationDelegates {
  const unused = (): never => {
    throw new Error('Unexpected worker call.');
  };
  return {
    observe: () => (id) => (id === 'w1' ? revision() : undefined),
    invokeAgent: unused,
    listAgents: unused,
    delegateTask: unused,
    delegationControl: unused,
    delegationStatus: unused,
    saveAgent: unused,
  };
}

it.each(['assignment', 'user', 'automatic', 'attachment', 'derived'] as const)(
  'gates launches and new instructions by %s origin',
  (origin) => {
    const work = new WorkMandate();
    const end = work.begin(origin);
    const permitted = origin === 'assignment' || origin === 'user';
    for (const action of [
      send(),
      ...['delegate_task', 'invoke_agent', 'run_workflow', 'author_workflow'].map((name) =>
        call(name),
      ),
    ])
      expect(work.check([action]) === undefined).toBe(permitted);
    expect(work.check([call('delegation_status')])).toBeUndefined();
    end();
    expect(work.assigned).toBe(false);
    expect(work.user).toBe(false);
  },
);

it('advertises only eligible tools and closes every single-read return before the next turn', () => {
  const work = new WorkMandate();
  const finish = work.begin('automatic');
  for (const id of ['delegate_task', 'invoke_agent', 'run_workflow', 'author_workflow'])
    expect(work.workflowOffer(id)).toBe(false);
  expect(work.workflowOffer('delegation_control')).toBe(true);
  expect(work.workflowOffer('list_directory')).toBe(true);
  expect(work.check([send()])).toContain('automatic');
  finish();
  const done = work.begin('single-read-return');
  const status = call('delegation_status');
  expect(work.check([status])).toBeUndefined();
  expect(work.workflowOffer(status.name)).toBe(true);
  expect(work.check([{ ...status, providerExecuted: true }])).toBeTruthy();
  for (const id of [
    'delegate_task',
    'invoke_agent',
    'read_file',
    'list_directory',
    'delegation_control',
    'ask_user',
    'run_workflow',
    'author_workflow',
    'write_file',
  ]) {
    expect(work.workflowOffer(id)).toBe(false);
    expect(work.check([status, call(id)])).toContain('status checks only');
  }
  done();
  const next = work.begin('user');
  expect(work.workflowOffer('delegate_task')).toBe(true);
  expect(work.check([call('delegate_task')])).toBeUndefined();
  next();
});

it('checks the observed revision and allows only one change per worker, excluding report reads', () => {
  const work = new WorkMandate();
  const end = work.begin('user');
  work.offered(observations(() => 3));
  const report = call('delegation_control', { action: 'report', id: 'w1', reportRevision: 1 });
  expect(work.check([send(), report, report])).toBeUndefined();
  expect(work.check([send(), send()])).toContain('one change');
  expect(work.check([send('w1', 4)])).toContain('changed');
  expect(work.check([send('other')])).toContain('changed');
  end();
  expect(work.observed).toBeUndefined();
});

it.each(['continue', 'handoff', 'independent'] as const)(
  'claims the selected %s action only once and rechecks the target',
  (intent) => {
    let current = true;
    let revision = 3;
    const target: WorkTarget = {
      intent,
      id: 'w1',
      revision,
      instruction: 'review',
      current: () => current,
    };
    const work = new WorkMandate();
    const end = work.begin('user', target);
    const action = intent === 'continue' ? send('selected') : call('delegate_task');
    expect(work.targetOffer()).toBe(action.name);
    expect(work.take()).toBeUndefined();
    work.offered(observations(() => revision));
    expect(work.check([action])).toBeUndefined();
    expect(work.check([action, action])).toBeTruthy();
    expect(work.check([{ ...action, providerExecuted: true }])).toBeTruthy();
    expect(work.check([send('w2')])).toBeTruthy();
    expect(work.check([send('w1', 4)])).toBeTruthy();
    current = false;
    expect(work.targetOffer()).toBe(false);
    expect(work.take()).toBeUndefined();
    current = true;
    revision++;
    expect(work.check([action])).toBeTruthy();
    expect(work.take()).toBeUndefined();
    revision--;
    expect(work.take()).toBe(target);
    expect(work.check([action])).toBeTruthy();
    expect(work.take()).toBeUndefined();
    work.accept({ ...target });
    expect(work.accepted).toBe(false);
    work.accept(target);
    expect(work.accepted).toBe(true);
    end();
    expect(work.accepted).toBe(false);
    expect(work.targetOffer()).toBeUndefined();
  },
);

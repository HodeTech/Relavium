import { describe, it, expect, vi } from 'vitest';
import type { WorkflowSelection } from '../workflows/catalog.js';
import { createWorkflowRunQueue } from '../authoring/workflow-tool.js';
import { WorkflowSharing } from './workflow-sharing.js';

const path = { path: 'directory', dev: '0', ino: '1' };
function choice(digest: string): WorkflowSelection {
  return {
    digest,
    expectedSourceDigest: 'body-' + digest,
    reviewedReferences: null,
    expectedArtifactIdentity: {
      artifact: { ...path, ino: digest },
      workspace: path,
      project: path,
    },
  };
}
function owner() {
  const share = new WorkflowSharing();
  const files = new Map([
    ['alpha', choice('a')],
    ['beta', choice('b')],
  ]);
  const read = vi.fn<() => Promise<ReadonlyMap<string, WorkflowSelection> | undefined>>(() =>
    Promise.resolve(new Map(files)),
  );
  const changed = vi.fn();
  const host = {
    read,
    changed,
    destination: 'Chat 1 / local',
    list: true,
    launch: true,
    current: () => true,
  };
  share.bind(host);
  const queue = createWorkflowRunQueue((name) => share.select(name));
  const select = async (...names: string[]) => {
    const page = await share.review();
    if (!page) throw new Error('expected review');
    return share.apply(page, names, new AbortController().signal);
  };
  return { share, files, read, changed, host, queue, select };
}
describe('chat-local workflow names', () => {
  it('never looks up an unknown name and keeps refusals neutral, even for a real unshared workflow', async () => {
    const { share, queue, read } = owner();
    share.supplied('try /beta or alpha.yaml or longer-alpha');
    const refused = await queue.request({ workflow: 'alpha' });
    expect(refused.status).toBe('refused');
    for (const workflow of ['beta', 'unknown', 'alpha'])
      expect(await queue.request({ workflow })).toEqual(refused);
    expect(read).not.toHaveBeenCalled();
    expect(queue.drain()).toEqual([]);
    share.supplied('could you run alpha?');
    expect(await queue.request({ workflow: 'alpha' })).toMatchObject({ status: 'queued' });
    expect(read).toHaveBeenCalledOnce();
  });
  it('keeps generated isolation after a long instruction and temporary catalog loss', async () => {
    const { share, select, read } = owner();
    const item = choice('a');
    share.saved({
      identity: item.expectedArtifactIdentity,
      digest: item.expectedSourceDigest,
      slug: 'alpha',
      kind: 'workflow',
      generated: true,
      path: 'alpha',
      display: 'alpha',
    });
    expect(await select('alpha')).toBe(true);
    share.supplied(Array.from({ length: 150 }, (_, index) => 'word' + String(index)).join(' '));
    expect((await share.select('alpha'))?.requireSandboxed).toBe(true);
    read.mockResolvedValueOnce(undefined);
    expect(await share.select('alpha')).toBeUndefined();
    expect((await share.select('alpha'))?.requireSandboxed).toBe(true);
  });
  it('rejects a pending account without permanently closing a fresh route', async () => {
    const { share, host } = owner();
    let current: boolean | 'pending' = 'pending';
    share.bind({ ...host, current: () => current });
    expect(await share.review()).toBeUndefined();
    current = true;
    expect(await share.review()).toMatchObject({ names: ['alpha', 'beta'] });
    current = false;
    expect(await share.review()).toBeUndefined();
    current = true;
    expect(await share.review()).toBeUndefined();
  });
  it('binds a save to the generated source, permission and identity', async () => {
    const { share, files, queue, changed } = owner();
    const item = choice('a');
    share.saved({
      identity: item.expectedArtifactIdentity,
      digest: item.expectedSourceDigest,
      slug: 'alpha',
      kind: 'workflow',
      generated: true,
      path: 'alpha',
      display: 'alpha',
    });
    share.supplied('run alpha');
    expect(await queue.request({ workflow: 'alpha' })).toMatchObject({ status: 'queued' });
    const request = queue.drain()[0];
    if (!request) throw new Error('expected launch');
    expect(request.review.requireSandboxed).toBe(true);
    files.set('alpha', choice('changed'));
    expect(await share.recheck(request)).toBe('notified');
    expect(changed).toHaveBeenCalledWith('alpha');
    files.set('alpha', item);
    expect(await share.select('alpha')).toBeUndefined();
  });
  it.each(['instruction', 'saved', 'references'])(
    'keeps a replacement selected by a fresh review without reviving a stale %s launch',
    async (source) => {
      const { share, files, queue, changed, select } = owner();
      const original = choice('a');
      if (source === 'saved') {
        share.saved({
          identity: original.expectedArtifactIdentity,
          digest: original.expectedSourceDigest,
          slug: 'alpha',
          kind: 'workflow',
          generated: true,
          path: 'alpha',
          display: 'alpha',
        });
      } else share.supplied('run alpha');
      expect(await queue.request({ workflow: 'alpha' })).toMatchObject({ status: 'queued' });
      const first = queue.drain()[0];
      if (!first) throw new Error('missing launch');
      files.set('alpha', source === 'references' ? { ...original, digest: 'new' } : choice('new'));
      expect(await select('alpha')).toBe(true);
      expect(await share.list()).toEqual(['alpha']);
      expect(await share.recheck(first)).toBe('unavailable');
      expect(await share.select('alpha')).toMatchObject({
        digest: 'new',
        requireSandboxed: source === 'saved',
      });
      expect(changed).not.toHaveBeenCalled();
      expect(await select()).toBe(true);
      expect(await share.select('alpha')).toBeUndefined();
      files.set('alpha', original);
      expect(await share.recheck(first)).toBe('unavailable');
    },
  );

  it('withdraws without a working catalog and never treats a newly discovered name as selected', async () => {
    const { share, files, select, read } = owner();
    expect(share.offered()).toBe(false);
    expect(await select('alpha')).toBe(true);
    files.set('gamma', choice('g'));
    expect(share.offered()).toBe(true);
    expect(await share.list()).toEqual(['alpha']);
    read.mockResolvedValue(undefined);
    expect(await share.list()).toBeUndefined();
    expect(await select('beta')).toBe(false);
    expect(await select()).toBe(true);
    expect(share.offered()).toBe(false);
  });
  it('fails closed for a stale or substituted review and after an aborted or delayed result', async () => {
    const { share, files, read } = owner();
    const first = await share.review(),
      current = await share.review();
    if (!first || !current) throw new Error('expected review');
    const controller = new AbortController();
    expect(await share.apply(first, ['alpha'], controller.signal)).toBe(false);
    expect(await share.apply({ ...current }, ['alpha'], controller.signal)).toBe(false);
    files.set('alpha', choice('changed'));
    expect(await share.apply(current, ['alpha'], controller.signal)).toBe(false);
    const next = await share.review();
    if (!next) throw new Error('expected review');
    read.mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve(files);
    });
    expect(await share.apply(next, ['alpha'], controller.signal)).toBe(false);
    expect(share.offered()).toBe(false);
  });
  it('retires selections removed by revalidation and never grants their replacement', async () => {
    const { files, share, select, changed } = owner();
    expect(await select('beta', 'alpha')).toBe(true);
    files.set('alpha', choice('new'));
    expect(await share.list()).toEqual(['beta']);
    expect(changed).toHaveBeenCalledWith('alpha');
    files.delete('beta');
    expect(await share.list()).toEqual([]);
    expect(share.offered()).toBe(false);
    expect(await share.select('alpha')).toBeUndefined();
  });
  it.each(['close', 'route', 'abandon', 'abort'] as const)(
    'drops an in-flight queue lookup on %s',
    async (action) => {
      const { share, queue, host } = owner();
      share.supplied('alpha');
      const controller = new AbortController();
      const pending = queue.request({ workflow: 'alpha' }, controller.signal);
      if (action === 'close') share.close();
      if (action === 'route') host.current = () => false;
      if (action === 'abandon') queue.clear();
      if (action === 'abort') controller.abort();
      expect((await pending).status).toBe('refused');
      expect(queue.drain()).toEqual([]);
    },
  );
  it('checks the real launch port and the independent listing grant before catalog access', async () => {
    const { share, queue, host, read } = owner();
    share.bind({ ...host, launch: false, list: false });
    share.supplied('alpha');
    expect(await share.review()).toBeUndefined();
    expect(await share.list()).toBeUndefined();
    expect((await queue.request({ workflow: 'alpha' })).status).toBe('refused');
    expect(read).not.toHaveBeenCalled();
  });
});

it.each(['recipient', 'withdrawal', 'explicit', 'saved', 'other name', 'redisplay'] as const)(
  'rechecks the exact source of a queued launch after %s',
  async (scenario) => {
    const { share, queue, select, host, files } = owner();
    expect(await select('alpha')).toBe(true);
    const enqueue = async () => {
      expect(await queue.request({ workflow: 'alpha' })).toMatchObject({ status: 'queued' });
      const [request] = queue.drain();
      if (!request) throw Error('Expected a launch for review');
      return request;
    };
    const original = await enqueue();
    if (scenario === 'recipient') {
      share.bind({ ...host, destination: 'Chat 2 / different provider' });
      expect(share.offered()).toBe(false);
      expect(await select('alpha')).toBe(true);
    } else if (scenario === 'other name') {
      files.set('beta', choice('a'));
      expect(await select('alpha', 'beta')).toBe(true);
      expect(await share.recheck({ ...original, workflow: 'beta' })).toBe('unavailable');
    } else if (scenario === 'redisplay') {
      await share.review();
    } else {
      expect(await select()).toBe(true);
      expect(share.offered()).toBe(false);
      if (scenario === 'withdrawal') expect(await select('alpha')).toBe(true);
      if (scenario === 'explicit') share.supplied('run alpha');
      if (scenario === 'saved') {
        const item = choice('a');
        share.saved({
          identity: item.expectedArtifactIdentity,
          digest: item.expectedSourceDigest,
          slug: 'alpha',
          kind: 'workflow',
          generated: false,
          path: 'alpha',
          display: 'alpha',
        });
      }
    }
    const held = scenario === 'other name' || scenario === 'redisplay';
    expect(await share.recheck(original)).toBe(held ? 'current' : 'unavailable');
    expect(await share.recheck(await enqueue())).toBe('current');
  },
);

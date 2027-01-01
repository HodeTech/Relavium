import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import {
  CompositionRefusal,
  admitComposition,
  COMPOSITION_LIMITS,
  type CompositionPlan,
  type CompositionReader,
} from '@relavium/core';
import { canonicalJson } from '@relavium/shared';
import { CliError } from '../process/cli-error.js';
import { openCompositionCatalog } from './catalog.js';
import { observePathIdentity } from '../run-core/artifact-identity.js';

export interface CompositionRequest {
  readonly cwd: string;
  readonly homeDir: string;
  readonly source: string;
  readonly text: string;
  readonly producer: 'home' | 'run';
  readonly interactive: boolean;
  readonly maxTokensEstimate?: number | undefined;
  readonly route: CompositionReader['route'];
  readonly identifyRetained?: boolean;
}

function retained(plan: CompositionPlan): unknown {
  return {
    source: plan.source,
    agents: plan.agents.map((a) => a.source),
    routes: plan.routes,
    calls: plan.calls.map(({ nodeId, child }) => ({ nodeId, child: retained(child) })),
  };
}

/** Run only for explicit local file launches. All other producers must
 * refuse at the parsed root, before following even an agent reference. */
export async function readCompositionTree(request: CompositionRequest) {
  const { cwd, homeDir, source, producer, interactive, route } = request;
  if (!interactive || (producer !== 'home' && producer !== 'run'))
    throw new CliError(
      'invalid_invocation',
      'Open this project workflow in Home or start an interactive run.',
    );
  try {
    const files = openCompositionCatalog(cwd, homeDir);
    const project = observePathIdentity(files.root, 'directory');
    const workspace = observePathIdentity(cwd, 'directory');
    const root = files.read(
      resolve(realpathSync.native(dirname(source)), basename(source)),
      'workflow',
      COMPOSITION_LIMITS.bytes,
    );
    if (root.text !== request.text) throw new Error('changed source');
    const plan = await admitComposition(
      root,
      {
        interactive,
        producer,
        route,
        read: (from, target, remaining) => {
          const name =
            'catalog' in target
              ? files.lookup(target.catalog)
              : resolve(dirname(from.location), 'file' in target ? target.file : target.agent);
          return Promise.resolve(
            files.read(name, 'agent' in target ? 'agent' : 'workflow', remaining),
          );
        },
      },
      request.identifyRetained ? 'identify' : 'launch',
    );
    const snapshotJson = canonicalJson({
      version: 3,
      project,
      workspace,
      maxTokensEstimate: request.maxTokensEstimate ?? null,
      tree: retained(plan),
    });
    if (!files.current() || Buffer.byteLength(snapshotJson) > 24 * 1024 * 1024)
      throw new Error('unavailable snapshot');
    const planDigest = createHash('sha256').update(snapshotJson).digest('hex');
    return Object.freeze({
      plan,
      workspace: workspace.path,
      project: files.root,
      current: files.current,
      snapshotJson,
      planDigest,
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (error instanceof CompositionRefusal)
      throw new CliError('invalid_invocation', new CompositionRefusal(error.reason).message, {
        cause: error,
      });
    throw new CliError(
      'invalid_invocation',
      'Cannot admit the complete workflow tree. Check the project sources, mappings and tool-free text routes.',
      { cause: error },
    );
  }
}
export type ReviewedComposition = Awaited<ReturnType<typeof readCompositionTree>>;

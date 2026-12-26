import {
  CATALOG_COMMANDS,
  COMMAND_DESCRIPTORS,
  MCP_ATTACHMENT_ACTIONS,
  MCP_REGISTRATION_ACTIONS,
  MCP_SECRET_ACTIONS,
  MODEL_PREFERENCE_COMMANDS,
  PROVIDER_LIFECYCLE_COMMANDS,
} from './descriptors.js';
import { buildMediaPruneArgs } from './media-input.js';
import { buildPermissionsRevokeArgs } from './permissions-input.js';
import type { DispatchCommand } from './input.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { eligible } from '../diagnostics/entry.js';
import { admitScreen } from '../process/terminal-display.js';

/** Fixed module edges only; command/model/user strings never become import paths. */
const loadRuntime = () => import('./dispatch.js');
export async function runDiagnosticWorker() {
  return (await import('../diagnostics/runtime.js')).runDiagnosticWorker();
}
export async function runTitleAccountant() {
  return (await loadRuntime()).runTitleAccountant();
}
const RUNTIME_IDS = Object.freeze([
  'init',
  'run',
  'chat',
  'chat-resume',
  'chat-list',
  'chat-export',
  'create',
  'export',
  'import',
  'agent.run',
  'gate',
  'budget.resume',
  'gate.list',
  'list',
  'logs',
  'status',
  'models',
  'models.refresh',
  'models.pricing',
  'provider.list',
  'provider.add',
  'provider.set-key',
  'provider.remove-key',
  'provider.test',
  'provider.refresh',
  'provider.probe',
]);

const routes = new Map<string, DispatchCommand>();
for (const id of RUNTIME_IDS) {
  routes.set(id, async (_id, input, ctx) => {
    let runtime: Awaited<ReturnType<typeof loadRuntime>>;
    try {
      if (ctx.global.terminal !== undefined) {
        await ctx.io.prepareRenderer?.();
        if (ctx.invocation?.registry.termination !== undefined) return 0;
      }
      runtime = await loadRuntime();
    } catch (cause) {
      throw new CliError('cli_internal', '', { cause });
    }
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    const execute = () =>
      ctx.invocation?.registry.termination === undefined
        ? runtime.executeCommand(id, input, ctx)
        : Promise.resolve(EXIT_CODES.success);
    // Pricing must seed before this import. For unpriced commands even
    // the diagnostic presence check follows successful runtime admission.
    return !PRICED_IDS.has(id) && ctx.invocation ? eligible(ctx.invocation, execute) : execute();
  });
}
routes.set('media.prune-temporaries', async (_id, input, ctx) => {
  const args = buildMediaPruneArgs(input);
  const { pruneTemporariesCommand } = await import('./media.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return pruneTemporariesCommand(args, ctx);
});

routes.set('permissions.list', async (_id, _input, ctx) => {
  const { permissionsListCommand } = await import('./permissions.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return permissionsListCommand(ctx);
});
routes.set('models.explain', async (_id, input, ctx) => {
  const { modelExplainCommand } = await import('./model-explain.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return modelExplainCommand(input, ctx);
});
routes.set('models.add', async (_id, input, ctx) => {
  const { addManualModelCommand } = await import('./provider-commands.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return addManualModelCommand(input, ctx);
});
for (const { action } of MODEL_PREFERENCE_COMMANDS) {
  routes.set('models.' + action, async (_id, input, ctx) => {
    const { modelPreferenceCommand } = await import('./model-preferences.js');
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    return modelPreferenceCommand(action, input, ctx);
  });
}
routes.set('mcp.test', async (_id, input, ctx) => {
  const { mcpTestCommand } = await import('./mcp-commands.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return mcpTestCommand(input, ctx);
});
for (const action of MCP_ATTACHMENT_ACTIONS) {
  routes.set('mcp.' + action, async (_id, input, ctx) => {
    const { mcpAttachmentCommand } = await import('./mcp-commands.js');
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    return mcpAttachmentCommand(action, input, ctx);
  });
}
for (const action of MCP_SECRET_ACTIONS) {
  routes.set('mcp.' + action, async (_id, input, ctx) => {
    const { mcpSecretCommand } = await import('./mcp-commands.js');
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    return mcpSecretCommand(action, input, ctx);
  });
}
for (const { action } of MCP_REGISTRATION_ACTIONS) {
  routes.set('mcp.' + action, async (_id, input, ctx) => {
    const { mcpRegistrationCommand } = await import('./mcp-commands.js');
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    return mcpRegistrationCommand(action, input, ctx);
  });
}
for (const { action } of CATALOG_COMMANDS) {
  routes.set('catalog.' + action, async (_id, input, ctx) => {
    const { signedCatalogCommand } = await import('./signed-catalog.js');
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    return signedCatalogCommand(action, input, ctx);
  });
}
for (const operation of PROVIDER_LIFECYCLE_COMMANDS) {
  routes.set('provider.' + operation.action, async (_id, input, ctx) => {
    const { providerLifecycleCommand } = await import('./provider-account-commands.js');
    if (ctx.invocation?.registry.termination !== undefined) return 0;
    return providerLifecycleCommand(operation, input, ctx);
  });
}
routes.set('provider.checks', async (_id, input, ctx) => {
  const { providerChecksCommand } = await import('./provider-commands.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerChecksCommand(input, ctx);
});
routes.set('provider.validate', async (_id, input, ctx) => {
  const { providerValidateCommand } = await import('./provider-definition.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerValidateCommand(input, ctx);
});
routes.set('provider.import', async (_id, input, ctx) => {
  const { providerImportCommand } = await import('./provider-definition.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerImportCommand(input, ctx);
});
routes.set('provider.explain', async (_id, input, ctx) => {
  const { providerExplainDraftCommand } = await import('./provider-definition.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerExplainDraftCommand(input, ctx);
});
routes.set('provider.init', async (_id, input, ctx) => {
  const { providerInitCommand } = await import('./provider-definition-files.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerInitCommand(input, ctx);
});
routes.set('provider.export', async (_id, input, ctx) => {
  const { providerExportDraftCommand } = await import('./provider-definition.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerExportDraftCommand(input, ctx);
});
routes.set('provider.rebind', async (_id, input, ctx) => {
  const { providerRebindCommand } = await import('./provider-account-commands.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return providerRebindCommand(input, ctx);
});
routes.set('permissions.revoke', async (_id, input, ctx) => {
  const args = buildPermissionsRevokeArgs(input);
  const { permissionsRevokeCommand } = await import('./permissions.js');
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  return permissionsRevokeCommand(args, ctx);
});

routes.set('update', async (_id, input, ctx) => {
  const { updateCommand } = await import('./update.js');
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  return updateCommand(input, ctx);
});

export const LAZY_COMMAND_IDS: readonly string[] = Object.freeze([...routes.keys()]);
const advertised = COMMAND_DESCRIPTORS.flatMap((entry) =>
  entry.executorId === undefined ? [] : [entry.executorId],
);
if (advertised.length !== routes.size || advertised.some((id) => !routes.has(id)))
  throw new CliError('cli_internal', '');

const PRICED_IDS = new Set([
  'run',
  'create',
  'import',
  'export',
  'chat',
  'chat-resume',
  'agent.run',
  'gate',
  'budget.resume',
  'models',
  'models.refresh',
  'models.pricing',
]);

/** Read the offline cache before the runtime's first metadata consumer; fixtures/media never seed it. */
export const executeLazyCommand: DispatchCommand = async (id, input, ctx) => {
  if (ctx.invocation?.registry.termination !== undefined) return 0;
  const route = routes.get(id);
  if (route === undefined) throw new CliError('invalid_invocation', 'unknown command.');
  if (
    (ctx.global.allowFsRoots?.length ?? 0) > 0 &&
    !['chat', 'chat-resume', 'agent.run'].includes(id)
  ) {
    throw new CliError(
      'invalid_invocation',
      '--allow-fs-root applies only to Home, chat, chat-resume and agent run.',
    );
  }
  if ((id === 'chat' && input.options['print'] === undefined) || id === 'chat-resume') {
    const global = admitScreen(ctx.io, ctx.global);
    if (global === undefined) return EXIT_CODES.invalidInvocation;
    ctx = { ...ctx, global };
  }
  const execute = async () => {
    if (PRICED_IDS.has(id) && !(id === 'agent.run' && typeof input.options['fixture'] === 'string'))
      await ctx.invocation?.seedFileCatalogOnce();
    if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
    return route(id, input, ctx);
  };
  return ctx.invocation && (PRICED_IDS.has(id) || !RUNTIME_IDS.includes(id))
    ? eligible(ctx.invocation, execute)
    : execute();
};

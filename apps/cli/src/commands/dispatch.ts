import { shellProgress } from '../process/terminal-display.js';
export { runTitleAccountant } from '../chat/title-accountant.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { executeInit } from './init.js';

import {
  createModelCatalogStore,
  createModelMetadataStore,
  createProviderStore,
  openReadOnlyClient,
  type Db,
  type ProviderStore,
} from '@relavium/db';
import type { CatalogModel } from '@relavium/llm';

import { requiresVerifiedChatPricing } from '../config/resolve.js';
import { loadResolvedConfig } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { openLocalDb, type OpenedDb } from '../db/open.js';
import { createModelRefreshService } from '../engine/model-refresh.js';
import {
  KNOWN_PROVIDERS,
  KNOWN_PROVIDER_IDS,
  createProviderResolver,
  type ProviderResolver,
  type ProviderResolverOptions,
} from '../engine/providers.js';
import { openHistoryStore } from '../history/open.js';
import { openSessionStore } from '../history/session-open.js';
import { refreshCatalog, type CatalogRefreshResult } from '../engine/catalog-refresh.js';
import { persistCatalogToDb, syncCatalogFromDb } from '../engine/catalog-metadata.js';
import { CliError, toCliError } from '../process/errors.js';
import { assertInstructionFlags, type InstructionFlags } from '../instructions/options.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { ProviderRouteIdSchema } from '@relavium/shared/provider-definition';
import { autoRisksCanonicalText } from '../chat/auto-risks-text.js';
import { entryProvider } from './chat-entry-model.js';
import { EMPTY_PRINT_PROMPT } from './chat-print.js';
import type { CliIo } from '../process/io.js';
import { selectChatDriver } from './chat-driver.js';
import { installedNetworkProfiles } from '../web/installed-profiles.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { createMcpSecretResolver } from '../secrets/mcp-secret.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import { Readable } from 'node:stream';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import {
  createReviewedModelResolver,
  reviewedRouteOptions,
} from '../providers/reviewed-model-resolver.js';
import {
  projectPublishedBuiltInModels,
  readPublishedModelRoster,
} from '../engine/published-model-roster.js';
import { readReviewedModelChoices } from '../engine/reviewed-model-catalog-view.js';
import {
  prepareReviewedProviderRegistry,
  readLocalConnectionInventory,
} from '../providers/connection-inventory.js';
import { withSynchronousResource } from '../process/synchronous-resource.js';
import {
  createNativeProcessController,
  nativeProcessesForInvocation,
} from '../process/native-process-owner.js';
import {
  MacosManagedCheckoutError,
  withMacosManagedCheckout,
} from '../engine/tool-host/confinement/macos-managed-enrollment.js';
import {
  MacosManagedAttachmentBusy,
  MacosManagedAttachmentUnconfirmed,
  type OwnedMacosAttachment,
} from '../engine/tool-host/confinement/macos-managed-attachment.js';
import { MacosAttachmentReceiptUnconfirmed } from '../engine/tool-host/confinement/macos-managed-project-record.js';
import { HostDeniedError } from '../engine/tool-host/errors.js';
import { agentRunCommand, type AgentRunCommandArgs } from './agent-run.js';
import {
  CATALOG_COMMANDS,
  MCP_ATTACHMENT_ACTIONS,
  MCP_REGISTRATION_ACTIONS,
  MCP_SECRET_ACTIONS,
  MODEL_PREFERENCE_COMMANDS,
  PROVIDER_LIFECYCLE_COMMANDS,
} from './descriptors.js';
import {
  chatCommand,
  chatResumeCommand,
  chatIsInteractive,
  type ChatCommandArgs,
  type ChatCommandDeps,
  type ChatResolvedKeys,
} from './chat.js';
import { runStandaloneProviderSetup } from './standalone-provider-setup.js';
import { createStandardEnvKeyPolicy } from '../engine/standard-env-policy.js';
import type { LoadedConfig } from '../config/load.js';
import { chatExportCommand, type ChatExportCommandArgs } from './chat-export.js';
import { chatListCommand } from './chat-list.js';
import { createCommand } from './create.js';
import { exportCommand, type ExportCommandArgs } from './export.js';
import {
  budgetCommand,
  gateCommand,
  type BudgetCommandArgs,
  type GateCommandArgs,
} from './gate.js';
import { budgetDecisionFromFlags } from '../gate/budget.js';
import { gateListCommand } from './gate-list.js';
import { importCommand, type ImportCommandArgs } from './import.js';
import { listCommand } from './list.js';
import { logsCommand, logsFollowCommand } from './logs.js';
import { modelsCommand, type ModelsCommandArgs } from './models.js';
import { CustomProviderIdentitySchema } from '@relavium/shared/provider-definition';
import { modelsPricingCommand, type ModelsPricingCommandArgs } from './models-pricing.js';
import {
  PRICING_FIELDS,
  pairingIssue,
  pairingSentence,
  priceArgsFromText,
  type PricingFieldId,
} from './pricing-fields.js';
import {
  requireProviderKeyPrompt,
  runProviderCommand,
  type ProviderCommandArgs,
  type ProviderCommandDeps,
} from './provider.js';
import { runCommand, type RunCommandArgs } from './run.js';
import { statusCommand } from './status.js';
import { pruneTemporariesCommand } from './media.js';
import { permissionsListCommand, permissionsRevokeCommand } from './permissions.js';
import { buildPermissionsRevokeArgs } from './permissions-input.js';
import { buildMediaPruneArgs } from './media-input.js';

/**
 * The shared **command dispatch table** ([ADR-0056](../../../../docs/decisions/0056-cli-in-app-slash-command-system-and-manifest.md),
 * 2.5.C). Commander actions ([specs.ts](specs.ts)) call {@link executeCommand} with stable descriptor executor
 * ids. Per-command dependency wiring (keychain, provider resolver, durable stores) lives here; the in-REPL
 * registry remains separate. Each entry is a {@link CommandExecutor} that turns a uniform {@link CommandInput} into the
 * command core's typed args (the pure `build*Args` functions — unit-tested) and assembles its production deps.
 *
 * The `build*Args` extraction is the only behaviour-sensitive change vs the old inline `register*` bodies, so it
 * is kept pure and exhaustively tested; the dep assembly below is copied verbatim from those bodies.
 */

import type {
  CommandExecutor,
  CommandInput,
  CommandOptionValue,
  DispatchContext,
} from './input.js';
export type {
  CommandExecutor,
  CommandInput,
  CommandOptionValue,
  DispatchContext,
} from './input.js';

// ── input extractors (pure) ─────────────────────────────────────────────────

/** A required positional; a missing one is a clean invocation fault (the surface guarantees it via the grammar). */
export function reqPositional(input: CommandInput, index: number, name: string): string {
  const value = input.positionals[index];
  if (value === undefined) {
    throw new CliError('invalid_invocation', `missing argument <${name}>.`);
  }
  return value;
}

/** An optional positional (`undefined` when absent). */
export function optPositional(input: CommandInput, index: number): string | undefined {
  return input.positionals[index];
}

/** A string option value (`undefined` for an absent or non-string value). */
export function optString(value: CommandOptionValue): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A boolean flag — present-and-true ⇒ `true`, anything else ⇒ `false` (commander gives `true | undefined`). */
export function boolFlag(value: CommandOptionValue): boolean {
  return value === true;
}

/** A repeatable string option as a list (`[]` when absent) — narrowed by elimination, no `any` from `Array.isArray`. */
export function stringList(value: CommandOptionValue): readonly string[] {
  if (value === undefined || typeof value === 'string' || typeof value === 'boolean') return [];
  return value;
}

// ── per-command arg builders (pure: CommandInput → the core's typed args) ─────

export function buildRunArgs(input: CommandInput): RunCommandArgs {
  return {
    workflow: reqPositional(input, 0, 'workflow'),
    input: stringList(input.options['input']),
    secretInputsStdin: boolFlag(input.options['secretInputsStdin']),
    // ADR-0084 §6: authorizes THIS invocation and writes no grant. A definite list like `input`, so a
    // consumer never distinguishes "not asked for" from "asked for and empty".
    allowMcpStdio: stringList(input.options['allowMcpStdio']),
  };
}

export function buildChatArgs(input: CommandInput): ChatCommandArgs {
  const agent = optString(input.options['agent']);
  const model = optString(input.options['model'])?.trim();
  const provider = optString(input.options['provider']);
  const route = optString(input.options['route']);
  const print = optString(input.options['print']);
  const resume = boolFlag(input.options['continue']);
  if (resume && agent !== undefined)
    throw new CliError('invalid_invocation', '--continue cannot be combined with --agent.');
  if ((resume || agent !== undefined) && (model !== undefined || provider !== undefined))
    throw new CliError(
      'invalid_invocation',
      'chat: --model and --provider cannot be combined with --agent or --continue.',
    );
  if (resume && print !== undefined)
    throw new CliError('invalid_invocation', 'chat: --print cannot be combined with --continue.');
  if (model === '') throw new CliError('invalid_invocation', 'chat: --model needs a model id.');
  if (
    route !== undefined &&
    (agent !== undefined ||
      resume ||
      model === undefined ||
      provider === undefined ||
      !ProviderRouteIdSchema.safeParse(route).success)
  )
    throw new CliError(
      'invalid_invocation',
      'chat: --route needs a route ID with --provider and --model.',
    );
  if (print?.trim() === '') throw new CliError('invalid_invocation', EMPTY_PRINT_PROMPT);
  const oneShotMode = oneShotModeArgs(input, print !== undefined);
  return {
    agent,
    ...(model === undefined ? {} : { model }),
    ...(provider === undefined ? {} : { provider: entryProvider(provider) }),
    ...(route === undefined ? {} : { route }),
    ...(print === undefined ? {} : { print }),
    ...oneShotMode,
    ...instructionFlags(input),
  };
}

/**
 * `--mode` and `--accept-auto-risks` of a one-shot run (ADR-0174 §3.5): shape only. Whether the acceptance is on record is decided by the
 * command, before any session starts, because it reads the operator's file.
 */
function oneShotModeArgs(
  input: CommandInput,
  printing: boolean,
): Pick<ChatCommandArgs, 'mode' | 'acceptAutoRisks'> {
  const mode = optString(input.options['mode']);
  const accept = optString(input.options['acceptAutoRisks']);
  if (mode === undefined && accept === undefined) return {};
  // The acceptance flag's own shape is checked first: a flag that names a risk acknowledgement must never be answered with a
  // message about another flag.
  if (accept !== undefined && (!printing || mode !== 'auto'))
    throw new CliError(
      'invalid_invocation',
      'chat: --accept-auto-risks is only for a one-shot run with --mode auto.',
    );
  if (mode !== undefined && !printing)
    throw new CliError('invalid_invocation', 'chat: --mode is only for one-shot runs (-p).');
  if (mode !== undefined && mode !== 'ask' && mode !== 'auto')
    throw new CliError('invalid_invocation', 'chat: --mode takes ask or auto.');
  const version = accept === undefined ? undefined : acceptedVersionOf(accept);
  return {
    ...(mode === undefined ? {} : { mode }),
    ...(version === undefined ? {} : { acceptAutoRisks: version }),
  };
}

/** The number of `--accept-auto-risks <n>`: it must be this build's version, else the usage error that names it and prints the text. */
function acceptedVersionOf(raw: string): number {
  if (/^[1-9][0-9]*$/u.test(raw) && Number(raw) === AUTO_RISKS_VERSION) return AUTO_RISKS_VERSION;
  throw new CliError(
    'invalid_invocation',
    `chat: auto's risks are version ${String(AUTO_RISKS_VERSION)}; read them below and pass --accept-auto-risks ${String(AUTO_RISKS_VERSION)} to accept them for this run.\n${autoRisksCanonicalText()}`,
  );
}

function instructionFlags(input: CommandInput): InstructionFlags {
  const flags = {
    ...(input.options['instructions'] === false ? { noInstructions: true } : {}),
    ...(boolFlag(input.options['trustInstructions']) ? { trustInstructions: true } : {}),
  };
  assertInstructionFlags(flags);
  return flags;
}

export function buildChatExportArgs(input: CommandInput): ChatExportCommandArgs {
  const out = optString(input.options['out']);
  return {
    sessionId: reqPositional(input, 0, 'sessionId'),
    force: boolFlag(input.options['force']),
    ...(out === undefined ? {} : { out }),
  };
}

export function buildExportArgs(input: CommandInput): ExportCommandArgs {
  const out = optString(input.options['out']);
  return {
    id: reqPositional(input, 0, 'id'),
    force: boolFlag(input.options['force']),
    ...(out === undefined ? {} : { out }),
  };
}

export function buildImportArgs(input: CommandInput): ImportCommandArgs {
  return { path: reqPositional(input, 0, 'path'), force: boolFlag(input.options['force']) };
}

export function buildAgentRunArgs(input: CommandInput): AgentRunCommandArgs {
  const fixture = optString(input.options['fixture']);
  return {
    agent: reqPositional(input, 0, 'agent'),
    input: stringList(input.options['input']),
    allowMcpStdio: stringList(input.options['allowMcpStdio']),
    ...(fixture === undefined ? {} : { fixture }),
  };
}

/** Only the private operator inventory accepts an omitted run outside gate list. */
export function buildGateArgs(input: CommandInput): GateCommandArgs {
  const runId = optPositional(input, 0);
  const closePrivate = optString(input.options['closePrivate']);
  if (runId === undefined && !closePrivate) {
    throw new CliError(
      'invalid_invocation',
      '`relavium gate` requires a <runId> (or use `relavium gate list` or `relavium gate --close-private <sessionId>`).',
    );
  }
  const comment = optString(input.options['comment']);
  const inputValue = optString(input.options['input']);
  const gate = optString(input.options['gate']);
  return {
    runId: runId ?? '',
    ...(closePrivate !== undefined ? { closePrivate } : {}),
    ...(boolFlag(input.options['closeTree']) ? { closeTree: true } : {}),
    approve: boolFlag(input.options['approve']),
    reject: boolFlag(input.options['reject']),
    secretStdin: boolFlag(input.options['secretStdin']),
    allowMcpStdio: stringList(input.options['allowMcpStdio']),
    ...(comment === undefined ? {} : { comment }),
    ...(inputValue === undefined ? {} : { input: inputValue }),
    ...(gate === undefined ? {} : { gate }),
  };
}

/** Budget transport is checked before production resolver factories can touch local history. */
export function buildBudgetArgs(input: CommandInput): BudgetCommandArgs {
  const gate = optString(input.options['gate']);
  const approveAmount = optString(input.options['approveAmount']);
  const args: BudgetCommandArgs = {
    runId: reqPositional(input, 0, 'runId'),
    abort: boolFlag(input.options['abort']),
    secretStdin: boolFlag(input.options['secretStdin']),
    allowMcpStdio: stringList(input.options['allowMcpStdio']),
    ...(gate === undefined ? {} : { gate }),
    ...(approveAmount === undefined ? {} : { approveAmount }),
  };
  budgetDecisionFromFlags(args);
  return args;
}

export function buildProviderListArgs(input: CommandInput): ProviderCommandArgs {
  const authorizeChecks = optString(input.options['authorizeChecks']);
  return {
    action: 'list',
    verify: boolFlag(input.options['verify']),
    ...(authorizeChecks === undefined ? {} : { authorizeChecks }),
  };
}

export function buildProviderAddArgs(input: CommandInput): ProviderCommandArgs {
  const baseUrl = optString(input.options['baseUrl']);
  const pricingUrl = optString(input.options['pricingUrl']);
  return {
    action: 'add',
    name: reqPositional(input, 0, 'name'),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(pricingUrl === undefined ? {} : { pricingUrl }),
  };
}

export function buildProviderTestArgs(input: CommandInput): ProviderCommandArgs {
  const model = optString(input.options['model']);
  return {
    action: 'test',
    name: reqPositional(input, 0, 'name'),
    ...(model === undefined ? {} : { model }),
  };
}

/**
 * `--clear` retires the WHOLE override row, so accepting a price alongside it would silently discard half
 * the invocation. Every price flag is refused, media included — the list is the field table's, so a price added to
 * the table is refused here without anyone remembering to.
 */
function assertClearTakesNoPrice(input: CommandInput): void {
  for (const field of PRICING_FIELDS) {
    if (optString(input.options[field.id]) !== undefined) {
      throw new CliError(
        'invalid_invocation',
        `--clear removes the price; it takes no ${field.flag}. Nothing written.`,
      );
    }
  }
}

/** The price options an invocation carries, read by the field table: a field is present only when its flag was given. */
function rawPriceOptions(input: CommandInput): Partial<Record<PricingFieldId, string>> {
  const raw: Partial<Record<PricingFieldId, string>> = {};
  for (const field of PRICING_FIELDS) {
    const text = optString(input.options[field.id]);
    if (text !== undefined) raw[field.id] = text;
  }
  return raw;
}

export function buildModelsPricingArgs(input: CommandInput): ModelsPricingCommandArgs {
  const provider = optString(input.options['provider']);
  if (provider === undefined) {
    throw new CliError('invalid_invocation', 'missing required option --provider <slug>.');
  }
  // `--clear` RETIRES an override (ADR-0071 §5) — the only way back from a price the user regrets. Before it existed
  // there was none: a mispriced model could be corrected but never un-priced, so a user who overrode a catalog model
  // by mistake was stuck with their own number for good. It takes no price flags, and rejects them rather than
  // quietly ignoring half an invocation.
  if (input.options['clear'] === true) {
    assertClearTakesNoPrice(input);
    return { model: reqPositional(input, 0, 'model'), provider, clear: true };
  }
  const raw = rawPriceOptions(input);
  // The pairing rule (`pricing-fields.ts`; the command core applies it too, so no other caller can skip it). Applied here first so
  // an invocation that states no price, or half a pair, fails before its other flags are read — in the order it always has.
  //
  // A MEDIA-ONLY invocation is legitimate, and making it legitimate is part of `CR-55`
  // ([ADR-0089](../../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4(c)). A strict-cap
  // refusal points the user here to add an image rate to a model the CATALOG already prices for tokens. If
  // `--input`/`--output` stayed mandatory, satisfying that refusal would force them to restate token rates they
  // may not know into a `source='user'` row that then OUTRANKS the catalog for tokens too — so the honest-looking
  // `--input 0 --output 0` would bill every token on that model at nothing, permanently, and silently reopen the
  // very cap they were trying to satisfy. The store's upsert-omission rule preserves an absent column, so
  // omitting them here leaves the catalog's token pricing exactly where it was. `--cached` alone is a legitimate
  // partial re-price for the same reason.
  const issue = pairingIssue((id) => raw[id] !== undefined);
  if (issue !== undefined) throw new CliError('invalid_invocation', pairingSentence(issue));
  return {
    model: reqPositional(input, 0, 'model'),
    provider,
    // Per BILLED UNIT for the media three, per Mtok for the token three — the field table's unit decides the sentence a bad
    // value gets, so the two denominators cannot be confused at the parse boundary either.
    ...priceArgsFromText(raw),
  };
}

// ── executors (production dep wiring, copied verbatim from the old register* bodies) ──

/** Snapshot native adapter destinations and keep later registry reads within a live DB scope. */
function storeAwareResolver(
  ctx: DispatchContext,
  keychain: KeychainStore,
  openedDb?: Db,
  options: Pick<ProviderResolverOptions, 'standardEnvPolicy' | 'credentialSurface'> = {},
  validatedHomeDir?: string,
  workflow = false,
): ReturnType<typeof createProviderResolver> {
  const homeDir =
    validatedHomeDir ??
    loadResolvedConfig({ cwd: ctx.global.cwd, configPath: ctx.global.configPath }).homeDir;
  const storeFor = (db: Db) =>
    createProviderStore(db, { uuid: () => randomUUID(), now: () => Date.now() });
  const providerStore =
    openedDb === undefined
      ? {
          list: () =>
            withSynchronousResource(
              ctx.invocation,
              (captureClose) =>
                openLocalDb(homeDir, undefined, captureClose, {
                  io: ctx.io,
                  invocation: ctx.invocation,
                }),
              ({ db }) => storeFor(db).list(),
            ),
          get: (id: string) =>
            withSynchronousResource(
              ctx.invocation,
              (captureClose) => {
                const opened = openReadOnlyClient(join(globalConfigDir(homeDir), 'history.db'));
                const close = () => opened.sqlite.close();
                captureClose(close);
                return { db: opened.db, close };
              },
              ({ db }) => storeFor(db).get(id),
            ),
        }
      : storeFor(openedDb);
  return createProviderResolver(ctx.io.env, keychain, {
    providerStore,
    ...options,
    reviewedRoutes: { ...reviewedRouteOptions(homeDir, ctx.global.cwd, ctx.io.env), workflow },
  });
}

/** One native keychain accessor, shared by the key resolver (2.C) + the MCP named-secret resolver (2.R §6). */
function keyResolvers(
  ctx: DispatchContext,
  purpose: 'workflow' | 'session',
  openedDb?: Db,
  validatedHomeDir?: string,
): {
  providers: ReturnType<typeof createProviderResolver>;
  mcpSecretResolver: ReturnType<typeof createMcpSecretResolver>;
} {
  const keychain = createOsKeychainStore();
  return {
    providers: storeAwareResolver(
      ctx,
      keychain,
      openedDb,
      {},
      validatedHomeDir,
      purpose === 'workflow',
    ),
    mcpSecretResolver: createMcpSecretResolver(ctx.io.env, keychain),
  };
}

const executeRun: CommandExecutor = (input, ctx) =>
  runCommand(buildRunArgs(input), {
    io: ctx.io,
    global: ctx.global,
    ...(ctx.invocation === undefined ? {} : { invocation: ctx.invocation }),
    openRunStore: openHistoryStore,
    // ADR-0107: construct native credential services only after complete input admission.
    resolveKeys: () => keyResolvers(ctx, 'workflow'),
  });

/** One named-source policy for standalone TTY setup, chat, replacement hosts and live diagnostics. */
function chatKeyResolvers(
  ctx: DispatchContext,
  db?: Db,
  loaded?: LoadedConfig,
  interactive = chatIsInteractive(ctx.io, ctx.global),
): ChatResolvedKeys {
  if (loaded === undefined) throw new CliError('cli_internal', '');
  if (!interactive) return keyResolvers(ctx, 'session', db, loaded.homeDir);
  const keychain = createOsKeychainStore();
  const policy = createStandardEnvKeyPolicy(loaded.globalConfig?.preferences);
  const providers = storeAwareResolver(
    ctx,
    keychain,
    db,
    {
      standardEnvPolicy: policy,
      credentialSurface: 'standalone-chat',
    },
    loaded.homeDir,
  );
  return {
    providers,
    mcpSecretResolver: createMcpSecretResolver(ctx.io.env, keychain),
    prepareInteractiveSetup: (lifetime, liveDb, configReadObserver, global) => {
      if (lifetime === undefined || liveDb === undefined) throw new CliError('cli_internal', '');
      const store = createProviderStore(liveDb, {
        uuid: () => randomUUID(),
        now: () => Date.now(),
      });
      return runStandaloneProviderSetup({
        ...(configReadObserver === undefined ? {} : { configReadObserver }),
        lifetime,
        loaded,
        global: global ?? ctx.global,
        io: ctx.io,
        resolver: providers,
        policy,
        store,
        keychain,
      });
    },
  };
}

const dispatchChat = (
  input: CommandInput,
  ctx: DispatchContext,
  managedMacos?: OwnedMacosAttachment,
) => {
  const args = buildChatArgs(input);
  const runtime: ChatCommandDeps = {
    io: ctx.io,
    global: ctx.global,
    ...(ctx.invocation === undefined ? {} : { invocation: ctx.invocation }),
    ...(managedMacos === undefined ? {} : { managedMacos }),
    resolveKeys: (db, loaded, interactive) => chatKeyResolvers(ctx, db, loaded, interactive),
    openSessionStore,
    drive: selectChatDriver,
    ...installedNetworkProfiles(ctx.io, ctx.global),
  };
  return boolFlag(input.options['continue'])
    ? chatResumeCommand(
        { sessionId: undefined, continueLatest: true, ...instructionFlags(input) },
        runtime,
      )
    : chatCommand(args, runtime);
};

const executeChat: CommandExecutor = async (input, ctx) => {
  const managed = input.options['managed'];
  if (managed === undefined) return dispatchChat(input, ctx);
  if (
    typeof managed !== 'string' ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(managed) ||
    managed.length > 48
  )
    throw new CliError('invalid_invocation', 'Choose the enrolled managed checkout by name.');
  if (
    !chatIsInteractive(ctx.io, ctx.global) ||
    input.options['print'] !== undefined ||
    (ctx.global.allowFsRoots?.length ?? 0) > 0
  )
    throw new CliError(
      'invalid_invocation',
      'Managed chat needs an interactive terminal and its enrolled workspace.',
    );
  // The chat surface takes the invocation's exclusive signal custody. The
  // bootstrap covers attachment and teardown while that surface is absent.
  const owner =
    ctx.invocation === undefined
      ? undefined
      : new InvocationWorkOwner(
          ctx.invocation,
          { kind: 'command' },
          { cancel: () => undefined, cleanup: () => Promise.resolve() },
        );
  const run = async () => {
    const signal = owner?.signal ?? new AbortController().signal;
    const state = await withMacosManagedCheckout(
      {
        home: homedir(),
        name: managed,
        signal,
        native: nativeProcessesForInvocation(ctx.invocation) ?? createNativeProcessController(),
      },
      (cwd, attachment) =>
        dispatchChat(input, { ...ctx, global: { ...ctx.global, cwd } }, attachment),
    ).catch((cause: unknown) => {
      if (cause instanceof MacosManagedCheckoutError) throw new CliError('internal', cause.message);
      if (cause instanceof MacosManagedAttachmentBusy)
        throw new CliError('internal', 'The managed checkout is still in use.');
      if (
        cause instanceof MacosManagedAttachmentUnconfirmed ||
        cause instanceof MacosAttachmentReceiptUnconfirmed
      )
        throw new CliError(
          'internal',
          'Managed checkout attachment is unconfirmed. Its local receipt was kept.',
        );
      if (cause instanceof HostDeniedError)
        throw new CliError('internal', 'The managed checkout could not be verified.');
      throw cause;
    });
    if (!state.released)
      await ctx.io.writeErrAcknowledged(
        'Managed checkout shutdown is unconfirmed. Its attachment record was kept.\n',
      );
    signal.throwIfAborted();
    if ('error' in state) throw state.error;
    return state.value;
  };
  try {
    return await (owner?.enter(run) ?? run());
  } catch (cause) {
    if (owner?.isStoppedFailure(cause) === true) return EXIT_CODES.chatEnded;
    throw cause;
  } finally {
    await owner?.close();
  }
};

const executeChatResume: CommandExecutor = (input, ctx) =>
  chatResumeCommand(
    { sessionId: input.positionals[0], ...instructionFlags(input) },
    {
      io: ctx.io,
      global: ctx.global,
      ...(ctx.invocation === undefined ? {} : { invocation: ctx.invocation }),
      resolveKeys: (db, loaded) => chatKeyResolvers(ctx, db, loaded),
      openSessionStore,
      drive: selectChatDriver,
      ...installedNetworkProfiles(ctx.io, ctx.global),
    },
  );

const executeChatList: CommandExecutor = (_input, ctx) =>
  Promise.resolve(chatListCommand({ ...ctx, openSessionStore }));

const executeChatExport: CommandExecutor = (input, ctx) =>
  Promise.resolve(
    chatExportCommand(buildChatExportArgs(input), {
      ...ctx,
      openSessionStore,
    }),
  );

const executeCreate: CommandExecutor = (input, ctx) =>
  createCommand({ force: boolFlag(input.options['force']) }, ctx);

const executeExport: CommandExecutor = (input, ctx) =>
  Promise.resolve(exportCommand(buildExportArgs(input), { io: ctx.io, global: ctx.global }));

const executeImport: CommandExecutor = (input, ctx) =>
  Promise.resolve(importCommand(buildImportArgs(input), { io: ctx.io, global: ctx.global }));

const executeAgentRun: CommandExecutor = (input, ctx) =>
  agentRunCommand(buildAgentRunArgs(input), {
    io: ctx.io,
    global: ctx.global,
    ...(ctx.invocation === undefined ? {} : { invocation: ctx.invocation }),
    resolveKeys: () => keyResolvers(ctx, 'session'),
  });

const executeGate: CommandExecutor = (input, ctx) =>
  gateCommand(buildGateArgs(input), {
    io: ctx.io,
    global: ctx.global,
    ...(ctx.invocation === undefined ? {} : { invocation: ctx.invocation }),
    resolveKeys: (db) => keyResolvers(ctx, 'workflow', db),
  });

const executeBudget: CommandExecutor = (input, ctx) =>
  budgetCommand(buildBudgetArgs(input), {
    io: ctx.io,
    global: ctx.global,
    ...(ctx.invocation === undefined ? {} : { invocation: ctx.invocation }),
    resolveKeys: (db) => keyResolvers(ctx, 'workflow', db),
  });

const executeGateList: CommandExecutor = (input, ctx) => {
  const runId = optPositional(input, 0);
  return Promise.resolve(gateListCommand(runId === undefined ? {} : { runId }, ctx));
};

const executeList: CommandExecutor = (input, ctx) =>
  Promise.resolve(
    listCommand(
      { agents: boolFlag(input.options['agents']), runs: boolFlag(input.options['runs']) },
      ctx,
    ),
  );

const executeLogs: CommandExecutor = (input, ctx) => {
  const args = {
    runId: reqPositional(input, 0, 'runId'),
    failed: boolFlag(input.options['failed']),
  };
  return boolFlag(input.options['follow'])
    ? logsFollowCommand(args, ctx)
    : Promise.resolve(logsCommand(args, ctx));
};

const executeStatus: CommandExecutor = (input, ctx) => {
  const runId = optPositional(input, 0);
  return statusCommand(ctx, runId === undefined ? {} : { runId });
};

/**
 * The lazy `llm_providers`-UUID → provider-slug (e.g. `anthropic`) resolver the `models` list path uses for its
 * `--json` `provider` field + human table. The `id → name` map is built LAZILY on first call and memoized (`??=`):
 * it is read only while RENDERING, which happens AFTER any first-run refresh has upserted its provider rows — so a
 * provider DISCOVERED on this very invocation is captured too. Hoisting the map build ahead of the refresh would
 * silently render a first-run provider's raw UUID instead of its slug. An unmapped uuid falls back to itself
 * (never throws). Extracted (not inlined in {@link withModelsDeps}) so the lazy-after-refresh ordering is unit-tested.
 */
export function createProviderSlugResolver(
  providerStore: Pick<ReturnType<typeof createProviderStore>, 'list'>,
): (uuid: string) => string {
  let slugByUuid: Map<string, string> | undefined;
  return (uuid: string): string => {
    slugByUuid ??= new Map(providerStore.list().map((p): [string, string] => [p.id, p.name]));
    return slugByUuid.get(uuid) ?? uuid;
  };
}

/**
 * The I/O ports {@link withModelsDeps} owns — the local-db opener and the OS-keychain-backed provider resolver
 * factory. Injectable (defaulting to {@link PRODUCTION_MODELS_PORTS}) so a test can drive the whole `models`
 * wiring — including the close-on-fault lifecycle — over an in-memory db + a network-free stub resolver, without
 * touching the real `history.db` or loading the native keychain.
 */
export interface ModelsDbPorts {
  readonly openDb: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedDb;
  /** Build the key resolver over the models db — the `providerStore` (from the SAME db) makes it store-aware so a
   *  custom `base_url` lists models over the SSRF-validated hop (2.5.G S9, ADR-0065 §4). A test stub may ignore it. */
  readonly makeResolver: (
    io: CliIo,
    providerStore: Pick<ProviderStore, 'list'>,
  ) => Pick<
    ProviderResolver,
    'resolveProvider' | 'keyFor' | 'discoveryBaseUrl' | 'endpointBaseIdentity'
  >;
  /**
   * Fetch models.dev and install it (ADR-0071 §4a). A PORT, exactly like `openDb` and `makeResolver`, and for the
   * same reason: a `models refresh` now has a network leg, and a unit test must be able to drive the whole wiring
   * without one. The production port is the real fetch. `persist` (ADR-0072 point 7) mirrors the refresh into the
   * `history.db` `model_metadata` mirror; the command supplies it over its OWN open db.
   */
  readonly refreshCatalog: (
    homeDir: string,
    persist?: (catalog: Readonly<Record<string, CatalogModel>>) => void,
    lifecycle?: { readonly signal: AbortSignal; readonly assertAdmitting: () => void },
  ) => Promise<CatalogRefreshResult>;
}

const PRODUCTION_MODELS_PORTS: ModelsDbPorts = {
  openDb: (homeDir, captureClose, noticeContext) =>
    openLocalDb(homeDir, undefined, captureClose, noticeContext),
  makeResolver: (io, providerStore) =>
    createProviderResolver(io.env, createOsKeychainStore(), { providerStore }),
  refreshCatalog: (homeDir, persist, lifecycle) =>
    refreshCatalog({ homeDir, ...(persist === undefined ? {} : { persist }), ...lifecycle }),
};

/**
 * Open the local db + OS keychain for one `models` invocation, wire the S5 refresh service over the S4 catalog
 * store + the S2 `listModels?` seam, run the core, and ALWAYS close the db — even on a thrown fault (2.5.G S5,
 * ADR-0064). The key resolver reads a provider key only inside the refresh (keychain → env); the catalog holds no
 * key. `ports` is injectable for tests; production uses the real db + keychain-backed resolver.
 */
export async function withModelsDeps(
  ctx: DispatchContext,
  args: ModelsCommandArgs,
  ports: ModelsDbPorts = PRODUCTION_MODELS_PORTS,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, (owned) => withModelsDepsOwned(owned, args, ports));
}

async function withModelsDepsOwned(
  ctx: DispatchContext,
  args: ModelsCommandArgs,
  ports: ModelsDbPorts,
): Promise<ExitCode> {
  const owner = ctx.commandLifetime?.work;
  owner?.assertAdmitting();
  const { homeDir, config } = loadResolvedConfig({
    cwd: ctx.global.cwd,
    configPath: ctx.global.configPath,
  });
  const { db, close } = acquireCommandResource(ctx.commandLifetime, (captureClose) =>
    ports.openDb(homeDir, captureClose, { io: ctx.io, invocation: ctx.invocation }),
  );
  try {
    const storeDeps = { uuid: () => randomUUID(), now: () => Date.now() };
    // The `models` command prices, and it holds the db — so make the DB the catalog's authoritative backing here
    // too (ADR-0072 point 7): seed the shipped rows (SHA-gated) + install the long-tail overlay from the DB, so the
    // listing reflects the DB mirror. Routed through the BEST-EFFORT `syncCatalogFromDb` (like the pricing surfaces)
    // so a torn `model_metadata` degrades to the snapshot rather than throwing the whole command. A `models refresh
    // --catalog` below re-installs the fresh fetch over it.
    syncCatalogFromDb(db, storeDeps.now);
    // The refresh's DB persist hook — mirror a fresh models.dev fetch into `model_metadata` over THIS open db.
    const metadataStore = createModelMetadataStore(db, storeDeps);
    const persistCatalog = (catalog: Readonly<Record<string, CatalogModel>>): void => {
      owner?.assertAdmitting();
      try {
        persistCatalogToDb(metadataStore, catalog, storeDeps.now());
      } catch (cause) {
        owner?.failure(cause);
        throw cause;
      }
    };
    const providerStore = createProviderStore(db, storeDeps);
    const preparedRegistry = prepareReviewedProviderRegistry(db);
    if (preparedRegistry !== undefined) {
      await preparedRegistry;
      owner?.assertAdmitting();
    }
    const resolver = ports.makeResolver(ctx.io, providerStore); // store-aware ⇒ a custom base_url is used (S9)
    const catalogStore = createModelCatalogStore(db, storeDeps);
    const progress = shellProgress(ctx.io, ctx.global);
    const checking = () => progress('accounts');
    const service = createModelRefreshService({
      beforeListing: checking,
      accountOwner: db,
      ...(owner === undefined
        ? {}
        : {
            assertAdmitting: owner.assertAdmitting,
            onHostFailure: owner.failure,
            invocationOptions: owner.work,
          }),
      resolveProvider: resolver.resolveProvider,
      keyFor: resolver.keyFor,
      ...(resolver.discoveryBaseUrl === undefined
        ? {}
        : { discoveryBaseUrl: resolver.discoveryBaseUrl }),
      atomically: catalogStore.withRefreshWrite,
      providerStore,
      catalogStore,
      knownProviderIds: KNOWN_PROVIDER_IDS,
      knownProviders: KNOWN_PROVIDERS,
      now: () => Date.now(),
    });
    const reviewed = createReviewedModelResolver({
      ...reviewedRouteOptions(homeDir, ctx.global.cwd, ctx.io.env),
      env: ctx.io.env,
    });
    const refreshService: typeof service = {
      ...service,
      refresh: (options) => {
        const signal = AbortSignal.any(
          [options?.signal, owner?.signal].filter(
            (entry): entry is AbortSignal => entry !== undefined,
          ),
        );
        const check = async () => {
          const native = await service.refresh({ ...options, signal });
          signal.throwIfAborted();
          const routes = await reviewed.refreshReviewedModels(
            db,
            Date.now,
            signal,
            owner?.work,
            false,
            checking,
          );
          return { providers: [...native.providers, ...routes] };
        };
        owner?.assertAdmitting();
        return owner === undefined ? check() : owner.work.retainWork(check);
      },
    };
    return await modelsCommand(args, {
      io: ctx.io,
      global: ctx.global,
      catalog: catalogStore,
      inventory: () =>
        db.transaction(() => {
          const now = Date.now();
          const roster = readPublishedModelRoster(db, globalConfigDir(homeDir), now);
          return {
            published: projectPublishedBuiltInModels({
              roster,
              observations: [],
              endpointBaseIdentity: resolver.endpointBaseIdentity,
              providerSlug: (id) => id,
              now,
            }),
            reviewed: readReviewedModelChoices(
              db,
              {
                inspectReviewedRoute: reviewed.inspectRoute,
                inspectReviewedInventory: reviewed.inspectInventory,
                inspectReviewedDiscoveryRoute: reviewed.inspectDiscovery,
              },
              now,
              false,
              roster,
            ),
          };
        }),
      refreshService,
      // ADR-0071 §4a: the catalog half. The command holds a THUNK, not a socket — so a test drives it with a fake
      // fetch, and the pure `@relavium/llm` catalog keeps taking data as an argument rather than reaching out itself.
      // `persistCatalog` (ADR-0072) mirrors the fetch into `model_metadata` over this command's open db.
      refreshCatalog: () => {
        owner?.assertAdmitting();
        const fetch = () => {
          progress('catalog');
          return ports.refreshCatalog(
            homeDir,
            persistCatalog,
            owner === undefined
              ? undefined
              : { signal: owner.signal, assertAdmitting: owner.assertAdmitting },
          );
        };
        return owner === undefined ? fetch() : owner.work.retainWork(fetch);
      },
      // Default OFF (ADR-0071 §4): absent config ⇒ no standing egress, and the shipped snapshot answers everything.
      ...(config.catalogAutoRefresh ? { autoRefreshCatalog: true } : {}),
      providerSlug: createProviderSlugResolver(providerStore),
    });
  } finally {
    if (ctx.commandLifetime === undefined) close();
  }
}

const executeModels: CommandExecutor = (_input, ctx) => withModelsDeps(ctx, { refresh: false });
const executeModelsRefresh: CommandExecutor = (input, ctx) =>
  withModelsDeps(ctx, { refresh: true, ...buildRefreshAxis(input) });

/**
 * `--providers` / `--catalog` (ADR-0071 §4a) — which axis to refresh. Neither ⇒ BOTH, because "refresh what I know
 * about models" is one intent. Both flags together is the same as neither, and saying so beats a pedantic error.
 */
function buildRefreshAxis(input: CommandInput): {
  axis?: 'providers' | 'catalog';
} {
  const providers = input.options['providers'] === true;
  const catalog = input.options['catalog'] === true;
  if (providers && !catalog) return { axis: 'providers' };
  if (catalog && !providers) return { axis: 'catalog' };
  return {};
}

/**
 * `models pricing <model>` (2.5.G S10, ADR-0065) — open the local db, build the catalog + provider stores over it,
 * capture the user price, and ALWAYS close the db. No keychain / resolver / refresh service is needed (a pure local
 * write), so this is a lighter path than {@link withModelsDeps}. Args are parsed FIRST (a bad flag fails exit-2
 * before the db opens); the core is injected in unit tests directly (never touching `~/.relavium/history.db`).
 */
const executeModelsPricing: CommandExecutor = (input, ctx) => {
  if (
    (input.options['clear'] === true &&
      CustomProviderIdentitySchema.safeParse(input.options['provider']).success) ||
    ['route', 'rateFile', 'bindingPolicy', 'dryRun', 'ifRevision'].some(
      (key) => input.options[key] !== undefined,
    )
  )
    return import('./provider-commands.js').then(({ modelsRoutePricingCommand }) =>
      modelsRoutePricingCommand(input, ctx),
    );
  const args = buildModelsPricingArgs(input); // a bad/absent flag is an invocation fault before any db work
  const { homeDir } = loadResolvedConfig({
    cwd: ctx.global.cwd,
    configPath: ctx.global.configPath,
  });
  const { db, close } = acquireCommandResource(ctx.commandLifetime, (captureClose) =>
    openLocalDb(homeDir, undefined, captureClose, { io: ctx.io, invocation: ctx.invocation }),
  );
  try {
    const storeDeps = { uuid: () => randomUUID(), now: () => Date.now() };
    // The anchor a price is checked against must be the database's own catalog, as in the Home's form: a model that only the database
    // holds would otherwise be called unknown, or taken under the wrong provider (best effort; a fault leaves the process overlay as it was).
    syncCatalogFromDb(db, storeDeps.now);
    return Promise.resolve(
      modelsPricingCommand(args, {
        io: ctx.io,
        global: ctx.global,
        catalog: createModelCatalogStore(db, storeDeps),
        providers: createProviderStore(db, storeDeps),
        // The commit's re-check and its write are one IMMEDIATE transaction: nothing can write between them.
        atomically: (work) => db.transaction(work, { behavior: 'immediate' }),
      }),
    );
  } finally {
    if (ctx.commandLifetime === undefined) close();
  }
};

/** Open the local db + OS keychain for one `provider` invocation, run the core, and always close the db. */
async function withProviderDeps(
  ctx: DispatchContext,
  fn: (deps: ProviderCommandDeps) => Promise<ExitCode>,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, (owned) => withProviderDepsOwned(owned, fn));
}

async function withProviderDepsOwned(
  ctx: DispatchContext,
  fn: (deps: ProviderCommandDeps) => Promise<ExitCode>,
): Promise<ExitCode> {
  const owner = ctx.commandLifetime?.work;
  owner?.assertAdmitting();
  const { homeDir } = loadResolvedConfig({
    cwd: ctx.global.cwd,
    configPath: ctx.global.configPath,
  });
  const { db, close } = acquireCommandResource(ctx.commandLifetime, (captureClose) =>
    openLocalDb(homeDir, undefined, captureClose, { io: ctx.io, invocation: ctx.invocation }),
  );
  try {
    const keychain = createOsKeychainStore(); // one native accessor, shared by the store-ref writes + the resolver
    const store = createProviderStore(db, { uuid: () => randomUUID(), now: () => Date.now() });
    const deps: ProviderCommandDeps = {
      confirmKeyRemoval: async (id) => {
        const { confirmKeyRemoval } = await import('./provider-account-commands.js');
        owner?.assertAdmitting();
        return confirmKeyRemoval(ctx, id);
      },
      diagnostics: {
        db,
        requiresVerifiedPrice: () =>
          requiresVerifiedChatPricing(
            loadResolvedConfig({
              cwd: ctx.global.cwd,
              configPath: ctx.global.configPath,
              home: homeDir,
            }).config.chat,
          ),
      },
      io: ctx.io,
      store,
      keychain,
      // Store-aware so `provider test` pings a custom `base_url` provider at its CUSTOM endpoint (2.5.G S9).
      resolver: createProviderResolver(ctx.io.env, keychain, { providerStore: store }),
      listConnections: () => readLocalConnectionInventory(db, Date.now(), globalConfigDir(homeDir)),
      readSecret:
        owner === undefined
          ? readSecretFromStdin
          : () => {
              owner.assertAdmitting();
              if (!(ctx.io.stdin instanceof Readable)) throw new CliError('cli_internal', '');
              return readSecretFromStdin(undefined, ctx.io.stdin, {
                signal: owner.signal,
                onFailure: owner.failure,
              });
            },
      ...(owner === undefined ? {} : { workOwner: owner, assertAdmitting: owner.assertAdmitting }),
      global: ctx.global, // for `provider list --json` (2.5.G S11, ADR-0049)
    };
    return await fn(deps);
  } finally {
    if (ctx.commandLifetime === undefined) close();
  }
}

/** Build a provider executor for one `ProviderCommandArgs` shape (the subcommand id → its action). */
function providerExecutor(build: (input: CommandInput) => ProviderCommandArgs): CommandExecutor {
  // Extract/validate the args BEFORE opening any db/keychain deps — malformed input fails cleanly without
  // initializing (and then tearing down) dependencies it never reached.
  return (input, ctx) => {
    const args = build(input);
    return withProviderDeps(ctx, (deps) => runProviderCommand(args, deps));
  };
}

function providerKeyExecutor(action: 'set-key' | 'remove-key'): CommandExecutor {
  return async (input, ctx) => {
    const name = reqPositional(input, 0, 'name');
    if (KNOWN_PROVIDER_IDS.some((id) => id === name)) {
      if (
        input.options['route'] !== undefined ||
        input.options['bindingPolicy'] !== undefined ||
        input.options['ifDraft'] !== undefined
      )
        throw new CliError(
          'invalid_invocation',
          'Route options apply to imported custom providers.',
        );
      const forced = action === 'remove-key' && input.options['force'] === true;
      if (action === 'remove-key' && !forced) requireProviderKeyPrompt(ctx);
      return withProviderDeps(ctx, (deps) =>
        runProviderCommand({ action, name, ...(forced ? { force: true } : {}) }, deps),
      );
    }
    const { providerRouteKeyCommand } = await import('./provider-account-commands.js');
    if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
    return providerRouteKeyCommand(`provider ${action}`, input, ctx);
  };
}

export { buildMediaPruneArgs } from './media-input.js';

// ── the dispatch table ───────────────────────────────────────────────────────

const COMMAND_EXECUTORS: ReadonlyMap<string, CommandExecutor> = new Map<string, CommandExecutor>([
  ['init', executeInit],
  ['update', async (input, ctx) => (await import('./update.js')).updateCommand(input, ctx)],
  [
    'media.prune-temporaries',
    (input, ctx) => pruneTemporariesCommand(buildMediaPruneArgs(input), ctx),
  ],
  ['permissions.list', (_input, ctx) => Promise.resolve(permissionsListCommand(ctx))],
  [
    'permissions.revoke',
    (input, ctx) =>
      Promise.resolve(permissionsRevokeCommand(buildPermissionsRevokeArgs(input), ctx)),
  ],
  ['run', executeRun],
  ['chat', executeChat],
  ['chat-resume', executeChatResume],
  ['chat-list', executeChatList],
  ['chat-export', executeChatExport],
  ['create', executeCreate],
  ['export', executeExport],
  ['import', executeImport],
  ['agent.run', executeAgentRun],
  ['gate', executeGate],
  ['budget.resume', executeBudget],
  ['gate.list', executeGateList],
  ['list', executeList],
  ['logs', executeLogs],
  ['status', executeStatus],
  ['models', executeModels],
  [
    'models.explain',
    async (input, ctx) => {
      const { modelExplainCommand } = await import('./model-explain.js');
      return modelExplainCommand(input, ctx);
    },
  ],
  [
    'models.add',
    async (input, ctx) => {
      const { addManualModelCommand } = await import('./provider-commands.js');
      return addManualModelCommand(input, ctx);
    },
  ],
  ['models.refresh', executeModelsRefresh],
  ['models.pricing', executeModelsPricing],
  ...MODEL_PREFERENCE_COMMANDS.map(({ action }): [string, CommandExecutor] => [
    'models.' + action,
    async (input, ctx) => {
      const { modelPreferenceCommand } = await import('./model-preferences.js');
      return modelPreferenceCommand(action, input, ctx);
    },
  ]),
  ...CATALOG_COMMANDS.map(({ action }): [string, CommandExecutor] => [
    'catalog.' + action,
    async (input, ctx) => {
      const { signedCatalogCommand } = await import('./signed-catalog.js');
      return signedCatalogCommand(action, input, ctx);
    },
  ]),
  ...PROVIDER_LIFECYCLE_COMMANDS.map((operation): [string, CommandExecutor] => [
    'provider.' + operation.action,
    async (input, ctx) => {
      const { providerLifecycleCommand } = await import('./provider-account-commands.js');
      return providerLifecycleCommand(operation, input, ctx);
    },
  ]),
  [
    'mcp.test',
    async (input, ctx) => {
      const { mcpTestCommand } = await import('./mcp-commands.js');
      return mcpTestCommand(input, ctx);
    },
  ],
  ...MCP_REGISTRATION_ACTIONS.map(({ action }): [string, CommandExecutor] => [
    'mcp.' + action,
    async (input, ctx) => {
      const { mcpRegistrationCommand } = await import('./mcp-commands.js');
      return mcpRegistrationCommand(action, input, ctx);
    },
  ]),
  ...MCP_ATTACHMENT_ACTIONS.map((action): [string, CommandExecutor] => [
    'mcp.' + action,
    async (input, ctx) => {
      const { mcpAttachmentCommand } = await import('./mcp-commands.js');
      return mcpAttachmentCommand(action, input, ctx);
    },
  ]),
  ...MCP_SECRET_ACTIONS.map((action): [string, CommandExecutor] => [
    'mcp.' + action,
    async (input, ctx) => {
      const { mcpSecretCommand } = await import('./mcp-commands.js');
      return mcpSecretCommand(action, input, ctx);
    },
  ]),
  [
    'provider.checks',
    async (input, ctx) => {
      const { providerChecksCommand } = await import('./provider-commands.js');
      return providerChecksCommand(input, ctx);
    },
  ],
  ['provider.list', providerExecutor(buildProviderListArgs)],
  [
    'provider.add',
    async (input, ctx) => {
      const name = reqPositional(input, 0, 'name');
      if (
        input.options['protocol'] === undefined &&
        input.options['authMode'] === undefined &&
        KNOWN_PROVIDER_IDS.some((id) => id === name)
      )
        return providerExecutor(buildProviderAddArgs)(input, ctx);
      const { addCustomProviderCommand } = await import('./provider-commands.js');
      return addCustomProviderCommand(input, ctx);
    },
  ],
  ['provider.set-key', providerKeyExecutor('set-key')],
  ['provider.remove-key', providerKeyExecutor('remove-key')],
  [
    'provider.test',
    async (input, ctx) => {
      const name = reqPositional(input, 0, 'name');
      if (KNOWN_PROVIDER_IDS.some((id) => id === name)) {
        if (input.options['route'] !== undefined || input.options['bindingPolicy'] !== undefined)
          throw new CliError(
            'invalid_invocation',
            'Route options apply to imported custom providers.',
          );
        return providerExecutor(buildProviderTestArgs)(input, ctx);
      }
      if (input.options['model'] !== undefined)
        throw new CliError(
          'invalid_invocation',
          'Test the custom route without --model to verify its listing.',
        );
      const { providerRouteDiscoveryCommand } = await import('./provider-commands.js');
      return providerRouteDiscoveryCommand('provider test', input, ctx);
    },
  ],
  [
    'provider.refresh',
    async (input, ctx) => {
      const { providerRouteDiscoveryCommand } = await import('./provider-commands.js');
      return providerRouteDiscoveryCommand('provider refresh', input, ctx);
    },
  ],
  [
    'provider.probe',
    async (input, ctx) => {
      const { providerRouteProbeCommand } = await import('./provider-commands.js');
      return providerRouteProbeCommand(input, ctx);
    },
  ],
  [
    'provider.validate',
    async (input, ctx) => {
      const { providerValidateCommand } = await import('./provider-definition.js');
      return providerValidateCommand(input, ctx);
    },
  ],
  [
    'provider.import',
    async (input, ctx) => {
      const { providerImportCommand } = await import('./provider-definition.js');
      return providerImportCommand(input, ctx);
    },
  ],
  [
    'provider.explain',
    async (input, ctx) => {
      const { providerExplainDraftCommand } = await import('./provider-definition.js');
      return providerExplainDraftCommand(input, ctx);
    },
  ],
  [
    'provider.init',
    async (input, ctx) => {
      const { providerInitCommand } = await import('./provider-definition-files.js');
      return providerInitCommand(input, ctx);
    },
  ],
  [
    'provider.export',
    async (input, ctx) => {
      const { providerExportDraftCommand } = await import('./provider-definition.js');
      return providerExportDraftCommand(input, ctx);
    },
  ],
  [
    'provider.rebind',
    async (input, ctx) => {
      const { providerRebindCommand } = await import('./provider-account-commands.js');
      return providerRebindCommand(input, ctx);
    },
  ],
]);

/** Every manifest-command id that {@link executeCommand} can dispatch (the drift guard ties this to the manifest). */
export const DISPATCHABLE_COMMAND_IDS: readonly string[] = [...COMMAND_EXECUTORS.keys()];

/** Whether `id` maps to a real executor — a surface checks this BEFORE dispatch to print a safe hint on a miss. */
export function isDispatchableId(id: string): boolean {
  return COMMAND_EXECUTORS.has(id);
}

/**
 * Dispatch a command by its manifest id over the uniform {@link CommandInput}. An unknown id is a clean
 * invocation fault (never echoed back — the safe, secret-free path; a surface that wants to print a hint calls
 * {@link isDispatchableId} first). `async`, so every fault (an unknown id, or an arg-extraction `CliError` like a
 * `gate` without a runId) surfaces as a **rejection**, never a synchronous throw — callers only need `await` / `.catch`.
 */
export async function executeCommand(
  id: string,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  try {
    return await executeRuntimeCommand(id, input, ctx);
  } catch (cause) {
    throw toCliError(cause);
  }
}

async function executeRuntimeCommand(
  id: string,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const executor = COMMAND_EXECUTORS.get(id);
  if (executor === undefined) {
    throw new CliError('invalid_invocation', 'unknown command.');
  }
  // Programmatic invocations get the same pre-service refusal as Commander.
  if (id === 'chat') buildChatArgs(input);
  if (
    id === 'chat-resume' &&
    input.positionals[0] === undefined &&
    !chatIsInteractive(ctx.io, ctx.global)
  )
    throw new CliError(
      'invalid_invocation',
      'chat resume needs a session ID outside an interactive terminal.',
    );
  if (
    (ctx.global.allowFsRoots?.length ?? 0) > 0 &&
    !['chat', 'chat-resume', 'agent.run'].includes(id)
  ) {
    throw new CliError(
      'invalid_invocation',
      '--allow-fs-root applies only to Home, chat, chat-resume and agent run.',
    );
  }
  if (['run', 'chat', 'chat-resume', 'agent.run', 'gate', 'budget.resume'].includes(id))
    return executor(input, ctx);
  return withCommandLifetime(ctx, (owned) => executor(input, owned));
}

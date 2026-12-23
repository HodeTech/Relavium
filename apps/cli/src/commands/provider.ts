import { classified, propagateFailure } from '../diagnostics/source.js';
import { shellGuidance } from './shell-guidance.js';
import { shellTable } from '../render/shell-table.js';
import { interactiveReport, shellProgress } from '../process/terminal-display.js';
import { providerKind, BuiltInProviderIdSchema, type BuiltInProviderId } from '@relavium/llm';
import type { ProviderRecord, ProviderStore } from '@relavium/db';
import { isPrivateOrLocalHost, urlHasCredentials } from '@relavium/shared';

import { KNOWN_PROVIDERS, keyHint, type ProviderResolver } from '../engine/providers.js';
import {
  checkDescription,
  checkScope,
  nativeCheckTarget,
  runNativeCheck,
  UNBOUNDED_CHECK,
  type NativeCheckTarget,
  type DiagnosticHost,
} from '../providers/model-diagnostic.js';
import { CliError, isCliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import type { GlobalOptions } from '../process/options.js';
import type { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import {
  connectionRouteLabel,
  type ProviderConnectionInventory,
} from '../providers/connection-inventory.js';
import { removeNativeProviderKey } from '../providers/native-provider-key.js';
import { writeRecordLines } from '../render/records.js';
import { stripTerminalControls } from '../render/tui/chat-projection.js';
import {
  KeychainUnavailableError,
  keychainAccount,
  type KeychainStore,
} from '../secrets/keychain.js';

/**
 * The `relavium provider` command cores (workstream **2.C**) — register providers and manage their API keys
 * in the OS keychain. Framework-free (no `commander` import): parsed args + injected ports in, output via
 * the {@link CliIo}; a fault throws a typed {@link CliError} (exit 2). The store / keychain / resolver are
 * injected, so the cores unit-test with an in-memory keychain + `:memory:` db and never touch the real
 * keychain. A **full key is never written** to stdout/logs/`--json` — only a {@link keyHint} (last 4).
 *
 * The headless fallback for resolution is the env var (`RELAVIUM_<PROVIDER>_API_KEY`); the `secrets.enc`
 * encrypted-file fallback is deferred past v1.0 (keychain-and-secrets.md).
 */

export type ProviderAction = 'list' | 'add' | 'set-key' | 'remove-key' | 'test';

export interface ProviderCommandArgs {
  readonly action: ProviderAction;
  readonly force?: boolean;
  readonly name?: string;
  readonly baseUrl?: string;
  readonly model?: string;
  /** `provider add --pricing-url <url>` (2.5.G S10, ADR-0065 §1) — override the seeded `pricing_reference_url`
   *  (the public pricing page the user consults to hand-enter a price). A display-only pointer, never fetched. */
  readonly pricingUrl?: string;
  /** v2 previews the paid scope. Only a matching explicit authorization starts the batch. */
  readonly verify?: boolean;
  readonly authorizeChecks?: string;
}

export interface ProviderCommandDeps {
  readonly diagnostics?: DiagnosticHost;
  readonly workOwner?: Pick<InvocationWorkOwner, 'signal' | 'work' | 'assertAdmitting'>;
  /** Recheck original invocation admission after asynchronous secret reading, before credential/DB writes. */
  readonly assertAdmitting?: () => void;
  readonly confirmKeyRemoval?: (
    id: BuiltInProviderId,
  ) => Promise<'confirmed' | 'cancelled' | 'confirmation_required'>;
  readonly io: CliIo;
  readonly store: ProviderStore;
  readonly keychain: KeychainStore;
  readonly resolver: ProviderResolver;
  readonly listConnections?: () => readonly ProviderConnectionInventory[];
  /** Read the API key (from stdin in production) — injected so tests supply a fixed key, never a real one. */
  readonly readSecret: () => Promise<string>;
  /** The invocation's global options — read by `provider list` for the `--json` machine-output contract (2.5.G S11,
   *  ADR-0049). Required (like the sibling read commands `list`/`status`/`models`) so a future caller can never
   *  silently drop `--json`; a non-`list` caller (the wizard's `set-key`) passes a throwaway it never reads. */
  readonly global: GlobalOptions;
}

/** Validate a provider name against the known `@relavium/llm` providers (`BuiltInProviderId`), or fail (exit 2). */
function parseProviderId(name: string): BuiltInProviderId {
  const result = BuiltInProviderIdSchema.safeParse(name);
  if (!result.success) {
    throw new CliError(
      'invalid_invocation',
      `unknown provider '${name}' — known providers: ${BuiltInProviderIdSchema.options.join(', ')}.`,
    );
  }
  return result.data;
}

function requireName(args: ProviderCommandArgs): string {
  if (args.name === undefined || args.name === '') {
    throw new CliError(
      'invalid_invocation',
      `\`relavium provider ${args.action}\` requires a provider name.`,
    );
  }
  return args.name;
}

interface VerifyOutcome {
  readonly verified: boolean | null;
  readonly detail: string | null;
}

function diagnosticHost(deps: ProviderCommandDeps) {
  if (deps.diagnostics === undefined)
    throw new CliError('invalid_invocation', 'Diagnostics need access to local history.');
  return deps.diagnostics;
}

/** Keep ordinary listing offline. Freeze the whole batch before admitting its first member. */
async function verifyProviders(
  records: readonly ProviderRecord[],
  deps: ProviderCommandDeps,
  scope: string | undefined,
) {
  const host = diagnosticHost(deps);
  const outcomes = new Map<string, VerifyOutcome>();
  const targets: NativeCheckTarget[] = [];
  const capped = host.requiresVerifiedPrice();
  for (const record of records) {
    deps.assertAdmitting?.();
    const parsed = BuiltInProviderIdSchema.safeParse(record.name);
    if (!parsed.success) {
      outcomes.set(record.name, { verified: null, detail: 'unsupported provider' });
      continue;
    }
    const id = parsed.data;
    if (capped) {
      outcomes.set(id, { verified: null, detail: UNBOUNDED_CHECK });
      continue;
    }
    let target: NativeCheckTarget | undefined;
    try {
      const availability = deps.resolver.availability?.(id);
      const usable =
        availability === undefined
          ? (deps.resolver.hasKey?.(id) ?? deps.resolver.keyFor(id).length > 0)
          : availability.status === 'usable';
      if (!usable) {
        outcomes.set(id, { verified: null, detail: 'no key' });
        continue;
      }
      target = nativeCheckTarget(
        host,
        deps.resolver,
        id,
        undefined,
        availability?.status === 'usable' ? availability.source.kind : 'injected',
      );
    } catch (error) {
      if (!isCliError(error) || error.code !== 'invalid_invocation') throw error;
      outcomes.set(id, { verified: null, detail: 'no key' });
      continue;
    }
    if (target === undefined)
      outcomes.set(id, { verified: null, detail: 'review the saved connection' });
    else if (target.source !== 'keychain' || target.bindingRevision === 0)
      outcomes.set(id, {
        verified: null,
        detail: 'skipped · choose provider test for a single check with this credential source',
      });
    else targets.push(target);
  }
  const expected = checkScope(host, targets);
  if (scope !== undefined && (scope !== expected || targets.length === 0))
    throw new CliError(
      'invalid_invocation',
      'The verification scope changed. Preview it again with `relavium provider list --verify`.',
    );
  if (targets.length > 0) {
    await deps.io.writeErrAcknowledged(
      [
        `${targets.length} potentially paid text check${targets.length === 1 ? '' : 's'} · one ping each · 10 s per request`,
        ...targets.map(checkDescription),
        ...(scope === undefined
          ? [`To run this batch: relavium provider list --verify --authorize-checks ${expected}`]
          : []),
      ].join('\n') + '\n',
    );
    deps.assertAdmitting?.();
  }
  if (scope === undefined) {
    for (const target of targets)
      outcomes.set(target.providerId, {
        verified: null,
        detail: 'skipped · awaiting authorization',
      });
    return outcomes;
  }
  if (targets.length) shellProgress(deps.io, deps.global)('batch');
  await Promise.all(
    targets.map(async (target) => {
      const result = await runNativeCheck(
        host,
        deps.resolver,
        target,
        { verify: scope },
        deps.workOwner,
      );
      deps.assertAdmitting?.();
      outcomes.set(target.providerId, { verified: result.ok, detail: cleanDetail(result.detail) });
    }),
  );
  return outcomes;
}

/** The Unicode bidi-override + zero-width "Trojan Source" family stripped from any provider-supplied value
 *  echoed inline here - none has a legitimate use in a URL or a probe detail, and left in they visually
 *  reorder/hide text (a spoof). This is a stricter SUPERSET of the shared render floor: the reordering bidi
 *  controls (the isolates + embeddings/overrides + LRM/RLM/ALM) are now stripped by {@link stripTerminalControls}
 *  itself (the Trojan-Source floor added in 2.5-close Step 14, which `stripInline` runs first), so the additive
 *  coverage this constant contributes is the ZERO-WIDTH family that floor deliberately KEEPS for chat bodies -
 *  ZWSP, ZWNJ/ZWJ (legitimate in emoji + Indic/Arabic shaping), the word-joiner, and the BOM - which a
 *  structured URL/probe field must nonetheless reject. The overlap with the shared floor is harmless
 *  defense-in-depth. (Legitimate RTL text needs no explicit control chars - it renders from the letters own
 *  directionality - so stripping these controls never harms Arabic/Hebrew display.) */
const BIDI_ZERO_WIDTH = /[\u200b-\u200f\u2060\u2066-\u2069\u202a-\u202e\ufeff]/gu;

/** C0/C1 control bytes + the {@link BIDI_ZERO_WIDTH} spoof family, as a NON-global tester (safe for `.test`) \u2014 none
 *  is valid in a base URL, so `requireHttpsUrl` REJECTS a raw containing any at `add` time, making the stored value
 *  inherently terminal-safe on every surface (list / `--json` / the add confirmation), not just after a render-strip. */
/* eslint-disable no-control-regex -- intentionally matches C0/C1 control bytes to reject them from a URL */
const UNSAFE_URL_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2060\u2066-\u2069\u202a-\u202e\ufeff]/u;
/* eslint-enable no-control-regex */

/** Neutralize a provider-supplied string for inline echo: strip ANSI/C0/C1 control bytes ({@link stripTerminalControls})
 *  AND the {@link BIDI_ZERO_WIDTH} spoof family, then squeeze whitespace so one row stays one line. Used for a stored
 *  base URL (defense-in-depth over the add-time reject) and — via {@link cleanDetail} — a network-sourced probe detail. */
function stripInline(text: string): string {
  return stripTerminalControls(text).replace(BIDI_ZERO_WIDTH, '').replace(/\s+/gu, ' ').trim();
}

/** As {@link stripInline}, additionally length-BOUNDED — a probe `detail` comes from a remote endpoint's error body
 *  (unbounded), so cap it so one `--verify` row / one NDJSON line can never blow up a terminal or a line consumer.
 *  Cleaned AT THE SOURCE (in {@link verifyProviders} / {@link providerTest}) so BOTH the human and `--json` surfaces
 *  carry the safe value — the `--json` record is then safe without diverging from the raw-value NDJSON convention. */
function cleanDetail(text: string): string {
  const s = stripInline(text);
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
}

async function providerList(args: ProviderCommandArgs, deps: ProviderCommandDeps): Promise<void> {
  const providers = deps.store.list();
  const connections = deps.listConnections?.() ?? [];
  if (args.authorizeChecks !== undefined && !args.verify)
    throw new CliError('invalid_invocation', '--authorize-checks requires --verify.');
  const outcomes = args.verify
    ? await verifyProviders(providers, deps, args.authorizeChecks)
    : new Map<string, VerifyOutcome>();

  if (deps.global.json) {
    // ADR-0049 read-command NDJSON, key-free by construction (only the keychain-ref-derived `keySet` + the
    // redacted verify state, NEVER the key). `verified`/`verifyDetail` are `null` unless --verify was passed.
    writeRecordLines(deps.io, [
      ...providers.map((p) => {
        const outcome = outcomes.get(p.name);
        return {
          name: p.name,
          baseUrl: p.baseUrl,
          keySet: p.apiKeyKeychainRef !== undefined,
          verified: outcome?.verified ?? null,
          verifyDetail: outcome?.detail ?? null,
        };
      }),
      ...connections.map(({ custodyChecked, ...provider }) => ({
        ...provider,
        ...(custodyChecked
          ? {}
          : {
              hasKey: null,
              hasCurrentKey: null,
              cleanupPending: null,
              routes: provider.routes.map((route) => ({ ...route, hasRetainedKey: null })),
            }),
        baseUrl: null,
        keySet: null,
        verified: null,
        verifyDetail: args.verify ? 'skipped · use provider test for listing' : null,
      })),
    ]);
    return;
  }

  if (providers.length === 0 && connections.length === 0) {
    deps.io.writeOut(
      'No providers registered. Add a key with `relavium provider set-key <name>`.\n',
    );
    return;
  }
  const row = interactiveReport(deps.io)
    ? shellTable(deps.io, [
        ['Provider', 16],
        ['Endpoint or route', 36],
        ['Status', 21],
      ])
    : undefined;
  for (const p of providers) {
    // "key set" is derived from the stored keychain ref (no key read) — never echo the key here. The base URL is
    // stored VERBATIM (requireHttpsUrl keeps the user's exact endpoint — NOT href-normalized) and add-time REJECTS
    // control/bidi, but a directly-tampered at-rest row (ADR-0050) could still carry one: strip it at the render
    // boundary too (defense-in-depth; the provider name is a closed kebab `BuiltInProviderId`, safe raw).
    const status = statusColumn(p, args.verify === true, outcomes.get(p.name));
    if (row) row([p.name, stripInline(p.baseUrl), status]);
    else deps.io.writeOut(`${p.name}\t${stripInline(p.baseUrl)}\t[${status}]\n`);
  }
  const writeRoutes = (provider: (typeof connections)[number]) => {
    for (const route of provider.routes) {
      if (row)
        row([provider.name, route.id + ' - ' + route.protocol, connectionRouteLabel(route.state)]);
      else
        deps.io.writeOut(
          `${provider.name}\t${route.id} · ${route.protocol}\t[${connectionRouteLabel(route.state)}]\n`,
        );
    }
  };
  for (const provider of connections) writeRoutes(provider);
  if (args.verify === true && connections.length > 0)
    deps.io.writeOut(
      'Check an imported route with `relavium provider test <name> --route <route>`.\n',
    );
}

/** The bracketed status column of a `provider list` row: the offline key-set marker, or — under `--verify` — the
 *  live probe result (`verified` / `no key` / `failed — <redacted reason>`). */
function statusColumn(
  record: ProviderRecord,
  verify: boolean,
  outcome: VerifyOutcome | undefined,
): string {
  if (!verify) return record.apiKeyKeychainRef !== undefined ? 'key set' : 'no key';
  if (outcome?.verified == null) return outcome?.detail ?? 'skipped';
  return outcome.verified
    ? `verified · ${outcome.detail ?? 'check completed'}`
    : `failed — ${outcome.detail ?? 'verification failed'}`;
}

async function providerAdd(args: ProviderCommandArgs, deps: ProviderCommandDeps): Promise<void> {
  const id = parseProviderId(requireName(args));
  await withNativeMutation(deps, id, () => {
    const meta = KNOWN_PROVIDERS[id];
    const existing = deps.store.get(id);
    const repair =
      providerKind(id) !== 'openai-compatible' &&
      existing !== undefined &&
      existing.baseUrl !== meta.baseUrl;
    let baseUrl: string;
    if (args.baseUrl !== undefined) {
      // A custom `--base-url` is **OpenAI-compatible only** this round (2.5.G S9, ADR-0065 §3) — refuse it on the
      // Anthropic/Gemini protocols with a clear message rather than silently ignoring it (the old dead-config bug).
      if (providerKind(id) !== 'openai-compatible') {
        throw new CliError(
          'invalid_invocation',
          `a custom --base-url is only supported for OpenAI-compatible providers (openai, deepseek); '${id}' uses the ${providerKind(id)} protocol.`,
        );
      }
      baseUrl = requireHttpsUrl(args.baseUrl);
    } else {
      // This explicit registration is the repair path for unsupported stored overrides.
      // Supported OpenAI-compatible overrides survive re-registration.
      baseUrl = repair ? meta.baseUrl : (existing?.baseUrl ?? meta.baseUrl);
    }
    // The pricing REFERENCE url (2.5.G S10, ADR-0065 §1) — the user-supplied `--pricing-url` (validated), else PRESERVE
    // an existing custom pointer (a re-run without the flag must not reset it), else the provider's default pricing page.
    let pricingUrl: string;
    if (args.pricingUrl !== undefined) {
      pricingUrl = requireHttpsPricingUrl(args.pricingUrl);
    } else {
      pricingUrl = existing?.pricingReferenceUrl ?? meta.pricingUrl;
    }
    // Store the protocol `kind` for every provider (ADR-0065 §5 — populated for uniformity; the resolver derives it
    // from the closed id today, load-bearing only for a future custom provider).
    const record = deps.store.upsert({
      name: id,
      displayName: meta.displayName,
      baseUrl,
      kind: providerKind(id),
      pricingReferenceUrl: pricingUrl,
    });
    if (repair)
      deps.io.writeOut(
        `Restored the official ${meta.displayName} endpoint. This provider does not support custom URLs.\n`,
      );
    // Strip the echoed URLs at the render boundary (defense-in-depth): `record.baseUrl` is add-time control/bidi
    // rejected + stored verbatim, `pricingReferenceUrl` is href-normalized — but a directly-tampered at-rest row
    // (ADR-0050) could still carry a spoof byte, so neutralize both before the TTY.
    deps.io.writeOut(
      `Registered provider '${id}' (${stripInline(record.baseUrl)}). Store a key with \`relavium provider set-key ${id}\`. Find model prices at ${stripInline(record.pricingReferenceUrl ?? pricingUrl)} and set one with \`relavium models pricing\`.\n`,
    );
  });
}

async function providerSetKey(args: ProviderCommandArgs, deps: ProviderCommandDeps): Promise<void> {
  const id = parseProviderId(requireName(args));
  const meta = KNOWN_PROVIDERS[id];
  const original = deps.store.get(id);
  // Trimmed HERE, not by the reader. `readSecretFromStdin` returns the pipe verbatim because its other
  // caller (`gate --secret-stdin`) is line-oriented and must not lose a credential's trailing whitespace;
  // a single pasted API key, by contrast, routinely arrives with a stray newline or space from a dashboard
  // copy, and the onboarding wizard already trims its own value to persist a byte-identical credential.
  const key = (await deps.readSecret()).trim(); // from stdin — never an argv flag
  if (key.length === 0) throw new CliError('invalid_invocation', 'Enter a non-empty API key.');
  await withNativeMutation(deps, id, (ownsClaim) => {
    const current = deps.store.get(id);
    if (
      deps.resolver.endpointCurrent?.(id) === false ||
      original?.id !== current?.id ||
      original?.baseUrl !== current?.baseUrl ||
      original?.apiKeyKeychainRef !== current?.apiKeyKeychainRef ||
      original?.nativeBindingPending !== current?.nativeBindingPending ||
      original?.nativeBindingRevision !== current?.nativeBindingRevision
    )
      throw new CliError('invalid_invocation', 'The provider changed. Review it and retry.');
    const account = keychainAccount(id);
    const previous = original?.apiKeyKeychainRef === account ? deps.keychain.get(account) : null;
    deps.assertAdmitting?.();
    if (!ownsClaim())
      throw new CliError('invalid_invocation', 'The provider changed. Review it and retry.');
    if (current === undefined) {
      deps.store.upsert({
        name: id,
        displayName: meta.displayName,
        baseUrl: meta.baseUrl,
        kind: providerKind(id),
        pricingReferenceUrl: meta.pricingUrl,
      });
    }
    deps.store.beginNativeKeyChange(id);
    try {
      deps.assertAdmitting?.();
      if (deps.store.get(id)?.nativeBindingPending !== true || !ownsClaim())
        throw new CliError('invalid_invocation', 'The provider changed. Review it and retry.');
      deps.keychain.set(account, key);
      if (!ownsClaim())
        throw new CliError(
          'invalid_invocation',
          'Provider ownership changed. Review the saved key.',
        );
      deps.store.setKeychainRef(id, account);
    } catch (error) {
      // Do not overwrite a concurrent change. Only a confirmed rollback can publish
      // a fresh revision, and the retired model observations stay retired.
      if (previous !== null && original !== undefined && ownsClaim()) {
        try {
          if (deps.keychain.get(account) === key && ownsClaim())
            deps.keychain.set(account, previous);
          if (deps.keychain.get(account) === previous && ownsClaim())
            deps.store.restoreNativeBinding?.(original);
        } catch {
          throw new CliError(
            'invalid_invocation',
            'Replacement interrupted. Check the OS keychain before using this provider.',
          );
        }
      }
      throw error;
    }
    deps.io.writeOut(`Stored ${id} key ${keyHint(key)} in the OS keychain.\n`);
  });
}

async function withNativeMutation(
  deps: ProviderCommandDeps,
  id: BuiltInProviderId,
  write: (ownsClaim: () => boolean) => void,
): Promise<void> {
  const claim = await deps.keychain.claimBuiltIn?.(id);
  try {
    deps.assertAdmitting?.();
    if (claim === undefined || !claim.verify())
      throw new CliError(
        'invalid_invocation',
        'Provider key custody is busy or unavailable. Try again.',
      );
    write(() => claim.verify());
  } finally {
    claim?.close();
  }
}

function confirmationRequired(): never {
  throw new CliError(
    'invalid_invocation',
    'To remove a stored provider key, use an interactive terminal or pass --force.',
  );
}

/** Guard both the dispatcher before opening storage and direct calls to the command core. */
export function requireProviderKeyPrompt({
  io,
  global,
}: Pick<ProviderCommandDeps, 'io' | 'global'>): void {
  if (
    !isInteractiveTerminal({
      stdinIsTty: io.stdinIsTty,
      stdoutIsTty: io.stdoutIsTty,
      env: io.env,
      json: global.json,
    })
  )
    confirmationRequired();
}

async function providerRemoveKey(
  args: ProviderCommandArgs,
  deps: ProviderCommandDeps,
): Promise<void> {
  const id = parseProviderId(requireName(args));
  const forced = args.force === true;
  const prompt = deps.confirmKeyRemoval;
  if (!forced) {
    requireProviderKeyPrompt(deps);
    if (!prompt) confirmationRequired();
  }
  const result = await removeNativeProviderKey(
    deps.keychain,
    id,
    async () => {
      if (forced) return true;
      const answer = await prompt?.(id);
      if (answer === 'cancelled') return false;
      if (answer !== 'confirmed') confirmationRequired();
      return true;
    },
    () => deps.assertAdmitting?.(),
    () => deps.store.clearKeychainRef(id),
    () => deps.store.beginNativeKeyChange(id),
  );
  if (result === 'cancelled') {
    deps.io.writeOut('Key removal cancelled.\n');
    return;
  }
  if (result === 'busy')
    throw new CliError(
      'invalid_invocation',
      'Provider key custody is busy or unavailable. Try again.',
    );
  if (result === 'archive_pending')
    throw new CliError(
      'invalid_invocation',
      'The key was cleared. Retry removal to update the local registry.',
    );
  deps.io.writeOut(
    result === 'removed'
      ? `Removed ${id} key from the OS keychain.\n`
      : `No ${id} key was stored.\n`,
  );
}

async function providerTest(args: ProviderCommandArgs, deps: ProviderCommandDeps): Promise<void> {
  const id = parseProviderId(requireName(args));
  const model = args.model ?? KNOWN_PROVIDERS[id].starterModel;
  const host = diagnosticHost(deps);
  const target = nativeCheckTarget(host, deps.resolver, id, model);
  if (target === undefined)
    throw new CliError(
      'invalid_invocation',
      'Review the saved provider connection and exact model ID before testing.',
    );
  if (host.requiresVerifiedPrice()) throw new CliError('invalid_invocation', UNBOUNDED_CHECK);
  await deps.io.writeErrAcknowledged(
    `One potentially paid text generation · ping · 10 s · ${checkDescription(target)}\n`,
  );
  shellProgress(deps.io, deps.global)('provider');
  const result = await runNativeCheck(host, deps.resolver, target, 'test', deps.workOwner);
  deps.assertAdmitting?.();
  if (!result.ok) {
    const failure = new CliError(
      'invalid_invocation',
      `${id}: ${cleanDetail(result.detail)}` +
        (!deps.global.json && interactiveReport(deps.io) ? ' ' + shellGuidance.connection : ''),
    );
    throw result.observed ? propagateFailure(failure) : failure;
  }
  deps.io.writeOut(`${id}: ${cleanDetail(result.detail)}.\n`);
}

/**
 * Validate a user-supplied provider base URL (fail-fast at `add`, 2.5.G S9): a parseable **HTTPS** URL, with no
 * embedded credentials and no **literal** private/loopback/link-local/metadata host — reusing the SAME shared
 * string-level primitives (`urlHasCredentials` / `isPrivateOrLocalHost`) the adapter's construction-time
 * `assertHttpsBaseUrl` and the `connectValidated` egress gate use, never a second hand-rolled parser (ADR-0029(d)).
 * The literal-host block gives a clear "no private address" error at `add`; the **resolve-time** DNS-rebinding
 * defense (a public hostname resolving to a private IP) stays with `connectValidated` (it needs host resolution
 * this fail-fast deliberately does not do). The value is stored **verbatim** (not `url.href`-normalized) to
 * preserve the user's exact endpoint/trailing slash; the routing-time gate re-parses it via `new URL()` anyway.
 */
function requireHttpsUrl(raw: string): string {
  // FIRST — reject a control/bidi-bearing raw before it is stored OR echoed (incl. in the error messages below,
  // which interpolate `raw`). A legitimate base URL never contains these; rejecting here makes the verbatim-stored
  // value inherently terminal-safe on every surface (2.5.G S11). The reject message omits `raw` (no re-injection).
  if (UNSAFE_URL_CHARS.test(raw)) {
    throw new CliError(
      'invalid_invocation',
      'base URL must not contain control or bidirectional characters.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError('invalid_invocation', `invalid base URL: '${raw}'.`);
  }
  if (url.protocol !== 'https:') {
    throw new CliError('invalid_invocation', `base URL must be HTTPS, got '${raw}'.`);
  }
  if (urlHasCredentials(raw)) {
    throw new CliError('invalid_invocation', 'base URL must not embed credentials (user:pass@…).');
  }
  const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (isPrivateOrLocalHost(host)) {
    throw new CliError(
      'invalid_invocation',
      'base URL must not be a private, loopback, or link-local address.',
    );
  }
  return raw;
}

/**
 * Validate a user-supplied `--pricing-url` (2.5.G S10) — a parseable **HTTPS** URL with no embedded credentials.
 * UNLIKE the base URL, a pricing reference is NEVER an egress target (never fetched/DNS-resolved), so the SSRF
 * literal-host block deliberately does NOT apply — it may point at any HTTPS host, incl. an internal wiki. The
 * NORMALIZED `url.href` is returned (not the raw input): `new URL()` percent-encodes any control byte in the
 * path/query/hash and rejects it in the host, so the stored + later-echoed pointer is inherently terminal-safe
 * (no separate sanitize needed at the render boundary). `javascript:` / `http:` / `user:pass@…` are rejected.
 */
function requireHttpsPricingUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError('invalid_invocation', '--pricing-url must be a valid URL.');
  }
  if (url.protocol !== 'https:') {
    throw new CliError('invalid_invocation', '--pricing-url must be HTTPS.');
  }
  if (urlHasCredentials(raw)) {
    throw new CliError(
      'invalid_invocation',
      '--pricing-url must not embed credentials (user:pass@…).',
    );
  }
  return url.href;
}

/** Dispatch a `relavium provider <action>` to its core, mapping a keychain-unavailable backend to exit 2. */
export async function runProviderCommand(
  args: ProviderCommandArgs,
  deps: ProviderCommandDeps,
): Promise<ExitCode> {
  try {
    switch (args.action) {
      case 'list':
        await providerList(args, deps);
        break;
      case 'add':
        await providerAdd(args, deps);
        break;
      case 'set-key':
        await providerSetKey(args, deps);
        break;
      case 'remove-key':
        await providerRemoveKey(args, deps);
        break;
      case 'test':
        await providerTest(args, deps);
        break;
    }
    return EXIT_CODES.success;
  } catch (err) {
    // An unavailable keychain (locked / no Secret Service) is an environment fault → a clean exit-2 message.
    if (err instanceof KeychainUnavailableError) {
      classified('credential_failed', err);
      throw propagateFailure(new CliError('invalid_invocation', err.message, { cause: err }));
    }
    throw err;
  }
}

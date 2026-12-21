import { readKeyedSetup, type KeyedSetup } from './keyed-setup.js';
import { searchReadiness } from './web-turn.js';
import { reviewedRecipients } from './recipient-plan.js';
import { resolveHomeDir } from '../config/load.js';
import { verifiedProjectScope } from '../config/project-model-default.js';
import { permissionConflict } from '../mcp/anchored-permission.js';
import { guidedAutoDecisions, inspectMcpAttachment } from '../mcp/attachment-authority.js';
import { prepareMcpAttachmentReview } from '../mcp/attachment-review.js';
import {
  GUIDED_SEARCH_ENDPOINT,
  GUIDED_SEARCH_TOOL,
  guidedServiceConflict,
  mcpAttachmentProjectIdentity,
  prepareNetworkAttachmentTarget,
  registrationSnapshot,
  sameGuidedService,
} from '../mcp/attachment-target.js';
import {
  networkAttachment,
  networkAutoPermission,
  permittedNetworkTools,
  withdrawNetworkAuto,
} from '../mcp/network-permission.js';
import { prepareMcpAutoReview, type NetworkReviewAccess } from '../mcp/network-review.js';
import { operatorMcpRegistrationVersion } from '../mcp/registration-version.js';
import {
  exactMcpReviewValue,
  prepareMcpRegistrationReview,
  type McpRegistrationSelection,
} from '../mcp/registration-review.js';
import {
  mcpRegistrationSelectionNamespace,
  readMcpRegistrations,
  type McpRegistrationContext,
} from '../mcp/registrations.js';
import {
  prepareSearchChoice,
  projectSearch,
  usesPublicSearch,
  selectedSearchCurrent,
  type GuidedSearchBinding,
} from './project-search.js';

const NAME = 'exa-search';
const unavailable =
  'Account-free Search needs the built-in chat and the default config. Check local permissions and reopen Search.';
const conflict = 'Review the existing connection and attachments in /mcp first.';
type Owner = Parameters<typeof prepareMcpAttachmentReview>[3];

function connection(context: McpRegistrationContext) {
  const registrations = readMcpRegistrations(context);
  const matches = registrations.filter(
    (row) => row.registration.auth === undefined && sameGuidedService(row),
  );
  const entry = matches.length === 1 ? matches[0] : undefined;
  const ambiguous = matches.length > 1;
  const name = entry?.registration.name ?? NAME;
  const namespace = mcpRegistrationSelectionNamespace(name);
  const selection = { source: 'operator', namespace };
  const operator = inspectMcpAttachment(context, name, 'operator');
  const project = inspectMcpAttachment(context, name, 'project');
  const guided =
    project?.state === 'approved' && project.payload.networkPurpose === 'guided-search';
  const blocked =
    ambiguous ||
    guidedServiceConflict(matches, name) ||
    namespace.startsWith('legacy/') ||
    (entry
      ? entry.source !== 'operator' ||
        entry.registration.url !== GUIDED_SEARCH_ENDPOINT ||
        entry.registration.disabled ||
        entry.registration.transport !== 'http' ||
        entry.registration.allow_local_endpoint
      : registrations.some(
          (row) => mcpRegistrationSelectionNamespace(row.registration.name) === namespace,
        )) ||
    (!guided && operator?.state === 'approved') ||
    (project?.state === 'approved' && !guided);
  return { name, selection, entry, guided, blocked: !!blocked };
}

export function readGuidedSetup(
  context: McpRegistrationContext,
  owner: Owner,
  access?: NetworkReviewAccess,
  prompts?: import('../render/tui/native-prompt-channel.js').NativePromptFlow,
): GuidedSetup {
  owner.assertAdmitting();
  const scope = verifiedProjectScope(context.cwd, resolveHomeDir(context));
  if (!scope || context.configPath !== undefined) return permissionConflict();
  const project = exactMcpReviewValue(scope.location);
  // Withdrawal of an independently verified approval is still possible if
  // this project has an unreadable Search marker. Never make that an Off choice.
  const readChoice = () => {
    try {
      return projectSearch(context);
    } catch {
      return undefined;
    }
  };
  const choice = readChoice();
  const capable = (() => {
    try {
      return !!(
        access?.profiles.publicWeb &&
        access.profiles.guidedSchema &&
        access.profiles.current() &&
        /^[0-9a-f]{64}$/u.test(access.profiles.guidedSchema) &&
        access.profiles.enabled('http', false, false)
      );
    } catch {
      return false;
    }
  })();
  const anonymous = choice && capable && usesPublicSearch(choice);
  const recovery = !!choice?.searchReviewScope;
  const stored = choice?.value?.route;
  const route = stored === 'exa-mcp' || stored === 'exa-api' ? stored : undefined;
  const off =
    choice && stored !== 'disabled' && (anonymous || choice.state !== 'off')
      ? prepareSearchChoice(
          context,
          choice.version,
          recovery || anonymous || stored === 'exa-public' ? 'disabled' : null,
        )
      : undefined;
  const previous =
    route === 'exa-api'
      ? 'Exa API · uses account credits'
      : route === 'exa-mcp'
        ? 'Exa MCP · limited free access'
        : anonymous
          ? access?.keyedOnly
            ? 'Exa MCP · Built-in chat only'
            : 'Exa MCP · On demand'
          : choice?.state === 'off' || stored === 'disabled'
            ? 'Off'
            : 'Needs review';
  const scopeLines = ['Project · ' + project, 'Previous Search selection · ' + previous];
  const assertProject = () => {
    owner.assertAdmitting();
    if (
      mcpAttachmentProjectIdentity(context) !== scope.key ||
      readChoice()?.version !== choice?.version
    )
      return permissionConflict();
  };
  let autoUnknown = false;
  const withdrawals = () => {
    try {
      const decisions = guidedAutoDecisions(context, scope.key);
      autoUnknown = decisions.includes(null);
      return decisions
        .filter((decision) => decision !== null)
        .map(({ name, version, revision, needsReview }, i) => ({
          needsReview,
          id: i === 0 ? 'stop' : 'stop/' + i,
          version,
          label: exactMcpReviewValue(name),
          lines: [
            'Stop Search in Auto for ' + exactMcpReviewValue(name) + '?',
            ...scopeLines,
            'Withdraw any Auto approval for this connection only.',
            ...(route === 'exa-api'
              ? [
                  'Exa API stays selected and can still use credits in Auto. Choose Turn off search to stop new project searches.',
                ]
              : anonymous
                ? [
                    'Account-free Search stays enabled. Choose Turn off search to stop new project searches.',
                  ]
                : []),
            'Existing requests may finish. Interactive approvals stay separate.',
          ],
          publish() {
            withdrawNetworkAuto(context, name, 'project', version, () => {
              assertProject();
              const current = inspectMcpAttachment(context, name, 'project');
              if (
                current?.state !== 'approved' ||
                current.token !== revision ||
                current.payload.networkPurpose !== 'guided-search'
              )
                return permissionConflict();
            });
          },
        }));
    } catch {
      return undefined;
    }
  };
  const stops = withdrawals();
  const offReview = !off
    ? undefined
    : {
        lines: [
          ...scopeLines,
          'Block new searches here in all modes. Already sent requests may finish.',
          'Keep saved connections, keys and independent MCP tools. Page access stays separate.',
          ...(off.previousAuto === 'unavailable'
            ? [
                'Auto status unknown. Any saved Auto permission stays stored. It cannot run through Search while off.',
              ]
            : off.previousAuto && off.previousAuto !== 'off'
              ? [
                  off.previousAuto === 'review_required'
                    ? 'Auto needs review. Any saved approval cannot run through Search while off.'
                    : 'The MCP Auto decision stays saved but cannot run through Search.',
                  stops?.length
                    ? 'Use Stop Search in Auto here to withdraw separately.'
                    : 'Check saved MCP permissions separately.',
                ]
              : []),
        ],
        publish() {
          off.publish(assertProject);
        },
      };
  const keyed = recovery
    ? undefined
    : readKeyedSetup(context, access, prompts, choice, scopeLines, assertProject, owner.work);
  const base = {
    ...(keyed ? { keyed } : {}),
    ...(recovery ? { recovery: true } : {}),
    unavailable: !!(choice && usesPublicSearch(choice) && (!capable || access?.keyedOnly)),
    project,
    projectLocation: scope.location,
    route,
    previous,
    offReview,
    stops,
    autoUnknown: autoUnknown || !stops,
    version: choice?.version,
  };
  if (!choice)
    return {
      ...base,
      reason: 'Search is blocked. Cannot verify local permissions. Reopen Web access to retry.',
      saved: false,
      selected: false,
    };
  if (access?.keyedOnly)
    return {
      ...base,
      saved: false,
      selected: false,
      reason: recovery
        ? 'Permission store changed. Saved search keys are unavailable. Start a built-in chat to review account-free search.'
        : 'Account-free search needs the built-in chat agent. Use your search key or start a built-in chat.',
    };
  // A saved MCP attachment and public Search have independent lifetimes.
  // A broken connection must not hide a restrictive project edit.
  const attachment = (): GuidedSetup => {
    try {
      return {
        ...base,
        ...guided(context, owner, access, choice.version, scopeLines, assertProject),
      };
    } catch {
      return { ...base, reason: conflict, saved: false, selected: false };
    }
  };
  if (access && capable && (recovery || choice.state !== 'review_required')) {
    let models: string[] | undefined;
    const status = () => {
      try {
        const chat = access.chat?.('web_search');
        const recipients = reviewedRecipients(() => access.recipients());
        if (!recipients || chat?.toolModel === false) return 'model';
        models = recipients.labels.map(exactMcpReviewValue);
        if (chat?.mode === 'auto' && !chat.autoAccepted) return 'auto-blocked';
        if (chat && !chat.inRegistry) return 'refresh';
        return undefined;
      } catch {
        return 'model';
      }
    };
    const availability = status();
    const readiness = anonymous ? availability : undefined;
    const saved = recovery ? { ...base, saved: false, selected: false } : attachment();
    let edit: ReturnType<typeof prepareSearchChoice> | undefined;
    if (!anonymous) {
      try {
        edit = prepareSearchChoice(context, choice.version, 'exa-public');
      } catch {
        // Prior Auto state is not verifiable. Keep withdrawal available.
        return saved;
      }
    }
    const proposal = edit;
    return {
      ...(saved.saved || stored === 'exa-mcp' ? saved : { ...base, saved: false, selected: false }),
      ...(readiness ? { readiness } : {}),
      publicSearch: {
        active: !!anonymous,
        ...(models ? { models } : {}),
        ...(proposal
          ? {
              previousAuto: proposal.previousAuto,
              enable: () => {
                proposal.publish(assertProject);
              },
            }
          : {}),
      },
    };
  }
  if (recovery)
    return {
      ...base,
      saved: false,
      selected: false,
      reason:
        'Permission store changed. Open Web access in a supported built-in chat to review account-free Search.',
    };
  return attachment();
}

function guided(
  context: McpRegistrationContext,
  owner: Owner,
  access: NetworkReviewAccess | undefined,
  version: string,
  scopeLines: string[],
  assertProject: () => void,
) {
  const { name, entry, selection, guided, blocked } = connection(context);
  const saved = entry?.source === 'operator' && !selection.namespace.startsWith('legacy/');
  const registration = entry && registrationSnapshot(context, entry);
  const check = () => {
    assertProject();
    const next = connection(context);
    if (
      next.blocked ||
      next.name !== name ||
      !!next.entry !== !!entry ||
      (next.entry && (!registration || registrationSnapshot(context, next.entry) !== registration))
    )
      return permissionConflict();
  };
  // Disabled registrations can still be managed. They have an operator
  // revision even though they cannot produce an attachment snapshot.
  const managementRevision = saved
    ? (registration ?? operatorMcpRegistrationVersion(resolveHomeDir(context), entry.registration))
    : undefined;
  const local = {
    selected: false,
    saved,
    manage: managementRevision
      ? {
          ...selection,
          isSearchCurrent() {
            assertProject();
            const next = connection(context);
            return (
              !next.blocked &&
              next.name === name &&
              next.entry?.source === 'operator' &&
              operatorMcpRegistrationVersion(resolveHomeDir(context), next.entry.registration) ===
                managementRevision
            );
          },
        }
      : undefined,
  };
  try {
    if (blocked) return { ...local, reason: conflict };
    const auto = saved && guided ? networkAutoPermission(context, name, 'project') : undefined;
    const profile = access?.profiles;
    if (
      !profile?.guidedSchema ||
      !/^[0-9a-f]{64}$/u.test(profile.guidedSchema) ||
      !profile.current() ||
      !profile.enabled('http', false, false) ||
      !access
    )
      return { ...local, reason: unavailable };
    const recipients = reviewedRecipients(() => access.recipients());
    if (!recipients)
      return {
        ...local,
        ...(access.chat ? { readiness: 'model' as const } : {}),
        reason:
          'Check /models. Choose a supported model with tools and review its recipients first.',
      };
    const schema = profile.guidedSchema;

    const target =
      entry && profile && !blocked
        ? prepareNetworkAttachmentTarget(context, entry, 'project', profile, 'guided-search')
        : undefined;
    const attachment = target && networkAttachment(target);
    const source: GuidedSearchBinding | undefined =
      target && attachment && permittedNetworkTools(target, attachment.token).length
        ? { route: 'exa-mcp', target, attachment: attachment.token }
        : undefined;
    const selected = !!source && selectedSearchCurrent(context, version, source, recipients);
    if (entry && !target) return { ...local, reason: conflict };
    const allowed =
      !!source &&
      selected &&
      !!auto &&
      permittedNetworkTools(source.target, source.attachment, {
        version: auto.version,
        recipients: recipients.proof,
      }).length === 1;
    const id = attachment?.payload.tools[0]?.id;
    const chat = selected && id ? access.chat?.(id) : undefined;
    const readiness =
      chat && id
        ? searchReadiness({
            ...chat,
            inRegistry: chat.inRegistry && access.guidedVersion?.(id) === version,
            choice: { route: 'exa-mcp', id, approvedInAuto: allowed },
            authored: false,
            granted: true,
            qualified: true,
            recipientsCurrent: true,
            automaticDelivery: false,
            interactive: true,
            allowance: 'available',
          })
        : undefined;
    const savedState = {
      ...(readiness && chat ? { readiness: readiness.state, activeMode: chat.mode } : {}),
      ...local,
      selected,
      allowed,
      allowedVersion: allowed ? auto.version : undefined,
      reviewVersion:
        auto && auto.state !== 'off' && selected && !allowed ? auto.version : undefined,
    };
    const assertCurrent = () => {
      check();
      if (
        !profile.current() ||
        !profile.enabled('http', false, false) ||
        !recipients.current() ||
        profile.guidedSchema !== schema
      )
        return permissionConflict();
    };
    const privacy = [
      'Search without an account · Exa MCP · ' + GUIDED_SEARCH_TOOL,
      'Use public information only. Exa receives the exact phrase as query and objective.',
      'Results go to ' + recipients.labels.map(exactMcpReviewValue).join(', ') + '.',
      'Model processing can cost money. Chat history and terminal scrollback may retain facts and links.',
    ];
    if (!entry) {
      return {
        ...savedState,
        save() {
          assertCurrent();
          const review = prepareMcpRegistrationReview(context, {
            action: 'add',
            name,
            transport: 'http',
            target: GUIDED_SEARCH_ENDPOINT,
          });
          return {
            lines: [
              ...scopeLines,
              ...privacy,
              ...review.lines,
              'Save to the global operator config. No account, connection, search or tool grant.',
            ],
            publish: () => review.publish(assertCurrent).durability,
          };
        },
      };
    }
    if (selected && source) {
      if (allowed) return savedState;
      if (access.tty.isTTY !== true)
        return { ...savedState, reason: 'Use an interactive terminal to allow Auto.' };
      return {
        ...savedState,
        auto() {
          assertCurrent();
          const prepare = prepareMcpAutoReview(
            context,
            { ...selection, scope: 'project', revision: source.attachment },
            { ...access, recipients: () => recipients },
          );
          const decision = prepare.review(prepare.offered);
          return {
            lines: [
              ...prepare.lines,
              'Allow only ' + GUIDED_SEARCH_TOOL + ' in Auto. Use public information only.',
              ...decision.selected.map(prepare.describe),
            ],
            publish() {
              decision.publish(() => {
                assertCurrent();
                if (!selectedSearchCurrent(context, version, source, recipients))
                  return permissionConflict();
              });
            },
          };
        },
      };
    }
    const lines = [
      ...scopeLines,
      ...privacy,
      'Replace the previous Search selection for all modes. Its independent settings remain saved.',
      'Ask and Accept Edits review every call. Plan cannot search.',
    ];
    if (source) {
      return {
        ...savedState,
        reuse() {
          assertCurrent();
          const edit = prepareSearchChoice(context, version, { source, recipients });
          return {
            lines: [
              ...lines,
              'Reuse ' + exactMcpReviewValue(name) + ' · ' + GUIDED_SEARCH_ENDPOINT,
              'No server key. Limited free access. Five results requested.',
              'Eligible chats may connect on startup or refresh. No connection during this change.',
              edit.nextAuto === 'approved'
                ? 'Resume the existing Auto approval, including queued turns, if global risks are accepted.'
                : 'Auto stays off until approved separately.',
            ],
            publish: () => edit.publish(assertCurrent),
          };
        },
      };
    }
    if (!target) return permissionConflict();
    return {
      ...savedState,
      async checkTools() {
        assertCurrent();
        const review = await prepareMcpAttachmentReview(
          context,
          selection,
          'project',
          { ...owner, assertAdmitting: assertCurrent },
          profile,
          'guided-search',
        );
        return {
          current: () => {
            try {
              assertCurrent();
              return true;
            } catch {
              return false;
            }
          },
          lines: [
            ...scopeLines,
            ...privacy,
            ...review.destinationLines,
            'Check the available tools once with Exa. No search phrase is sent. This grants no tool access.',
          ],
          async discover(signal: AbortSignal) {
            const [tool] = await review.discover(signal);
            if (!tool) return permissionConflict();
            const summary = review.summary(tool);
            if (!summary) return permissionConflict();
            const omitted = review.omitted() + ' unavailable or outside scope.';
            return {
              listing: { summary, omitted },
              lines: [
                ...lines,
                ...review.destinationLines,
                ...review.replacementLines,
                'Limited free access. Five results requested. Eligible chats may connect at startup or refresh.',
                'Auto requires a separate decision.',
                'Only ' + summary,
                'Tool ID · ' + tool,
                omitted,
                'Check tools again now. No search sent. Other server tools remain excluded.',
              ],
              async publish(signal: AbortSignal, onAttached?: () => void) {
                const token = await review.publish([tool], signal, onAttached);
                signal.throwIfAborted();
                assertCurrent();
                const next: GuidedSearchBinding = { route: 'exa-mcp', target, attachment: token };
                const edit = prepareSearchChoice(context, version, { source: next, recipients });
                // Never inherit an approval made between the two local publications.
                if (edit.nextAuto === 'approved') return permissionConflict();
                return edit.publish(assertCurrent);
              },
            };
          },
        };
      },
    };
  } catch {
    return { ...local, reason: 'Check the connection and model recipients before using Search.' };
  }
}

interface Review<Result> {
  readonly lines: readonly string[];
  publish(): Result;
}
export interface UseSearchReview {
  readonly listing?: { readonly summary: string; readonly omitted: string };
  readonly lines: readonly string[];
  publish(signal: AbortSignal, onAttached?: () => void): Promise<string> | string;
}
export interface DiscoveryReview {
  readonly current: () => boolean;
  readonly lines: readonly string[];
  discover(signal: AbortSignal): Promise<UseSearchReview>;
}
export interface GuidedSetup {
  readonly recovery?: boolean;
  readonly unavailable?: boolean;
  readonly publicSearch?: {
    readonly active: boolean;
    readonly models?: readonly string[];
    readonly previousAuto?: ReturnType<typeof prepareSearchChoice>['previousAuto'];
    readonly enable?: () => void;
  };
  readonly keyed?: KeyedSetup;
  readonly readiness?: ReturnType<typeof searchReadiness>['state'];
  readonly activeMode?: import('@relavium/shared').ChatMode;
  readonly project: string;
  /** Verified path before quoting the exact review copy. */
  readonly projectLocation: string;
  readonly version: string | undefined;
  readonly route: 'exa-api' | 'exa-mcp' | undefined;
  readonly previous: string;
  readonly selected: boolean;
  readonly saved: boolean;
  readonly reason?: string;
  readonly offReview: Review<void> | undefined;
  readonly manage?: McpRegistrationSelection | undefined;
  readonly allowed?: boolean;
  readonly reviewVersion?: string | undefined;
  readonly allowedVersion?: string | undefined;
  readonly autoUnknown: boolean;
  readonly stops:
    | readonly (Review<void> & {
        readonly id: string;
        readonly label: string;
        readonly needsReview: boolean;
        readonly version: string;
      })[]
    | undefined;
  save?(): Review<'confirmed' | 'unconfirmed'>;
  checkTools?(): Promise<DiscoveryReview>;
  reuse?(): UseSearchReview;
  auto?(): Review<void>;
}

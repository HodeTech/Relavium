import { formatDateTime } from '../render/notation.js';
import { resolveHomeDir } from '../config/load.js';
import { framedFlow } from '../home/framed-flow.js';
import { permissionConflict } from '../mcp/anchored-permission.js';
import type { NetworkReviewAccess } from '../mcp/network-review.js';
import { exactMcpReviewValue } from '../mcp/registration-review.js';
import type { McpRegistrationContext } from '../mcp/registrations.js';
import type { PopupOrigin } from '../popups/frame-model.js';
import { NATIVE_PROMPT_BACK, type NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import {
  keyedBinding,
  searchAccount,
  searchKeyInput,
  SearchAccountError,
  type AccountChange,
} from './keyed-account.js';
import { ACCOUNT_TEST_PHRASE, prepareSearchTest, searchTestStatus } from './keyed-test.js';
import {
  EXA_SEARCH_ENDPOINT,
  prepareSearchChoice,
  selectedSearchCurrent,
  type projectSearch,
} from './project-search.js';
import { reviewedRecipients } from './recipient-plan.js';
import { searchReadiness } from './web-turn.js';

interface Action {
  readonly id: AccountChange | 'test' | 'use';
  readonly label: string;
  readonly lines: readonly string[];
  readonly run: (origin: PopupOrigin, signal: AbortSignal) => Promise<string | undefined>;
}
export interface KeyedSetup {
  readonly status: string;
  readonly tag: string;
  readonly lines: readonly string[];
  readonly actions: readonly Action[];
  readonly readiness?: ReturnType<typeof searchReadiness>['state'];
}

export const searchAccountTerms = [
  'Exa API · POST ' + EXA_SEARCH_ENDPOINT + ' · HTTPS port 443',
  'Exa receives your search key, exact public query and result count. Search type auto, highlights only. No location or device ID added.',
  'Your Exa account may be charged separately from model costs. The model budget does not cap search charges, including queued Auto turns.',
  'No per-turn search cap by default. See /settings limits.',
];
const actionNames = {
  save: 'Save key',
  remove: 'Remove key',
  finish: 'Finish key change',
  discard: 'Discard pending key',
  cleanup: 'Retry cleanup',
};

export function accountFailure(error: unknown, action: Action['id']) {
  if (error instanceof SearchAccountError) {
    switch (error.reason) {
      case 'locked':
        return 'Check the OS keychain and reload Search.';
      case 'incomplete':
        return 'Key change incomplete. Reopen Search for recovery options.';
      case 'cleanup':
        if (action === 'remove') return 'Removal incomplete. Choose Remove key again.';
        if (action === 'discard') return 'Discard incomplete. Choose Discard pending key again.';
        return 'Key saved. Choose Retry cleanup for the retired key.';
      case 'lost':
        return 'Key missing or changed. Remove it before saving again.';
      case 'invalid':
        return 'Invalid key. Enter the whole key again.';
    }
  }
  return 'Account or permissions changed. Review again.';
}

async function enterKey(
  prompts: NativePromptFlow,
  origin: PopupOrigin,
  signal: AbortSignal,
  commit: (value: string) => void,
) {
  const flow = framedFlow(prompts, {
    title: 'Exa search key',
    origin,
    stepNames: ['Save key'],
    progress: 'manual',
  });
  const input = flow.begin();
  const cancel = () => flow.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const value = await flow.password({
      message: 'Exa API key',
      escape: 'back',
      maxLength: 1024,
      validate: (value) => (searchKeyInput.safeParse(value).success ? undefined : 'Invalid key'),
      rejected: 'Enter one complete API key without spaces.',
    });
    if (input.aborted || signal.aborted) return undefined;
    if (value === NATIVE_PROMPT_BACK) return 'Key entry cancelled.';
    if (typeof value !== 'string') return undefined;
    commit(value);
    return 'Key saved · not checked. Select it separately for this project.';
  } finally {
    signal.removeEventListener('abort', cancel);
    await flow.end();
  }
}

export function readKeyedSetup(
  context: McpRegistrationContext,
  access: NetworkReviewAccess | undefined,
  prompts: NativePromptFlow | undefined,
  choice: ReturnType<typeof projectSearch> | undefined,
  scopeLines: string[],
  assertProject: () => void,
  work?: import('@relavium/db').EgressWorkOptions,
): KeyedSetup | undefined {
  const profile = access?.profiles.keyed ?? {
    egress: undefined,
    current: () => false,
    noninteractive: () => false,
  };
  const home = resolveHomeDir(context);
  const actions: Action[] = [];
  try {
    const account = searchAccount(home, profile);
    if (choice && account.searchReviewScope !== choice.searchReviewScope)
      return permissionConflict();
    const recovery = account.searchReviewScope
      ? [
          'Keys and permissions from the original store stay blocked.',
          'This separate key is shared only with projects you approve here. Restoring or replacing the permissions file can make it inaccessible.',
          'Remove this key before restoring the file. Check earlier charges in your Exa account.',
        ]
      : [];

    const eligible = () => {
      try {
        return (
          !!choice &&
          access?.tty.isTTY === true &&
          access.profiles.keyed === profile &&
          !!profile.egress &&
          access.profiles.current() &&
          profile.current()
        );
      } catch {
        return false;
      }
    };
    const saved = account.state !== 'empty';
    const count = 'Affected project selections · ' + account.affected + '.';
    const impact = [
      count,
      'After removal or replacement each affected project must select a key again. Already sent requests may finish.',
    ];
    const assertOpen = () => {
      assertProject();
      if (!eligible()) return permissionConflict();
    };
    for (const id of account.allowed) {
      if ((id === 'save' && !prompts) || ((id === 'save' || id === 'finish') && !eligible()))
        continue;
      const label = id === 'save' && saved ? 'Replace key' : actionNames[id];
      actions.push({
        id,
        label,
        lines: [
          ...scopeLines,
          ...recovery,
          ...(id === 'save' || id === 'finish'
            ? [
                ...searchAccountTerms,
                'Use the OS keychain for this operator. No search or test is sent. Saving does not enable Search.',
                ...(id === 'save'
                  ? ['Enter the key in the masked field after confirming.']
                  : ['Finish the pending key change.']),
              ]
            : []),
          ...(id === 'discard'
            ? ['Delete only the unfinished key. Keep the prior selection.']
            : id === 'cleanup'
              ? ['Delete only the retired key. Keep the active key.']
              : impact),
        ],
        async run(origin, signal) {
          const check = () => {
            signal.throwIfAborted();
            if (id === 'save' || id === 'finish') assertOpen();
            else assertProject();
          };
          check();
          if (id === 'save' && prompts)
            return enterKey(prompts, origin, signal, (value) => account.change(id, check, value));
          account.change(id, check);
          return id === 'remove'
            ? 'Search key removed.'
            : id === 'finish'
              ? 'Key saved · not checked.'
              : id === 'discard'
                ? 'Pending key discarded.'
                : 'Cleanup complete.';
        },
      });
    }
    if (!choice)
      return {
        status: 'Cannot verify project Search · Local key management only',
        tag: 'Needs review',
        lines: [...scopeLines, ...recovery, count],
        actions,
      };
    const staged = account.state === 'staged';
    const qualified = eligible();
    const source = qualified
      ? keyedBinding(home, profile, staged ? 'existing' : 'setup')
      : undefined;
    // Reading a key generation and consulting host eligibility may span
    // another process's edit. Never display a different key's dated check
    // on a test or selection, even when project and test rows stayed put.
    if (qualified && source?.version !== account.savedVersion)
      return {
        status: 'Search key changed · Reopen Search',
        tag: 'Needs review',
        lines: ['Reopen Search to review the current key.'],
        actions: [],
      };
    const previous = staged && account.savedVersion !== undefined;
    const test = searchTestStatus(
      home,
      account.savedVersion ? { version: account.savedVersion } : undefined,
    );
    if (test.searchReviewScope !== account.searchReviewScope) return permissionConflict();
    if (!access?.profiles.keyed && account.state === 'empty' && !test.pending) return undefined;
    const checked =
      test.checked !== undefined
        ? 'Checked · ' + formatDateTime(new Date(test.checked).toISOString())
        : 'Key saved · not checked';
    const cleanup = account.state === 'ready' && account.allowed.includes('cleanup');
    const state = cleanup
      ? 'Key saved · cleanup pending'
      : account.state === 'empty'
        ? account.searchReviewScope
          ? 'Previous keys unavailable · Save a separate key'
          : 'No key saved'
        : account.state === 'ready'
          ? checked
          : account.state === 'lost'
            ? 'Key missing or changed · remove to reset'
            : account.state === 'removing'
              ? 'Removal incomplete · retry removal'
              : account.state === 'repair'
                ? 'Review local key storage'
                : 'Key change incomplete';
    const observation = [
      state,
      ...(cleanup ? ['Active key · ' + checked] : previous ? ['Previous key · ' + checked] : []),
    ];
    const lines = [
      ...scopeLines,
      ...recovery,
      ...searchAccountTerms,
      ...observation,
      ...(previous
        ? [
            'Projects with existing approvals can still use credits on the previous key.' +
              (qualified
                ? ' Finish or discard the change before testing or selecting a key.'
                : ' Discard the change here or finish it on an eligible host.'),
          ]
        : []),
      ...(test.summary ? [test.summary] : []),
      count,
    ];
    const recipients = source ? reviewedRecipients(() => access?.recipients()) : undefined;
    const selected = !!(
      source &&
      choice &&
      recipients &&
      selectedSearchCurrent(context, choice.version, source, recipients)
    );
    const chat = selected ? access?.chat?.('web_search') : undefined;
    const readiness = chat
      ? searchReadiness({
          ...chat,
          choice: { route: 'exa-api' },
          authored: !!access?.keyedOnly,
          publicWeb: !!access?.profiles.publicWeb,
          granted: true,
          qualified: true,
          recipientsCurrent: true,
          automaticDelivery: !profile.noninteractive(),
          interactive: true,
          allowance: 'available',
        }).state
      : undefined;
    const tag = selected
      ? 'Selected'
      : choice?.value?.route === 'exa-api'
        ? 'Needs review'
        : !eligible()
          ? 'Unavailable'
          : saved
            ? 'Saved · inactive'
            : 'Uses credits';
    const status =
      previous && qualified
        ? 'Previous key active · Finish or discard change'
        : !eligible()
          ? test.pending
            ? 'Test may have used credits · Check status'
            : 'Unavailable · Local key management only'
          : !source
            ? state
            : !recipients
              ? 'Check /models · Review recipients'
              : !selected
                ? state
                : readiness === 'plan'
                  ? 'Plan · Switch to Ask to search'
                  : readiness === 'auto-blocked'
                    ? 'Off in Auto · Check /mode and keychain access'
                    : readiness === 'ready'
                      ? chat?.mode === 'auto'
                        ? 'Ready in Auto · Uses credits'
                        : 'Search ready · Uses credits'
                      : readiness
                        ? 'Selected · Check tools and model'
                        : 'Selected · Check at chat start';
    if (source && !staged) {
      actions.unshift({
        id: 'test',
        label: 'Test key · may use credits',
        lines: [
          ...recovery,
          ...searchAccountTerms,
          'Send once · “' + ACCOUNT_TEST_PHRASE + '” · one result. No model receives it.',
          'This test may use search credits. No project access granted.',
          ...observation,
          ...(test.summary ? [test.summary] : []),
        ],
        run: (_origin, signal) =>
          prepareSearchTest(home, profile, source, test.version, assertOpen, work)(signal),
      });
      if (choice && recipients && !selected) {
        const edit = prepareSearchChoice(context, choice.version, { source, recipients });
        const noninteractive = profile.noninteractive();
        actions.unshift({
          id: 'use',
          label: 'Use in this project',
          lines: [
            ...scopeLines,
            ...recovery,
            ...searchAccountTerms,
            ...observation,
            'Results go to ' +
              recipients.labels.map(exactMcpReviewValue).join(', ') +
              '. Processing can cost money. Chat history and terminal scrollback may retain facts and links.',
            'Allow the built-in chat agent and agents explicitly granted web_search. Applies across chats from the next eligible turn.',
            'Ask, Accept Edits and built-in Plan ask each time.',
            'Auto can spend search credits without asking, including on queued turns.',
            'Auto also requires global risk acceptance.' +
              (noninteractive ? '' : ' Auto is blocked without noninteractive keychain access.'),
            'No automatic fallback.',
            ...(edit.previous === 'exa-mcp'
              ? [
                  'Replaces project Search. The saved MCP connection and any separate Auto decision remain stored but inactive for Search.',
                ]
              : []),
          ],
          run(_origin, signal) {
            edit.publish(() => {
              signal.throwIfAborted();
              assertOpen();
              if (profile.noninteractive() !== noninteractive) return permissionConflict();
            });
            return Promise.resolve('Exa API selected for this project.');
          },
        });
      }
    }
    return {
      status: test.pending ? 'May have been charged · Inspect account test' : status,
      tag,
      lines,
      actions,
      ...(readiness ? { readiness } : {}),
    };
  } catch {
    return {
      status: 'Cannot read search account',
      tag: 'Needs review',
      lines: ['Check local permissions and reopen Search.'],
      actions: actions.filter(
        (action) => action.id === 'remove' || action.id === 'discard' || action.id === 'cleanup',
      ),
    };
  }
}

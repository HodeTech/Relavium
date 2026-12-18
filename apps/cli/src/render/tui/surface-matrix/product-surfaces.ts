/**
 * Every surface of the interactive CLI, in one hand-kept table: the completeness test fails when a row is neither mounted by the matrix nor
 * listed with its reason in {@link NOT_COVERED_YET}, when a mounted surface is not a row, and when a row is both. A new surface is
 * added here in the commit that adds it, so the matrix is never silently behind the product.
 *
 * Scope: the Ink screens of the interactive product, in the three interactive hosts and the standalone run projection: the Home (`home.*`), the chat the Home hosts
 * (`chat.*`) and the stand-alone chat, `relavium chat` (`standalone-chat.*`). The plain, `--json` and one-shot drivers draw no screen
 * and the `clack` prompts of the authoring commands are not Ink; neither is a surface of this table.
 */
export interface ProductSurface {
  /** `<host>.<name>`. */
  readonly id: string;
  readonly title: string;
}

const row = (id: string, title: string): ProductSurface => ({ id, title });

/** The surfaces a chat has, once for each of its two hosts: the same `ChatView`, cards and sheets under two input owners. */
const CHAT_ROWS: readonly (readonly [string, string])[] = [
  ['skills', 'the skills picker when the folder is unavailable'],
  ['undo', 'the undo review when disabled for this chat'],
  ['create', 'the initial create chooser'],
  ['author', 'the initial authoring chooser'],
  ['library', 'the library source chooser'],
  ['queue', 'a message waiting behind an active turn'],
  ['attachment', 'the draft with a file picked through @'],
  ['dock', 'the work dock with an active saved workflow'],
  ['activity', 'the /activity sheet with a saved workflow'],
  ['idle', 'the idle chat prompt'],
  ['running-turn', 'a running turn: the streamed answer and the live line'],
  ['palette', 'the / palette, laid out upwards from the prompt'],
  ['settings-models', 'the /models popup: the catalog, the bound model marked'],
  [
    'settings-models-apply',
    'the /models popup’s second step: the effort, where it applies and where the conversation goes',
  ],
  ['permissions-list', 'the /permissions popup: the session’s approvals'],
  ['permissions-armed', 'the /permissions popup: a withdrawal’s line, answered by Enter'],
  ['permissions-empty', 'the /permissions popup: nothing approved in this session'],
  [
    'mode-confirm',
    'the /mode popup’s `[s]` over the chat: the confirmation of the startup default, the Ctrl+Y chord step',
  ],
  ['mode-done', 'the /mode popup’s `[s]` over the chat: its Done step (the startup default saved)'],
  ['rename', 'The chat name editor before review'],
  ['mode-prompt', 'the /mode flow’s native card (the startup default)'],
  ['approval-file-edit', 'the approval card of a file edit'],
  ['web-review', 'review of a Web request at use'],
  ['approval-command', 'the approval card of a command'],
  ['question-card', 'the agent’s question card (ask_user)'],
  ['continue-checkpoint', 'the continue checkpoint card'],
  ['instruction-consent', 'repository instruction consent'],
  ['report-context', 'the /context report with a loaded instruction'],
  ['full-view', 'the approval card’s full view'],
  ['details-list', 'the /details list of tool calls'],
  ['details-view', 'one tool call in the details view'],
  ['mention', 'the @-mention file completion'],
  ['reverse-search', 'the Ctrl+R reverse search'],
  ['reasoning-panel', 'the expanded reasoning panel'],
  ['popup', 'a popup: the test layer’s minimal report popup in the one overlay slot (ADR-0148)'],
  [
    'popup-rich',
    'a popup over a chat with markdown, a tool row and a draft: the backdrop-dim body (ADR-0148 §4)',
  ],
  ['doctor-checks', 'the /doctor popup: the quick tier’s checks'],
  ['doctor-line', 'the /doctor popup: the deep tier’s confirmation line'],
  ['doctor-done', 'the /doctor popup: the deep result with the session’s MCP rows'],
  ['report-agent', 'the /agent popup: the bound agent’s fields'],
  ['report-cost', 'the /cost popup: the report with nothing held'],
  ['report-cost-held', 'the /cost popup: a held estimate and the release control'],
  ['report-cost-release', 'the /cost popup: the release’s confirmation line'],
  ['report-cost-done', 'the /cost popup: the release’s result'],
  ['report-cost-loading', 'the /cost popup: the session cost being read'],
  ['report-cost-error', 'the /cost popup: the session cost could not be read'],
  ['report-workflows', 'the /workflows popup: the project’s catalog'],
  ['report-workflows-empty', 'the /workflows popup: an empty project'],
  ['report-workflows-loading', 'the /workflows popup: the catalog being read'],
  ['report-workflows-error', 'the /workflows popup: the catalog could not be listed'],
  ['report-help', 'the /help popup: the commands and keys of a chat'],
  ['export-confirm', 'the /export confirmation popup: the file it writes, and the review sentence'],
  ['settings-effort', 'the /effort popup: the tiers of the bound model, the one in force marked'],
  ['settings-operator', 'the /settings popup in chat: turn limits and the selected config'],
  [
    'settings-form',
    'a form popup: the test layer’s tabs, radio group and warning (the body of the /models second step)',
  ],
  [
    'settings-effect',
    'a list popup whose highlighted row states its effect: the test layer’s (the body of the /mode first step)',
  ],
  [
    'settings-mode',
    'the /mode popup: one list, the modes, the one in force marked (also the startup default), its effect stated',
  ],
  [
    'settings-mode-use',
    'the /mode popup: another mode highlighted, its effect stated before Enter, `Enter use in chat` and `[s]`',
  ],
];

export const PRODUCT_SURFACES: readonly ProductSurface[] = [
  // The Home: the landing in each of its states.
  row('home.empty-keyless', 'the empty Home with no provider key (first run)'),
  row('home.empty-keyed', 'the empty Home with a provider key'),
  row(
    'home.empty-title',
    'page 1 of the Home with `show_banner = false` (shown empty; it applies to every state): the one-line title instead of the block',
  ),
  row(
    'home.populated-parked-run',
    'the populated Home’s landing: its indicator counts a parked run, a failed run and conversations',
  ),
  row('home.strip-focus', 'the work page with a row focused (the ↓ flow)'),
  row(
    'home.strip-focus-parked',
    'the work page with the parked run focused (the ↓ flow on an Attention row)',
  ),
  row('home.work-prompt', 'the work page with its docked prompt focused'),
  row('home.work-palette', 'the / palette on the work page, above the docked prompt'),
  row('home.loading', 'the Home while a chat is being built'),
  row('home.palette', 'the / palette on the landing'),
  row('home.mention', 'the @ file picker on the landing, under the prompt row'),
  row('home.work-mention', 'the @ file picker on the work page, above the docked prompt'),
  // The Home's management popups (MVP-11 unit 8, OD-24): `/help`, `/agents`, `/workflows` and `/permissions` are popups over the Home.
  row('home.help', 'the /help popup: the Home’s keys and commands on one page'),
  row('home.agents-list', 'the /agents popup: the project’s agents, `ready` or `invalid`'),
  row('home.agents-detail', 'the /agents popup: one agent’s detail and `[c] chat`'),
  row('home.workflows-list', 'the /workflows popup: the catalogue, each row’s last run and pin'),
  row(
    'home.workflows-detail',
    'the /workflows popup: one workflow’s inputs, nodes and last runs, as the page opens',
  ),
  row('home.workflows-detail-run', 'the /workflows popup: the detail with a last run walked onto'),
  row(
    'home.workflows-detail-long',
    'the /workflows popup: a detail longer than its page (14 nodes, 7 inputs), `PgUp/PgDn`',
  ),
  row(
    'home.workflows-detail-long-mid',
    'the /workflows popup: the long detail walked down, the highlight on a line of text',
  ),
  row('home.workflows-detail-empty', 'the /workflows popup: the detail of a workflow with no run'),
  row(
    'home.workflows-overflow',
    'the /workflows popup: thirty-two workflows, windowed, `▲ N more` and `▼ N more`',
  ),
  row('home.workflows-empty', 'the /workflows popup: a project with no workflow'),
  row('home.workflows-unreadable', 'the /workflows popup: a catalogue that could not be listed'),
  row('home.agents-empty', 'the /agents popup: a project with no agent'),
  row('home.agents-unreadable', 'the /agents popup: a catalogue that could not be listed'),
  row(
    'home.permissions-popup',
    'the /permissions popup on the Home: a read-only report with the allowlist',
  ),
  row('home.notice', 'a command’s one-line answer as the Home’s notice'),
  row('home.settings-operator', 'the /settings popup on the Home: the resolved startup limits'),
  // The `/doctor` popup (ADR-0148 §8), in each of its states.
  row('home.doctor-checks', 'the /doctor popup: the quick tier’s checks'),
  row('home.doctor-detail', 'the /doctor popup: a row’s detail step'),
  row('home.doctor-line', 'the /doctor popup: the deep tier’s confirmation line'),
  row('home.doctor-running', 'the /doctor popup: the deep tier running'),
  row('home.doctor-done', 'the /doctor popup: the deep result, with its age'),
  row('home.doctor-empty', 'the /doctor popup: a confirmation line with nothing to send'),
  row('home.doctor-error', 'the /doctor popup: checks that could not run'),
  // The screens of the slot: the Runs screen (Active | History) and the run view.
  row('home.tab-active', 'the Runs screen: the Active tab'),
  row('home.tab-history', 'the Runs screen: the History tab, every directory (`[a] here`)'),
  row(
    'home.tab-history-here',
    'the Runs screen: the History tab at its first scope, this directory (`[a] all`), with no run here',
  ),
  row('home.run-detail', 'the History tab’s run detail'),
  row('home.node-detail', 'the node page of a run’s detail'),
  row('home.run-view', 'the run view of a hosted run'),
  // The cards of a run.
  row('home.gate-card', 'the gate card of a parked run'),
  row('home.gate-card-list', 'the gate card of a run parked at two gates (the list of gates)'),
  row('home.budget-card', 'the budget card of a parked run'),
  row('home.mcp-consent-card', 'the MCP consent card'),
  row('home.exit-guard', 'the exit-guard card'),
  // The native prompt cards of the provider setup, and the flows of the Home's commands.
  row('home.provider-first-run', 'the first-run setup popup’s first step (skip for now)'),
  row('home.native-provider-list', 'the provider setup’s list of providers'),
  row('home.native-key-step', 'the provider setup’s key step'),
  row('home.native-env-consent', 'the provider setup’s consent to an environment key'),
  row('home.native-keychain-card', 'the provider setup’s card for an unavailable keychain'),
  row('home.native-failed-check-card', 'the provider setup’s card for a key the provider refused'),
  row('home.provider-done', 'the provider setup popup’s Done step'),
  row(
    'home.provider-done-failed',
    'the provider setup popup’s failed Done step (the key checked out and was not saved)',
  ),
  row(
    'home.settings-models',
    'the /models popup on the bare Home: the catalog, the default marked',
  ),
  row(
    'home.settings-models-apply',
    'the /models popup’s second step on the bare Home: the effort of the default of new chats',
  ),
  row(
    'home.mode-flow',
    'the /mode popup on the bare Home: the list of the startup default, the saved one marked',
  ),
  row('home.mode-confirm', 'the /mode popup on the bare Home: the Ctrl+Y confirmation'),
  row('home.mode-done', 'the /mode popup on the bare Home: its Done step'),
  row('home.pricing-card', 'the /pricing form and its card'),
  row('home.import-card', 'the /import path field and its card'),
  row('home.export-card', 'the `/workflows` popup’s export card'),
  row('home.init-card', 'the /init card'),
  row('home.init-done', 'the /init popup’s Done step (what was created)'),
  row('home.init-done-failed', 'the /init popup’s failed Done step (the write was refused)'),
  row('home.init-refused', 'the /init popup’s refusal step (a folder that cannot be a project)'),
  row('home.import-path', 'the /import popup’s first step: the path field'),
  row('home.import-done', 'the /import popup’s Done step (what was imported)'),
  row('home.import-done-failed', 'the /import popup’s failed Done step (the write was refused)'),
  row('home.pricing-rates', 'the /pricing popup’s rates: the first price field'),
  row('home.pricing-done', 'the /pricing popup’s Done step (what was recorded)'),
  row('home.pricing-done-failed', 'the /pricing popup’s failed Done step (the write was refused)'),
  row('home.export-done', 'the `/workflows` popup’s export, its Done step'),
  row('home.export-done-failed', 'the `/workflows` popup’s export popup’s failed Done step'),
  row('home.resume-picker', 'the /resume popup: its session picker'),
  row(
    'home.resume-restore',
    'the /resume popup: the retry question of a history that could not be read',
  ),
  row('home.run-launch', 'the /run popup: its confirmation, the chord step'),
  row(
    'home.run-launch-stacked',
    'the /run popup started from /workflows: its confirmation, saying where it came from',
  ),
  row('home.run-launch-secret', 'the /run popup: a masked input after a resize cleared it'),
  row('home.first-run-setup', 'the first-run setup that opens itself'),
  // The popup (ADR-0148): the frame every user-started report, setting and flow will wear, opened by the test layer until a command is one.
  row(
    'home.popup',
    'a popup: the test layer’s minimal report popup in the one overlay slot (ADR-0148)',
  ),
  row(
    'home.popup-populated',
    'a popup over the populated landing: its strip and its attention row (the backdrop-dim body, ADR-0148 §4)',
  ),
  row(
    'home.popup-selected-row',
    'a popup over the populated landing with a strip row selected (an inverse row; the backdrop-dim body, ADR-0148 §4)',
  ),
  // The card of a run whose log cannot be read: a read-only popup, opened by Enter on its row of the work page (MVP-11 unit 7).
  row(
    'home.unreadable-run-card',
    'the card of an unreadable run: why its log cannot be read, read-only (over the work page)',
  ),
  // A prompt of the native prompt channel drawn in the popup frame (MVP-11 unit 6, 6.1): the frame every flow of the Home wears.
  row('home.native-popup-select', 'a native choice drawn in the popup frame (a hint that wraps)'),
  row('home.native-popup-text', 'a native text field drawn in the popup frame'),
  row(
    'home.native-popup-password',
    'a native masked field drawn in the popup frame, after a resize cleared it',
  ),
  row('home.native-popup-busy', 'a native wait drawn in the popup frame'),
  row('home.native-popup-chord', 'a native chord step drawn in the popup frame (facts that wrap)'),
  row('home.native-popup-picker', 'the native session picker drawn in the popup frame'),
  row('home.native-popup-done', 'a flow’s persistent Done step drawn in the popup frame'),
  // The chat, in both of its hosts.
  ...(['chat', 'standalone-chat'] as const).flatMap((host) =>
    CHAT_ROWS.map(([name, title]) =>
      row(`${host}.${name}`, `${title} (${host === 'chat' ? 'in the Home' : 'stand-alone chat'})`),
    ),
  ),
  row('run-app.live', 'the run renderer of `relavium run`'),
];

/**
 * The rows the matrix cannot mount yet, each with the seam that is missing. The list only shrinks: a row that is mounted is removed from
 * it in the same commit (the completeness test fails otherwise), and a later step that adds a seam deletes its entry.
 */
interface CoverageGap {
  readonly owner: string;
  readonly reason: string;
}
const missing = (owner: string, reason: string): CoverageGap => ({ owner, reason });
export const NOT_COVERED_YET: Readonly<Record<string, CoverageGap>> = {
  'home.first-run-setup': missing(
    'CLI Home · 5',
    'The renderer-ready callback belongs to driveHome. The mounted setup step alone cannot prove self-opening.',
  ),
};

// A popup placement is an entry point. A mounted state under it is a witness,
// not a claim that the matrix exercises the whole flow or its dispatcher.
export const homeEntry = {
  resume: 'resume-picker',
  run: 'run-launch',
  workflows: 'workflows-list',
  agents: 'agents-list',
  providers: 'native-provider-list',
  models: 'settings-models',
  mode: 'mode-flow',
  permissions: 'permissions-popup',
  pricing: 'pricing-card',
  settings: 'settings-operator',
  init: 'init-card',
  import: 'import-card',
  doctor: 'doctor-checks',
  help: 'help',
};
export const chatEntry = {
  rename: 'rename',
  models: 'settings-models',
  mode: 'settings-mode',
  effort: 'settings-effort',
  permissions: 'permissions-list',
  settings: 'settings-operator',
  context: 'report-context',
  activity: 'activity',
  skills: 'skills',
  undo: 'undo',
  create: 'create',
  author: 'author',
  library: 'library',
  cost: 'report-cost',
  details: 'details-list',
  agent: 'report-agent',
  workflows: 'report-workflows',
  doctor: 'doctor-checks',
  help: 'report-help',
  export: 'export-confirm',
};

// These are per-command fixture obligations. Keeping the host explicit prevents a
// Home witness from hiding an absent chat route.
const homeGaps = {
  create: missing(
    'CLI authoring · 1e',
    'The creation flow needs a project write port and the native prompt channel.',
  ),
  author: missing(
    'CLI authoring · 1e',
    'The authoring session needs a scripted proposal to reach its review step.',
  ),
  library: missing(
    'CLI authoring · 1e',
    'The library browser needs an isolated catalog and import destinations.',
  ),
  skills: missing(
    'CLI settings · 10',
    'The skills browser needs a local discovery fixture with installed skills.',
  ),
  notes: missing(
    'CLI settings · 10',
    'The notes inbox needs an isolated project and operator notes store.',
  ),
  mcp: missing(
    'CLI MCP management · 8',
    'The management browser needs a scripted server catalog. The consent card covers a separate state.',
  ),
};
const chatGaps = { mcp: homeGaps.mcp, notes: homeGaps.notes };
export const popupGaps = {
  home: homeGaps,
  'home-chat': {
    ...chatGaps,
    resume: missing(
      'CLI Home · 5',
      'Resuming from a live chat needs a session switch port beyond the Home picker.',
    ),
  },
  'standalone-chat': chatGaps,
} satisfies Record<string, Record<string, CoverageGap>>;

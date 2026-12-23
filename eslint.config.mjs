// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

/**
 * The no-vendor-type-across-the-`@relavium/llm`-seam fence (0.F). Provider SDKs may be
 * imported ONLY inside `packages/llm/src/adapters/*`; everywhere else — the engine
 * (`@relavium/core`) and every surface — depends on Relavium/Zod seam types only
 * (ADR-0011, code-style-typescript.md §module-boundaries).
 *
 * The fence is TWO complementary rules applied to BOTH TS and JS source (TypeScript-first,
 * but a stray `.js`/`.mjs` must not be an escape hatch), because a vendor SDK — or a
 * vendor *type*, the core failure mode — can cross the seam through several syntaxes:
 * - `no-restricted-imports` covers the STATIC forms: `import …`, `export … from …`,
 *   `export * from …`, the subpath `openai/resources` (via `patterns`), and
 *   `import type { … } from …` (the @typescript-eslint variant, used for TS, polices
 *   type-only imports too).
 * - `no-restricted-syntax` covers the forms `no-restricted-imports` cannot see: dynamic
 *   `import('openai')`, ANY non-literal dynamic `import(expr)` (a static check cannot see
 *   through a computed specifier, so it is banned outright outside adapters), the
 *   import-type query `import('openai').X` (a pure type leak), and `require('openai')`.
 * All are lifted together only inside the adapter zone, and every form is exercised by the
 * fixture under `tools/lint-fixtures/` (asserted live by `assert-fence.mjs`).
 */
const SEAM_VENDOR_SDKS = ['@anthropic-ai/sdk', 'openai', '@google/genai'];
const SEAM_MESSAGE =
  'Provider SDKs must not cross the @relavium/llm seam — import them only inside ' +
  'packages/llm/src/adapters/* (ADR-0011). The engine and surfaces use Relavium/Zod ' +
  'seam types only, never a vendor SDK type.';
const SEAM_DYNAMIC_MESSAGE =
  'Dynamic import() with a non-literal specifier is not allowed outside ' +
  'packages/llm/src/adapters/* — a computed specifier can smuggle a provider SDK past the ' +
  '@relavium/llm seam (ADR-0011). Use a static import of a Relavium/seam module; if a ' +
  'computed import is genuinely needed, justify it with an explicit eslint-disable.';

// Shared options for both the @typescript-eslint (TS) and core (JS) no-restricted-imports.
const seamImportOptions = {
  paths: SEAM_VENDOR_SDKS.map((name) => ({ name, message: SEAM_MESSAGE })),
  patterns: [{ group: SEAM_VENDOR_SDKS.map((name) => `${name}/*`), message: SEAM_MESSAGE }],
};
/** @type {['error', typeof seamImportOptions]} */
const seamImportEntry = ['error', seamImportOptions];

// A regex matching each vendor specifier and any subpath (slashes escaped for the esquery
// attribute literal). `String.raw` keeps the backslashes literal so it reads like the
// regex it is. Drives the AST selectors that catch the non-static import forms.
const SEAM_SPECIFIER_RE = String.raw`^(@anthropic-ai\/sdk|openai|@google\/genai)(\/.*)?$`;
const seamSyntaxRules = /** @type {const} */ ([
  'error',
  // dynamic import of a vendor specifier: `import('openai')`
  { selector: `ImportExpression[source.value=/${SEAM_SPECIFIER_RE}/]`, message: SEAM_MESSAGE },
  // ANY non-literal dynamic import — a computed specifier evades the static check above.
  { selector: "ImportExpression:not([source.type='Literal'])", message: SEAM_DYNAMIC_MESSAGE },
  // import-type query (a pure type leak): `import('openai').OpenAI`
  { selector: `TSImportType Literal[value=/${SEAM_SPECIFIER_RE}/]`, message: SEAM_MESSAGE },
  // CommonJS interop: `require('openai')`
  {
    selector: `CallExpression[callee.name='require'] > Literal[value=/${SEAM_SPECIFIER_RE}/]`,
    message: SEAM_MESSAGE,
  },
]);

/**
 * The authored-system-prompt fence (`CR-13`, [ADR-0081](docs/decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) §1).
 *
 * `AuthoredSystemPrompt` is a branded string, and a brand is nominal to the type-checker but not to a
 * deliberate `as`: `dynamicString as AuthoredSystemPrompt` compiles cleanly, and this repo has no assertion
 * ban to stop it. Without this rule the ADR's "the compiler, not a convention, enforces the boundary" would
 * itself rest on a convention — the exact class of claim CR-13 exists to remove.
 *
 * The one legitimate mint lives in `authored-system-prompt.ts` (unexported, one line, beside its reasoning),
 * which is why that file is the fence's only exception. Everything else must go through the constructor.
 */
const AUTHORED_PROMPT_MESSAGE =
  'Never assert a value into `AuthoredSystemPrompt` — build it with `authoredSystemPrompt()`. The `system` ' +
  'role carries authored instruction only; a dynamic string reaching it is the ADR-0081 defect (a model-written ' +
  'summary of untrusted input concatenated into `system`).';
const authoredPromptSyntaxRule = /** @type {const} */ ({
  selector:
    "TSAsExpression > TSTypeReference > Identifier[name='AuthoredSystemPrompt'], " +
    "TSTypeAssertion > TSTypeReference > Identifier[name='AuthoredSystemPrompt']",
  message: AUTHORED_PROMPT_MESSAGE,
});
/**
 * …and the one-hop evasion, closed at its root.
 *
 * `type Alias = AuthoredSystemPrompt; x as Alias` defeats a NAME-based selector, because by the time the
 * assertion is written the brand's name is nowhere in it. Flagging the alias DECLARATION closes the chain
 * where it starts: making the alias requires writing the name. (A local re-export — `export type { … }` — is
 * an export specifier, not a type alias, so it is unaffected.)
 *
 * Two evasions remain and are named rather than papered over: a generic `as T` cast helper launders any
 * brand, and so does an interface field typed as the brand plus an object assertion. Neither is reachable by
 * accident — each takes writing a construct whose only purpose is to defeat the type — which is exactly the
 * bound ADR-0081 claims: **a forgery is visible, not impossible.**
 */
const authoredPromptAliasRule = /** @type {const} */ ({
  selector: "TSTypeAliasDeclaration TSTypeReference > Identifier[name='AuthoredSystemPrompt']",
  message: AUTHORED_PROMPT_MESSAGE,
});
/**
 * …and the evasion that needs no assertion at all: a user-defined type predicate.
 *
 * `function isAuthored(v: string): v is AuthoredSystemPrompt { return true }` narrows a plain string into the
 * brand with no `as`, no `<T>`, and no alias anywhere in the file. A review verified it type-checks cleanly
 * and produced zero fence hits.
 *
 * It is the WORST of the residuals precisely because it is the most legible: `value is AuthoredSystemPrompt`
 * is the same shape as the legitimate `isBilledModality` guard already in `agent-runner.ts`, so a reviewer
 * scanning for `as AuthoredSystemPrompt` has no differential signal. The other two residuals at least keep
 * the brand's name next to an assertion. The predicate's return annotation is where the name must appear, so
 * that is where it is caught.
 */
const authoredPromptPredicateRule = /** @type {const} */ ({
  selector: "TSTypePredicate TSTypeReference > Identifier[name='AuthoredSystemPrompt']",
  message: AUTHORED_PROMPT_MESSAGE,
});

/**
 * The machine-output fence (`CR-03`) — every `--json` record leaves through `stringifyJsonLine`.
 *
 * `JSON.stringify` escapes `ESC` and stops there: `U+007F` (DEL), the whole C1 block including `U+009B`
 * (the 8-bit CSI, a working escape sequence introducer on real terminals), and the Trojan-Source bidi family
 * all survive into the emitted line. A `--json` stream carries model output, tool results and imported-artifact
 * fields straight to a terminal, so a bare stringify is a terminal-injection surface.
 *
 * **A lint rule rather than a test, because the propagation gap kept reopening.** `#W15-10` fixed two call
 * sites; `CR-03` found three more; a source-scanning regex written for `CR-03` then missed a sixth purely
 * because prettier had wrapped the argument onto its own line. A guard that only checks the places someone
 * remembered catches nothing new by construction. This selector fires on the SHAPE — a `JSON.stringify` call
 * anywhere inside a `writeOut`/`writeErr` argument — so a new surface is caught the first time it is written.
 *
 * `stringifyJsonLine` ESCAPES rather than strips, deliberately: `--json` is a machine contract and must
 * reproduce its data, so `JSON.parse` round-trips to the identical string. That is the opposite choice from
 * the human-display floor (`stripTerminalControls`), and `process/render-error.ts` is the one deliberate
 * exception — it pre-sanitizes its fields with the STRIPPING sanitizer and is therefore lossy on purpose.
 *
 * **Three residual blind spots, named so the guarantee is not over-trusted.** The selector is syntactic, so it
 * sees a `JSON.stringify` anywhere inside a `writeOut`/`writeErr` argument — through a template literal, a
 * ternary, an object literal, a callback — but NOT: (1) a destructured writer, `const { writeOut } = io`,
 * whose callee is an `Identifier` rather than a `MemberExpression`; (2) indirection through a helper that
 * stringifies and returns, which no syntactic rule can follow; (3) a writer under a different name. None of
 * the three exists in the tree today, and each is caught by review the same way the pre-rule call sites were —
 * but "caught the first time it is written" is true of the inline shape only.
 */
const JSON_LINE_MESSAGE =
  'A --json record must be serialized with stringifyJsonLine (apps/cli/src/render/sanitize.ts), not a bare ' +
  'JSON.stringify: JSON.stringify leaves DEL, the C1 block (incl. the 8-bit CSI) and the Trojan-Source bidi ' +
  'family RAW in content the model, a tool, or an imported artifact controls (CR-03). The escape is lossless, ' +
  'so no machine contract changes.';
const jsonLineSyntaxRule = {
  selector:
    "CallExpression[callee.property.name=/^write(Out|Err)$/] CallExpression[callee.object.name='JSON'][callee.property.name='stringify']",
  message: JSON_LINE_MESSAGE,
};

/**
 * The pure-engine purity fence (CLAUDE.md rule 5). `packages/core` SHIPPING source must import no
 * platform-specific module and reach no Node global, so the engine runs identically in Node, the Tauri
 * WebView, the VS Code host, and Bun. The PRIMARY guard is `packages/core/tsconfig.purity.json`
 * (`types: []`, tests excluded); this is the lint-time defense-in-depth (it also catches a Node *global*
 * reference, which a type gate alone would miss once `@types/node` is in the test program). Test files
 * are exempt — they import `vitest`/`@types/node` and a benchmark may read `process.memoryUsage()`; they
 * never ship. Composed onto the seam fence so core source keeps BOTH guarantees.
 */
const ENGINE_PURITY_MESSAGE =
  'packages/core is the pure engine (CLAUDE.md rule 5): no platform-specific import. It must run ' +
  'identically in Node, the Tauri WebView, the VS Code host, and Bun — never import `node:*` or a ' +
  'Node builtin, nor reach a Node global (process/Buffer/__dirname/…).';
// Bare Node builtins (the `node:*`-prefixed form is caught by the `node:*` pattern below).
const NODE_BUILTINS = [
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'dns',
  'domain',
  'events',
  'fs',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'string_decoder',
  'timers',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
];
// packages/core consumes the @relavium/llm SEAM, but only the curated barrel — never a subpath
// like `@relavium/llm/adapters/*` (a vendor SDK + @types/node graph that would break engine purity,
// ADR-0038). The package only exports `.`, so a deep import is already unresolvable and the
// purity tsconfig would break on the adapter types; this named block makes the failure a clear
// lint error at the import site rather than an obscure type/resolution error.
const LLM_SUBPATH_MESSAGE =
  'packages/core imports only the @relavium/llm seam barrel (`@relavium/llm`) — never a subpath ' +
  'like `@relavium/llm/adapters/*`, which pulls a provider SDK + @types/node and breaks engine ' +
  'purity (CLAUDE.md rule 5, ADR-0038). The concrete adapter is host-injected via ' +
  'AgentRunnerDeps.resolveProvider.';
// The seam fence (vendor SDKs) + the node fence, in one entry — core source keeps both.
/** @type {['error', typeof seamImportOptions]} */
const enginePurityImportEntry = [
  'error',
  {
    paths: seamImportOptions.paths,
    patterns: [
      ...seamImportOptions.patterns,
      { group: ['node:*'], message: ENGINE_PURITY_MESSAGE },
      { group: NODE_BUILTINS, message: ENGINE_PURITY_MESSAGE },
      { group: ['@relavium/llm/*'], message: LLM_SUBPATH_MESSAGE },
    ],
  },
];
// The CLI's DATA MODULES (ADR-0145 §10): the registry, the glyph table, the legend builder, the notation helpers and the other word
// tables are pure data and pure functions. They import nothing from `ink`, `react` or `node:` — so a later move into a shared package is
// mechanical and a test needs no renderer to read them. Seam fence included (this entry replaces the general one for these files).
const DATA_MODULE_MESSAGE =
  'A CLI data module (the registry, the glyph table, the legend builder, the notation helpers) imports nothing from ink, react or node: ' +
  '(ADR-0145 §10): keep it pure data and pure functions, and let the view that draws it do the importing.';
const DATA_MODULE_GLOBAL_MESSAGE =
  'A CLI data module reads no process state and no Buffer (ADR-0145 §10): it is pure data and pure functions. A surface that needs a platform, ' +
  'a clock or a path passes it in (`render/display-roots.ts` is where the process is read, and it is not a data module).';
// The forms `no-restricted-imports` cannot see, closed for the data modules the way the seam's are (above): a dynamic `import('ink')`, the
// import-type query `import('react').ReactNode` and `require('node:fs')`. A specifier is read by name and by prefix (`node:`, `ink-`), and a
// bare Node built-in by the same list the static pattern uses; a computed specifier is banned outright by the seam selectors every data module
// already carries.
const DATA_MODULE_SPECIFIER_RE = String.raw`^(ink|react|react-dom|chalk)(\/.*)?$|^ink-|^node:|^(${NODE_BUILTINS.join('|')})(\/.*)?$`;
const dataModuleSyntaxRules = /** @type {const} */ ([
  {
    selector: `ImportExpression[source.value=/${DATA_MODULE_SPECIFIER_RE}/]`,
    message: DATA_MODULE_MESSAGE,
  },
  {
    selector: `TSImportType Literal[value=/${DATA_MODULE_SPECIFIER_RE}/]`,
    message: DATA_MODULE_MESSAGE,
  },
  {
    selector: `CallExpression[callee.name='require'] > Literal[value=/${DATA_MODULE_SPECIFIER_RE}/]`,
    message: DATA_MODULE_MESSAGE,
  },
  // the global object is a way to `process` and `Buffer` that `no-restricted-globals` does not see
  {
    selector:
      'MemberExpression[object.name=/^(globalThis|global)$/][property.name=/^(process|Buffer)$/]',
    message: DATA_MODULE_GLOBAL_MESSAGE,
  },
]);
/** @type {['error', typeof seamImportOptions]} */
const dataModuleImportEntry = [
  'error',
  {
    paths: [
      ...seamImportOptions.paths,
      ...['ink', 'react', 'react-dom', 'chalk'].map((name) => ({
        name,
        message: DATA_MODULE_MESSAGE,
      })),
    ],
    patterns: [
      ...seamImportOptions.patterns,
      { group: ['node:*'], message: DATA_MODULE_MESSAGE },
      // Anchored (`/fs`): an unanchored `process` is a gitignore-style pattern that also matches the repo's own `../process/…` directory.
      { group: NODE_BUILTINS.map((name) => `/${name}`), message: DATA_MODULE_MESSAGE },
      { group: ['ink/*', 'ink-*', 'react/*', 'react-dom/*'], message: DATA_MODULE_MESSAGE },
    ],
  },
];
// The named list. A module joins it when it is written as data; the fixture proves the fence fires.
// `tools/lint-fixtures/assert-fence.mjs` holds its own copy of this list (EXPECTED_DATA_MODULES): it fails when a module of it is gone, renamed
// or no longer carries the rule, and when the two lists are not the same list, so dropping an entry here, dropping one there, or adding one on
// one side alone is a failure and not a silent exemption.
const CLI_DATA_MODULES = [
  'apps/cli/src/commands/repl-commands.ts',
  'apps/cli/src/render/tui/legend.ts',
  'apps/cli/src/render/tui/legend-row.ts',
  'apps/cli/src/render/tui/glyphs.ts',
  'apps/cli/src/render/tui/emphasis.ts',
  'apps/cli/src/render/tui/format.ts',
  'apps/cli/src/render/tui/palette-entries.ts',
  'apps/cli/src/render/tui/chat-keys.ts',
  'apps/cli/src/render/tui/type-ahead-queue.ts',
  'apps/cli/src/render/tui/sheet-frame.ts',
  'apps/cli/src/render/tui/tui-constants.ts',
  'apps/cli/src/render/tui/place-label.ts',
  'apps/cli/src/render/notation.ts',
  'apps/cli/src/render/notice-surface.ts',
  'apps/cli/src/render/surface.ts',
  'apps/cli/src/chat/mode-effects.ts',
  'apps/cli/src/chat/command-row-verbs.ts',
  'apps/cli/src/chat/command-stop-tables.ts',
  'apps/cli/src/onboarding/setup-notes.ts',
  'apps/cli/src/popups/geometry.ts',
  'apps/cli/src/popups/popup-refusal.ts',
  'apps/cli/src/popups/turn-in-flight.ts',
  'apps/cli/src/popups/chord-refusal.ts',
  'apps/cli/src/popups/custody.ts',
  'apps/cli/src/popups/frame-model.ts',
  'apps/cli/src/popups/opening-guard.ts',
  'apps/cli/src/popups/popup-bind.ts',
  'apps/cli/src/popups/popup-reducer.ts',
  'apps/cli/src/popups/popup-route.ts',
  'apps/cli/src/popups/popup-text.ts',
  'apps/cli/src/popups/popup-copy.ts',
  'apps/cli/src/popups/popup-work.ts',
  'apps/cli/src/popups/doctor-port.ts',
  'apps/cli/src/popups/report-port.ts',
  'apps/cli/src/popups/settings-port.ts',
  'apps/cli/src/popups/effort-popup.ts',
  'apps/cli/src/popups/mode-popup.ts',
  'apps/cli/src/popups/models-popup.ts',
  'apps/cli/src/popups/permissions-popup.ts',
  'apps/cli/src/popups/export-popup.ts',
  'apps/cli/src/popups/unreadable-run-card.ts',
  'apps/cli/src/popups/unreadable-run-port.ts',
  'apps/cli/src/popups/home-port.ts',
  'apps/cli/src/home/framed-flow.ts',
  'apps/cli/src/render/tui/flow-text.ts',
  'apps/cli/src/render/tui/home-layout.ts',
  'apps/cli/src/render/tui/status-line.ts',
  'apps/cli/src/render/tui/chat-layout.ts',
  'apps/cli/src/render/tui/chat-grid.ts',
  'apps/cli/src/render/tui/screen-text.ts',
  'apps/cli/src/render/tui/prompt-window.ts',
  'apps/cli/src/render/tui/home-floor.ts',
  'apps/cli/src/render/tui/held-opener.ts',
  'apps/cli/src/render/tui/transcript-guard.ts',
  'apps/cli/src/home/home-status-facts.ts',
  'apps/cli/src/render/tui/home-pages.ts',
  'apps/cli/src/render/tui/home-work-budget.ts',
  'apps/cli/src/render/tui/run-again.ts',
  'apps/cli/src/render/tui/home-attention.ts',
  'apps/cli/src/render/tui/strip-focus.ts',
  'apps/cli/src/render/tui/home-projection.ts',
  'apps/cli/src/render/tui/home-deadline.ts',
  'tools/lint-fixtures/forbidden-in-data-module.ts',
];
const ENGINE_NODE_GLOBALS = [
  'process',
  'Buffer',
  '__dirname',
  '__filename',
  'global',
  'setImmediate',
  'clearImmediate',
];

/**
 * Single root ESLint flat config shared by every package (no per-package config
 * without a justified override). ESLint owns correctness; Prettier owns formatting
 * (see docs/standards/code-style-typescript.md).
 *
 * Type-aware rules (`recommendedTypeChecked`) are scoped to the **TS family**
 * (`.ts`/`.tsx`/`.mts`/`.cts`) and wired to `projectService`, so they have a program
 * for every TS variant — including the `.tsx` that arrives with `packages/ui`. Attaching
 * type-aware rules to a file with no project crashes ESLint, so JS files get
 * `disableTypeChecked`. The seam fence above is applied to both families.
 */
export default tseslint.config(
  {
    // Not source: build output, caches, and deps.
    ignores: [
      '**/dist/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/node_modules/**',
      // Tooling/config files live at the repo, package, or app ROOT (never under a package
      // `src/`) and are not in any tsconfig, so type-aware linting would crash on them.
      // Ignore them by their ROOT locations only — a broad `**/*.config.*` would also
      // swallow a source file named `*.config.ts` and silently exempt it from the seam
      // fence. New nested config locations are added here explicitly, by design.
      '*.config.*',
      'packages/*/*.config.*',
      'apps/*/*.config.*',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      // No ambient platform globals here on purpose. Type-aware linting disables
      // `no-undef` for TS, so globals don't gate undefined names — each package's
      // tsconfig `types`/`lib` is the real platform boundary (e.g. `@relavium/shared`
      // sets `types: []`, so `process` is a TS error). Platform globals are added per
      // surface at its phase: `globals.node` for apps/cli + apps/api + Node tooling;
      // `globals.browser` for packages/ui + apps/desktop frontend + apps/portal; the
      // pure engine (`@relavium/core`) and libraries use neither.
    },
    rules: {
      // CLAUDE.md non-negotiables, pinned as errors across the whole TS family.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      // The seam fence (0.F): static specifiers (incl. `import type`) + the
      // dynamic/import-type/require forms that evade the first.
      '@typescript-eslint/no-restricted-imports': seamImportEntry,
      'no-restricted-syntax': [
        ...seamSyntaxRules,
        authoredPromptSyntaxRule,
        authoredPromptAliasRule,
        authoredPromptPredicateRule,
      ],
    },
  },
  {
    // The one legitimate mint of `AuthoredSystemPrompt` (ADR-0081 §1) — a brand has no runtime
    // representation, so a single unexported expression has to create it. Keeping that expression here is
    // what makes every other assertion in the tree a lint error rather than a judgement call.
    files: ['packages/core/src/engine/authored-system-prompt.ts'],
    rules: {
      'no-restricted-syntax': [...seamSyntaxRules],
    },
  },
  {
    // The machine-output fence (CR-03). Scoped to the CLI, which is the only surface emitting NDJSON to a
    // terminal today; `render-error.ts` is the documented exception (it pre-strips, and is lossy on purpose).
    // `.tsx` too: the TUI is where a debug/export affordance is most likely to grow one, and a `.ts`-only
    // glob would leave nineteen files outside the fence.
    files: ['apps/cli/src/**/*.{ts,tsx}'],
    // Only `render-error.ts` is load-bearing — verified: removing it produces a real diagnostic. It is the
    // documented exception (it pre-strips, so the error envelope is lossy on purpose). `sanitize.ts` is
    // listed defensively: it DEFINES `stringifyJsonLine` and today has no writer call of its own, so the
    // entry is currently inert rather than wrong.
    ignores: ['apps/cli/src/process/render-error.ts', 'apps/cli/src/render/sanitize.ts'],
    rules: {
      'no-restricted-syntax': [
        ...seamSyntaxRules,
        authoredPromptSyntaxRule,
        authoredPromptAliasRule,
        authoredPromptPredicateRule,
        jsonLineSyntaxRule,
      ],
    },
  },
  {
    // Plain JS (and any stray non-ignored JS): never attach type-aware rules — they
    // require a TS program and would otherwise crash ESLint on a file with no project.
    files: ['**/*.{js,jsx,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      // The seam fence on JS source too. JS has no `import type`, so the core
      // `no-restricted-imports` is the right variant here.
      'no-restricted-imports': seamImportEntry,
      'no-restricted-syntax': [...seamSyntaxRules],
    },
  },
  {
    // The repo's Node tooling scripts (the seam-fence assert + the engine-deps guard).
    // This is the "globals.node for Node tooling" slot promised above, granted narrowly
    // and inline (no `globals` package) — only what the scripts actually touch. ESLint 9
    // flat config ignores `/* eslint-env */` comments, so the grant must live here.
    files: ['tools/**/*.{js,mjs,cjs}'],
    languageOptions: {
      // `URL` / `fetch` / `AbortSignal` are for `sync-models-dev` (ADR-0071): it resolves the snapshot path
      // relative to its own module, fetches the upstream catalog, and bounds that fetch with a timeout — a hung
      // sync in CI is a silent one. All three are Node-22 globals (ADR-0067's floor), so no polyfill is implied.
      // `setTimeout` is for `cli-smoke`'s poll loops: its MCP-orphan check waits on a real process table, so it
      // needs to sleep between reads rather than assume a fixed delay is enough on a loaded runner.
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
  {
    // The pure-engine purity fence (defense-in-depth over packages/core/tsconfig.purity.json).
    // SHIPPING core source only — tests are exempt (they import vitest and may benchmark with
    // `process`). Overrides the general TS block's seam entry with the COMBINED seam + node entry, so
    // core source keeps the vendor-SDK fence AND gains the node-import/global fence. (core/src is all
    // TypeScript; a JS file would still get the seam fence from the general JS block.)
    files: [
      'packages/core/src/**/*.{ts,tsx,mts,cts}',
      'packages/authoring/src/**/*.{ts,tsx,mts,cts}',
    ],
    ignores: [
      'packages/core/src/**/*.test.ts',
      'packages/core/src/**/*.spec.ts',
      'packages/authoring/src/**/*.test.ts',
      'packages/authoring/src/**/*.spec.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': enginePurityImportEntry,
      'no-restricted-globals': [
        'error',
        ...ENGINE_NODE_GLOBALS.map((name) => ({ name, message: ENGINE_PURITY_MESSAGE })),
      ],
    },
  },
  {
    files: ['packages/authoring/src/**/*.{ts,tsx,mts,cts}'],
    ignores: ['packages/authoring/src/**/*.test.ts', 'packages/authoring/src/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: seamImportOptions.paths,
          patterns: [
            ...enginePurityImportEntry[1].patterns,
            {
              group: ['@relavium/llm', '@relavium/db', '@relavium/mcp', 'relavium', '**/apps/**'],
              message: 'Authoring may depend only on the shared and core packages (ADR-0058).',
            },
          ],
        },
      ],
    },
  },
  {
    // The CLI data modules (ADR-0145 §10): no ink, react or node: import (static, dynamic, an import-type query or a `require`), and no read of
    // `process` or `Buffer`. After the general TS and CLI blocks, whose entries this replaces: the syntax list is theirs with the data modules' added.
    // An inline `eslint-disable` is not honoured here: a comment must not be able to lift the fence from the module it is written in.
    files: CLI_DATA_MODULES,
    linterOptions: { noInlineConfig: true },
    rules: {
      '@typescript-eslint/no-restricted-imports': dataModuleImportEntry,
      'no-restricted-syntax': [
        ...seamSyntaxRules,
        authoredPromptSyntaxRule,
        authoredPromptAliasRule,
        authoredPromptPredicateRule,
        jsonLineSyntaxRule,
        ...dataModuleSyntaxRules,
      ],
      'no-restricted-globals': [
        'error',
        ...['process', 'Buffer'].map((name) => ({ name, message: DATA_MODULE_GLOBAL_MESSAGE })),
      ],
    },
  },
  {
    // The seam's ONE legal zone: provider SDKs are imported only inside the adapters,
    // which translate vendor shapes to Relavium/Zod seam types (ADR-0011). Every seam
    // rule (both variants + the syntax rule) is lifted here and nowhere else.
    files: ['packages/llm/src/adapters/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': 'off',
      'no-restricted-imports': 'off',
      'no-restricted-syntax': 'off',
    },
  },
  {
    // Quarantined lint fixtures (0.F): files that pull a forbidden vendor SDK across the
    // seam through every syntax on purpose, so `tools/lint-fixtures/assert-fence.mjs` can
    // prove the fence is airtight. They belong to no tsconfig, so type-aware linting and
    // the project service are off here — the seam rules (not type-aware) still fire.
    files: ['tools/lint-fixtures/**/*.{ts,mts,cts}'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { parserOptions: { projectService: false } },
  },
  // Prettier compatibility must come last — it turns off all formatting rules.
  prettier,
);

---
name: add-package
description: >
  Scaffold a new workspace package under packages/ or an app under apps/ in the Relavium Turborepo: package.json (@relavium/<x>, workspace:* deps), a tsconfig extending the base, shared ESLint and Vitest checks, a curated src/index.ts, a test skeleton, and turbo wiring — with the import boundaries and no-circular-deps rule enforced. USE FOR: adding a new shared package or a new app surface to the monorepo. DO NOT USE FOR: adding a provider adapter inside the existing packages/llm (use ../add-llm-adapter/SKILL.md), recording the decision to add a package or dependency (use ../write-adr/SKILL.md), or authoring a spec (that has one canonical home in docs/reference/).
---
# Add a workspace package or app

## Purpose
Create a new `packages/<x>` or `apps/<x>` workspace that is born consistent with the rest of the monorepo: the right `@relavium/<x>` name, `workspace:*` internal deps, a `tsconfig` that extends the strict base, the shared root ESLint/Prettier, the root Vitest checks, a curated `src/index.ts`, and a `*.test.ts` skeleton, wired into Turborepo so `pnpm turbo run lint typecheck test build` picks it up automatically. The skill exists so a new workspace never drifts from the strict-TS, no-`any`, no-circular-deps, no-vendor-leak posture the rest of the repo holds. It assumes you have read `CLAUDE.md`, `docs/project-structure.md`, and `docs/standards/code-style-typescript.md`.

## When to use
- You need a new shared package under `packages/` (e.g. a focused utility the engine and a surface both consume).
- You are standing up a new app surface under `apps/` that consumes the engine.
- For any Phase-2 surface, confirm the [ownership decision](../../../docs/roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review) first. Neither API nor Portal is assigned to this workspace.

## When not to use
- You are adding a provider adapter — that lives inside the existing `packages/llm` behind the seam; use ../add-llm-adapter/SKILL.md.
- The work is *deciding* to add the package, a new runtime dependency, or a new seam — that needs an ADR first (../write-adr/SKILL.md), then this skill.
- You are writing a concrete spec (YAML schema, SSE event, IPC, DDL) — it has one canonical home under `docs/reference/`, not a new package.

## Inputs
| Input | Description |
|-------|-------------|
| Kind | `package` (shared, under `packages/`) or `app` (surface, under `apps/`). |
| Slug | Use a kebab-case directory name (`run-history`) and `@relavium/<slug>` for packages. Use the surface's approved manifest name for apps. |
| Internal deps | Which `@relavium/*` workspaces it depends on. Must not create a cycle (see Workflow step 2). |
| Platform target | Does it run only in Node, only in a browser/WebView, or everywhere? Engine-adjacent code must stay platform-free. |
| Phase | Phase 1 (shipped) or Phase 2 (cloud) — Phase-2 packages are marked and excluded from the Phase-1 build/release. |

## Workflow
1. **Confirm an ADR isn't owed first.** A genuinely new package, a new seam, or any new *runtime* dependency requires an ADR (architectural-principles §9). If one is owed, stop and run ../write-adr/SKILL.md, then return here. Dev-only tooling shared from the root does not need an ADR.
2. **Fix the dependency direction before writing a line.** Trace each planned edge in the [workspace dependency graph](../../../docs/project-structure.md#packages) and confirm it in the manifests. Two hard rules:
   - **No cycles.** A new package may only depend on packages *upstream* of it. If you find yourself wanting an upstream package to import your new one, the boundary is wrong.
   - **The engine (`packages/core`) has ZERO platform-specific imports.** If your package will be imported by `packages/core`, it must be pure TypeScript — no `node:*`, no `fs`, no Tauri, no DOM, no provider SDK. Platform code belongs in an app or in a leaf package the engine does *not* import.
3. **Create the directory and the source/test skeleton.**
   ```bash
   PKG=run-history   # your slug
   R=$(git rev-parse --show-toplevel)
   mkdir -p "$R/packages/$PKG/src"
   ```
   Resulting tree for a shared package:
   ```text
   packages/run-history/
   ├── package.json
   ├── tsconfig.json
   ├── tsconfig.build.json
   └── src/
       ├── index.ts            # curated public surface — NOT export *
       ├── run-history.ts      # implementation (kebab-case files)
       └── run-history.test.ts # colocated test skeleton
   ```
   For an app use `apps/<slug>/`, its own entry file, build target and packaging contract.
4. **Write `package.json`.** For a compiled shared package use ESM output and declare only the dependencies the package actually uses. Keep internal packages on `workspace:*` and workspace tooling on `catalog:`.
   ```json
   {
     "name": "@relavium/run-history",
     "version": "0.0.0",
     "private": true,
     "type": "module",
     "exports": {
       ".": {
         "types": "./dist/index.d.ts",
         "import": "./dist/index.js",
         "default": "./dist/index.js"
       }
     },
     "scripts": {
       "lint": "eslint src",
       "typecheck": "tsc -p tsconfig.json --noEmit",
       "test": "vitest run",
       "build": "tsc -p tsconfig.build.json"
     },
     "dependencies": {
       "@relavium/shared": "workspace:*"
     },
     "devDependencies": {
       "eslint": "catalog:",
       "typescript": "catalog:",
       "vitest": "catalog:"
     }
   }
   ```
5. **Extend the strict root configuration.** In `tsconfig.json` include source and tests. Keep platform-free packages free of DOM and Node globals.
   ```json
   {
     "extends": "../../tsconfig.base.json",
     "compilerOptions": { "noEmit": true, "types": [] },
     "include": ["src/**/*.ts"]
   }
   ```
   In `tsconfig.build.json` emit only the production sources. Use explicit `.js` extensions on relative imports under NodeNext.
   ```json
   {
     "extends": "./tsconfig.json",
     "compilerOptions": {
       "noEmit": false,
       "rootDir": "src",
       "outDir": "dist",
       "incremental": true,
       "declarationMap": false,
       "sourceMap": false
     },
     "exclude": ["src/**/*.test.ts", "src/**/*.spec.ts"]
   }
   ```
6. **Verify shared tooling.** The repository root owns `eslint.config.mjs` and `vitest.config.ts`. Packages inherit both. Do not add package-local copies. Follow [shared](../../../packages/shared/package.json) for package scripts and check that the root run collects your tests. For an engine dependency, include production files in the platform import restrictions and add a [source-only purity check](../../../packages/shared/tsconfig.purity.json) to `typecheck`. Test imports can bring ambient Node types into the full program even with `types: []`.
7. **Curate `src/index.ts`.** Export the public surface explicitly — named exports only, **never `export *`** of internals (code-style §Code shape). The index is the package's contract; everything not exported here is private.
8. **Add the test skeleton.** A colocated `*.test.ts` with at least one real assertion (not a placeholder), so the package is in the coverage baseline from commit one. Engine-adjacent packages target the high `core`/`llm` bar (testing.md §Coverage); surfaces get smoke + critical-journey coverage.
9. **Register it with the workspace and Turborepo.**
   - Confirm the glob in `pnpm-workspace.yaml` already covers `packages/*` / `apps/*` (it does — no edit needed unless you used a non-standard path).
   - Check the [nightly Node floor](../../../.github/workflows/node-floor-full.yml).
     A small suite can leave Vitest's fourth shard empty. In that case run it
     once on the first leg like authoring and exclude it from the sharded command.
     Keep empty selections fatal. Update the [schedule test](../../../tools/ci/workspace-scheduling.test.mjs)
     and check all four selections before committing.
   - The root `build` already depends on `^build`. Check the task graph before adding package-specific settings.
   ```bash
   pnpm install   # links the new workspace and resolves workspace:* deps
   ```
10. **Verify the whole graph still builds in dependency order.**
    ```bash
    pnpm turbo run lint typecheck test build
    ```
    Confirm the package appears in the task graph and inspect its emitted declarations and JavaScript. Check the matching package tests and root lint coverage.
11. **Commit** with ../commit-and-pr/SKILL.md and a [documented scope](../../../docs/standards/commit-style.md). For example, `chore(repo): scaffold @relavium/run-history package`. Reference the ADR or task.

## Outputs
- A workspace with its manifest, typecheck and build configurations, a curated entry point and a colocated `*.test.ts`, using shared lint and test tooling.
- The workspace linked by `pnpm install` and picked up by `pnpm turbo run …` in correct dependency order.

## Done criteria
- [ ] Package name is `@relavium/<slug>` (packages) or the approved app manifest name (the [CLI](../../../apps/cli/package.json) uses `relavium`); `private: true`.
- [ ] Internal deps use `workspace:*`; the dependency direction is downstream-only — `pnpm turbo run build` proves no cycle.
- [ ] `tsconfig.json` extends the strict base and does not loosen any strict flag; no `any`.
- [ ] If imported by `packages/core`: zero platform-specific imports (no `node:*`, fs, DOM, Tauri, vendor SDK) and it's in the import-boundary zone.
- [ ] ESLint + Vitest wired to the shared root config; `src/index.ts` is a curated named-export surface (no `export *`).
- [ ] At least one real test asserts behavior. The nightly workflow runs the package without empty shards.
- [ ] `pnpm turbo run lint typecheck test build` is green across the workspace.
- [ ] Phase-2 packages are marked Phase 2 and not pulled into the Phase-1 build/release.

## Common pitfalls
- Importing a platform API or a provider SDK into a package the engine consumes — breaks the zero-platform-imports rule and the LLM seam at once.
- A circular dependency from letting an upstream package import the new one; fix the boundary, do not paper over it with a re-export.
- Using `export *` from `index.ts`, leaking internals into the public surface.
- A `^`/`~` version range for an internal dep instead of `workspace:*`.
- Loosening `strict`/`noUncheckedIndexedAccess` in the package `tsconfig` to make code compile.
- Forgetting `pnpm install` after creating the dir, so Turborepo never sees the workspace.
- Scaffolding a package that should have been an ADR first (new seam / new runtime dependency).

## Related
- Monorepo layout & dependency graph: ../../../docs/project-structure.md
- Strict TS, no-`any`, module boundaries, curated exports: ../../../docs/standards/code-style-typescript.md
- Build-in-house / when a dependency needs an ADR: ../../../docs/standards/architectural-principles.md (§9)
- Test discipline & coverage bar: ../../../docs/standards/testing.md
- Pinned stack & tooling: ../../../docs/tech-stack.md
- Sibling skills: ../add-llm-adapter/SKILL.md, ../write-adr/SKILL.md, ../commit-and-pr/SKILL.md

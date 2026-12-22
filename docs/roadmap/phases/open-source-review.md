# Relavium public repository and open source review

> Status: Planned · 2026-12-22 · Repository public · Open source approval pending

**Owner** — HodeTech maintainer. **Scope** — the public repository,
the proposed source distribution and the claims made about the CLI.
Use the [glossary](../../glossary.md) for product terms and
[current decisions](../current.md#wave-gating-decisions) for D59, D60,
D64, D70 and D72.

## Decisions to make

Start with what people can read today. GitHub visibility lets people
[view and fork the project](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository).
Both `main` and `development` still carry the [HodeTech license](../../../LICENSE).
Section 2 withholds general permission to use, modify and distribute the
software. Section 5 treats the source as confidential. D60 kept those terms.
The rights holder needs to resolve this conflict before inviting reuse.

| Decision | Who decides | Evidence required | Starting position |
| --- | --- | --- | --- |
| Can the current material stay public? | Maintainer with security, privacy and rights owners | A. Inventory, disposition of sensitive material and authority to disclose | Review now |
| Can we announce open source and accept external code? | HodeTech rights holder and maintainers | A, B and C. Approved rights, contribution process and a repeatable source build | Hold |
| Can we recommend a particular download or publish a new version? | Release owner and independent security reviewer | D. Evidence for that version, platform and channel | Separate release decision |

This is a parallel review alongside [MVP-12](mvp-12.md). It leaves the
MVP-10 release sequence intact. The plan authorizes no license change,
public announcement, history rewrite, settings change, merge, tag, service
deployment or package publication. Record each decision separately. An open
source release of the code can precede a new npm release.

**Starting inventory on 2026-12-22** — `main` at `24d861616` and
`development` at `4d38c2dc5` (PR #110). Five remote branch heads and four
tags reached 5,454 commits and 44,272 distinct Git blobs. These counts
exclude PR-only refs and content outside Git. They measure scope only.
Assign a named owner and backup for each section at kickoff. Prioritize A
and existing installs in D. Start B and the administrative checks in C
in parallel. Complete the contribution rehearsal after B.

## A. Review the existing public material immediately

**Lead** — repository administrator. **Second reader** — security and privacy
reviewer. Start today, before promotion. Escalate credible exposure as soon as
it is found, even if the inventory is incomplete.

1. **Freeze the inventory.** Record the UTC observation time, default branch,
   remote branch and tag names and object IDs, peeled tags, open PR heads and
   proposed release tree. Start with `git ls-remote --heads --tags --refs origin`.
   Verify the objects in an isolated full copy before counting distinct commits
   and blobs. Compare the default branch, the PR and their shared history.
   Include deleted files, old review records, commit messages, author metadata,
   large file storage, submodules and archives where present. Reconcile
   unexpected refs with the maintainer.
2. **Cover GitHub and release surfaces.** Account for issues, PR discussions,
   comments, pasted files, attachments, wiki, releases, downloadable assets,
   generated archives, public packages, Pages, the website and catalog.
   Include historical [Actions logs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility),
   job summaries, annotations, artifacts and third-party check reports.
   Compare the owner inventory with a signed-out reader's view.
   Record retention limits and unavailable records. Distinguish what is
   public, accessible to signed-in users, restricted, expired or unverified.
3. **Classify content.** Review the complete text inventory with approved
   local redaction checks and human disposition. Review images, PDFs,
   generated and binary files separately. Include terminal captures, UAT and
   diagnostic evidence, model conversations, personal identifiers, local
   paths, customer data, infrastructure details, commercial terms, provider
   correspondence and third-party material. Review the [historical review
   archive](../../standards/documentation-style.md#12-local-review-records)
   even though new records are ignored. Check exports for private content.
   Do not send the corpus to an external service for review.
4. **Respond privately.** If sensitive material may have escaped, notify the
   responsible owner through an approved private channel. Minimize retained
   details. Have the owner revoke or rotate affected credentials through the
   issuer and confirm retirement without using exposed values. Assess
   notifications and temporary access restrictions. Coordinate removal
   across copies, history, artifacts and caches with explicit authority.
   Record what may remain in forks or clones. A removal commit alone cannot
   prove containment. Preserve the audit trail without republishing content.

**Exit** — reconcile totals for each surface with reviewed, excluded and
unavailable items. Explain exclusions, name the reviewer and record the
residual exposure. Unknown high-impact content or missing permission to
disclose goes directly to the owner for a keep-public decision. Repeat the
inventory at sign-off and review everything added since the snapshot.

## B. Establish rights and choose the distribution boundary

**Lead** — HodeTech rights holder with qualified legal review. **Inputs** —
the inventory from A and the [package map](../../project-structure.md#packages).
Start in parallel with A. Resolve B before soliciting contributions.

| Work | Required evidence |
| --- | --- |
| Ownership | Map authored, imported, generated and contributed material to provenance, owner, permission to disclose, and permission to relicense. Include contractor and employment terms, prior contributions, AI-assisted assets and copied examples. Record missing grants and a replace, remove or obtain-permission decision. |
| Scope | Mark each component included, separately licensed or excluded. Cover the six shared packages, CLI, Rust adapter, tools, fixtures, manuals, website, brand, designs, fonts, catalog data and build inputs. Identify third-party services and separately owned repositories. Confirm that the advertised open source subset builds independently. |
| Dependencies | Generate a software bill of materials from the [pnpm](../../../pnpm-lock.yaml) and [Cargo](../../../apps/cli/native/fs-metadata/Cargo.lock) locks. Reconcile it with the packed CLI, native binaries, bundled code, generated catalogs and install-time downloads. Record provenance, changes, [SPDX](https://spdx.org/licenses/) terms, attribution and source obligations. Resolve unknown or incompatible terms. |
| License choice | Compare an OSI-approved permissive license, a reciprocal license and a narrower separately licensed distribution against reuse, patent terms, redistribution, modifications, hosted use and contribution policy. Document commercial and trademark goals separately. Check the [Open Source Definition](https://opensource.org/osd) and [approved licenses](https://opensource.org/licenses). Restrict the claim to qualifying components. |
| Existing distributions | Decide which revisions and future tags receive the grant. Review published 0.1.x artifacts and notices individually. Preserve their provenance. Record the effective date and the support, correction or deprecation decision for each channel. |

**Decision record** — compare contributions under the outbound license,
a sign-off under the [Developer Certificate of Origin](https://developercertificate.org/)
and a contributor agreement. Record who can accept contributions, how prior
work is handled and what the chosen route asks of a first-time contributor.
Prepare a new ADR once the rights holder has selected
the scope and terms. Explicitly revisit D60 and the proprietary assumptions
in [ADR-0051](../../decisions/0051-cli-distribution-thin-bundle-private-engine.md)
and [ADR-0111](../../decisions/0111-cli-meta-operations-use-a-lazy-packaged-runtime.md).
Follow the [append-only rules](../../standards/documentation-style.md#7-adrs-english-madr).
Keep package privacy, bundle boundaries, source map custody and npm publishing
authority explicit. An open license does not require publishing each workspace.

**Exit** — the rights holder approves the exact text, exceptions, attribution
and incoming contribution terms. Independently compare the root license,
notices, [README](../../../README.md#license), [CLI README](../../../apps/cli/README.md#license),
[root manifest](../../../package.json), [CLI manifest](../../../apps/cli/package.json),
[native manifest](../../../apps/cli/native/fs-metadata/Cargo.toml), source headers,
package contents, site, install instructions and English and Turkish manuals.
Require consistent terms on the default branch and actual candidate. GitHub's
license detection is a cross-check. Retain the human approval.

## C. Prove the public contribution path

**Leads** — repository administrator and CLI maintainer. **Independent checks**
— security reviewer and a developer without maintainer access. Begin the
administrative review with A. Rehearse the final contributor journey against
the terms approved in B.

### Governance and automation

- [ ] Record effective organization, repository, branch and tag rules. Verify
  how `development` reaches `main`, who can merge, review dismissals, required
  check names and sources, emergency access and release approvals. Reconcile
  the [watch list](../deferred-tasks.md#watch-list) against current settings.
  Review owners for release, Actions, native, licensing and policy changes.
- [ ] Assess collaborator, team, bot and app permissions, token defaults,
  environments, runners, caches, log retention and cost controls. Compare
  effective job permissions with the [GitHub Actions guidance](https://docs.github.com/en/actions/reference/security/secure-use).
  Review every workflow against its trigger, code origin, target revision,
  access, outputs and downstream consumers. Verify who receives security
  alerts, who can retire a credential and who can revoke a release.
- [ ] Specify an external contribution route. [CI](../../../.github/workflows/ci.yml)
  runs on pushes to `development` and `main` or manual dispatch. A contributor
  fork needs an explicit check path. Prove that a harmless external change
  receives review and checks on the intended revision before integration,
  without privileged access, production services, paid model calls or
  publication. Use an authorized isolated rehearsal. Record the head, tested
  merge result and final integrated SHA separately. Recheck after updates.
- [ ] Cover the [native build](../../../.github/workflows/native-fs.yml),
  [Node floor](../../../.github/workflows/node-floor-full.yml),
  [confinement evidence](../../../.github/workflows/confinement-evidence.yml),
  [catalog jobs](../../../.github/workflows/models-catalog.yml),
  [website](../../../.github/workflows/website-hetzner.yml),
  [Helsinki test](../../../.github/workflows/helsinki-test.yml) and
  [release](../../../.github/workflows/release.yml). Separate offline checks
  from trusted publishing and scheduled provider work. Verify action pins,
  artifact origin and permitted destinations without running a deployment.
- [ ] Agree on maintainers, review ownership, incoming rights, AI-assisted
  contributions, conduct, moderation, support and response responsibilities.
  Verify effective organization defaults and repository files for contribution
  guidance, issue and PR templates, supported versions, a
  [security policy](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/add-security-policy)
  and a working [private reporting route](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository).
  Rehearse privately with a synthetic report. Tell users what to omit from
  public reports and who owns follow-up.

### Source, product and documentation

- [ ] From a clean checkout without repository write access follow the
  [local setup](../../runbooks/local-dev-setup.md).
  Record OS, CPU, Node, pnpm, Rust, system prerequisites, time, disk use and
  network requirements. Install from the frozen lockfile. Build from
  `shared` through `llm`, `core`, `db`, `mcp` and `authoring` to `apps/cli`
  in dependency order. Verify the platform-independent core and
  [provider seam](../../reference/shared-core/llm-provider-seam.md).
- [ ] Run the [CI gate](../../standards/testing.md#ci-gate) and build. Start
  with `pnpm ci:workspaces` and `pnpm turbo run build`. Collect
  actual check results for the candidate including coverage, Windows, the
  Node floor, native targets, mutation and restoration, artifact consumers
  and applicable quality gates. Record skipped, unavailable and advisory
  checks separately. Reproduce failures with the same inputs. Never count a
  cancelled job or a local substitute as a hosted pass.
- [ ] Follow the [keyless sample](../../../README.md#run-without-an-api-key)
  in an empty directory. Verify output, history and clean shutdown. Try an
  absent provider and a cancelled setup. Check help, accessibility, recovery
  and the [English and Turkish guides](../../usermanuals/README.md) against
  the same revision. Confirm the distinction between installed 0.1.1,
  development builds, planned surfaces and the scripted playground.
- [ ] Apply the [security review standard](../../standards/security-review.md)
  with synthetic data and reviewed test fixtures. Verify documented behavior
  for provider consent and destination, keychain access, web and MCP,
  filesystem and [command authority](../../reference/cli/command-permissions.md),
  agent and workflow permissions, approvals, cancellation, cost limits,
  local history, recovery, diagnostics, terminal output and exports.
  Include repository instructions, skills, notes and delegated workers.
  Verify that sharing an issue report, a saved workflow or a transcript
  preserves the documented consent and redaction behavior.
  Trace what leaves the machine and compare it with user-facing claims.
  Keep [Phase 2](../../decisions/0252-allow-isolated-managed-development.md)
  examples disconnected from real accounts and service deployments.

**Exit** — an independent developer can build and run the advertised scope
without private infrastructure. A maintainer can handle one external change
and one private report end to end. Record any unsupported platform or feature
in the public instructions before deciding whether to announce.

## D. Decide what people can install

**Lead** — release owner. Review current download guidance immediately.
Schedule the candidate checks with [MVP-10](../deferred-tasks.md#mvp-10--v020).

1. Revisit D72's assumption about the user base for 0.1.1 and its recorded
   terminal output issue. Review the [installer lifecycle decision](../deferred-tasks.md#website-installer-lifecycle-scripts)
   before recommending the website script. Record the supported versions,
   user guidance and any corrective action for existing installations.
2. Reconcile the [release runbook](../../runbooks/release-a-surface.md),
   [publication guard](../../../tools/cli-package/release-guard.mjs) and
   [proposed ADR-0121](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).
   D59 and D70 stand. Verify trusted publisher and tag authority, provenance,
   notices and the exact artifact digest across build, tests and distribution.
   Check the [catalog](../../runbooks/operate-the-model-catalog.md) separately.
3. Exercise clean install, upgrade, interrupted work, recovery, uninstall
   and rollback with disposable homes on supported systems. Preserve the
   [qualification and rollback limits](mvp-12/results.md#qualification-and-rollback).
   Record physical terminal, screen-reader and live service evidence only
   where actually exercised and authorized.
4. Compare an extracted package with its declared file list, notices and
   dependency inventory. Check that build-only content stays out. Review
   lifecycle scripts, native and optional downloads, update policy and
   relevant vendor advisories. Document which bytes came from which
   source and how a consumer can verify them.

**Exit** — approve each supported channel and version separately, with an
owner for incident response, withdrawal and user communication. Keep npm
publication on hold while the existing guard applies.

## Findings and sign-off

Keep detailed [review records](../../standards/documentation-style.md#12-local-review-records)
local and access controlled. Use an approved restricted channel for incident
handling. Keep raw values, personal information and sensitive locations out of
tracked evidence, PRs and public issues.

For each workstream record the exact refs and artifact digests, date, owner,
independent reviewer, method, total and examined items, exclusions, finding IDs,
severity, decision, correction SHA or setting change, retest and remaining risk.
Use **pass**, **hold** or **not applicable with reason**. Unavailable evidence
keeps the affected decision on hold.

- **Immediate** — possible ongoing exposure or loss of publication control.
  Escalate privately and contain first.
- **Blocking** — missing rights, unsafe contribution or distribution,
  unverified mandatory checks or materially misleading claims. Close and
  independently retest before approving the affected scope.
- **Follow-up** — limited impact outside the blocking criteria. Require an
  owner, due date, rationale and acceptance by the maintainer.

For each group of fixes, run one independent review of the changes, correct
confirmed findings, then have fresh reviewers check the cumulative candidate
and earlier findings. Apply D64's separate security sitting and severity bar
where required. Reopen affected decisions if the refs, rights, settings,
workflows or distributed bytes change. Finish with a redacted record here.

| Decision | Scope and SHA | Owner and independent reviewer | Evidence and open items | Verdict and date |
| --- | --- | --- | --- | --- |
| Continued visibility | Pending | Pending | A inventory and disclosure approval | Hold |
| Open source announcement and contributions | Pending | Pending | A–C and approved license | Hold |
| Install guidance and distribution | Per channel | Pending | D and current release gates | Hold |

## Follow-through

Before announcement, have a second reader compare the signed-out default
branch, download page, license link, contribution instructions and report
route against the approved scope. Assign a backup maintainer, a dependency
update owner and a date for the first post-launch check. At that check,
review the first external contributions, reporting response times, CI usage,
installer feedback and changes to published artifacts. Escalate any change
in exposure or rights immediately.

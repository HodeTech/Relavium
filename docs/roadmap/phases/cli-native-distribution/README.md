# Resume native CLI delivery

> **Paused-at snapshot, 2026-12-28.** PR #117 was open from
> `development` to `main` at `23b61c6bb26787c02e642cfd0b31d1135a8f0bad`.
> The public installer still serves [npm 0.2.0](../mvp-10.md#verified-publication).
> No native tag, package publication or website change was authorized.

The [later review](implementation-log.md#review-of-the-updated-pr-head)
covers a different revision. Recheck the live head before selecting a run.
The original retry instructions below apply only to that historical snapshot.

## First checks on return

Run these read-only checks from the Relavium checkout. Further pushes to
`development` while PR #117 is open also change its scope. Compare the local
revision and current PR head with the snapshot above. The last two commands
inspect the historical run. Failed checks give `gh pr checks` a nonzero exit.

```bash
git status --short --branch
git rev-parse HEAD
gh pr view 117 --repo HodeTech/Relavium --json state,baseRefName,headRefName,headRefOid,mergeStateStatus
gh pr checks 117 --repo HodeTech/Relavium
gh run view 52180634108 --repo HodeTech/Relavium --attempt 3
gh api repos/HodeTech/Relavium/actions/runs/52180634108/artifacts --jq '.artifacts[] | [.name,.expired,.expires_at]'
```

1. **Same head, missing Apple Silicon job.** GitHub failed to allocate the
   hosted runner three times. If capacity has recovered and all seven other
   producer artifacts remain usable, retry the failed producer and dependents.
   For attempt 3 the command is
   `gh run rerun 52180634108 --repo HodeTech/Relavium --job 161370432514`.
   Confirm the job still belongs to the latest failed attempt first.
2. **Expired artifacts or changed revision.** The seven artifacts start expiring
   on 2027-01-03 at 22:26 UTC. With incomplete inputs, rerun the entire CI
   workflow for the current head. If the PR has moved or merged, find the
   matching push run on the new revision. Never mix commits or substitute a
   local package. A documentation-only check cannot qualify the CLI.
3. **Verify the Windows fix.** Follow the [filesystem profiles](../../../../.github/workflows/native-fs.yml)
   into [packaging](../../../../.github/workflows/ci.yml) and the
   [six private trials](../../../../.github/workflows/native-cli.yml).
   Require both Windows architectures to build SQLite and complete the
   installation and update trial. The website's Windows installer test
   covers a different path. Check the other required jobs and record the new
   revision, run, attempt and per-platform results in the
   [implementation record](implementation-log.md#pr-117-verification).

## What to keep

- The [reviewed implementation](implementation-log.md#changes-and-independent-review)
  packages the existing TypeScript CLI with a private runtime. Rust is limited
  to the [approved host boundary](../../../decisions/0275-install-a-private-cli-runtime-per-platform.md).
  Keep [separate release authority](../../../decisions/0276-authorize-native-releases-and-updates.md)
  and the [approved TUF libraries](../../../decisions/0277-use-tough-and-python-tuf-for-native-delivery.md).
- The [installer](implementation-log.md#what-happens-to-npm) can take over a
  verified user-owned npm command and restore it. Preserve history and Manual
  update defaults. Historical npm migration and broad compatibility work stay
  outside scope. The published version has no built-in updater.
- Both [public R2 hosts and GitHub environments](../../../runbooks/native-delivery.md#what-is-connected)
  were configured. Recheck their state before use. Public objects are visible
  immediately. Keep test data and credentials out of those buckets.
- To reproduce local results use a fresh tree for each
  [package check](../../../reference/cli/native-distribution.md#local-checks)
  and [signed rehearsal](../../../runbooks/rehearse-native-cli.md#build-and-qualify).
  Previous temporary build trees have been removed.

## Remaining work in dependency order

1. **Fix signing order before producing a release candidate.**
   [The signing verifier](../../../../tools/native-cli/signing.py) requires
   the filesystem adapter to stay byte-identical to the npm copy. The
   [release workflow](../../../../.github/workflows/release.yml) currently
   reaches `native-signing` after `packed-cli`. [Admission](../../../../tools/cli-package/native-release-admission.mjs)
   blocks production inputs before builds. Add a protected macOS and
   Windows signing step before the adapter inventory and npm package are
   sealed. Verify each signed adapter on its target, bind its digest to the
   inventory and prove the same bytes reach both packages. Keep ordinary
   CI and manual rehearsals free of production credentials.
2. **Prepare the operator and signers in isolation.** The
   [custodian](../../../../tools/native-cli/custodian.py) is a handler library.
   Implement the [operator integration](../../../runbooks/native-delivery.md#operator-integration)
   including OIDC validation, a read-only GitHub App, persistent evidence and
   replay protection, signing, npm provenance and narrowly scoped R2 grants.
   Exercise interruption and recovery with disposable trust and isolated storage.
   Confirm platform identities, independent root custodians and component rights
   before provisioning. No signing vendor or hosting purchase was approved.
3. **Qualify production trust separately.** Keep `tools/native-cli/host/production/`
   absent until the [activation prerequisites](../../../runbooks/native-delivery.md#before-activation)
   are met. Review all three public files together. Verify the
   [initial root offline](../../../runbooks/native-trust-status.md#before-the-first-release),
   rotation, renewal, storage permissions and independent restore. The hourly
   monitor only checks freshness. The operator must renew it.
4. **Collect release evidence and obtain approval.** Repeat the
   [UAT matrix](../cli-native-distribution.md#release-rehearsal-and-uat) on
   the proposed platforms using real signed candidates. Follow the
   [release and recovery procedure](../../../runbooks/native-delivery.md#release-and-recovery)
   and [rollout gates](../cli-native-distribution.md#rollout-and-stop-conditions).
   Keep merge, public release and switching the website separate. Stop on
   missing evidence or an uncertain publication and reconcile the original bytes.

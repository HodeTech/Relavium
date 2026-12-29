# Operate native CLI delivery

Use this alongside the [npm release procedure](release-a-surface.md), the
[private rehearsal](rehearse-native-cli.md) and the [rollout gates](../roadmap/phases/cli-native-distribution.md#rollout-and-stop-conditions).
[ADR-0276](../decisions/0276-authorize-native-releases-and-updates.md) governs the two channels.
A private test result, an empty storage endpoint or a merged PR cannot authorize a release.

## What is connected

On 2026-12-27 UTC both Cloudflare [custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/)
were connected with minimum TLS 1.2 and public development URLs disabled.
Only approved public objects may ever be written to these buckets.

| Host | R2 bucket | Contents |
| --- | --- | --- |
| `downloads.relavium.ai` | `relavium-downloads` | Immutable objects under `targets/` |
| `updates.relavium.ai` | `relavium-updates` | Signed `metadata/`, with the timestamp replaced last |

The active cache rule bypasses both hosts, including negative responses.
Check both a cold request and a normal request over HTTPS with no redirect.
Before bootstrap both hosts returned 404 with a valid certificate, no Age
and a dynamic response. After bootstrap require 200, exact approved length
and SHA-256, no transformation and no cached metadata. Only immutable
successful downloads may later use edge caching. Confirm origin and edge
headers before changing that rule. Leave the existing npm website in place.

Both `native-signing` and `native-publish` GitHub environments require the
maintainer, disable admin bypass and allow only tags matching `v0.*.*`.
The release job separately checks exact stable tags pointing directly to the commit or through one annotation. The
maintainer may approve their own run. Custodians of root keys are separate.
The existing `release` environment alone authorizes npm. All publication
tags use one [workflow concurrency group](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency).
Only one tag may publish at a time. A newer push can replace a waiting run,
so wait for the active release to settle before creating another tag. Check
for cancelled runs and compare the next candidate's previous inventory and
release line to the actual published head before approving it.

## Before activation

[Release admission](../../tools/cli-package/native-release-admission.mjs)
currently rejects any production directory **before packing**. Provision
and review a protected per-target adapter signer first. Verify platform
signatures before sealing the adapter inventory and the npm archive, then
match those adapter digests to the signed native payload. Replace the
temporary stop only in the reviewed integration that proves the order.
Keep rehearsals and ordinary CI free of production credentials.

The release service, actual signing identities, storage grants and trusted
root are **not provisioned**. Keep the entire `tools/native-cli/host/production`
directory absent until ready. Then add these three public files together
in one reviewed change. No installer may supply alternate trust settings.

1. Conduct the offline root ceremony with two of three independent signers
   and separate targets, snapshot and timestamp roles. Retain only the signed
   public `1.root.json` here. Perform the [offline check](native-trust-status.md#before-the-first-release).
   Test key recovery and rotation from the earliest supported client.
2. Create `publishers.json`, an object keyed by **every required target triple**.
   The value is the approved [platform identity](../../tools/native-cli/signing.py).
   Use `team` and `runtime_team` for Apple. Use `certificate`, `runtime_certificate`,
   `signtool_sha256` and `sdk_version` for Windows. Linux uses only `key`,
   the SHA-256 of the raw public key. Review toolchain, licenses, verified
   runtimes, final native modules, separate signing, notarization, clean
   installation and updates on each advertised target.
3. Provision the private operator below. In `delivery.json` set `service` to
   `https://native-release.relavium.ai`, `root` to the SHA-256 of the exact
   root file and `publishers` to that of the publisher file. Use lowercase hex.
   The service name is reserved by the code, not connected by this change.
4. Keep GitHub and the issuer free of each other's persistent credentials.
   Commission an issuer outside the build estate. For each request to the
   [R2 adapter](../../tools/native-cli/r2.py) require a fresh `TemporarySession`
   matching `SessionScope` with at most 900 seconds remaining. Restrict it to one
   account, bucket, exact object and `GetObject` or `PutObject`. Use independent
   target, metadata and renewal roles. The [R2 actions restriction](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/#actions)
   must be enforced by the issuer. Verify denial of deletion, listing,
   configuration, different keys and unrelated roles with dedicated test objects.
   Never put a parent credential in GitHub. Confirm [retention locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)
   on immutable target prefixes after approving emergency removal and retention.
   Never lock the timestamp. Test recovery from an independent, access-restricted copy.

## Operator integration

Run the [custodian module](../../tools/native-cli/custodian.py) at the reviewed
source revision behind a managed [GitHub OIDC verifier](https://docs.github.com/en/actions/reference/security/oidc).
It is a handler library. An operator must supply the private gateway and
providers. Never expose the Python function directly as an HTTP handler.

- Accept a POST on `/v1/sign`, `/v1/stage` or `/v1/finalize` only over TLS.
  Verify GitHub's signature, issuer, exact service URL plus phase path as
  audience, lifetime, job identity and replay controls before calling
  `handle(operator, phase, verified_claims, raw_body)`. Ignore client-supplied
  identity headers. Require the exact source in `workflow_sha` and the tag
  workflow in `workflow_ref`. GitHub documents `job_workflow_ref` and
  `job_workflow_sha` for reusable workflows. These jobs run directly.
  If either job claim appears, require both and match them to the same
  revision and workflow. Limit the body to 64 KiB. Exclude credentials, private
  receipts and arbitrary error text from all responses and logs.
- Configure [Admission](../../tools/native-cli/github_admission.py) as
  `Operator.admission`. Its `read` callback uses an independent read-only
  GitHub App for this repository, with bounded REST responses and no redirects.
  The `lookup` callback uses an authenticated original push, workflow SHA,
  tag protection, immutable candidate and approval ledger. Verify the exact
  package-test artifact and digest independently. Recheck live job, successful
  main CI, attempt, tag, environments and reviews. A new attempt requires all
  prerequisite jobs and fresh approvals.
- Implement `Operator.qualify` behind the signing boundary following
  [prepare an approval](rehearse-native-cli.md#prepare-an-approval). Freeze
  validated receipts with `inventory.prepare_production`. Write the canonical
  `bundle.encode(asdict(approval))` once as `approval.json` beside the inventory.
  These digests identify evidence. Human approval is independent and follows
  verification of the private records. Retain the exact bytes for retries.
- Supply the restricted issuer as `Operator.issue`. Provide a read-only
  registry verifier as `Operator.registry`. Its `read(version)` returns
  `Published` only after independently verifying the npm bytes, source and
  provenance. Return `None` only for confirmed absence. Raise on uncertainty.
  For a stopped staging attempt, implement `confirm_not_dispatched(attempt)`
  with `github_admission.confirm_not_dispatched(read, attempt)`. A missing
  package alone cannot settle an external publish. Neither this operator
  nor the staging job can publish to npm.
- Serialize per release, bind each request to its canonical body digest
  and persist the result before responding. HTTP 200 carries the handler's
  exact JSON result. For asynchronous jobs return 202 with only `request`
  (the SHA-256) and `state` (`pending`). Serve the same protected result at
  `GET /v1/<phase>/<sha256>`. Authorize reads against the original identity.
  A lost POST response stops the job. Reconcile before another attempt.

## Release and recovery

1. Run the [private matrix](../../.github/workflows/native-cli.yml) first.
   A manual [release workflow](../../.github/workflows/release.yml) dispatch
   never requests a signing identity. After independent clearance use the
   protected release tag on the qualifying main commit.
2. Review the run summary and independent evidence. For `native-signing`
   use the exact generated `Sign native` line. For `native-publish` compare
   both returned hashes, targets and platform tests, then paste the generated
   `Stage native` line. Staging uploads and reads back immutable targets only.
3. Follow the original npm evidence and approval procedure. Verify the npm
   job and registry result before permitting finalization in `native-publish`.
   For the second `native-publish` review use the exact `Finalize native`
   line from the staging summary. Check the tag, source, npm digest, run,
   attempt, inventory and approval against the journal. Never reuse the
   `Stage native` comment. Keep all three native reviews. Do not approve
   finalization if this attempt did not stage and publish. Finalization verifies that
   stage in the private journal and checks npm again. It verifies numbered
   metadata and replaces the timestamp conditionally. Check the
   [trust monitor](native-trust-status.md), install on clean hosts and test
   real updates and rollback before a separate website decision.
4. If anything disagrees, stop. Retain the vault, approval and journal.
   Use `promotion.operate` with `phase="reconcile"` and the original evidence
   to determine exposure. Never replace approved bytes to clear a failed run.
   Use the [recovery procedure](rehearse-native-cli.md#promote-and-recover).
   For a new approved metadata inventory use `prepare_production` and
   `operate` with `phase="maintain"` under separate authority. Schedule
   timestamp refresh every 12 hours at the operator. The [hourly workflow](../../.github/workflows/native-trust.yml)
   checks the pinned root, signed rotations, timestamp, snapshot, targets
   and renewal deadlines without writing metadata. Alert independently on
   missed checks. Run a manual check from main as the maintainer.

### After an interrupted release

A rerun of npm alone cannot inherit a native staging approval. Reconcile
the previous attempt first. If the protected publish step was definitively
skipped, retain the exact original bytes and record the unpublished outcome.
Re-run `packed-cli` (`require all installed CLI consumers`) and its dependents
in the same run with a higher attempt number. Signing checks the package
result for that attempt. Recheck and rebind signing receipts to it, renew
the timestamp and request new approvals. A different target set, archive,
helper or npm digest requires a new decision. If npm may have started,
stop until positive evidence resolves the result. If it is already public
and the journal confirms staging of that exact archive, use the partial
promotion recovery path without repeating npm publication. If staging never
completed, preserve the exposure record and investigate before any reissue.

Use `inventory.restore_production(vault, output, identity, approval)` to
audit the entire private history, including all redundant copies. Keep
the externally recorded approval digest separate from the backup. Routine
verification reads one copy per immutable object and checks the references
in every generation. Schedule complete audits on the independent restore
copy and retain a storage budget for historical snapshots. If metadata
has expired, use `restore_production_for_reissue` with the same arguments
and the authorized signing callback. It returns a fresh private repository
bound to the original checkpoint. It never publishes the recovered bytes.

## Private preview

Use the [locked environment and private paths](rehearse-native-cli.md#locked-environment-and-private-paths)
with production inventory and approval evidence. Omit the rehearsal `root`.
The reviewed signing receipt supplies the Developer ID team or the
Authenticode signer certificate digest for the matching helper. Verify the
OS check on each platform, including a mismatched publisher. Clipboard
pins delivered by the same site still rely on website TLS at first install.

From the repository root use the [locked Python environment](rehearse-native-cli.md#build-and-qualify).
Supply independently reviewed hashes. Set `preview` to a new child of an
existing private directory outside the checkout. On Unix its parent must
belong to you with owner-only access. These commands produce a local review copy only.

```bash
"$py" -B tools/website/native_installers.py --production-preview \
  --vault "$vault" --inventory "$inventory" --approval "$approval" --out "$preview"
RELAVIUM_WEBSITE_ROOT="$preview" node tools/website/smoke.mjs --production-preview
```

A rehearsal root, missing platform or changed installer stops the render.
The current public deployment receiver rejects this archive.

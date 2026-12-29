# Rehearse a native CLI release

[ADR-0276](../decisions/0276-authorize-native-releases-and-updates.md)
and [ADR-0277](../decisions/0277-use-tough-and-python-tuf-for-native-delivery.md)
govern this procedure. It exercises a private release. There is no production
trust root or publishing authority in this path. See the separate
[delivery procedure](native-delivery.md) for the public endpoints and gates.
Keep the [npm workflow](release-a-surface.md) and its existing approval intact.

## Locked environment and private paths

From the repository root, use a disposable Bash shell with CPython 3.13.
Choose an absolute temporary parent outside the checkout. Use the same
shell for the checks below. On Windows use the environment's
`Scripts\python.exe` and an owner-only directory ACL. Use Git Bash for
both the verifier and the [installation rehearsal](../../.github/workflows/native-cli.yml)
on the hosted Windows runners. Confirm that the current user owns newly
created directories. The default elevated PowerShell session can assign
ownership to the Administrators group. If this happens, start a fresh
rehearsal with user-owned scratch storage. Keep the ownership checks enabled.

```bash
set -euo pipefail
umask 077
work="$(mktemp -d "${TMPDIR:-/tmp}/relavium.XXXXXXXX")"
work="$(cd "$work" && pwd -P)"
python3.13 -m venv "$work/tools"
py="$work/tools/bin/python"
if [[ ! -x "$py" ]]; then py="$work/tools/Scripts/python.exe"; fi
"$py" -m pip install --only-binary=:all: --require-hashes -r tools/native-cli/requirements.txt
```

For a preview, replace the angle-bracket values with the approved paths
and the two independently recorded lowercase SHA-256 values from the
private journal. Use a separate work directory and evidence for each
channel. Supply `root` only for a rehearsal. Never substitute a production
root on the command line.

```bash
vault='<absolute-path-to-approved-vault>'
inventory='<64-hex-inventory-identity>'
approval='<64-hex-approval-file-digest>'
root='<absolute-path-to-rehearsal-metadata>/1.root.json'
preview="$work/preview"
[[ -d "$vault" && "$inventory" =~ ^[0-9a-f]{64}$ && "$approval" =~ ^[0-9a-f]{64}$ ]]
```

Keep the vault, journal, repository and restore parent private and owned
by the operator. Use `0700` directories and `0600` private records on POSIX.
Reject links, reparse points and writable shared ancestors. Use a new path
for each preview and restore. Retain required evidence before discarding the
temporary workspace.

## Build and qualify

For a hosted dry run, choose **Release CLI** (`release.yml`) in Actions and
dispatch the reviewed ref. Set `allow_off_main: true` only for a maintainer
rehearsal on a branch outside main. Dispatch is build-only and cannot
request a signing identity. The [release workflow](../../.github/workflows/release.yml)
calls the [private pilot](../../.github/workflows/native-cli.yml) through
`workflow_call`. Its six matrix legs run against
the exact package-test artifact from the current attempt. Each leg consumes
the same archive and validates the source and complete adapter set. Five jobs test updates
with disposable keys. Intel macOS exercises installation and launch only.
The locked signing tools lack an Intel macOS wheel. No job shares signing authority.
The release environment still needs a human review for npm. A pilot result
cannot authorize native publication.

For a local rehearsal, prepare the [payload](../reference/cli/native-distribution.md#local-checks)
through the build step in the same `$work` directory. Use a new tree
without host executables. From the workspace root run

```bash
cd tools/native-cli
"$py" -B -m unittest discover
(cd host && PYTHON="$py" cargo test --locked --lib trust::tests::python_tuf -- --ignored)
"$py" -B rehearse.py --payload "$work/tree"
```

Keep build and test paths short and private. The [exercise](../../tools/native-cli/rehearse.py)
tests the initial candidate followed by **simulated** versions made in separate
trees. It changes the isolated version constant for the patch and adds an
incompatible migration for the next line. It tests interrupted transfer,
two root changes, activation after a lease, local recovery, withdrawal,
stale kits, repair and removal. A final qualification needs real consecutive
candidates, disposable accounts and the [UAT matrix](../roadmap/phases/cli-native-distribution.md#release-rehearsal-and-uat).

## Prepare an approval

1. Freeze the target set, tag, commit, workflow run and attempt. Keep the
   original npm tarball and its digest. Verify the upstream runtime against
   the independent Node signer and pin. Obtain separate release permission
   for redistributing every component and retain the notices and SBOMs.
2. Require a reviewed build profile with an approved embedded public root.
   The release build reads only the reviewed
   `tools/native-cli/host/production/1.root.json` in its source revision.
   This file is intentionally absent until the public root ceremony.
   Use [signing.request](../../tools/native-cli/signing.py) to bind all
   pre-signing bytes. Sign outside build and publishing jobs. Never patch a
   member of the verified npm tarball. Its platform adapter must already have
   the required signature. Compare `build.adapterSha256` with the matching
   `package/dist/native-fs/<target>.node` member of the original npm archive.
   On macOS and Windows use `signing.request(..., signed_output=True)`
   only to review the digest after signing, when keyring bytes may have
   changed. Use the default for all unsigned inputs. Use `seal_signed` with
   independently approved request and final digests plus pinned publisher
   identity. For Linux verify detached helper and archive signatures with
   `verify_linux`. Retain the `SigningReceipt` from the verifier alongside
   the sealed bundle receipt. Use its `checks()` with the remaining test and
   provenance evidence in `Qualification`. Verify the final bytes again
   without access to signing keys.
3. Use [Repository](../../tools/native-cli/repository.py) with public role keys
   and independent signing callbacks. Keep its checkpoint outside the repository.
   The private `Rehearsal` generates ephemeral signers and cannot substitute for
   offline custody. Use `publish` with bundle receipts and bounded plain notes.
   Each channel signs the stable and per-line recommendations. `withdraw` removes
   eligibility, never public history. Use `export_kit` with separately obtained
   helper length and SHA-256. Transfer the helper and both directories together.
4. Pass the evidence per target, exact npm archive and previous inventory to
   [prepare](../../tools/native-cli/inventory.py). Review the resulting digest,
   target list, checks, origin and custody references. Compare the signing
   receipt to the exact helper, package, target, source and attempt. Keep
   each approval with its inventory. Its successor pins the approval digest,
   which the publisher compares with the journal. Changing the attempt
   invalidates approval. Rehearsal references are synthetic. Do not place
   secrets or operator identities in public objects.

## Promote and recover

[Promotion](../../tools/native-cli/promotion.py) has two independent ports.
The [R2 adapter](../../tools/native-cli/r2.py) implements conditional S3
requests and read-back on an isolated TLS test service. The registry port
models the existing npm job and independent registry verification. The tests
never write to Cloudflare or npm. Keep `targets/` and `metadata/` as object
key prefixes and public URL prefixes on separate origins. Use create-only
immutable writes, verify bytes on cold and warm paths, check npm, publish
numbered metadata and advance `metadata/timestamp.json` last using the prior
ETag. Reject redirects, transformed objects and stale metadata.

Preserve the private vault, approval digest and serialized journal outside
the publisher. A lost response needs a positive matching observation. A
missing object alone cannot clear uncertainty. If npm already succeeded,
record that exposure. Reconcile before any retry. Retain exact bytes and use
`restore` with the independently saved root and approved digest into an empty
directory. Never overwrite an active repository with an older timestamp.

If a set expires after an interruption, use `reconcile` to compare approved
bytes on both channels without another write to the distribution services.
Verify every recorded object and the actual timestamp generation. A
confirmed npm publication with the old timestamp still visible needs an
approved renewal of the **same** recommendations. Pass the `partial`
inventory as `previous` when preparing that renewal. Do not republish npm.
If the release stopped before any registry write, retain the original
release inputs and obtain fresh release approval for that same attempt
with `previous` set to the `unpublished` inventory. An unresolved write
blocks either path. Use `restore_for_reissue` for a separately
pinned historical set. Require the original role signatures, independently
stored history and a new signature for every expired role. Root succession
requires both quorums. Review the new inventory and confirm current validity
before promoting it. Never adjust the client clock to accept an expired kit.

Follow [renewal and custody](../roadmap/phases/cli-native-distribution.md#key-custody-and-renewal).
Use `renew` for the due role and its dependent metadata only. Use `rotate`
with the old and replacement quorums. Retest the oldest supported helper.
Alert on missed renewal, declining expiry margin, invalid read-back and
unexpected costs. Do not measure individual users.

## Check the private website

Use the [private preview variables](#locked-environment-and-private-paths) from the workspace root.
On Unix this parent must belong to you with owner-only access. Supply an approved inventory and
the independent SHA-256 of its approval file from the private journal.
The [renderer](../../tools/website/native_installers.py) verifies restoration,
binds the scripts to the approved helper and checks the receiver's archive
rules. It prints the preview archive digest. The rehearsal reads only
`1.root.json` from the working directory of the renderer. Use the original
private metadata directory and the absolute paths set above.

```bash
renderer="$PWD/tools/website/native_installers.py"
[[ "$root" = /*/1.root.json && -f "$root" && ! -L "$root" ]]
(cd "$(dirname "$root")" && "$py" -B "$renderer" --rehearsal \
  --vault "$vault" --inventory "$inventory" --approval "$approval" --out "$preview")
RELAVIUM_WEBSITE_ROOT="$preview" node tools/website/smoke.mjs
```

Run these commands at the workspace root. Supply the local Chromium executable
in `CHROME_BIN` when needed. The rehearsal domain names deliberately do not
resolve. Check download behavior with the isolated installer tests. The
public receiver rejects these extra files. A future go-live needs an
independent review of origins, public pins, OS qualifications and the
[deployment procedure](deploy-website-to-hetzner.md).

## Before connecting a public service

Require independent root custody, a tested recovery copy, signed and
notarized binaries where applicable, verified public certificates, restricted
issuance per bucket and role, explicit denial of deletes, cache tests and
an approved protected promotion job. Keep storage configuration outside the
publisher. No workflow here grants R2 write access. Do not substitute real
credentials into the rehearsal. Confirm the [rollout gates](../roadmap/phases/cli-native-distribution.md#rollout-and-stop-conditions)
before changing the site or publishing a native version.

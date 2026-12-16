# Operate the model catalog

- **Status**: [ADR-0229 manual stable setup](../decisions/0229-publish-signed-setup-metadata-on-request.md) is live. Full seed and scheduled refresh remain subject to ADR-0187.
- **Related**: [Signed model catalog](../reference/shared-core/signed-model-catalog.md), [CLI catalog commands](../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands).

The [public browser](https://catalog.relavium.ai/catalog/) serves the display directory.
Compare the [published provider directory](https://catalog.relavium.ai/catalog/providers.json)
to the reviewed site build after deployment. Relavium reads it for provider
browsing. An operator can move the public origin by configuring `mirror_url`
under `[catalog]` in the user configuration. Refresh the directory from Home
to confirm the new origin serves the same path. Supply the base origin only.
The client appends `/catalog/providers.json` and refuses redirects. The
[catalog reference](../reference/shared-core/signed-model-catalog.md) owns
mirror trust and the signed protocol.

## Check the manual release

Rebuild from `7ce5f5c2d` or a compatible successor before installing
1/4. An earlier development build with the same version string can lose
access to four existing OpenRouter deployments. From a source checkout
use the same executable for all three checks.

```sh
node apps/cli/dist/index.js catalog update
node apps/cli/dist/index.js catalog verify --json
node apps/cli/dist/index.js catalog status
```

For an installed client use `relavium catalog` with the same subcommands.
Check the manifest digest against the
[release receipt](https://github.com/HodeTech/relavium-catalog/tree/development/releases/stable)
and check the selected pin separately. Stable 1/4 has 20 providers, 138
deployments and zero price rows. An explicit pin on 1/3 keeps its 136
deployments selected after downloading 1/4. If you intend to follow the
latest verified generation, check its digest first, run `catalog unpin`
and verify the selected generation again.

Existing catalog-managed OpenRouter connections retain their saved selection.
To add the new models, choose **Home → Providers → OpenRouter → Review catalog update**
and review **Update from catalog?** before saving. Saving the revision
requires a fresh route approval. Complete the destination review, enter
the API key again if prompted and check the account before starting chat.
See [catalog connections](../reference/cli/provider-and-model-management.md#catalog-directory-and-manual-connection).

`catalog export` writes to a new path.
Verify disaster recovery by importing that exchange into a separate home.
Use only the stable pins embedded in the client for this check.

Before the manifest expires, review and sign a higher sequence with the
current authorized publisher. Stage immutable files first, check their
public bytes, check the keys pointer and move the manifest pointer last.
Keep private material offline. Use separate roots for staging. The
[release record](../roadmap/phases/mvp-9/handover-2026-12-15.md#publication)
covers the restricted launch. The remaining operating and seed procedures
also cover qualification for broader authority.

## Take custody

1. Name the publisher owners, a backup with authority to act, and the root
   custodians. Record who can change repository policy, request a signature,
   deploy static metadata or change the domain. Practice restoring those roles
   using the documented recovery process.
2. Verify the stable origin and TLS, accessible mirrors/bundle access,
   source-use conditions, domain recovery and log retention. Establish
   independent staging trust and protected publication.
3. Run the staleness, mismatch, missing object and key loss exercises with
   fixture credentials and archived public metadata. Save the evidence in the
   signed-channel activation record.

## Add or correct a catalog entry

1. Verify the provider and exact deployment, allowed source and effective
   billing facts. Ask for a redacted conformance result with the supported
   protocol, test conditions, capability limits and known failure modes.
   A provider should have a support and correction route.
2. Open a contribution containing the attributable facts and evidence. Preview
   the client effect for fresh and aged views and current old-client versions.
   Route changes need protected review and operator relinking. Paid-to-free,
   credit/unit changes and material decreases require the review in the
   [publication rules](../reference/shared-core/signed-model-catalog.md#authority-and-publication).
3. Have the protected job produce a candidate and verify it with the client
   verifier. Run the staging matrix for first run, current refresh, offline
   bundle and unsupported client version. Compare the expected accepted,
   pending and refused changes.
4. Promote the complete generation. Confirm new and previous generations'
   immutable artifacts resolve from the production origin before testing
   the mutable pointer. Check the stable client status, two regional reads
   and the visible update on an installed client. Record publication time,
   generation, signer and verification result.
5. Retain the source, authority and evidence used for the change. Keep unsupported
   or retired records at the qualified publication state so history remains
   explainable. Send back a source or compatibility requirement for incomplete
   submissions.

## Compare before changing the client

In the reviewed catalog checkout, use Python 3.11 or newer and Node.js
22.13 or newer. Use Linux x64 with Node.js 22.23.5 to reproduce the
[compressed reference](../roadmap/phases/mvp-9/implementation-log.md#publisher-reproduction).
Keep reports
outside both working trees. Use the
[reviewed contract](../roadmap/phases/mvp-9/implementation-log.md#initial-integration)
and the publisher CLI reference in `docs/reference/publisher-cli.md` there.

```bash
review="$(mktemp -d)"
python3 -B scripts/compare_catalog.py curation > "$review/baseline.json"
python3 -B scripts/compare_catalog.py curation --require-ready \
  --seed "$exchange" "$trusted_roots" "$client_version" > "$review/readiness.json"
```

Use an independently authorized offline exchange, public trust roots and
the target reader version for the second command. Without them, run the
strict command without `--seed` and expect a hold. Exit 0 on the first
command means the baseline reproduced. Inspect `connectionChanges` even
for destinations without a model. Check the exact identities of added
claims, withdrawn deployments, proof changes, unsupported rates and setup
drift. Exit 1 requires review. Exit 2 indicates the comparison failed.
Neither report authorizes signing or automatic client installation.

On reader rollback, check for `upgrade_required` from `catalog status`.
Record the accepted epoch, manifest sequence, minimum import sequence and
any retained pin. Follow the [recovery procedure](../reference/shared-core/signed-model-catalog.md#recovering-after-a-reader-upgrade)
before changing the pin. Do not discard a learned minimum to install an
older exchange.

## Regenerate packaged connection proposals

Use Python 3.11 or newer and the normalizer from a clean, reviewed publisher
checkout. The artifact carries setup data. Production prices go through the
signed publisher workflow above.

Set `catalog_checkout` to the publisher checkout, `pages_commit` to the
reviewed Pages commit and `reviewed_pages_json` to the JSON asset named by
that commit's Pages index. From the Relavium repository, run the following
in a shell. The temporary directory keeps a failed generation from
truncating the checked-in artifact.

```sh
(
  set -eu
  publisher_commit=$(git -C "$catalog_checkout" rev-parse HEAD)
  scratch=$(mktemp -d)
  trap 'rm -r "$scratch"' EXIT
  (cd "$catalog_checkout" && python3 -B scripts/normalize_catalog.py curation staging 1 1) > "$scratch/candidate.json"
  node tools/catalog-connection-proposals/generate.mjs "$scratch/candidate.json" "$publisher_commit" \
    "$reviewed_pages_json" "$pages_commit" > "$scratch/setup.ts"
  cp "$scratch/setup.ts" apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts
)
```

The generator selects the exact provider, route and model triples in the reviewed
Pages data. Review the generated destinations, authentication modes and model declarations.
Reconcile the shipped directory with the reviewed public listing. Run the
provider setup and signed catalog tests before committing the refreshed data.
[Provider and model management](../reference/cli/provider-and-model-management.md#catalog-directory-and-manual-connection)
owns how the setup proposals are used.

## Respond to an incident

| Report | First response | Recovery proof |
|---|---|---|
| Broken pointer, stale mirror, partial deploy or cache inconsistency | Compare the reported generation and origin against an independent verification. Restore availability of immutable referenced files and enforce revalidation. | A new client and a previously installed client verify a complete result or visibly retain an authorized local view. |
| Wrong rate or model metadata | Determine the provider, deployment, meter, affected range and decision state. Publish a reviewed correction under a newer generation. | The candidate's diff and client decision account for the affected rates. Old runs retain their basis. |
| Unauthorized route or compromised feed signer | Suspend publication. Convene root custodians to revoke the affected authorization and publish a verified recovery under the approved epoch. | Fresh requests cannot use revoked generations. An old and a current compatible client recover through the documented trust chain. |
| Offline, blocked or restricted network | Provide a verified bundle through the documented operator channel. Point to catalog status, compatible age and explicit pin scope. | The local client imports without a network dependency. A stale/revoked view fails safely when required. |
| Stale client or lost root threshold | Identify the oldest compatible trusted build and approved recovery path; escalate to the release owner where a new trust root needs distribution. | The updated client verifies the intended origin and seed and can recover from the older data boundary. |

A correction uses durable catalog versions rather than mutating immutable
published paths. Credential-bearing operational evidence stays in its approved
custody system. Share customer-facing impact and recovery through authorized
incident channels using generation, dates, public model identifiers, affected
billing units and redacted error classes.

## Run the operating trial

Count proposed and accepted changes, false proposals, unavailable sources,
human time, missed prices/launches, age and propagation. Inspect root/key expiry
and restoration at each scheduled rehearsal. Review any unusually stale
provider row. Compare the results with the [MVP-9 evidence plan](../roadmap/phases/mvp-9.md#acceptance-and-evidence).

During the four-week trial, log each evidence arrival, human review start
and end, promotion, and successful verification by the reference clients.
Check public updates daily. Test the first and last approved generation
from two distinct networks or regions, and age a mirror to exercise the
unconditional recheck. Measure the 24-hour response target from the time
qualified launch or increase evidence reaches the publisher. Use a proposed
budget of six owner-hours per week for routine maintenance. Record exceptions
and the response to any observed price/capability drift.

Use reviewed manual signing and publication if automatic promotion has no
qualification. If routine maintenance exceeds that budget for two of the four
weeks or leaves known material changes past the response target, qualify a
smaller support set or add an accountable backup before promotion. Write down
the owner, the declared provider coverage, unresolved sources and the correction
cadence. Both operating modes use the same verification, provenance and policy.

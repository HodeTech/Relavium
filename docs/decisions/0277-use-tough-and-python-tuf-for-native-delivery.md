# ADR-0277: Use tough and python-tuf for native delivery

- **Status**: Accepted
- **Date**: 2026-12-27
- **Related**: [native authorization](0276-authorize-native-releases-and-updates.md), [host boundary](0275-install-a-private-cli-runtime-per-platform.md), [dependency principle](../standards/architectural-principles.md#9-build-in-house-minimize-third-party-dependencies), [toolchain](../tech-stack.md)

## Context

The first install has no Node runtime. A release must also be verifiable
independently of the client. The [publication order](../roadmap/phases/cli-native-distribution.md#promotion-order)
depends on conditional writes and recovery after an uncertain result.

## Decision

Use [tough](https://docs.rs/tough/) to verify TUF repositories in the Rust
delivery helper. Use its transport interface with reqwest, rustls and
platform trust, Tokio, async-trait, bytes, futures and url for bounded
streaming from fixed origins. Keep the standard expiration checks.
Use filesystem space checks before fetching. Keep all dependencies locked.
Do not delegate origin policy to a general redirect handler or trust
arbitrary filesystem URLs. A JavaScript verifier would need a second
bootstrap runtime. A new verifier would duplicate the TUF trust algorithm.

Use [python-tuf](https://theupdateframework.readthedocs.io/) with
securesystemslib and cryptography in separate operator tools. Use boto3
and botocore for the [R2 S3 API](https://developers.cloudflare.com/r2/api/s3/).
These libraries provide independent metadata generation and existing
request signing. A sync command cannot enforce per-object preconditions and
timestamp ordering. Keep Python and storage credentials out of clients.
Use disposable keys in rehearsals. Production needs independent signing
custody and a separately approved embedded root and origins.

## Consequences

### Positive

- One verifier covers online, offline and cached authorization.
- Cross-implementation tests can catch incompatible metadata before publication.

### Negative

- TLS and signing dependencies add build cost and license obligations.
  Check the locked graph and notices for each target. Test offline startup
  separately from network operations.
- Upstream defaults can change. Rehearse expiry, replay, rotation, withdrawal
  and interrupted writes on dependency changes. Block promotion on any gap.

// ADR-0121. Keep all artifact data outside the credential and HTTP boundaries.
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { originFromEnvironment } from './binding.mjs';
import { boundedFile, directory, verifyPackageArtifact } from './package-artifact.mjs';
import { verifyReleaseEvidence } from './release-evidence.mjs';
import {
  isReleaseRef,
  repository,
  repositoryId,
  ReleaseGuardError,
  requireProof,
} from './release-policy.mjs';

export { ReleaseGuardError };

function requireArtifactShape(path) {
  let names;
  try {
    names = directory(path);
  } catch {
    throw new ReleaseGuardError('ARTIFACT_UNREADABLE');
  }
  requireProof(!names.includes('release-binding-receipt.json'), 'RELEASE_CUSTODY_UNAVAILABLE');
  requireProof(names.includes('package-test-receipt.json'), 'RELEASE_CANDIDATE_REQUIRED');
}

function requireTagPush(env) {
  requireProof(
    env.GITHUB_ACTIONS === 'true' &&
      env.GITHUB_REPOSITORY === repository &&
      env.GITHUB_REPOSITORY_ID === String(repositoryId) &&
      env.GITHUB_WORKFLOW === 'Release CLI' &&
      env.GITHUB_JOB === 'publish' &&
      env.GITHUB_EVENT_NAME === 'push' &&
      env.GITHUB_REF_TYPE === 'tag' &&
      env.GITHUB_REF_PROTECTED === 'true' &&
      env.RELEASE_CREATED === 'true' &&
      env.RELEASE_DELETED === 'false' &&
      env.RELEASE_FORCED === 'false' &&
      isReleaseRef(env.GITHUB_REF),
    'TAG_PUSH_REQUIRED',
  );
  const source = env.GITHUB_SHA;
  requireProof(
    typeof source === 'string' &&
      /^[0-9a-f]{40}$/u.test(source) &&
      env.GITHUB_WORKFLOW_REF === `${repository}/.github/workflows/release.yml@${env.GITHUB_REF}` &&
      env.GITHUB_WORKFLOW_SHA === source &&
      env.ADMITTED_SOURCE === source,
    'SOURCE_MISMATCH',
  );
  // A retry of publish alone can inherit a successful upstream job from an older attempt.
  requireProof(
    (env.NATIVE_ENABLED === 'false' && env.NATIVE_STAGE_ATTEMPT === '') ||
      (env.NATIVE_ENABLED === 'true' &&
        /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ATTEMPT) &&
        env.NATIVE_STAGE_ATTEMPT === env.GITHUB_RUN_ATTEMPT),
    'NATIVE_STAGE_REQUIRED',
  );
  return source;
}

function checkedArtifact(path, env, source) {
  try {
    const origin = originFromEnvironment(env);
    const pin = fileURLToPath(new URL('../../.nvmrc', import.meta.url));
    const nodeMajor = Number(boundedFile(pin, 20).toString('utf8').trim());
    const receipt = verifyPackageArtifact(path, { source, origin, nodeMajor });
    requireProof(
      receipt.origin.kind === 'github' &&
        env.RELEASE_ARTIFACT ===
          `relavium-tarball-${receipt.origin.runId}-${receipt.origin.runAttempt}` &&
        receipt.tarballSha256 === env.RELEASE_DIGEST &&
        env.GITHUB_REF === `refs/tags/v${receipt.packageVersion}`,
      'ARTIFACT_MISMATCH',
    );
    return {
      tag: `v${receipt.packageVersion}`,
      source,
      runId: receipt.origin.runId,
      packAttempt: receipt.origin.runAttempt,
      attempt: env.GITHUB_RUN_ATTEMPT,
      digest: receipt.tarballSha256,
      tarball: receipt.tarball,
    };
  } catch {
    throw new ReleaseGuardError('ARTIFACT_MISMATCH');
  }
}

// The Ubuntu publishing job uses the npm bundled with setup-node.
function npmVersion() {
  const bin = dirname(process.execPath);
  const npm = resolve(bin, '../lib/node_modules/npm');
  requireProof(realpathSync(join(bin, 'npm')) === join(npm, 'bin/npm-cli.js'), 'NPM_VERSION');
  const manifest = JSON.parse(boundedFile(join(npm, 'package.json'), 128 * 1024).toString('utf8'));
  requireProof(manifest.name === 'npm' && typeof manifest.version === 'string', 'NPM_VERSION');
  return manifest.version;
}

function requirePublisher(env, version) {
  requireProof(
    !env.NODE_AUTH_TOKEN &&
      !env.NPM_TOKEN &&
      !env.NPM_ID_TOKEN &&
      env.ACTIONS_ID_TOKEN_REQUEST_TOKEN &&
      env.ACTIONS_ID_TOKEN_REQUEST_URL,
    'TRUSTED_PUBLISHER_REQUIRED',
  );
  requirePublishingNpm(version);
}

// Exercise the identical dependency-free check on manual rehearsals, without OIDC.
export function requirePublishingNpm(version = npmVersion) {
  try {
    const result = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version());
    const [major, minor, patch] = result?.slice(1).map(Number) ?? [];
    requireProof(
      major > 11 || (major === 11 && (minor > 5 || (minor === 5 && patch >= 1))),
      'NPM_VERSION',
    );
  } catch {
    throw new ReleaseGuardError('NPM_VERSION');
  }
}

// Synchronous local checks also protect callers that only validate the directory.
export function requireReleaseCandidate(
  path,
  env = process.env,
  request = globalThis.fetch,
  version = npmVersion,
) {
  requireArtifactShape(path);
  const source = requireTagPush(env);
  const candidate = checkedArtifact(path, env, source);
  requirePublisher(env, version);
  return verifyReleaseEvidence(candidate, env.GITHUB_TOKEN, request);
}

// Positive server-side evidence for ADR-0121. No URL, error text or credential comes from a package.
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import { repository, repositoryId, requireProof, ReleaseGuardError } from './release-policy.mjs';

const checkName = 'lint · typecheck · test';
export const packName = 'build + pack the tarball';
export const uploadName = 'Upload the public tarball and package-test receipt';
const positiveId = (value) => Number.isSafeInteger(value) && value > 0;

async function boundedJson(response) {
  requireProof(response.status === 200 && response.body, 'GITHUB_UNAVAILABLE');
  const parts = [];
  let length = 0;
  for await (const bytes of response.body) {
    length += bytes.length;
    requireProof(length <= 4 * 1024 * 1024, 'GITHUB_UNAVAILABLE');
    parts.push(bytes);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
}

function githubReader(token, request) {
  requireProof(typeof token === 'string' && token.length > 0, 'GITHUB_UNAVAILABLE');
  return async (path) => {
    try {
      const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      return await boundedJson(response);
    } catch {
      throw new ReleaseGuardError('GITHUB_UNAVAILABLE');
    }
  };
}

function only(result, key, code) {
  const entries = result?.[key];
  requireProof(
    result?.total_count === 1 && Array.isArray(entries) && entries.length === 1 && entries[0],
    code,
  );
  return entries[0];
}

async function checkMainCi(read, source) {
  const runs = await read(
    `actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${source}&per_page=2`,
  );
  const run = only(runs, 'workflow_runs', 'MAIN_CI_REQUIRED');
  requireProof(
    run.path === '.github/workflows/ci.yml' &&
      run.event === 'push' &&
      run.head_branch === 'main' &&
      run.head_sha === source &&
      run.repository?.id === repositoryId &&
      run.head_repository?.id === repositoryId &&
      positiveId(run.id) &&
      positiveId(run.check_suite_id) &&
      run.status === 'completed' &&
      run.conclusion === 'success',
    'MAIN_CI_REQUIRED',
  );
  const checks = await read(
    `check-suites/${run.check_suite_id}/check-runs?check_name=${encodeURIComponent(checkName)}&filter=latest&per_page=2`,
  );
  const job = only(checks, 'check_runs', 'CI_CHECK_REQUIRED');
  requireProof(
    job.name === checkName &&
      job.head_sha === source &&
      job.app?.slug === 'github-actions' &&
      job.check_suite?.id === run.check_suite_id &&
      positiveId(job.id) &&
      job.details_url === `https://github.com/${repository}/actions/runs/${run.id}/job/${job.id}` &&
      job.status === 'completed' &&
      job.conclusion === 'success',
    'CI_CHECK_REQUIRED',
  );
}

async function checkRef(read, { tag, source }) {
  const comparison = await read(`compare/${source}...main?per_page=1`);
  requireProof(
    ['identical', 'ahead'].includes(comparison?.status) &&
      comparison.merge_base_commit?.sha === source,
    'MAIN_ANCESTRY',
  );
  const current = await read(`git/ref/tags/${tag}`);
  requireProof(current?.ref === `refs/tags/${tag}`, 'TAG_CHANGED');
  let target = current.object;
  if (target?.type === 'tag') {
    requireProof(
      typeof target.sha === 'string' && /^[a-f0-9]{40}$/u.test(target.sha),
      'TAG_CHANGED',
    );
    const annotation = await read(`git/tags/${target.sha}`);
    requireProof(annotation?.tag === tag && annotation.sha === target.sha, 'TAG_CHANGED');
    target = annotation.object;
  }
  requireProof(target?.type === 'commit' && target.sha === source, 'TAG_CHANGED');
}

function proveNoPriorUpload(pack) {
  requireProof(Array.isArray(pack.steps), 'PACK_HISTORY');
  if (pack.conclusion === 'skipped' && pack.steps.length === 0) return;
  const uploads = pack.steps.filter((step) => step?.name === uploadName);
  requireProof(
    ['skipped', 'cancelled', 'failure'].includes(pack.conclusion) &&
      uploads.length === 1 &&
      uploads[0].status === 'completed' &&
      uploads[0].conclusion === 'skipped',
    'PACK_HISTORY',
  );
}

// Prior attempts include skipped jobs. A runner outage before pack can be retried.
// Missing jobs, partial step history or an uncertain upload cannot authorize a repack.
async function checkFirstPack(read, { runId, packAttempt, source }) {
  for (let attempt = 1; attempt < Number(packAttempt); attempt++) {
    const result = await read(`actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`);
    requireProof(
      Array.isArray(result?.jobs) && result.total_count === result.jobs.length,
      'PACK_HISTORY',
    );
    const packs = result.jobs.filter((job) => job?.name === packName);
    const [pack] = packs;
    requireProof(
      packs.length === 1 &&
        pack.status === 'completed' &&
        positiveId(pack.run_id) &&
        String(pack.run_id) === runId &&
        pack.run_attempt === attempt &&
        pack.head_sha === source,
      'PACK_HISTORY',
    );
    proveNoPriorUpload(pack);
  }
}

async function requiredReviewers(read) {
  const environment = await read('environments/release');
  const rules = environment?.protection_rules;
  const policy = environment?.deployment_branch_policy;
  requireProof(
    environment?.name === 'release' &&
      positiveId(environment.id) &&
      policy?.custom_branch_policies === true &&
      policy.protected_branches === false &&
      Array.isArray(rules),
    'RELEASE_ENVIRONMENT',
  );
  const reviewers = rules.find((rule) => rule?.type === 'required_reviewers')?.reviewers;
  requireProof(Array.isArray(reviewers) && reviewers.length > 0, 'RELEASE_ENVIRONMENT');
  const policies = await read('environments/release/deployment-branch-policies?per_page=2');
  const tags = only(policies, 'branch_policies', 'RELEASE_ENVIRONMENT');
  requireProof(tags.type === 'tag' && tags.name === 'v*', 'RELEASE_ENVIRONMENT');
  return { id: environment.id, reviewers };
}

async function checkQualification(read, { runId, attempt, tag, source, digest }) {
  const { id, reviewers } = await requiredReviewers(read);
  const history = await read(`actions/runs/${runId}/approvals`);
  const prefix = `Qualified Web and network MCP ${tag} ${source} ${digest} attempt ${attempt} evidence `;
  requireProof(
    Array.isArray(history) &&
      history.some(
        (review) =>
          review?.state === 'approved' &&
          positiveId(review.user?.id) &&
          reviewers.some((item) => item?.type === 'User' && item.reviewer?.id === review.user.id) &&
          Array.isArray(review.environments) &&
          review.environments.some((item) => item?.id === id && item.name === 'release') &&
          typeof review.comment === 'string' &&
          review.comment.startsWith(prefix) &&
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(review.comment.slice(prefix.length)),
      ),
    'NETWORK_PROFILES_UNQUALIFIED',
  );
}

async function checkRegistry(tag, request) {
  try {
    const response = await request(`https://registry.npmjs.org/relavium/${tag.slice(1)}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    requireProof(response.status === 404, 'CHECK_REGISTRY');
  } catch {
    throw new ReleaseGuardError('CHECK_REGISTRY');
  }
}

export async function verifyReleaseEvidence(candidate, token, request) {
  const read = githubReader(token, request);
  await checkFirstPack(read, candidate);
  await checkQualification(read, candidate);
  await checkRegistry(candidate.tag, request);
  await checkMainCi(read, candidate.source);
  await checkRef(read, candidate);
  return { qualified: true, tarball: candidate.tarball };
}

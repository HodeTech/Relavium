import { isolatedGitEnvironment } from './process.mjs';
import { isMainModule, resolveGit } from '../ci/tool-entry.mjs';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boundedFile, directory, verifyPackageArtifact } from './package-artifact.mjs';
import {
  aggregateConsumers,
  originFromEnvironment,
  PackageBindingError,
  requirePackageJobResults,
} from './binding.mjs';

/** @param {string[]} args @param {Record<string, string | undefined>} environment */
export function runAggregate(args, environment) {
  if (args.length !== 2 || !args[0] || !args[1]) throw new PackageBindingError('ARGUMENTS');
  const artifactDirectory = resolve(args[0]);
  const reportsDirectory = resolve(args[1]);
  const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const source =
    environment.RELAVIUM_PACKAGE_SOURCE_SHA ??
    execFileSync(
      resolveGit(process.env, repository),
      ['--no-replace-objects', 'rev-parse', 'HEAD'],
      {
        cwd: repository,
        env: isolatedGitEnvironment(),
        encoding: 'utf8',
        timeout: 10000,
        maxBuffer: 4096,
      },
    ).trim();
  const runtime = boundedFile(join(repository, '.nvmrc'), 20).toString('utf8').trim();
  if (!/^\d+$/u.test(runtime)) throw new PackageBindingError('RUNTIME');
  const expected = {
    source,
    origin: originFromEnvironment(environment),
    nodeMajor: Number(runtime),
  };
  requirePackageJobResults(JSON.parse(environment.RELAVIUM_PACKAGE_JOB_RESULTS ?? 'null'));
  const receipt = verifyPackageArtifact(artifactDirectory, expected);
  const folders = directory(reportsDirectory);
  if (folders.length !== 4) throw new PackageBindingError('REPORT_COUNT');
  const reports = folders.map((folder) => {
    if (!/^[A-Za-z0-9_-]{1,100}$/u.test(folder)) throw new PackageBindingError('REPORT_DIRECTORY');
    const path = join(reportsDirectory, folder);
    const names = directory(path, 1);
    if (names.length !== 1 || names[0] !== 'installed-consumer.json')
      throw new PackageBindingError('REPORT_FILES');
    return JSON.parse(boundedFile(join(path, names[0]), 512 * 1024).toString('utf8'));
  });
  const result = aggregateConsumers(receipt, reports, expected);
  if (expected.origin.kind === 'github' && expected.origin.workflow === 'Release CLI') {
    writeReleaseResult(result, expected.origin, environment);
  }
  return result;
}

/**
 * Only use the validated aggregate and the current job's origin. A retried
 * aggregate can consume earlier receipts from this run.
 * @param {ReturnType<typeof aggregateConsumers>} result
 * @param {Extract<import('./binding.mjs').Origin, { kind: 'github' }>} origin
 * @param {Record<string, string | undefined>} environment
 */
function writeReleaseResult(result, origin, environment) {
  const { GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: summary } = environment;
  if (!outputs || !summary) throw new PackageBindingError('RELEASE_OUTPUTS');
  const { packageVersion, source, tarballSha256: digest } = result;
  const lines = [
    '## Installed CLI checks passed',
    '',
    `- Package \`relavium@${packageVersion}\``,
    `- Commit \`${source}\``,
    `- SHA-256 \`${digest}\``,
    '',
  ];
  if (origin.event === 'push') {
    lines.push(
      'Before approving the release, verify all release prerequisites and production Web and network MCP qualification for these exact bytes.',
      'Use this approval comment. Replace `<record>` with the non-sensitive evidence ID.',
      'On a retry, update the attempt to the current run attempt and recheck the original digest.',
      '',
      '```text',
      `Qualified Web and network MCP v${packageVersion} ${source} ${digest} attempt ${origin.runAttempt} evidence <record>`,
      '```',
    );
  } else {
    lines.push('Dry run only. This run cannot publish.');
  }
  appendFileSync(summary, lines.join('\n') + '\n');
  appendFileSync(outputs, `digest=${digest}\n`);
}

if (isMainModule(import.meta.url)) {
  try {
    console.log(JSON.stringify(runAggregate(process.argv.slice(2), process.env)));
  } catch (error) {
    console.error(
      error instanceof PackageBindingError
        ? error.message
        : 'CLI package aggregation refused: INPUT_INVALID',
    );
    process.exitCode = 1;
  }
}

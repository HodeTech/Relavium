import { clearTimeout, setTimeout } from 'node:timers';
import { readBoundedText } from '../ci/bounded-io.mjs';
import { template, grade } from './score.mjs';

// No service access, path arguments or raw provider output in diagnostics.
try {
  const [action, route, ...rest] = process.argv.slice(2);
  if (rest.length || !['guided', 'keyed', 'answers'].includes(route))
    throw new Error('Invalid qualification input.');
  if (action === 'template') process.stdout.write(JSON.stringify(template(route), null, 2) + '\n');
  else if (action === 'score') {
    if (process.stdin.isTTY) throw new Error('Invalid qualification input.');
    const timer = setTimeout(() => process.stdin.destroy(new Error('Input timed out.')), 30_000);
    let record;
    try {
      record = JSON.parse(await readBoundedText(process.stdin, 4 * 1024 * 1024));
    } finally {
      clearTimeout(timer);
    }
    if (record?.route !== route) throw new Error('Invalid qualification input.');
    const report = grade(record);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (!report.thresholdsMet) process.exitCode = 1;
  } else throw new Error('Invalid qualification input.');
} catch {
  process.stderr.write(
    'Invalid arguments or incomplete record. Use template or score with guided, keyed or answers. See tools/web-qualification/README.md.\n',
  );
  process.exitCode = 2;
}

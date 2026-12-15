import { readFileSync } from 'node:fs';
import { template, grade } from './score.mjs';

// No service access, path arguments or raw provider output in diagnostics.
try {
  const [action, route, ...rest] = process.argv.slice(2);
  if (rest.length || !['guided', 'keyed', 'answers'].includes(route)) throw new Error();
  if (action === 'template') process.stdout.write(JSON.stringify(template(route), null, 2) + '\n');
  else if (action === 'score') {
    const record = JSON.parse(readFileSync(0, 'utf8'));
    if (record?.route !== route) throw new Error();
    const report = grade(record);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (!report.thresholdsMet) process.exitCode = 1;
  } else throw new Error();
} catch {
  process.stderr.write(
    'Invalid arguments or incomplete record. Use template or score with guided, keyed or answers. See tools/web-qualification/README.md.\n',
  );
  process.exitCode = 2;
}

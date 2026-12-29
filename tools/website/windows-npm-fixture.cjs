// Offline npm stand-in for the disposable Windows installer test. Keep the
// real launcher, CLI, database and history. Never ship this in a download.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const workspace = fs.readFileSync(
  path.join(path.dirname(process.argv[1]), 'workspace.txt'),
  'utf8',
);
const driver = path.join(workspace, 'node_modules/better-sqlite3');
const binding = 'build/Release/better_sqlite3.node';
const [op, ...args] = process.argv.slice(2);
if (op === 'config') {
  assert.deepEqual(args, ['get', 'ignore-scripts', 'strict-allow-scripts', 'allow-scripts']);
  console.log('ignore-scripts=' + (process.env.npm_config_ignore_scripts || 'false'));
  console.log('strict-allow-scripts=false');
  console.log('allow-scripts=');
} else if (op === 'rebuild') {
  assert.equal(args[0], './node_modules/better-sqlite3');
  // Windows locks a loaded DLL. SELECT 1 must load this stage's copy so a
  // probe running in the installer itself would prevent busy-switch cleanup.
  const destination = path.join(args[0], binding);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(driver, binding), destination, fs.constants.COPYFILE_EXCL);
} else {
  assert.equal(op, 'install');
  assert.ok(args.includes('relavium@latest') && args.includes('--ignore-scripts'));
  assert.equal(args[args.indexOf('--prefix') + 1], process.cwd());
  const packages = {};
  function stage(name, source, entry, contents) {
    const folder = 'node_modules/' + name;
    const { version } = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
    fs.mkdirSync(path.dirname(path.join(folder, entry)), { recursive: true });
    fs.writeFileSync(path.join(folder, entry), contents);
    const manifest =
      name === 'relavium'
        ? { name, version, bin: { relavium: entry }, type: 'module' }
        : { name, version, main: entry };
    fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify(manifest));
    packages[folder] = {
      version,
      integrity: 'sha512-' + 'A'.repeat(86) + '==',
      resolved: 'https://registry.npmjs.org/' + name + '/-/' + name + '-' + version + '.tgz',
    };
  }
  const cli = pathToFileURL(path.join(workspace, 'dist/index.js')).href;
  stage('relavium', workspace, 'dist/index.js', 'import ' + JSON.stringify(cli) + ';');
  stage(
    'better-sqlite3',
    driver,
    'index.js',
    `const Database = require(${JSON.stringify(driver)});
module.exports = class extends Database {
  constructor(file) { super(file, {nativeBinding: require.resolve('./${binding}')}); }
};`,
  );
  fs.writeFileSync('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages }));
}

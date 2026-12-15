// Run with an installed Chrome and a built @relavium/core. All site requests stay on loopback.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { buildRunPlan, parseWorkflow } from '../../packages/core/dist/index.js';

const read = (path) => readFileSync(path, 'utf8');
const hello = parseWorkflow(read('site/hello.relavium.yaml'));
assert.deepEqual(buildRunPlan(hello).order, ['start', 'greet', 'out']);
const quickStart = read('README.md').match(/\x60{3}yaml\n([\s\S]*?)\x60{3}/);
assert.deepEqual(hello, parseWorkflow(quickStart[1]), 'README and downloadable workflow drifted');

// Exercise the shipped pages under their CSP, without enabling external scripts or connections.
const caddy = read('infra/hetzner/website-preview.caddy');
const policy = caddy.match(/header Content-Security-Policy "([^"]+)"/)[1];
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const site = new Map();
for (const path of readdirSync('site', { recursive: true, withFileTypes: true })) {
  if (!path.isFile() || !types[extname(path.name)]) continue;
  const name = join(path.parentPath, path.name);
  site.set(name.slice('site'.length), readFileSync(name));
}
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  const key = pathname === '/' ? '/index.html' : pathname;
  const file = site.has(key) ? key : '/404.html';
  res.writeHead(file === '/404.html' ? 404 : 200, {
    'Content-Type': types[extname(file)],
    'Content-Security-Policy': policy,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(site.get(file));
});

// Chrome DevTools Protocol over inherited pipes. No TCP debugging listener, shared user
// profile, remote service or browser automation dependency.
function connect(chrome) {
  const events = new EventEmitter();
  const errors = [];
  let pending = '';
  let serial = 0;
  chrome.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    const parts = (pending + chunk).split('\0');
    pending = parts.pop();
    for (const part of parts) {
      const message = JSON.parse(part);
      const { id, method, params } = message;
      if (
        method === 'Runtime.exceptionThrown' ||
        (method === 'Runtime.consoleAPICalled' && params.type === 'error') ||
        (method === 'Log.entryAdded' && params.entry.source === 'security')
      )
        errors.push(params);
      if (method === 'Browser.downloadProgress' && params.state === 'inProgress') continue;
      events.emit(id ? String(id) : method, message);
    }
  });
  const signal = AbortSignal.timeout(45000);
  const wait = (event) => once(events, event, { signal });
  async function send(method, params = {}, sessionId) {
    const id = ++serial;
    const result = wait(String(id));
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    const [response] = await result;
    if (response.error) throw Error(response.error.message);
    return response.result;
  }
  return { send, wait, errors };
}

// This function runs in the unmodified document. Check every locale and default scenario,
// including nested inline links and the human gate. Download one real file below.
function exercise({ document, Event, localStorage }, pageText) {
  function check(ok, message) {
    if (!ok) throw Error(message);
  }
  const find = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const choose = (selector, value) => {
    find(selector).value = value;
    find(selector).dispatchEvent(new Event('change'));
  };
  function slotsFor(value) {
    return [...value.matchAll(/\{(\d+)\}/g)]
      .map((m) => Number(m[1]))
      .sort((left, right) => left - right);
  }
  check(
    String(slotsFor('{7}{10}{8}{3}{0}{1}{6}{9}{2}{4}{5}')) === '0,1,2,3,4,5,6,7,8,9,10',
    'translation slot ordering',
  );
  const ids = all('[id]').map((el) => el.id);
  check(ids.length === new Set(ids).size, 'duplicate id');
  for (const link of all('[href^="#"]'))
    check(ids.includes(link.getAttribute('href').slice(1)), 'missing anchor');
  for (const node of all('[data-i18n],[data-label]')) {
    const key = node.dataset.i18n ?? node.dataset.label;
    for (const [lang, text] of Object.entries(pageText)) {
      check(text[key], lang + ' missing ' + key);
      if (node.dataset.label) continue;
      const slots = slotsFor(text[key]);
      check(
        String(slots) === String([...node.children].map((_, i) => i)),
        lang + ' slots in ' + key,
      );
    }
  }
  check(document.documentElement.lang === 'tr', 'shared language lost');
  if (find('.recovery')) {
    check(!localStorage.getItem('relavium.site.language'), 'shared link wrote storage');
    find('.recovery a').click();
    return;
  }
  check(find('#motion').hidden, 'reduced motion');
  const examples = [];
  for (const code of ['en', 'tr', 'de', 'fr', 'ar', 'zh']) {
    choose('#language', code);
    check(document.documentElement.lang === (code === 'zh' ? 'zh-Hans' : code), 'wrong language');
    check(document.documentElement.dir === (code === 'ar' ? 'rtl' : 'ltr'), 'wrong direction');
    check(localStorage.getItem('relavium.site.language') === code, 'selection not saved');
    for (const task of all('.tasks button')) {
      task.click();
      find('#run').click();
      check(all('#log li').length === 3 && !find('#cancel').hidden, 'approval missing');
      find('#run').click();
      check(all('#log li').length === 4 && find('#cancel').hidden, 'approval did not complete');
      find('#show-yaml').click();
      check(
        find('dialog').open && find('#download-yaml').href.startsWith('blob:'),
        'missing download',
      );
      examples.push([find('#filename').textContent, find('#yaml').textContent]);
      find('dialog button').click();
    }
  }
  choose('#writer', 'gemini-4-neon');
  find('#run').click();
  choose('#language', 'ar');
  check(
    find('#writer').value === 'gemini-4-neon' && all('#log li').length === 3,
    'lost review state',
  );
  find('#cancel').click();
  check(all('#log li').length === 4 && find('#cancel').hidden, 'reject did not finish');
  find('#show-yaml').click();
  const yaml = find('#yaml').textContent;
  choose('#language', 'en');
  check(yaml !== find('#yaml').textContent, 'stale dialog');
  return examples;
}

async function run({ send, wait, errors }, directory, url) {
  await send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: directory,
    eventsEnabled: true,
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const evaluate = async (expression) => {
    const result = await page('Runtime.evaluate', {
      expression,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception.description);
    return result.result.value;
  };
  await page('Page.enable');
  await page('Runtime.enable');
  await page('Log.enable');
  await page('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  const loaded = wait('Page.loadEventFired');
  await page('Page.navigate', { url: url + '/missing/page?lang=tr' });
  await loaded;
  assert.equal(await evaluate('document.body.className'), 'not-found');
  const recovered = wait('Page.loadEventFired');
  const script = '(' + exercise + ')(window,pageText)';
  await evaluate(script);
  await recovered;
  assert.equal(await evaluate('location.pathname'), '/');
  const examples = await evaluate(script);
  assert.equal(examples.length, 18);
  const names = ['release-notes', 'research-brief', 'support-reply'];
  for (const [i, [file, yaml]] of examples.entries()) {
    assert.equal(file, names[i % 3] + '.relavium.yaml');
    const plan = buildRunPlan(parseWorkflow(yaml));
    assert.equal(plan.workflowId, names[i % 3]);
    assert.deepEqual(plan.order, ['start', 'gather', 'draft', 'review', 'approve', 'final', 'out']);
  }
  const expected = await evaluate('document.querySelector("#yaml").textContent');
  assert.equal(await evaluate('document.querySelector("#download-yaml").protocol'), 'blob:');
  const download = wait('Browser.downloadProgress');
  await evaluate('document.querySelector("#download-yaml").click()');
  const [event] = await download;
  assert.equal(event.params.state, 'completed');
  const yaml = read(join(directory, 'support-reply.relavium.yaml'));
  assert.equal(yaml, expected);
  assert.match(yaml, /gemini-4-neon/);
  buildRunPlan(parseWorkflow(yaml));
  assert.deepEqual(errors, []);
}

const profile = mkdtempSync(join(tmpdir(), 'relavium-website-'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const chrome = spawn(
  process.env.CHROME_BIN ?? 'google-chrome',
  [
    '--headless',
    '--remote-debugging-pipe',
    '--disable-background-networking',
    '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + profile,
  ],
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] },
);
// Register before spawn settles. The browser can exit before the CDP response
// reaches us, and its helpers can still be writing the profile at 'exit'.
const closed = new Promise((resolve) => chrome.once('close', resolve));
let timedOut = false;
const killAfterGrace = () =>
  setTimeout(() => {
    timedOut = true;
    chrome.kill('SIGKILL');
    // A helper can keep either inherited pipe open after the browser exits.
    chrome.stdio[3]?.destroy();
    chrome.stdio[4]?.destroy();
  }, 5000);
let forceClose;
const failures = [];
try {
  await once(chrome, 'spawn');
  // Losing CDP during the checks is fatal. Keep listening during shutdown
  // too, when the last write can race a clean browser exit (EPIPE).
  const disconnected = new Promise((_, reject) => {
    chrome.stdio[3].on('error', reject);
    chrome.stdio[4].on('error', reject);
    chrome.once('close', () => reject(Error('Chrome closed before the website checks finished')));
  });
  const browser = connect(chrome);
  await Promise.race([
    run(browser, profile, 'http://127.0.0.1:' + server.address().port),
    disconnected,
  ]);
  forceClose = killAfterGrace();
  await Promise.race([browser.send('Browser.close'), closed]);
  const code = await closed;
  assert.ok(!timedOut, 'Chrome shutdown timed out');
  assert.equal(code, 0, 'Chrome did not exit cleanly');
} catch (error) {
  failures.push(error);
  forceClose ??= killAfterGrace();
  chrome.kill();
} finally {
  server.close();
  await closed;
  clearTimeout(forceClose);
  // Retry transient nonempty directories from late helper writes. Persistent
  // cleanup failures must still fail the check.
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(
    (error) => failures.push(error),
  );
}
if (failures.length === 1) throw failures[0];
if (failures.length > 1) throw new AggregateError(failures, 'Website checks and cleanup failed');
console.log(
  'Website smoke passed. 6 languages, 18 templates, approval, rejection, 404 recovery and download.',
);

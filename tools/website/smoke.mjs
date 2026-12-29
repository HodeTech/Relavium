// Run with an installed Chrome and a built @relavium/core. All site requests stay on loopback.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { buildRunPlan, parseAgent, parseWorkflow } from '../../packages/core/dist/index.js';

const read = (path) => readFileSync(path, 'utf8');
const siteRoot = resolve(process.env.RELAVIUM_WEBSITE_ROOT ?? 'site');
const nativePreview = siteRoot !== resolve('site');
const productionPreview = process.argv.includes('--production-preview');
assert.ok(
  !productionPreview || nativePreview,
  'Use a private native preview for production checks',
);
const readSite = (name) => read(join(siteRoot, name));
assert.equal(readSite('index.html').includes('id="native-target"'), nativePreview);
const hello = parseWorkflow(readSite('hello.relavium.yaml'));
assert.deepEqual(buildRunPlan(hello).order, ['start', 'greet', 'out']);
const embedded = read('apps/cli/src/home/sample-workflow.ts').match(
  /export const HELLO_WORKFLOW_YAML = \x60([^\x60]*)\x60;/u,
);
assert.ok(embedded, 'The embedded workflow must be a static literal');
assert.deepEqual(parseWorkflow(embedded[1]), hello, 'Home and downloadable workflow drifted');
const quickStart = read('README.md').match(/\x60{3}yaml\n([\s\S]*?)\x60{3}/);
assert.deepEqual(hello, parseWorkflow(quickStart[1]), 'README and downloadable workflow drifted');

// build-docs.py checks that the two editions contain the same executable examples.
function manualExample(path, index = 0) {
  const source = read('docs/usermanuals/en/' + path + '.md');
  return [...source.matchAll(/\x60{3}yaml\n([\s\S]*?)\x60{3}/g)][index][1];
}
assert.equal(parseAgent(manualExample('agents/build-an-agent')).id, 'editor');
assert.deepEqual(parseWorkflow(manualExample('getting-started/first-run')), hello);
for (const [topic, id, order, index] of [
  ['workflows', 'release-note', ['start', 'draft', 'check', 'out']],
  ['parallel', 'compare', ['start', 'split', 'regular', 'sale', 'both', 'result']],
  ['parallel', 'pricing', ['start', 'check', 'discount', 'regular', 'result'], 1],
  ['approvals', 'review-note', ['start', 'review', 'result']],
]) {
  const plan = buildRunPlan(parseWorkflow(manualExample('workflows/' + topic, index)));
  assert.equal(plan.workflowId, id);
  assert.deepEqual(plan.order, order);
}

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
  '.yaml': 'application/yaml',
  '.sh': 'text/plain; charset=utf-8',
  '.cmd': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
};
const site = new Map();
for (const path of readdirSync(siteRoot, { recursive: true, withFileTypes: true })) {
  if (!path.isFile() || !types[extname(path.name)]) continue;
  const name = join(path.parentPath, path.name);
  site.set(name.slice(siteRoot.length).replaceAll('\\', '/'), readFileSync(name));
}
// Separate page fixture for independent translation when the example data is unavailable.
site.set(
  '/no-workflow.html',
  Buffer.from(readSite('index.html').replace('<script src="workflow.js" defer></script>', '')),
);
site.set(
  '/broken-workflow.html',
  Buffer.from(readSite('index.html').replace('src="workflow.js"', 'src="broken-workflow.js"')),
);
site.set(
  '/broken-workflow.js',
  Buffer.from(
    readSite('workflow.js').replace(
      'const releaseModels = [',
      "const releaseModels = ['fixture-unknown', ",
    ),
  ),
);
const revision = '0123456789'.repeat(4);
site.set(
  '/release-manual.html',
  Buffer.from(
    readSite('docs/index.html').replace(
      /<html lang="en"(?: data-revision="[a-f0-9]{40}")?>/,
      `<html lang="en" data-revision="${revision}">`,
    ),
  ),
);
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  const key = ['/docs', '/docs/'].includes(pathname)
    ? '/docs/index.html'
    : pathname === '/'
      ? '/index.html'
      : pathname;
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
  const wait = (event) => {
    const pending = once(events, event, { signal: AbortSignal.timeout(45_000) });
    // A navigation may fail before its listener is awaited. Keep the original rejection for its caller.
    pending.catch(() => {});
    return pending;
  };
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
function exercise({ document, Event, localStorage }, pageText, releaseTeam, cmdInstall) {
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
  function checkInstallerChoices(code) {
    for (const [method, command] of [
      ['ps', 'irm https://relavium.ai/install.ps1 | iex'],
      ['cmd', cmdInstall],
      ['bash', '(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)'],
    ]) {
      const button = find('.quickstart [data-installer="' + method + '"]');
      button.click();
      check(
        button.getAttribute('aria-pressed') === 'true' &&
          all('[data-installer][aria-pressed="true"]').length === 1,
        code + ' install method',
      );
      check(
        find('[data-install-command] code').textContent === command,
        code + ' command ' + method,
      );
      const tips = all('.install-tip:not([hidden])');
      check(tips.length === 1 && tips[0].dataset.method === method, code + ' method guidance');
    }
  }
  function checkInstallation(code) {
    if (cmdInstall) checkInstallerChoices(code);
    check(
      all('[data-installer]').length === 3 &&
        !find('.install-switch').hidden &&
        !find('.hero code, .hero .install-switch, .hero [data-install-command]') &&
        find('.hero-actions a.pill').hash === '#install' &&
        !find('a[href*="npmjs.com"]') &&
        !document.body.textContent.includes('0.1.x'),
      code + ' unexpected install options',
    );
    const guide = new URL(find('.quickstart h3 a').href);
    check(
      guide.pathname === '/docs' &&
        guide.hash === '#installation' &&
        guide.searchParams.get('lang') === code,
      code + ' localized installation guide',
    );
    if (cmdInstall)
      check(
        find('[data-i18n="windowsInstall"] a').pathname === '/install.ps1' &&
          find('[data-i18n="cmdInstall"] a').pathname === '/install.ps1' &&
          find('[data-i18n="bashInstall"] a').pathname === '/install.sh' &&
          find('[data-i18n="bashInstall"] code').textContent === '~/.local/bin/relavium',
        code + ' installer review links',
      );
    const firstRun = find('[data-i18n="startHome"]');
    check(
      firstRun.textContent.includes('Home') && !firstRun.textContent.includes('0.1.1'),
      code + ' first run should open Home',
    );
    check(
      [...firstRun.querySelectorAll('code[dir="ltr"]')].map((el) => el.textContent).join('|') ===
        'relavium|Try a sample workflow|/workflows|s',
      code + ' first run must include setup and the Home shortcut',
    );
    const docs = new URL(find('nav [data-i18n="docs"]').href);
    check(
      docs.pathname === '/docs' && docs.searchParams.get('lang') === code,
      'docs language lost',
    );
  }
  function checkTranslations() {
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
  }
  checkTranslations();
  check(document.documentElement.lang === 'tr', 'shared language lost');
  if (find('.recovery')) {
    check(!localStorage.getItem('relavium.site.language'), 'shared link wrote storage');
    find('.recovery a').click();
    return;
  }
  check(find('#motion').hidden, 'reduced motion');
  check(!find('.playground-fallback').getClientRects().length, 'duplicate terminal prompt');
  check(all('.trail .stop:enabled').length === releaseTeam.length, 'inactive demo steps');
  const examples = [];
  for (const code of ['en', 'tr', 'de', 'fr', 'ar', 'zh']) {
    choose('#language', code);
    const steps = all('.trail .stop');
    check(steps.length === releaseTeam.length, 'release model count');
    steps.forEach((button, index) => {
      const model = releaseTeam[index];
      check(
        button.title.includes(model.label) && button.title.includes(model.providerLabel),
        code + ' model label ' + index,
      );
      const name = button.querySelector('strong').firstChild.textContent.trim();
      const visible = model.provider === 'ollama' ? model.label.split(' ')[0] : model.label;
      check(name === visible, code + ' model fallback ' + index);
      button.click();
      check(
        find('#sample-model').textContent.includes(model.providerLabel),
        code + ' provider route ' + index,
      );
      button.click();
    });
    check(document.documentElement.lang === (code === 'zh' ? 'zh-Hans' : code), 'wrong language');
    check(document.documentElement.dir === (code === 'ar' ? 'rtl' : 'ltr'), 'wrong direction');
    check(localStorage.getItem('relavium.site.language') === code, 'selection not saved');
    checkInstallation(code);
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

// Exercise the rendered pins without fetching, opening or executing a download.
function exerciseNative(
  { document, Event, navigator, innerWidth },
  { scriptHash, ps, cmd, downloads, website },
) {
  const find = (selector) => document.querySelector(selector);
  const target = find('#native-target');
  const selection = find('#native-selection');
  const download = find('#native-download');
  const details = find('#native-details');
  const commands = { ps, cmd };
  const rows = [...target.options].filter((option) => option.dataset.helper);
  const choose = (control, value) => {
    control.value = value;
    control.dispatchEvent(new Event('change'));
  };
  function check(ok, message) {
    if (!ok) throw new Error(target.value + ' ' + document.documentElement.lang + ' ' + message);
  }
  function visible(element) {
    const rect = element.getBoundingClientRect();
    return rect.width && rect.left >= 0 && rect.right <= innerWidth;
  }
  let copied;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text) => {
        copied = text;
      },
    },
  });
  try {
    check(rows.length && target.labels.length && visible(target), 'platform choices');
    choose(target, '');
    check(
      find('#native-unavailable').hidden && !download.hasAttribute('href'),
      'unselected platform',
    );
    for (const language of ['en', 'tr', 'de', 'fr', 'ar', 'zh']) {
      choose(find('#language'), language);
      check(!find('#install').innerText.includes('Node.js'), 'native prerequisites');
      check(find('.native-preview bdi').textContent + '/' === downloads, 'preview origin');
      for (const row of rows) {
        const { helper, size, version, bytes, system } = row.dataset;
        const windows = system === 'win';
        choose(target, row.value);
        check(!selection.hidden && !details.open && visible(download), 'direct download');
        check(download.href === downloads + helper, 'download origin');
        check(find('#native-download bdi').textContent === row.text, 'download platform');
        details.querySelector('summary').click();
        check(details.open && visible(find('#native-hash')), 'verification layout');
        check(
          row.text.includes(row.value.startsWith('aarch64-') ? 'arm64' : 'x64'),
          'platform CPU',
        );
        check(
          details.innerText.includes('glibc ≥ 2.34') === row.value.endsWith('-unknown-linux-gnu'),
          'platform requirement',
        );
        const methods = windows ? ['ps', 'cmd'] : ['bash'];
        for (const method of methods) {
          const button = find('[data-installer="' + method + '"]');
          check(visible(button), 'shell switch');
          button.click();
          check(button.getAttribute('aria-pressed') === 'true', 'current shell');
          const command = find('[data-install-command] code');
          const copy = find('[data-install-command] .copy');
          check(
            visible(copy) && visible(command) && command.closest('[dir]').dir === 'ltr',
            'command layout',
          );
          copied = undefined;
          copy.click();
          check(copied && copied === command.textContent, 'copied ' + method);
          if (method === 'bash') {
            check(
              copied.includes(scriptHash) && copied.includes(website + 'install-v1.sh'),
              'Bash script pin',
            );
          } else check(copied === commands[method], 'Windows command');
          const file = method === 'ps' ? '& "FILE"' : '"FILE"';
          check(
            find('#native-setup').textContent === file + ' setup' &&
              find('#native-offline').textContent === file + ' setup-offline',
            'quoted setup path',
          );
          check(
            details.innerText.includes('chmod u+x "FILE"') === !windows,
            'execution permission',
          );
          check(
            find('#native-review').pathname === '/install-v1.' + (windows ? 'ps1' : 'sh'),
            'script review',
          );
        }
        check(
          find('#native-triple').textContent === row.value &&
            find('#native-version').textContent === version &&
            find('#native-bytes').textContent === bytes &&
            find('#native-size').textContent === size &&
            find('#native-hash').textContent === helper.slice(8, 72),
          'installer facts',
        );
        check(
          details.innerText.includes('setup-offline') && details.innerText.includes('SHA-256'),
          'offline kit',
        );
        check(
          !!visible(details.querySelector('a[href="/install-v1.cmd"]')) === windows,
          'CMD download',
        );
      }
      choose(target, 'other');
      const fallback = find('#native-unavailable a');
      check(
        selection.hidden &&
          !download.hasAttribute('href') &&
          visible(fallback) &&
          fallback.hash === '#installation' &&
          fallback.search === '?lang=' + language,
        'unsupported platform',
      );
    }
    choose(find('#language'), 'en');
    choose(target, rows[0].value);
    target.focus();
    return rows.map(({ value, dataset }) => [value, dataset.helper, dataset.size]);
  } finally {
    delete navigator.clipboard;
  }
}

async function checkNative(page, evaluate) {
  const website = productionPreview ? 'https://relavium.ai/' : 'https://site.rehearsal.invalid/';
  const downloads = productionPreview
    ? 'https://downloads.relavium.ai/'
    : 'https://downloads.rehearsal.invalid/';
  const scriptHash = createHash('sha256').update(site.get('/install-v1.sh')).digest('hex');
  const script = site.get('/install-v1.ps1');
  const cmd = site.get('/install-v1.cmd').toString().split('\r\n')[2];
  const ps = cmd.match(/-Command "([^"]+)"$/)?.[1];
  assert.ok(ps?.includes(website + 'install-v1.ps1'));
  assert.ok(ps.includes(createHash('sha256').update(script).digest('hex')));
  assert.ok(ps.includes('MaxResponseContentBufferSize=' + script.length + ';'));
  assert.ok(ps.includes('AllowAutoRedirect=$false'));
  const rows = await evaluate(
    '(' +
      exerciseNative +
      ')(window,' +
      JSON.stringify({ scriptHash, ps, cmd, downloads, website }) +
      ')',
  );
  for (const [target, helper, size] of rows) {
    const windows = target.endsWith('-windows-msvc');
    const hash = helper.slice(8, 72);
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal(
      helper,
      'targets/' + hash + '.relavium-installer-1-' + target + (windows ? '.exe' : ''),
    );
    const script = site.get(windows ? '/install-v1.ps1' : '/install-v1.sh').toString();
    assert.ok(script.includes(downloads + 'targets/$hash.relavium-installer-1-$target'));
    const prefix = windows
      ? `'${target}' { $hash = '${hash}'; $size = ${size}`
      : `${target}) hash=${hash}; size=${size}`;
    const pins = script
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith(prefix));
    assert.equal(pins.length, 1, 'Download does not match the shell pin for ' + target);
    const suffix = pins[0].slice(prefix.length);
    if (productionPreview && windows) {
      assert.match(suffix, /^; \$publisher = '[0-9a-f]{64}' \}$/);
    } else if (productionPreview && target.endsWith('-apple-darwin')) {
      assert.match(suffix, /^; team=[A-Z0-9]{10} ;;$/);
    } else {
      assert.equal(suffix, windows ? ' }' : ' ;;');
    }
  }
  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      await page('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode });
    }
  };
  await press('Tab', 9);
  assert.ok(await evaluate("document.activeElement.matches('[data-installer]')"));
  await evaluate('document.querySelector("#native-details summary").focus()');
  await press(' ', 32);
  assert.ok(await evaluate('document.querySelector("#native-details").open'));
}

// Capture the copied command without touching the operator's clipboard.
function copyCmd({ document, navigator, innerWidth }) {
  document.querySelector('dialog').close();
  document.querySelector('.quickstart [data-installer="cmd"]').click();
  let copied;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text) => {
        copied = text;
      },
    },
  });
  try {
    const button = document.querySelector('[data-install-command] .copy');
    const box = button.getBoundingClientRect();
    if (!box.width || box.left < 0 || box.right > innerWidth) throw Error('CMD copy layout');
    button.click();
    return copied;
  } finally {
    delete navigator.clipboard;
  }
}

function exerciseManual({ document, Event, localStorage, scrollY }, revision) {
  function check(ok, message) {
    if (!ok) throw Error(message);
  }
  const find = (selector) => document.querySelector(selector);
  const select = find('#language');
  const note = find('#translation-note');
  check(
    select.value === 'ar' && !note.hidden && scrollY === 0,
    'deep link skipped language notice',
  );
  check(localStorage.getItem('relavium.site.language') === 'en', 'shared docs link wrote storage');
  for (const lang of ['en', 'de', 'fr', 'ar', 'zh', 'tr']) {
    select.value = lang;
    select.dispatchEvent(new Event('change'));
    const locale = lang === 'tr' ? 'tr' : 'en';
    const book = find('.edition:not([hidden])');
    check(book.lang === locale && book.dir === 'ltr', 'wrong manual edition or direction');
    check(note.hidden === (lang === locale), 'wrong fallback for ' + lang);
    check(book.querySelectorAll('article:not([hidden])').length === 1, 'manual visibility');
    check(book.querySelector('article:not([hidden])').dataset.page === 'first-run', 'topic lost');
    check(
      find('#source-link').href ===
        `https://github.com/HodeTech/Relavium/blob/${revision}/docs/usermanuals/${locale}/getting-started/first-run.md`,
      'source',
    );
    check(new URL(find('.brand').href).searchParams.get('lang') === lang, 'return language lost');
  }
  const input = find('#lookup input');
  find('#find').click();
  check(find('#lookup').open && document.activeElement === input, 'search focus');
  input.value = 'is akisi';
  input.dispatchEvent(new Event('input'));
  check(find('#matches a[href^="#first-run"]'), 'Turkish search');
  input.value = '/undo';
  input.dispatchEvent(new Event('input'));
  check(find('#matches a[href^="#permissions"]'), 'command search');
  input.value = 'zxq-empty-result';
  input.dispatchEvent(new Event('input'));
  check(
    !find('#matches a') && find('#lookup p').textContent.includes('bulunamadı'),
    'empty results',
  );
  find('#lookup button').click();
  const topics = find('#topics-toggle');
  topics.click();
  check(topics.getAttribute('aria-expanded') === 'true', 'mobile topics');
  find('.edition[lang="tr"] .topics a[href="#build-an-agent"]').click();
  check(topics.getAttribute('aria-expanded') === 'false', 'mobile topics did not close');
}

async function exerciseDiagnostics({ document, Event, KeyboardEvent, innerWidth }, locale) {
  const find = (selector) => document.querySelector(selector);
  function check(ok, message) {
    if (!ok) throw new Error(locale + ' Diagnostics: ' + message);
  }
  function topic() {
    return find('.edition:not([hidden]) article:not([hidden])');
  }
  const guide = topic();
  const warning =
    locale === 'tr'
      ? 'Günlük dosyalarını teknik ekiple paylaşmadan önce kişisel bilgi ya da parola, API anahtarı, özel anahtar veya erişim belirteci gibi gizli bilgiler içerip içermediklerini kontrol edin.'
      : 'Before sharing logs with technical support, check them for personal information and secrets.';
  check(
    guide.dataset.page === 'diagnose-mode' && guide.closest('.edition').lang === locale,
    'direct link',
  );
  const caution = guide.querySelector('.snippet + blockquote');
  check(caution?.innerText === warning, 'sharing warning after the report');
  check(
    caution.previousElementSibling
      .querySelector('pre')
      ?.textContent.includes('saved rows.\n\n+0 s · error'),
    'report line breaks',
  );
  check(
    caution.nextElementSibling?.querySelector('code')?.textContent === 'support-….txt',
    'sharing warning immediately before the saved file instructions',
  );
  check(document.documentElement.scrollWidth <= innerWidth, 'horizontal overflow');
  const select = find('#language');
  function verifyLanguageSwitch(slug) {
    for (const lang of [locale === 'tr' ? 'en' : 'tr', locale]) {
      select.value = lang;
      select.dispatchEvent(new Event('change'));
      check(
        topic().dataset.page === slug && topic().closest('.edition').lang === lang,
        'lost topic ' + slug,
      );
    }
  }
  verifyLanguageSwitch('diagnose-mode');
  async function open(slug, parent = topic()) {
    const link = parent.querySelector('a[href="#' + slug + '"]');
    check(link, 'missing link to ' + slug);
    const changed = new Promise((resolve) =>
      globalThis.addEventListener('hashchange', resolve, { once: true }),
    );
    link.click();
    await changed;
    check(
      topic().dataset.page === slug && document.activeElement === topic().querySelector('h1'),
      'keyboard focus at ' + slug,
    );
  }
  for (const slug of ['settings', 'troubleshooting']) {
    await open(slug);
    await open('diagnose-mode');
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key: 'k', bubbles: true }));
  const input = find('#lookup input');
  check(document.activeElement === input, 'shortcut focus');
  input.value = locale === 'tr' ? 'sorunu tanılama' : 'prepare a support report';
  input.dispatchEvent(new Event('input'));
  check(find('#matches a[href^="#diagnose-mode"]'), 'search result');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  check(document.activeElement === find('#matches a'), 'result navigation');
  find('#lookup button').click();

  const edition = guide.closest('.edition');
  const topics = edition.querySelector('.topics');
  const pages = [...edition.querySelectorAll('article')];
  check(
    pages.length > 0 && pages.length === topics.querySelectorAll('a').length,
    'topic inventory',
  );
  function checkSnippets(article) {
    for (const snippet of article.querySelectorAll('.snippet pre')) {
      check(snippet.tabIndex < 0, 'passive example should not receive focus');
      check(
        snippet.scrollHeight <= snippet.clientHeight + 1 &&
          snippet.scrollWidth <= snippet.clientWidth + 1,
        'example needs an inner scroll area',
      );
    }
  }
  for (const article of pages) {
    const slug = article.dataset.page;
    if (topic() !== article) {
      find('#topics-toggle').click();
      await open(slug, topics);
    }
    check(document.documentElement.scrollWidth <= innerWidth, 'horizontal overflow in ' + slug);
    checkSnippets(article);
    if (slug === 'approvals') {
      const steps = article.querySelector('[data-anchor="answer-from-home"] + ol');
      check(
        steps?.innerText.includes('relavium gate list RUN_ID') &&
          !/PgUp|PgDn/.test(steps.innerText),
        'read clipped approval messages with gate list',
      );
      const inputGuide = steps.nextElementSibling.innerText;
      check(inputGuide.includes('PgUp') && inputGuide.includes('PgDn'), 'page through input gates');
    }
    check(
      find('#source-link').href ===
        'https://github.com/HodeTech/Relavium/blob/' +
          (document.documentElement.dataset.revision ?? 'main') +
          '/docs/usermanuals/' +
          article.dataset.source,
      'source at ' + slug,
    );
    verifyLanguageSwitch(slug);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { ctrlKey: true, key: 'k', bubbles: true }),
    );
    check(document.activeElement === input, 'search focus in ' + slug);
    input.value = article.querySelector('h1').textContent;
    input.dispatchEvent(new Event('input'));
    check(find('#matches a[href="#' + slug + '"]'), 'missing title match for ' + slug);
    find('#lookup button').click();
  }
}

async function run({ send, wait, errors }, directory, url) {
  const namesToVerify = ['hello.relavium.yaml', 'install.sh', 'install.ps1', 'install.cmd'];
  if (nativePreview) namesToVerify.push('install-v1.sh', 'install-v1.ps1', 'install-v1.cmd');
  for (const name of namesToVerify) {
    const response = await fetch(new URL('/' + name, url), {
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get('content-type'), types[extname(name)], name);
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      readFileSync(join(name.startsWith('install-v1.') ? siteRoot : 'site', name)),
      name,
    );
  }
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
      awaitPromise: true,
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
  const script = '(' + exercise + ')';
  await evaluate(script + '(window,pageText,[])');
  await recovered;
  assert.equal(await evaluate('location.pathname'), '/');
  const cmdInstall = read('README.md')
    .split(/\r?\n/)
    .find((line) => line.startsWith('powershell -NoProfile '));
  assert.ok(cmdInstall, 'Missing CMD command in README');
  for (const lang of ['en', 'tr']) {
    const guide = read('docs/usermanuals/' + lang + '/getting-started/installation.md');
    assert.ok(guide.split(/\r?\n/).includes(cmdInstall), lang + ' CMD command drifted');
    assert.doesNotMatch(guide, /0\.1\.x|--allow-scripts|npm install -g/);
  }
  const examples = await evaluate(
    script +
      '(window,pageText,releaseTeam,' +
      JSON.stringify(nativePreview ? null : cmdInstall) +
      ')',
  );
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
  if (nativePreview) {
    await evaluate('document.querySelector("dialog").close()');
    await checkNative(page, evaluate);
  }
  await page('Emulation.setDeviceMetricsOverride', {
    width: 375,
    height: 812,
    deviceScaleFactor: 1,
    mobile: true,
  });
  if (nativePreview) await checkNative(page, evaluate);
  else assert.equal(await evaluate('(' + copyCmd + ')(window)'), cmdInstall);
  const legacyGuide = wait('Page.loadEventFired');
  await page('Page.navigate', { url: url + '/docs?lang=tr#agents' });
  await legacyGuide;
  assert.equal(
    await evaluate(
      "document.querySelector('.edition:not([hidden]) article:not([hidden])').dataset.page",
    ),
    'build-an-agent',
  );
  const docsLoaded = wait('Page.loadEventFired');
  await page('Page.navigate', { url: url + '/release-manual.html?lang=ar#first-run' });
  await docsLoaded;
  await evaluate('(' + exerciseManual + ')(window,' + JSON.stringify(revision) + ')');
  assert.equal(await evaluate('location.hash'), '#build-an-agent');
  assert.equal(
    await evaluate(
      'document.querySelector(".edition[lang=tr] article:not([hidden])").dataset.page',
    ),
    'build-an-agent',
  );
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
  for (const lang of ['en', 'tr']) {
    const loadedGuide = wait('Page.loadEventFired');
    await page('Page.navigate', { url: url + '/docs?lang=' + lang + '#diagnose-mode' });
    await loadedGuide;
    await evaluate('(' + exerciseDiagnostics + ')(window,' + JSON.stringify(lang) + ')');
  }
  for (const fixture of ['no-workflow', 'broken-workflow']) {
    const fallback = wait('Page.loadEventFired');
    await page('Page.navigate', { url: url + '/' + fixture + '.html?lang=tr' });
    await fallback;
    if (fixture === 'broken-workflow') {
      // Consume only the injected data error. Any subsequent startup or
      // translation error must still fail this smoke.
      assert.equal(errors.length, 1);
      assert.match(
        errors[0].exceptionDetails.exception.description,
        /^Error: Unknown model in the release example/,
      );
      errors.length = 0;
    }
    assert.equal(await evaluate('typeof releaseTeam'), 'undefined');
    assert.ok(await evaluate("document.documentElement.classList.contains('language-ready')"));
    assert.equal(
      await evaluate("document.querySelector('[data-i18n=local]').textContent"),
      'Yerel',
    );
    assert.ok(
      await evaluate("document.querySelector('[data-label=step1]').title.startsWith('Step 1')"),
    );
    assert.ok(
      await evaluate(`!document.querySelector('.trail .stop:enabled') &&
    !document.querySelector('[data-i18n=labSubtitle]').getClientRects().length &&
    document.querySelector('.playground-fallback a[href="#install"]').getClientRects().length > 0`),
    );
    assert.equal(
      await evaluate("document.querySelector('.playground-fallback a').textContent"),
      'Terminalinizde bir iş akışı çalıştırın',
    );
  }
  await page('Emulation.setScriptExecutionDisabled', { value: true });
  const withoutScripts = wait('Page.loadEventFired');
  await page('Page.navigate', { url: url + '/docs?lang=en#diagnose-mode' });
  await withoutScripts;
  const { root } = await page('DOM.getDocument');
  const legacy = await page('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: 'article#build-an-agent #agents',
  });
  assert.ok(legacy.nodeId > 0);
  const { nodeId } = await page('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.edition[lang="en"] article#diagnose-mode blockquote',
  });
  assert.ok(nodeId > 0);
  const { model } = await page('DOM.getBoxModel', { nodeId });
  assert.ok(model.width > 0 && model.height > 0);
  const pages = await page('DOM.querySelectorAll', {
    nodeId: root.nodeId,
    selector: '.edition[lang="en"] article',
  });
  assert.ok(pages.nodeIds.length > 0);
  for (const pageId of pages.nodeIds) {
    const box = await page('DOM.getBoxModel', { nodeId: pageId });
    assert.ok(box.model.width > 0 && box.model.height > 0);
  }
  await page('Emulation.setScriptExecutionDisabled', { value: false });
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
  'Website smoke passed. 6 languages, 18 templates, approval, rejection, 404 recovery, download, manual examples, search and mobile navigation.',
);

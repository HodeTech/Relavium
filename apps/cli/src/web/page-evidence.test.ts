import { describe, it, expect } from 'vitest';
import { extractPage, pageRequest, type PageType } from './page-evidence.js';
// Annotated before the parser comparison. Each passage is one successful
// read from one controlled GET. Negative pages yield no supporting evidence.
const docs: [string, string, string, (string | null)?, string?][] = [
  [
    'atlas',
    '<head><title>Migration to Atlas 4</title></head><nav>15 seconds</nav><main><h1>Atlas 4</h1><p>The timeout is <strong>30</strong> seconds.</p></main>',
    'Atlas 4 The timeout is 30 seconds.',
    '15 seconds',
  ],
  [
    'version',
    '<article><h1>Atlas 3</h1><time>22 May 2022</time><p>Keep version 3.</p></article><aside>Trial build</aside>',
    'Atlas 3 22 May 2022 Keep version 3.',
    'Trial build',
  ],
  [
    'date',
    '<main><h1>May update</h1><p>Released <time>2 May</time>.</p></main><footer>2026</footer>',
    'May update Released 2 May.',
    '2026',
  ],
  [
    'entities',
    '<article><h2>A &amp; B</h2><p>Keep &amp;lt; as text, &#x3C; as data.</p></article>',
    'A & B Keep &lt; as text, < as data.',
  ],
  [
    'fallback',
    '<html><head><title>Irrelevant title</title></head><body><p>Retention is 24 hours.</p><script>retention=12</script></body></html>',
    'Retention is 24 hours.',
    'retention=12',
  ],
  [
    'cli',
    '<article><h3>Use</h3><pre>relavium tool\n  --from=local\n  --timeout=30</pre></article>',
    'Use relavium tool --from=local --timeout=30',
    null,
    '  --from=local\n  --timeout=30',
  ],
  [
    'python',
    '<main><pre><code>def start(n):\n    if n &lt; 10:\n        return n</code></pre></main>',
    'def start(n): if n < 10: return n',
    null,
    '    if n < 10:\n        return n',
  ],
  [
    'flag',
    '<main><p>Set <code>--level=warn</code> to reduce output.</p></main>',
    'Set --level=warn to reduce output.',
  ],
  [
    'sample',
    '<main><pre><code>&lt;file&gt;A &amp; B&lt;/file&gt;</code></pre></main>',
    '<file>A & B</file>',
  ],
  [
    'inner',
    '<main><h2>Run</h2><pre><span>n</span> = 3\n<span>down</span>(n)</pre></main>',
    'Run n = 3 down(n)',
    null,
    'n = 3\ndown(n)',
  ],
  [
    'matrix',
    '<main><table><tr><th>Mode</th><th>Limit</th></tr><tr><td>Fast</td><td>2 seconds</td></tr><tr><td>Slow</td><td>8 seconds</td></tr></table></main>',
    'Mode Limit Fast 2 seconds Slow 8 seconds',
  ],
  [
    'cap',
    '<article><table><caption>Caps</caption><tbody><tr><td>Files</td><td>50 MiB</td></tr></tbody></table></article>',
    'Caps Files 50 MiB',
  ],
  [
    'range',
    '<main><table><tr><th>Elapsed</th><td>5 &ndash; 10 <b>ms</b></td></tr></table></main>',
    'Elapsed 5 – 10 ms',
  ],
  [
    'terms',
    '<dl><dt>Retry</dt><dd>4 attempts</dd><dt>Delay</dt><dd>10 ms</dd></dl>',
    'Retry 4 attempts Delay 10 ms',
  ],
  [
    'instructions',
    '<main><ol><li>Get version <code>4</code>.</li><li>Allow 30 seconds.</li></ol></main>',
    'Get version 4. Allow 30 seconds.',
  ],
  [
    'long-nav',
    '<nav>' + 'next page '.repeat(3500) + '</nav><main><h2>Reset</h2><p>Back up first.</p></main>',
    'Reset Back up first.',
    'next page',
  ],
  [
    'long-main',
    '<main><h1>Migrate</h1><p>Required time is 10 minutes.</p>' +
      '<p>A second paragraph.</p>'.repeat(1800) +
      '</main>',
    'Migrate Required time is 10 minutes.',
  ],
  [
    'long-code',
    '<article><p>One block</p><pre>set start\n' + '  call next\n'.repeat(3000) + '</pre></article>',
    'One block set start call next',
  ],
  [
    'long-attribute',
    '<main data-layout="' + 'x'.repeat(20000) + '">The required level is 2.</main>',
    'The required level is 2.',
  ],
  [
    'long-footer',
    '<main><h2>Key</h2><p>Rotate every 90 days.</p></main><footer>' +
      'news '.repeat(10000) +
      '</footer>',
    'Key Rotate every 90 days.',
    'news',
  ],
  [
    'turkish',
    '<main><h1>Gecikme</h1><p>İşlem <code>--ölç</code> ile 30 saniye sürer.</p></main>',
    'Gecikme İşlem --ölç ile 30 saniye sürer.',
  ],
  ['accent', '<main><p>İstanbul &amp; İzmir seçeneği</p></main>', 'İstanbul & İzmir seçeneği'],
  [
    'greek',
    '<article><h3>Διάρκεια</h3><p>60 δευτερόλεπτα.</p></article>',
    'Διάρκεια 60 δευτερόλεπτα.',
  ],
  ['japanese', '<main><p>上限は<strong>15</strong>秒。</p></main>', '上限は15秒。'],
  ['unicode', '<main><p>🧑🏽‍💻 e\u0301 — üç gün.</p></main>', '🧑🏽‍💻 e\u0301 — üç gün.'],
  [
    'broken',
    '<main><h2>Page</h2><p>Atlas <b>4</p><p>30 seconds.</p></main>',
    'Page Atlas 4 30 seconds.',
  ],
  ['missing-end', '<MAIN><H2>Topic</H2><P>Minimum age <strong>5 days', 'Topic Minimum age 5 days'],
  [
    'self-closing',
    '<article><h2>One<br />Two</h2>Threshold 0.05</article>',
    'One Two Threshold 0.05',
  ],
  [
    'hidden',
    '<main><section hidden>Trial: 2 days</section><p>Stable: 7 days</p></main>',
    'Stable: 7 days',
    'Trial: 2 days',
  ],
  [
    'mixed',
    '<MAIN><STYLE>stale</STYLE><h2>Atlas</h2><!--comment--><P>Use 64 KiB<P>or less</MAIN>',
    'Atlas Use 64 KiB or less',
    'stale',
  ],
];
const negative = [
  '',
  '  \t',
  '<main></main>',
  '<script>fake</script>',
  '<head><title>fake</title></head>',
  '<nav>fake</nav>',
  '<style>fake</style>',
  '<main hidden>fake</main>',
  '<template>fake</template>',
  '<main><p aria-hidden="true">fake</p><noscript>fake</noscript></main>',
];

const target = 'https://docs.example/atlas?build=4&region=tr';
const extract = (
  html: string,
  type: PageType = 'text/html',
  signal = new AbortController().signal,
) => extractPage(Buffer.from(html), type, target, 'K1.1', signal);
describe('static page corpus v1', () => {
  it.each(docs)(
    'preserves the annotated passage and associations in %s',
    async (_id, html, expected, absent, literal) => {
      const result = await extract(html);
      expect(result?.text.replaceAll(' | ', ' ').replace(/\s+/gu, ' ')).toContain(expected);
      if (absent) expect(result?.text).not.toContain(absent);
      if (literal) expect(result?.text).toContain(literal);
      expect(result?.text.split('\n').length).toBeLessThanOrEqual(400);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(16384);
      expect(result?.url).toBe(target);
      if (_id === 'long-main' || _id === 'long-code') expect(result?.excerpt).toBe(true);
    },
  );
  it.each(negative)('withholds empty or excluded page %#', async (html) => {
    expect(await extract(html)).toBeUndefined();
  });
  it('keeps a summary outside a related article and marks omitted regions separately', async () => {
    const body = '<h1>Setup</h1><p>Limit 30 seconds</p><article><h2>Related</h2>News</article>';
    expect(await extract(body)).toMatchObject({
      text: '# Setup\nLimit 30 seconds\n## Related\nNews',
      excerpt: false,
    });
    expect(await extract('<p>Context</p><main>Version 42</main>')).toMatchObject({
      text: 'Version 42',
      excerpt: true,
    });
  });
  it('distinguishes repeated headings from paragraphs and keeps their levels', async () => {
    const doc = '<h1>Linux</h1><h3>Limit</h3><p>2 s</p><h1>macOS</h1><h3>Limit</h3><p>5 s</p>';
    expect((await extract(doc))?.text).toBe('# Linux\n### Limit\n2 s\n# macOS\n### Limit\n5 s');
    expect((await extract('<p>Limit</p>'))?.text).toBe('Limit');
  });
  it('does not retain a partial Unicode scalar at the parser prefix', async () => {
    const { htmlPassage } = await import('./page-html.js');
    const text = 'a'.repeat(24 * 1024 - 1);
    const parsed = await htmlPassage(text + '🌐', new AbortController().signal);
    expect(parsed?.cut).toBe(true);
    expect(parsed?.text).toBe(text);
  });
  it.each(['404 errors: causes and remedies', '400 years of astronomy'])(
    'preserves a guide beginning with a status-like number in %s',
    async (heading) => {
      expect(await extract('# ' + heading + '\nGuide.', 'text/markdown')).toBeDefined();
      expect(await extract('<h1>' + heading + '</h1><p>Guide.</p>')).toBeDefined();
    },
  );
  it('shows the title, table relationships and heading hierarchy in order', async () => {
    const evidence = await extract(
      '<head><title>A &amp; B</title></head><body><main><h1>Limits</h1><h2>Timer</h2><table><tr><th>Time</th><td>30 s</td></tr></table></main></body>',
    );
    expect(evidence).toMatchObject({
      title: 'A & B',
      text: '# Limits\n## Timer\nTime | 30 s',
      excerpt: false,
    });
  });
  it('preserves native disclosure and section boundaries around numeric text', async () => {
    expect(
      (
        await extract(
          '<main><details open><summary>Atlas 4</summary>30 seconds.</details>15 by default.</main>',
        )
      )?.text,
    ).toBe('Atlas 4\n30 seconds.\n15 by default.');
    for (const tag of ['hgroup', 'fieldset', 'legend', 'menu', 'search']) {
      expect((await extract('<main>1<' + tag + '>2</' + tag + '>3</main>'))?.text).toBe('1\n2\n3');
    }
  });
  it('withholds visible formulae and ruby text that need spatial layout', async () => {
    for (const expression of [
      '<math><mfrac><mn>1</mn><mn>2</mn></mfrac></math>',
      '<math><msup><mn>2</mn><mn>3</mn></msup></math>',
      '<ruby>30<rt>3</rt></ruby>',
    ]) {
      expect(
        await extract('<main>Polling interval: ' + expression + ' seconds.</main>'),
      ).toBeUndefined();
    }
    const hidden = '<span hidden><math><mn>5</mn></math></span>';
    expect((await extract('<main>' + hidden + 'Wait 30 seconds.</main>'))?.text).toBe(
      'Wait 30 seconds.',
    );
  });
  it.each([
    '<svg/>',
    '<svg aria-hidden="true"><path/></svg>',
    '<span aria-hidden="true">→</span>',
    '<input type="text">',
    '<aside>Note</aside>',
    '<svg><path/></svg>',
    '<img alt="or">',
    '<canvas>0</canvas>',
  ])('does not fuse numbers across an omitted visual %s', async (visual) => {
    expect((await extract('<main>Versions 1' + visual + '2</main>'))?.text).toBe('Versions 1 2');
  });
  it('keeps superscripts, footnotes and revisions distinct from values', async () => {
    expect(
      (await extract('<main>Timeout: 30<sup><a href="#fn1">1</a></sup> ms</main>'))?.text,
    ).toBe('Timeout: 30[sup 1] ms');
    expect((await extract('<main>Timeout: <del>15</del><ins>30</ins> seconds</main>'))?.text).toBe(
      'Timeout: [deleted 15][inserted 30] seconds',
    );
    expect((await extract('<main>H<sub>2</sub>O</main>'))?.text).toBe('H[sub 2]O');
  });
  it('budgets visible text before truncation and excludes the unproven tail', async () => {
    const padding = ' '.repeat(24564);
    expect((await extract('<main>' + padding + 'Timeout: 30ms.</main>'))?.text).toBe(
      'Timeout: 30ms.',
    );
    expect(
      (await extract('<main>Guide<pre>' + padding + 'Timeout: 30ms.</pre></main>'))?.text,
    ).toBe('Guide');
  });
  it('withholds empty and unsupported tables and JSON problem details', async () => {
    for (const cells of [
      '<td></td><td></td>',
      '<td hidden>A</td><td><img></td>',
      '<td><pre>if ok:\n    run()</pre></td>',
    ])
      expect(await extract('<main><table><tr>' + cells + '</tr></table></main>')).toBeUndefined();
    expect(
      await extract(
        '{"status":404,"title":"Not Found","detail":"No such guide"}',
        'application/json',
      ),
    ).toBeUndefined();
    expect(
      await extract('{"title":"Handling 404","example":{"status":404}}', 'application/json'),
    ).toBeDefined();
  });
  it.each([0, 80])(
    'keeps complete numeric table rows at the line or byte limit (padding %i)',
    async (padding) => {
      const header = '<tr><th>Operation</th><th>Timeout (ms)</th></tr>';
      const label = 'op' + 'x'.repeat(padding);
      const rows = Array.from(
        { length: 400 },
        (_, i) => '<tr><td>' + label + String(i + 1) + '</td><td>30</td></tr>',
      );
      const evidence = await extract('<main><table>' + header + rows.join('') + '</table></main>');
      expect(evidence?.excerpt).toBe(true);
      const lines = evidence?.text.split('\n') ?? [];
      expect(lines[0]).toBe('Operation | Timeout (ms)');
      expect(lines[1]).toBe(label + '1 | 30');
      expect(lines.at(-1)).toBe(label + String(lines.length - 1) + ' | 30');
      if (padding === 0) expect(lines).toHaveLength(400);
      else expect(lines.length).toBeLessThan(400);
    },
  );
  it('retains empty or hidden cells and their column positions', async () => {
    const table =
      '<main><table><tr><th>Short (ms)</th><th>Long (s)</th><th>Flag</th></tr>' +
      '<tr><td></td><td><p>30</p></td><td> on</td></tr>' +
      '<tr><td>8</td><td hidden>20</td><td>off</td></tr></table></main>';
    expect((await extract(table))?.text).toBe('Short (ms) | Long (s) | Flag\n| 30 | on\n8 | | off');
    expect(await extract(table.replace('<td>', '<td rowspan="2">'))).toBeUndefined();
  });
  it('never treats an empty heading as page evidence or lets it hide the body', async () => {
    expect(await extract('<main><h1> <em hidden>skip</em></h1></main>')).toBeUndefined();
    expect((await extract('<p>Release notes.</p><main><h2> </h2></main>'))?.text).toBe(
      'Release notes.',
    );
  });
  it('keeps the visible body when a hidden template contains the only article', async () => {
    expect(
      (
        await extract(
          '<body><p>Retention is 24 hours.</p><template><article>Draft</article></template></body>',
        )
      )?.text,
    ).toBe('Retention is 24 hours.');
  });
  it('rejects error pages, including an error in the title or Markdown heading', async () => {
    for (const title of ['404 Page not found', 'Access denied', 'Sign in', 'JavaScript required']) {
      expect(
        await extract('<title>' + title + '</title><main>Return home.</main>'),
      ).toBeUndefined();
      expect(await extract('# ' + title + '\nReturn home.', 'text/markdown')).toBeUndefined();
    }
    expect(await extract('<main><h1>Not found</h1><p>Return home.</p></main>')).toBeUndefined();
    expect(
      await extract('# Sign in with a hardware key\nInstructions.', 'text/markdown'),
    ).toBeDefined();
    expect(
      await extract('<title>Handling 404 errors</title><main>Return status 404.</main>'),
    ).toBeDefined();
  });
  it.each([
    '429 Too Many Requests',
    '404 Sayfa bulunamadı',
    'Too Many Requests',
    '410 Gone',
    'Gateway timeout',
    'HTTP Error 451',
    'Payment Required',
    'Error 503',
    'HTTP/1.1 408 Request Timeout',
    '404 Not Found: The requested resource could not be found.',
    '403 Forbidden: Access to this resource is denied.',
    '503 Service Temporarily Unavailable',
    '500 Server Error',
    '401 Authorization Required',
    '404 Not Found. The requested URL was not found on this server.',
  ])('treats a successful response headed %s as an attempt', async (title) => {
    expect(await extract('# ' + title + '\nReturn home.', 'text/markdown')).toBeUndefined();
    expect(
      await extract('<title>' + title + '</title><main>Please retry later.</main>'),
    ).toBeUndefined();
    expect(
      await extract('<main><h1>' + title + '</h1><p>Please retry later.</p></main>'),
    ).toBeUndefined();
  });
  it.each([
    'Handling 429',
    '429 ms timeout',
    '450 projects supported',
    '400-year history of astronomy',
    '410 seconds',
    '500 server error examples',
    'Gone fishing',
    'Payment required for premium accounts',
  ])('keeps a guide titled %s', async (title) => {
    expect(await extract('# ' + title + '\nUsing the guide.', 'text/markdown')).toBeDefined();
    expect(await extract('<title>' + title + '</title><main>Using the guide</main>')).toBeDefined();
  });
  it('distinguishes a measured value from a status code in a title', async () => {
    expect(
      await extract('<title>500 ms timeout</title><main>Set it to 500 ms.</main>'),
    ).toBeDefined();
    expect(
      await extract('<title>500 Internal Server Error</title><main>Retry.</main>'),
    ).toBeUndefined();
  });
  it('keeps whole numeric rows in a Markdown table without outside pipes', async () => {
    const lines = [
      'Operation | Timeout (ms)',
      '--- | ---',
      ...Array.from({ length: 401 }, (_, i) => 'op' + String(i + 1) + ' | 30'),
    ];
    expect(await extract(lines.join('\n'), 'text/markdown')).toMatchObject({
      excerpt: true,
      text: lines.slice(0, 400).join('\n'),
    });
  });
  it('retains complete items in a long numbered Markdown list', async () => {
    const rows = Array.from(
      { length: 401 },
      (_, i) => String(i + 1) + '. See release ' + String(i + 1),
    );
    expect(await extract(rows.join('\n'), 'text/markdown')).toMatchObject({
      text: rows.slice(0, 400).join('\n'),
      excerpt: true,
    });
  });
  it('withholds annotated quantities when the unit would be outside the excerpt', async () => {
    for (const lead of ['intro\n'.repeat(399), 'ç'.repeat(7700) + '\n']) {
      const tail = 'seconds. ' + 'x'.repeat(4096);
      for (const value of ['**30**', '[30][limit]', '30[^note]', '30<sup>1</sup>']) {
        const markdown = await extract(lead + 'Timeout: ' + value + '\n' + tail, 'text/markdown');
        expect(markdown).toMatchObject({ excerpt: true, text: lead.trimEnd() });
      }
      const html = await extract(
        '<main><pre>' + lead + '</pre>Timeout: 30<sup>1</sup><br>' + tail + '</main>',
      );
      expect(html).toMatchObject({ excerpt: true, text: lead.trimEnd() });
    }
  });
  it('omits a partial quantity at both the line and byte limit', async () => {
    for (const lead of ['intro\n'.repeat(399), 'ç'.repeat(7700) + '\n']) {
      const result = await extract(
        lead + 'Timeout: 30\nseconds. ' + 'x'.repeat(4096),
        'text/plain',
      );
      expect(result).toMatchObject({ excerpt: true, text: lead.trimEnd() });
    }
    expect((await extract('Timeout: 30\nseconds.', 'text/plain'))?.text).toBe(
      'Timeout: 30\nseconds.',
    );
  });
  it('only admits the narrow request and preserves the ordered encoded query', () => {
    const url = target + '&build=%2F&v=1+2';
    expect(pageRequest({ url: url + '#anchor' })).toEqual({ url });
    for (const invalid of [
      { url: 'https://docs.example/guide?' },
      { url: 'https://docs.example/guide?#section' },
      { url, body: '' },
      { url, method: 'GET' },
      { url, headers: {} },
      { url: url + '&key=private' },
      { url: 'https://user@docs.example' },
      { url: url + 'ü'.repeat(2048) },
    ])
      expect(pageRequest(invalid)).toBeUndefined();
  });
  it('stops at a complete sentence or a line and preserves control of the stream', async () => {
    const intro = 'Timer set to 30 seconds. ';
    const long = intro + 'ç'.repeat(24000);
    expect(await extract(long, 'text/plain')).toMatchObject({ excerpt: true, text: intro.trim() });
    expect(await extract('   a\n'.repeat(410), 'text/markdown')).toMatchObject({ excerpt: true });
    expect(await extract('{"a":3}', 'application/json')).toMatchObject({ text: '{"a":3}' });
    const sample = '{"status":200,"example":{"status":404,"message":"missing"}}';
    expect(await extract(sample, 'application/json')).toMatchObject({ text: sample });
    for (const value of [
      '{}',
      'null',
      '{"error":"denied"}',
      '{bad',
      '{"status_code":"429"}',
      '{"status":"failed"}',
      '{"ok":false}',
      '{"success":false}',
      '{"code":401,"detail":"Denied"}',
    ])
      expect(await extract(value, 'application/json')).toBeUndefined();
    expect(await extract('a'.repeat(1048577), 'text/plain')).toBeUndefined();
    expect(await extract('<div>'.repeat(129) + 'Limits')).toBeUndefined();
    expect(await extract('<p>Account</p><form><input type="password"></form>')).toBeUndefined();
    const controller = new AbortController();
    setImmediate(() => controller.abort());
    await expect(
      extract('<p>Test</p>'.repeat(10000), 'text/html', controller.signal),
    ).rejects.toThrow();
  });
});

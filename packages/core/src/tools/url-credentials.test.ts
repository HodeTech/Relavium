import { scrubSecrets, secretMaskRanges } from '@relavium/llm/scrub-secrets';
import { describe, expect, it } from 'vitest';
import { additionalUrlCredentials } from '@relavium/shared/url-credential-ranges';

import {
  boundForModel,
  projectSecretShapedValue,
  redactSecretShapedText,
  secretShapedRanges,
} from './bounding.js';

describe('additive userinfo masks (ADR-0237)', () => {
  it.each([
    'https://user:pa,Canary881@db.example/path',
    'https://u:pa/123://456://Canary881@host',
    'https://u:pa://part/123://Canary881@host',
    'https://u:pa@ss/123://456://Canary881@host',
    'https://u:pa/part://Canary881@host',
    'https://u:pa/123:\n//456://Canary881@host',
    'https://u:p://token:Sec1@Canary881',
    'https://u:http://x-access-key:p@ss://Canary881@db.example',
    'pg://token:Tango9QRx://tail,Canary881@host.example/a?x=b@d.com',
    '--token https\n://token:Tango9QRx:/\n/Canary881@host?q=public',
    'https://u:p://user:my/p\tassCanary881@host',
    'https://user:123,Canary881@db.example/path',
    'postgres://svc.reader:123,Canary881@db.example',
    'https://jane,doe:my,Canary881@host',
    'https://jane,doe:Canary881@host.example/path',
    'https://jane,doe:p://Canary881@host.example',
    'postgresql+psycopg2://svc.reader:123,Canary881@db.example',
    'https:/\n/user:pw/Canary881@host',
    'https:\t//user:pw,Canary881@host',
    'git+ssh://git:pa/Canary881@repo.example/a',
    'postgres://app:/Canary881@db.example',
    'postgres://app://Canary881@db.example',
    'postgres://app://Canary881:part@db.example',
    'postgres://app://user:Canary881@db.example',
    'postgres://123://Canary881:part@db.example',
    'https://user:////Canary881@service.example',
    'mysql://app:,Canary881@db.example',
    'redis://:a,b@Canary881@db.example',
    'mongodb+srv://user:p@ss/Canary881@db.example',
    'https://u:pa,Canary881?1@host.example/',
    'https://u:pa/Canary881#1@host.example/',
    'https://x-access-token:Ab/Canary881@Ef9Gh2Jk@github.com/o/r.git',
    'https://user:pa/' + 's'.repeat(600) + 'Canary881@host.example/',
    'htt\nps://user:pa/\tCanary881@host.example/',
  ])('hides the full password across public projections (%#)', async (input) => {
    const start = input.indexOf('Canary881');
    for (const spans of [secretShapedRanges(input), secretMaskRanges(input)]) {
      expect(
        spans.some((span) => span.start <= start && span.end >= start + 'Canary881'.length),
      ).toBe(true);
    }
    for (const project of [redactSecretShapedText, scrubSecrets]) {
      const shown = project(input);
      expect(shown).not.toContain('Canary881');
      expect(project(shown)).toBe(shown);
    }
    const projection = projectSecretShapedValue({ source: input });
    expect(JSON.stringify(projection.value)).not.toContain('Canary881');
    const summary = await boundForModel(
      { source: input, password: 'secret' },
      { maxBytes: 5000, maxLines: 40 },
      {},
    );
    expect(summary.summary).not.toContain('Canary881');
    const withoutSibling = await boundForModel(
      { source: input },
      { maxBytes: 5000, maxLines: 40 },
      {},
    );
    expect(withoutSibling.summary).not.toContain('Canary881');
  });

  it('keeps the union of the 64fb8772 and b3cf117e masks, including a password-position key', () => {
    // Distinct markers on each side of a delimiter. The older rule protects
    // the separate key. The later reading also carries token= through the host.
    for (const separator of [',', '/', ',\t', '\n/']) {
      const input =
        'password=Other936q https://Tango9QRx:token=Zebra16dx' +
        separator +
        'Canary881@db.example/path@Outer673x';
      const display = redactSecretShapedText(input);
      const journal = projectSecretShapedValue(input);
      expect(display).not.toMatch(/Other936q|Tango9QRx|Zebra16dx|Canary881|Outer673x/);
      // The comma ends the prior key value. Only the extended reading
      // hides the public path. A slash already belongs to both readings.
      if (separator !== '/') expect(journal).toEqual({ value: '[redacted]', settled: false });
      else expect(journal.value).toBe(display);
    }
  });

  it('keeps public destinations distinct and credentials out of settled journal identities', () => {
    const read = (text: string) => projectSecretShapedValue(text);
    for (const path of ['/one', '/two', '/x?q=public@example.invalid']) {
      const expected = { value: 'https://[redacted]@service.invalid' + path, settled: true };
      for (const pass of ['x,y', 'x/y'])
        expect(read('https://u:' + pass + '@service.invalid' + path)).toEqual(expected);
    }
    for (const text of [
      'https://host:8080/a@b',
      'https://host:8080/a/123://b@c',
      'https://public.example,https://next.example,https://c@d.example',
      'https://a:b/https://c@d.example',
      'https://host.example?next=a:b/c@d',
    ]) {
      expect(read(text)).toEqual({ value: text, settled: true });
    }
    for (const end of ['d@e', 'f@g']) {
      const text = 'https://public.example:443?next=a://b?next=c://' + end;
      expect(redactSecretShapedText(text)).toBe(text);
      expect(scrubSecrets(text)).toBe(text);
      expect(read(text)).toEqual({ value: text, settled: true });
    }
  });

  it('refuses a password key whose extended mask consumes a public destination', () => {
    for (const path of ['/one', '/two']) {
      const url = 'https://u:token=synthetic,tail@service.invalid' + path;
      expect(redactSecretShapedText(url)).toBe('https://[redacted]');
      expect(projectSecretShapedValue(url)).toEqual({ value: '[redacted]', settled: false });
    }
  });

  it('refuses replay and masks a slash password with repeated scheme separators', () => {
    const url = 'https://u:pa/123://456://ss@host';
    for (const mask of [redactSecretShapedText, scrubSecrets])
      expect(mask(url)).not.toMatch(/pa|123|456|ss/);
    expect(projectSecretShapedValue(url).settled).toBe(false);
  });

  it('refuses ambiguous nested credentials even when a fragment resembles a URL list', () => {
    for (const text of [
      'https://h.test:443?url=123://u://Canary881@h',
      'https://h.test:443?url=rtsp://u:Canary881@h',
      'https://h.test:443?url=rtsp://u:Canary881@h.test/a://d@e',
      'https://h.test:443?url=https://u:Canary881\r\n@h.test',
      'https://svc.reader:443?pw@x=a://Canary881@host',
      'https://svc.reader:443?pw,Canary881=ab://tail@host',
      'https://svc.reader:443#pw,Canary881=ab://tail@host',
      'https://u:p@Canary881://tail@host',
      'https://u:pa,Canary881://u:v@host',
      'https://u:p@ss://user:Canary881@host',
      'https://u:pa/Canary881,x://u:v@host',
      'https://u:Canary881,pa,http://u:v@host',
      'https://u:p@Canary881.example://tail@host',
      'https://u,ser://Canary881@host',
      'https://u@ser://Canary881@host',
      'postgres://app://Canary881/123://tail@db.example',
      'postgres://app://Canary881://tail@db.example',
      'postgres://app://Canary881/12:\n//tail@db.example',
    ]) {
      expect(
        additionalUrlCredentials(text, () => false),
        'SECRETS_URL_AMBIGUITY',
      ).toEqual([{ start: 0, end: text.length, ambiguous: true, overlaps: true }]);
      expect(redactSecretShapedText(text)).toBe('[redacted]');
      expect(scrubSecrets(text)).toBe('[REDACTED]');
      for (const ranges of [secretShapedRanges(text), secretMaskRanges(text)]) {
        const start = text.indexOf('Canary881');
        expect(ranges.some((r) => r.start <= start && r.end >= start + 'Canary881'.length)).toBe(
          true,
        );
      }
      expect(projectSecretShapedValue(text)).toEqual({ value: '[redacted]', settled: false });
    }
  });

  it('joins a split password before its last @ and refuses replay across fields', async () => {
    for (const separator of ['\t', '\n', '\r', '\r\n', '\u2028', '\u2029']) {
      const text = 'mongodb+srv://user:p@ss/Canary881' + separator + '@db.example';
      const start = text.indexOf('Canary881');
      expect(redactSecretShapedText(text)).not.toContain('Canary881');
      expect(scrubSecrets(text)).not.toContain('Canary881');
      for (const ranges of [secretShapedRanges(text), secretMaskRanges(text)])
        expect(
          ranges.some((span) => span.start <= start && span.end >= text.lastIndexOf('@')),
        ).toBe(true);
      expect(projectSecretShapedValue({ text }).settled).toBe(false);
      for (const value of [text, { text }, { text, password: 'secret' }]) {
        const result = await boundForModel(value, { maxBytes: 5000, maxLines: 40 }, {});
        expect(result.summary).not.toContain('Canary881');
      }
    }
  });

  it('preserves distinct public paths and refuses ambiguous journal identities', () => {
    expect(
      projectSecretShapedValue('https://proxy.example:https://user:p@ss@target.example/').settled,
    ).toBe(false);
    for (const prefix of [
      'http://localhost:$PORT',
      'http://localhost:PORT',
      'http://localhost:port',
      'https://registry.example:65536',
      'https://registry.example:8a',
      'https://registry.example:placeholder',
      'https://host:65536',
      'https://host:8a',
      'https://host:-1',
      'https://host:+8080',
      'https://host::8080',
      'https://host:HTTP_PORT',
      'https://host:PORT',
      'http://localhost:%PORT%',
      'http://localhost:$(PORT)',
      'https://registry.example:$env:PORT',
      'https://registry.example:8$PORT',
      'https://registry.example:9%PORT%',
      'https://registry.example:!PORT!',
      'https://app:<PORT>',
      'https://u:p@ss',
    ]) {
      for (const path of ['one', 'two']) {
        const text = prefix + '/' + path + '@h';
        expect(redactSecretShapedText(text)).not.toContain(path);
        expect(projectSecretShapedValue(text).settled, 'SECRETS_URL_JOURNAL').toBe(false);
        expect(projectSecretShapedValue({ content: text }).settled).toBe(false);
      }
    }
    for (const host of ['one.example', 'two.example']) {
      expect(projectSecretShapedValue('https://' + host + ':/pkg@latest').settled).toBe(false);
      const padded = 'https://' + host + ':000443/pkg@latest';
      expect(projectSecretShapedValue(padded)).toEqual({ value: padded, settled: true });
    }
    for (const tail of ['/one@b', '/two@b', '?user=x@y', '#name@other']) {
      expect(projectSecretShapedValue('https://u:p/ss@h' + tail)).toEqual({
        value: 'https://[redacted]@h' + tail,
        settled: true,
      });
    }
  });

  it('keeps token usernames separate from password-position keys and later fields', () => {
    for (const repo of ['one', 'two']) {
      const root = 'https://x-access-token:pat,Canary881@github.com/';
      expect(projectSecretShapedValue(root + repo)).toEqual({
        value: 'https://[redacted]@github.com/' + repo,
        settled: true,
      });
      const content =
        'DATABASE_URL=postgres://app:p,ass@' + repo + '.example\nOWNER=' + repo + '@example.com';
      expect(projectSecretShapedValue({ content }).settled).toBe(false);
    }
  });

  it('preserves older key readings across line breaks and declines disputed journal masks', async () => {
    for (const key of ['?token=', '#password=']) {
      const text = 'http://svc' + key + 'Ab:foo,pa@Canary881';
      expect(redactSecretShapedText(text)).not.toContain('Canary881');
      expect(projectSecretShapedValue(text).settled).toBe(false);
    }
    for (const sep of ['\n', '\t']) {
      const text = 'https://' + sep + 'DB_PASSWORD=Ab:foo,pa@Canary881';
      expect(redactSecretShapedText(text)).not.toContain('Canary881');
      expect(secretShapedRanges(text).at(-1)?.end).toBe(text.length);
      for (const result of [text, { url: text }]) {
        const value = await boundForModel(result, { maxBytes: 5000, maxLines: 40 }, {});
        expect(value.summary).not.toContain('Canary881');
      }
    }
    for (const host of ['one.example', 'two.example']) {
      for (const text of [
        'https://x-access-token:pat/AB9@' + host + '/data',
        'https://' + host + ':8443?view/raw&owner=public@example.org',
        'https://' + host + ':8443#/users?contact=public@example.org',
        'https://' + host + ':8443\\pub/owner@x',
      ]) {
        expect(projectSecretShapedValue({ url: text }).settled, text).toBe(false);
      }
    }
  });

  it('scans a dense one-MiB scheme list without crossing links', () => {
    const ambiguous = 'https://u:p,'.repeat(87381) + 'tail@h';
    expect(additionalUrlCredentials(ambiguous, () => false)).toEqual([
      { start: 0, end: ambiguous.length, ambiguous: true, overlaps: true },
    ]);
    const text = 'https://h.example,'.repeat(58254) + 'https://u:p,tail@h';
    expect(additionalUrlCredentials(text, () => false)).toEqual([
      { start: text.length - 10, end: text.length - 2 },
    ]);
  });

  it('keeps the two nearest separators across dense misses and advances past each host', () => {
    const misses = 'https://h.example,'.repeat(500);
    const first = 'postgres://app://Canary881@db.example';
    const second = 'git+ssh://u:p/Canary882@host';
    const text = misses + first + ' ' + misses + second;
    expect(
      additionalUrlCredentials(text, () => false).map(({ start, end }) => text.slice(start, end)),
    ).toEqual(['app://Canary881', 'u:p/Canary882']);
    for (const mask of [redactSecretShapedText, scrubSecrets])
      expect(mask(text)).not.toMatch(/Canary88[12]/);
    expect(projectSecretShapedValue(first).settled).toBe(false);
    expect(projectSecretShapedValue('postgres://app://user:pw@host').settled).toBe(false);
    expect(projectSecretShapedValue('https://host/path,https://public@host').value).toBe(
      'https://host/path,https://public@host',
    );
  });
});

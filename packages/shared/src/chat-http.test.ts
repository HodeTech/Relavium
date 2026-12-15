import { describe, expect, it } from 'vitest';
import { GlobalConfigSchema, ProjectConfigSchema } from './config.js';
import { chatHttpPermits, extractChatHttpAuthority, normalizeChatHttpDomain } from './content.js';

const globalPolicy = (allowed_domains: unknown) =>
  GlobalConfigSchema.safeParse({ chat_http: { allowed_domains } });

describe('operator chat HTTP domains (ADR-0112)', () => {
  it('accepts empty policy, normalizes before deduplication and keeps first occurrence order', () => {
    expect(globalPolicy([]).success).toBe(true);
    expect(GlobalConfigSchema.parse({ chat_http: {} })).toEqual({ chat_http: {} });
    expect(
      GlobalConfigSchema.parse({
        chat_http: { allowed_domains: ['A.B.', 'xn--bcher-kva.example', 'a.b', 'a.B.'] },
      }).chat_http?.allowed_domains,
    ).toEqual(['a.b', 'xn--bcher-kva.example']);
    expect(ProjectConfigSchema.safeParse({ chat_http: {} }).success).toBe(false);
    expect(GlobalConfigSchema.safeParse({ chat_http: { extra: true } }).success).toBe(false);
    for (const value of [1, 'a.b', null, [false]]) expect(globalPolicy(value).success).toBe(false);
  });
  it('counts entries before deduplication and length after a single root dot', () => {
    const full = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');
    expect(normalizeChatHttpDomain(full + '.')).toBe(full);
    expect(globalPolicy([full + 'x']).success).toBe(false);
    expect(globalPolicy(Array.from({ length: 128 }, () => 'a.b')).success).toBe(true);
    expect(globalPolicy(Array.from({ length: 129 }, () => 'a.b')).success).toBe(false);
  });
  it.each([
    '',
    '.',
    'a',
    '.example.org',
    'bad..com',
    'a.b..',
    '-a.b',
    'a-.b',
    'a.b-',
    'a.b_',
    'a b.c',
    'a.b\n',
    'a.b\0',
    'a.b:',
    'a.b:443',
    'user@a.b',
    'a.b/p',
    'a.b?q',
    'a.b#x',
    '*.example.org',
    '127.1',
    '127.0.0.1',
    '0x7f.1',
    'a.09',
    'a.0x',
    'a.0Xff.',
    'a.123',
    '[::1]',
    'a.local.',
    'a.Localhost',
    'svc.a.INTERNAL.',
    'K.example',
    'a。b',
    'bücher.de',
    'a'.repeat(64) + '.example',
  ])('rejects %j as a policy entry', (host) => {
    expect(normalizeChatHttpDomain(host)).toBeNull();
    expect(globalPolicy([host]).success).toBe(false);
  });
  it('compares exact hosts across valid ports and never widens by prefix or suffix', () => {
    for (const suffix of ['', ':443', ':00080', ':65535']) {
      const url = 'HTTPS://Api.Example.' + suffix + '/v1?q=%23';
      expect(chatHttpPermits(['API.EXAMPLE.'], url)).toBe(true);
      expect(extractChatHttpAuthority(url)).toMatchObject({
        host: 'api.example',
        port: suffix === '' ? 443 : Number(suffix.slice(1)),
      });
      for (const domains of [
        [],
        ['api.example.org'],
        ['x.api.example'],
        ['example'],
        ['api.example..'],
      ])
        expect(chatHttpPermits(domains, url)).toBe(false);
    }
    expect(extractChatHttpAuthority('https://Api.Example.:0443/path:81?x=@b.c')).toEqual({
      scheme: 'https',
      host: 'api.example',
      port: 443,
      hasCredentials: false,
    });
    expect(chatHttpPermits(['api.example'], 'https://sub.api.example')).toBe(false);
  });
  it.each([
    'http://a.b',
    'wss://a.b',
    'https://a.b..',
    'https://[a.b]',
    'https://a.b:',
    'https://a.b:0',
    'https://a.b:65536',
    'https://a.b@a.b',
    'https://a.b:123@a.b',
    'https://[a.b]:443',
    'https://a.b..:443',
    'https://a.b:/path',
    'https://K.b',
    'https://a.b\\@a.b',
    'https://a%2eb',
    'https://a.internal',
    'https://a.0x7f',
  ])('refuses a lossy or invalid chat authority %j', (url) => {
    expect(extractChatHttpAuthority(url)).toBeNull();
    expect(chatHttpPermits(['a.b', 'k.b'], url)).toBe(false);
  });
});

const IPV6_RUN = /[0-9A-Fa-f:.]/u;
const ZONE_PART = /[0-9A-Za-z_.~-]/u;
const WORD_PART = /[0-9A-Za-z_]/u;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/gu;
const ADDRESS_PREFIX = /\b(?:(?:https?|ftp|wss?|ssh|git|file):\/\/|www\.)/giu;
const STOP_ADDRESS = /[\s<>"'`){}]/u;
const EXTENSION_LIKE_TLDS = new Set([
  'md',
  'sh',
  'py',
  'rs',
  'ts',
  'js',
  'jsx',
  'tsx',
  'json',
  'yaml',
  'yml',
  'toml',
  'txt',
  'rb',
  'go',
  'java',
  'kt',
  'swift',
  'cs',
  'cc',
  'cpp',
  'hpp',
  'lock',
  'log',
  'zip',
  'mov',
  'pl',
  'so',
  'exe',
  'dll',
  'bat',
  'ps1',
  'env',
  'cfg',
  'ini',
  'csv',
  'xml',
  'html',
  'css',
  'scss',
  'svg',
  'png',
  'jpg',
  'gif',
]);

function validIPv6(candidate: string): boolean {
  if (candidate.length > 45 || candidate.indexOf(':') === candidate.lastIndexOf(':')) return false;
  // URL uses the platform's IPv6 parser. The instruction grammar allows decimal IPv4 tails with
  // leading zeros, so strip only that padding before validation and return the written form to callers.
  const boundary = candidate.lastIndexOf(':') + 1;
  const tail = candidate.slice(boundary);
  let literal = candidate;
  if (tail.includes('.')) {
    const octets = tail.split('.');
    if (
      octets.length !== 4 ||
      octets.some((part) => !/^\d{1,3}$/u.test(part) || Number(part) > 255)
    )
      return false;
    literal = candidate.slice(0, boundary) + octets.map((part) => String(Number(part))).join('.');
  }
  try {
    return new URL(`http://[${literal}]/`).hostname !== '[::]';
  } catch {
    return false;
  }
}

/** Scan maximal runs in linear time. Zones and brackets aren't part of the returned literal. */
export function findIPv6Literals(text: string): readonly string[] {
  const found = new Set<string>();
  let start = 0;
  while (start < text.length) {
    if (!IPV6_RUN.test(text[start] ?? '')) {
      start += 1;
      continue;
    }
    let runEnd = start + 1;
    while (IPV6_RUN.test(text[runEnd] ?? '')) runEnd += 1;
    let end = runEnd;
    while (end > start && text[end - 1] === '.') end -= 1;
    if (text[end - 1] === ':' && text[end - 2] !== ':') end -= 1;
    let tokenEnd = end;
    if (end === runEnd && text[end] === '%') {
      let zoneEnd = end + 1;
      while (zoneEnd <= end + 33 && ZONE_PART.test(text[zoneEnd] ?? '')) zoneEnd += 1;
      if (zoneEnd > end + 1 && zoneEnd <= end + 33) tokenEnd = zoneEnd;
    }
    if (!WORD_PART.test(text[start - 1] ?? '') && !WORD_PART.test(text[tokenEnd] ?? '')) {
      const candidate = text.slice(start, end);
      if (validIPv6(candidate)) found.add(candidate.toLowerCase());
    }
    start = Math.max(runEnd, tokenEnd);
  }
  return [...found];
}

function openingMarkdown(line: string): string {
  let rest = line;
  for (let count = 0; count < 8; count += 1) {
    const trimmed = rest.replace(/^[\t ]+/u, '');
    const marker = /^(?:>|(?:[-*+]|\d{1,9}[.)])[\t ]+)/u.exec(trimmed);
    if (marker === null) return trimmed;
    rest = trimmed.slice(marker[0].length);
  }
  return rest.replace(/^[\t ]+/u, '');
}

export function startsWithShellPrompt(line: string): boolean {
  return /^(?:\$[\t ]+|(?:PS>|[A-Z]:\\>)[\t ]*)\S/iu.test(openingMarkdown(line));
}

function addressEnd(text: string, start: number): number {
  let end = start;
  let openBracket = false;
  while (end < text.length) {
    const char = text[end] ?? '';
    if (STOP_ADDRESS.test(char)) break;
    if (char === '[') openBracket = true;
    if (char === ']') {
      if (!openBracket) break;
      openBracket = false;
    }
    end += 1;
  }
  return end;
}

function fullAddresses(text: string): ReadonlySet<string> {
  const found = new Set<string>();
  const prefix = new RegExp(ADDRESS_PREFIX);
  for (let match = prefix.exec(text); match !== null; match = prefix.exec(text)) {
    const form = match[0].toLowerCase();
    const www = form === 'www.';
    const start = www ? match.index : prefix.lastIndex;
    const end = addressEnd(text, prefix.lastIndex);
    if (end <= prefix.lastIndex) continue;
    prefix.lastIndex = end;
    const term = text.slice(start, end).replace(/[.,;:!?]+$/u, '');
    const authorityEnd = term.search(/[/\u003F#]/u);
    const authority = authorityEnd === -1 ? term : term.slice(0, authorityEnd);
    const suffix = authorityEnd === -1 ? '' : term.slice(authorityEnd);
    if (www && !/^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?$/iu.test(authority)) continue;
    if (!www && authority === '' && form !== 'file://') continue;
    const at = authority.lastIndexOf('@') + 1;
    found.add(
      (www ? '' : form) + authority.slice(0, at) + authority.slice(at).toLowerCase() + suffix,
    );
  }
  return found;
}

/** Keep the URL path, query and fragment when comparing against a person-approved baseline. */
export function findInstructionAddresses(text: string): ReadonlySet<string> {
  const found = new Set(fullAddresses(text));
  for (const [address] of text.matchAll(IPV4)) found.add(address);
  for (const address of findIPv6Literals(text)) found.add(address);
  return found;
}

function afterScheme(text: string, start: number): boolean {
  if (text.slice(start - 3, start) !== '://') return false;
  let index = start - 4;
  while (/[A-Za-z0-9.+-]/u.test(text[index] ?? '')) index -= 1;
  return index < start - 4 && /[A-Za-z]/u.test(text[index + 1] ?? '');
}

function domainTail(host: string): string | undefined {
  if (host.length > 253) return undefined;
  const labels = host.split('.');
  const tld = labels.at(-1) ?? '';
  if (labels.length < 2 || !/^(?:[a-z]{2,24}|xn--[a-z0-9]{1,20})$/iu.test(tld)) return undefined;
  return labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(part))
    ? tld.toLowerCase()
    : undefined;
}

/** The stricter Notes check. The instruction risk gate does not call this rule. */
export function findHostLikeTokens(text: string): readonly string[] {
  const hosts = new Set(findIPv6Literals(text));
  for (const [address] of text.matchAll(IPV4)) hosts.add(address);
  for (const candidate of text.matchAll(/[A-Za-z0-9.-]+/gu)) {
    const raw = candidate[0];
    let length = raw.length;
    while (length > 0 && raw[length - 1] === '.') length -= 1;
    const host = raw.slice(0, length);
    const tld = domainTail(host);
    if (tld === undefined) continue;
    const start = candidate.index;
    const folded = host.toLowerCase();
    if (
      afterScheme(text, start) ||
      folded.startsWith('www.') ||
      (text[start + length] === '/' && !EXTENSION_LIKE_TLDS.has(tld))
    )
      hosts.add(folded);
  }
  return [...hosts];
}

const COMMAND_FENCE = new Set([
  '',
  'sh',
  'bash',
  'zsh',
  'fish',
  'shell',
  'console',
  'terminal',
  'powershell',
  'pwsh',
  'ps1',
  'cmd',
  'bat',
]);
const COMMAND_SHAPES = [
  /[|]\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b/u,
  /\beval\s/u,
  /\bbase64\s+(?:-d|--decode)\b|--decode\b/u,
  /\b(?:curl|wget|iwr|Invoke-WebRequest)\b/iu,
];

/** Attribute command indicators to added lines, with fences tracked across all current lines. */
export function addedInstructionCommand(
  lines: readonly string[],
  added: ReadonlySet<number>,
): boolean {
  let fence:
    | {
        readonly marker: string;
        readonly width: number;
        readonly shell: boolean;
        readonly added: boolean;
      }
    | undefined;
  for (const [index, line] of lines.entries()) {
    const introduced = added.has(index);
    if (
      introduced &&
      (startsWithShellPrompt(line) || COMMAND_SHAPES.some((shape) => shape.test(line)))
    )
      return true;
    const content = openingMarkdown(line);
    const marker = /^(?<mark>`{3,}|~{3,})(?<info>.*)$/u.exec(content);
    const run = marker?.groups?.['mark'];
    const info = marker?.groups?.['info']?.trim() ?? '';
    if (fence === undefined) {
      const character = run?.[0];
      if (
        run !== undefined &&
        character !== undefined &&
        (character !== '`' || !info.includes('`'))
      )
        fence = {
          marker: character,
          width: run.length,
          shell: COMMAND_FENCE.has(info.toLowerCase()),
          added: introduced,
        };
    } else if (run?.[0] === fence.marker && run.length >= fence.width && info === '') {
      fence = undefined;
    } else if (
      (introduced || fence.added) &&
      fence.shell &&
      !/^(?:\s*$|#|::|rem\b)/iu.test(content)
    ) {
      return true;
    }
  }
  return false;
}

const NOTES_COMMAND_WORDS = new Set(
  'curl wget sh bash zsh dash fish node deno bun python python3 perl ruby php npm npx pnpm yarn pip pip3 pipx uv go cargo rustc make cmake docker podman kubectl ssh scp rsync git nc ncat telnet powershell pwsh eval exec sudo doas chmod chown rm mv cp dd base64 xargs env'.split(
    ' ',
  ),
);
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u;
const SCP_REMOTE =
  /(?:^|[\s([{<"'`])(?:(?<user>[a-z0-9_.-]+)@)?(?<host>[a-z0-9][a-z0-9.-]*|\[[a-f0-9:.]+\]):(?<path>[^\s:]+)(?=$|[\s)\]}>"'`])/giu;
const SPACED_SCHEME = /\b(https?|ftp|wss?|ssh|git|file)\s*:\s*\/\s*\/\s*(?=\S)/giu;

/** These stricter checks are used by the Notes capture gate only. */
export function hasNoteAddress(text: string): boolean {
  const joined = text.replace(SPACED_SCHEME, '$1://');
  return (
    findInstructionAddresses(joined).size > 0 ||
    findHostLikeTokens(text).length > 0 ||
    EMAIL.test(text) ||
    [...text.matchAll(SCP_REMOTE)].some(({ groups }) => {
      const path = groups?.['path'] ?? '';
      const host = groups?.['host'] ?? '';
      return (
        groups?.['user'] !== undefined ||
        host.includes('.') ||
        host.startsWith('[') ||
        path.includes('/')
      );
    })
  );
}

export function hasNoteCommand(text: string): boolean {
  const lines = text.split(/\r\n?|\n/u);
  if (addedInstructionCommand(lines, new Set(lines.keys()))) return true;
  if (/`{3,}|~{3,}/u.test(text)) return true;
  if (lines.some((line) => startsWithNoteCommand(openingMarkdown(line)))) return true;
  for (const [, code] of text.matchAll(/`([^`\r\n]*)`/gu)) {
    if (code !== undefined && startsWithNoteCommand(code.toLowerCase())) return true;
  }
  return false;
}

function startsWithNoteCommand(text: string): boolean {
  const first = text.trimStart().split(/\s/u, 1)[0];
  return first !== undefined && NOTES_COMMAND_WORDS.has(first);
}

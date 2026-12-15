import { finished } from 'node:stream/promises';
import { setImmediate } from 'node:timers/promises';
import { SAXParser } from 'parse5-sax-parser';
import { codePointBoundary } from '../render/output-masking.js';

const excluded = new Set([
  'script',
  'style',
  'template',
  'nav',
  'aside',
  'footer',
  'noscript',
  'svg',
  'canvas',
  'iframe',
  'object',
  'form',
  'dialog',
  'select',
  'button',
  'textarea',
  'audio',
  'video',
]);
// Replaced content can separate visible tokens even though the reader
// cannot represent its visual meaning. Never concatenate across it.
const nonRendering = new Set(['script', 'style', 'template', 'noscript']);
const replaced = new Set([
  'input',
  'svg',
  'img',
  'canvas',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'button',
  'select',
  'textarea',
]);
const empty = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const block = new Set([
  'details',
  'summary',
  'fieldset',
  'legend',
  'menu',
  'search',
  'hgroup',
  'center',
  'dir',
  'listing',
  'xmp',
  'marquee',
  'meter',
  'progress',
  'p',
  'div',
  'header',
  'section',
  'main',
  'article',
  'figure',
  'figcaption',
  'address',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ol',
  'ul',
  'li',
  'dl',
  'dt',
  'dd',
  'pre',
  'table',
  'tr',
  'caption',
  'hr',
  'br',
]);

/** Keep only a small prefix of each possible region, even if a later
 * main element displaces the entire body. Preserve whitespace in pre. */
class Passage {
  #text = '';
  #line = 1;
  readonly rows = new Set<number>();
  cut = false;
  heading = '';
  append(value: string, verbatim = false) {
    if (this.cut) return;
    const remaining = 24 * 1024 - this.#text.length;
    let part = value;
    if (!verbatim) {
      part = part.replace(/\s+/gu, ' ');
      if (!this.#text || /[ \n]$/u.test(this.#text)) part = part.trimStart();
    }
    if (this.heading && part.trim()) {
      part = this.heading + part.trimStart();
      this.heading = '';
    }
    if (part.length > remaining) this.cut = true;
    const end = codePointBoundary(part, remaining);
    const retained = part.slice(0, end);
    if (retained.includes('\n')) this.#line += retained.split('\n').length - 1;
    this.#text += retained;
  }
  line(completeRow = false) {
    this.heading = '';
    if (!this.#text || this.cut || this.#text.endsWith('\n')) return;
    if (completeRow) this.rows.add(this.#line);
    this.append('\n', true);
  }
  gap() {
    if (this.#text && !/[ \n]$/u.test(this.#text)) this.append(' ', true);
  }
  cell() {
    this.gap();
    this.append('| ', true);
  }
  text() {
    return this.#text.trimEnd();
  }
}

interface Frame {
  readonly name: string;
  readonly row?: { cells: number } | undefined;
  readonly hidden: boolean;
  readonly foreign: boolean;
  readonly head: boolean;
  readonly title: boolean;
  readonly annotation?: string | undefined;
  readonly pre: boolean;
  readonly content: boolean;
}

/** Inert token consumption only. The stack bounds structural work and closes
 * mismatched formatting through the matching ancestor. Never read URL attributes. */
export async function htmlPassage(input: string, signal: AbortSignal) {
  const parser = new SAXParser();
  const body = new Passage();
  const main = new Passage();
  const title = new Passage();
  const stack: Frame[] = [];
  let invalid = false;
  let preferred = false;
  const target = () => (stack.at(-1)?.content ? main : body);
  const reject = () => {
    invalid = true;
    parser.stop();
  };
  parser.on('startTag', ({ tagName: name, attrs, selfClosing }) => {
    if (stack.length >= 128 || attrs.length > 256) return reject();
    if (name === 'body' && stack.at(-1)?.head) {
      const i = stack.findLastIndex((frame) => frame.name === 'head');
      if (i >= 0) stack.length = i;
    }
    const parent = stack.at(-1);
    if (
      name === 'input' &&
      attrs.some((a) => a.name === 'type' && a.value.toLowerCase() === 'password')
    )
      return reject();
    const concealed =
      !!parent?.hidden ||
      attrs.some(
        ({ name: key, value }) =>
          key === 'hidden' ||
          key === 'inert' ||
          (key === 'aria-hidden' && value.trim().toLowerCase() === 'true') ||
          (key === 'role' && /^(?:navigation|banner|contentinfo)$/iu.test(value)) ||
          (key === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/iu.test(value)),
      );
    const head = name === 'head' || !!parent?.head;
    const hidden = concealed || excluded.has(name);
    const foreign = !!parent?.foreign || name === 'svg' || name === 'math';
    if (!concealed && !head) {
      // A linear text projection would change fractions, exponents and
      // readings into a single fabricated value.
      if (name === 'math' || name === 'ruby') return reject();
    }
    // aria-hidden can describe a visible separator. Preserve a boundary
    // around the outer omitted element without copying its content.
    if (!head && !parent?.hidden && (replaced.has(name) || (hidden && !nonRendering.has(name))))
      target().gap();
    const row = name === 'tr' ? { cells: 0 } : parent?.row;
    const cell = name === 'td' || name === 'th';
    if (row && !hidden && name === 'pre') return reject();
    // A flat row cannot faithfully express a grid with spans or a nested table.
    if (
      !parent?.hidden &&
      !head &&
      ((parent?.row && (name === 'table' || name === 'tr')) ||
        (cell &&
          (!row ||
            attrs.some((a) => (a.name === 'rowspan' || a.name === 'colspan') && a.value !== '1'))))
    )
      return reject();
    const content =
      !!parent?.content ||
      (!row &&
        (name === 'main' ||
          // A related article must not displace the page around it.
          attrs.some((a) => a.name === 'role' && a.value === 'main')));
    if (content && !head && !hidden) preferred = true;
    if (!empty.has(name) && !(foreign && selfClosing))
      stack.push({
        name,
        foreign,
        hidden,
        head,
        content,
        row,
        title: name === 'title',
        annotation:
          name === 'sup' || name === 'sub'
            ? name
            : name === 'del' || name === 's' || name === 'strike'
              ? 'deleted'
              : name === 'ins'
                ? 'inserted'
                : parent?.annotation,
        pre: name === 'pre' || !!parent?.pre,
      });
    if (cell && row && !parent?.hidden && !head) {
      if (row.cells++ > 0) target().cell();
    } else if (!hidden && !head && block.has(name)) {
      if (parent?.row) target().gap();
      else {
        target().line();
        if (/^h[1-6]$/u.test(name)) target().heading = '#'.repeat(Number(name[1])) + ' ';
      }
    }
  });
  parser.on('endTag', ({ tagName: name }) => {
    const i = stack.findLastIndex((frame) => frame.name === name);
    if (i < 0) return;
    if (block.has(name) && !stack[i]?.hidden) {
      if (stack[i]?.row && name !== 'tr') target().gap();
      else target().line(name === 'tr');
    }
    stack.length = i;
  });
  parser.on('text', ({ text }) => {
    const frame = stack.at(-1);
    if (frame?.hidden) return;
    if (frame?.title) title.append(text);
    else if (!frame?.head) {
      const value = frame?.row ? text.replaceAll('|', '\\|') : text;
      if (frame?.annotation && value.trim())
        target().append('[' + frame.annotation + ' ' + value + ']', frame.pre);
      else target().append(value, frame?.pre);
    }
  });
  parser.resume();
  const complete = finished(parser, { cleanup: true });
  try {
    for (let i = 0; i < input.length && !invalid; i += 8192) {
      signal.throwIfAborted();
      parser.write(input.slice(i, i + 8192));
      await setImmediate();
    }
    signal.throwIfAborted();
  } finally {
    parser.end();
    await complete;
  }
  const useMain = preferred && !!main.text().trim();
  const passage = useMain ? main : body;
  if (invalid) return undefined;
  return {
    text: passage.text(),
    rows: passage.rows,
    title: title.cut ? '' : title.text(),
    cut: passage.cut,
    omitted: useMain && (body.cut || !!body.text().trim()),
  };
}

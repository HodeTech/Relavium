'use strict';

// The compiled HTML is also a readable English manual without scripting.
// Only trusted, build-time markup is shown. Search and URL input stay text.
function setupManual() {
  const editions = [...document.querySelectorAll('.edition')];
  const fallback = element('p', '#translation-note');
  const notices = {
    de: 'Die Dokumentation ist auf Englisch und Türkisch verfügbar. Sie sehen die englische Ausgabe.',
    fr: 'La documentation est disponible en anglais et en turc. La version anglaise est affichée.',
    ar: 'الوثائق متاحة بالإنجليزية والتركية. تُعرض الآن النسخة الإنجليزية.',
    zh: '文档目前提供 English 和 Türkçe 两个版本。你正在查看 English 版。',
  };
  const topics = element('button', '#topics-toggle');
  const contents = element('aside', '#contents');
  const outline = element('div', '#contents div');
  const search = element('button', '#find');
  const dialog = element('dialog', '#lookup');
  const input = element('input', '#lookup input');
  const close = element('button', '#lookup button');
  const results = element('div', '#matches');
  const status = element('p', '#lookup p');
  const source = element('a', '#source-link');
  const grid = element('div', '.manual-grid');
  let book = element('div', '.edition');
  // Static anchor IDs let the English guide work without JS. With routing
  // enabled, prevent native fragment scrolling from skipping the language notice.
  for (const article of document.querySelectorAll('article[data-page]'))
    article.removeAttribute('id');
  document.getElementById('agents')?.remove();
  let turkish = false;
  /** @type {HTMLHeadingElement[]} */
  let sections = [];

  function toggle(open = false) {
    grid.classList.toggle('topics-open', open);
    topics.setAttribute('aria-expanded', String(open));
    if (open) book.querySelector('a[aria-current]')?.closest('a')?.focus();
  }
  topics.addEventListener('click', () => toggle(!grid.classList.contains('topics-open')));
  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && !topics.contains(event.target)) toggle();
  });
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof Element && !event.target.closest('.topics, #topics-toggle'))
      toggle();
  });

  function updateOutline() {
    let index = 0;
    sections.forEach((heading, i) => {
      if (heading.getBoundingClientRect().top <= 122) index = i;
    });
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2)
      index = Math.max(0, sections.length - 1);
    [...outline.children].forEach((item, i) => item.classList.toggle('current', i === index));
  }
  window.addEventListener('scroll', updateOutline, { passive: true });

  function navigate(moveFocus = false) {
    const [requested, anchor] = location.hash.slice(1).split('/');
    const slug = requested === 'agents' ? 'build-an-agent' : requested;
    const pages = [...book.querySelectorAll('article')];
    const page = pages.find((p) => p.dataset.page === slug) ?? pages[0];
    for (const article of pages) article.hidden = article !== page;
    const id = page.dataset.page;
    const title = element('h1', '.edition:not([hidden]) article:not([hidden]) h1');
    document.title = title.textContent + ' · ' + (turkish ? 'Relavium Belgeleri' : 'Relavium Docs');
    for (const link of book.querySelectorAll('.topics a')) {
      if (link.getAttribute('href') === '#' + id) {
        link.setAttribute('aria-current', 'page');
        const sidebar = link.parentElement;
        if (sidebar && sidebar.clientHeight < sidebar.scrollHeight) {
          const rect = link.getBoundingClientRect();
          const bounds = sidebar.getBoundingClientRect();
          if (rect.top < bounds.top || rect.bottom > bounds.bottom)
            sidebar.scrollTop += rect.top - bounds.top - bounds.height / 3;
        }
      } else link.removeAttribute('aria-current');
    }
    sections = [...page.querySelectorAll('h2')];
    outline.replaceChildren(
      ...sections.map((heading) => {
        const link = document.createElement('a');
        link.textContent = heading.textContent;
        link.href = '#' + id + '/' + heading.dataset.anchor;
        return link;
      }),
    );
    const revision = document.documentElement.dataset.revision ?? 'main';
    source.href =
      'https://github.com/HodeTech/Relavium/blob/' +
      revision +
      '/docs/usermanuals/' +
      page.dataset.source;
    const target = sections.find((h) => h.dataset.anchor === anchor);
    if (target && (fallback.hidden || moveFocus))
      target.scrollIntoView({ block: 'start', behavior: 'instant' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
    if (moveFocus) (target ?? title).focus({ preventScroll: true });
    updateOutline();
  }

  function translate() {
    turkish = language === 'tr';
    const locale = turkish ? 'tr' : 'en';
    book = element('div', '.edition[lang="' + locale + '"]');
    for (const edition of editions) edition.toggleAttribute('hidden', edition !== book);
    fallback.textContent = language === 'en' || language === 'tr' ? '' : notices[language];
    fallback.hidden = !fallback.textContent;
    const label = turkish ? 'Belgelerde ara' : 'Search docs';
    topics.setAttribute('aria-label', turkish ? 'Konular' : 'Topics');
    contents.lang = dialog.lang = search.lang = locale;
    element('h3', '#contents h3').textContent = turkish ? 'Bu sayfada' : 'On this page';
    source.textContent = turkish ? 'Markdown kaynağı ↗' : 'View Markdown ↗';
    element('span', '#find span').textContent = input.placeholder = label;
    for (const node of [dialog, input, search]) node.setAttribute('aria-label', label);
    close.setAttribute('aria-label', turkish ? 'Kapat' : 'Close');
    toggle();
    navigate();
  }

  // Match both dotted and dotless I, including ASCII command names.
  function fold(value = '') {
    return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
  }

  function findMatches() {
    const terms = fold(input.value.trim()).split(/\s+/);
    /** @type {{url: string, title: string, heading: string, score: number}[]} */
    const matches = [];
    for (const article of book.querySelectorAll('article')) {
      const title = article.querySelector('h1')?.textContent ?? '';
      let anchor = '';
      let heading = article.querySelector('.chapter')?.textContent ?? '';
      for (const block of article.children) {
        if (block instanceof HTMLHeadingElement && block.tagName === 'H2') {
          heading = block.textContent ?? '';
          anchor = '/' + block.dataset.anchor;
          continue;
        }
        if (!block.matches('p, ol, ul, blockquote, .snippet')) continue;
        const body = fold(block.textContent ?? '');
        const context = fold(title + ' ' + heading);
        if (!terms.every((word) => context.includes(word) || body.includes(word))) continue;
        const url = '#' + article.dataset.page + anchor;
        if (matches.some((item) => item.url === url)) continue;
        const score = terms.filter((word) => context.includes(word)).length;
        matches.push({ url, title, heading, score });
        if (!terms[0] || terms.every((word) => fold(title).includes(word))) break;
      }
    }
    status.textContent = matches.length
      ? String(matches.length) +
        (turkish ? ' sonuç' : matches.length === 1 ? ' result' : ' results')
      : turkish
        ? 'Sonuç bulunamadı. Daha kısa bir terim deneyin.'
        : 'No results. Try a shorter term.';
    matches.sort((a, b) => b.score - a.score);
    results.replaceChildren(
      ...matches.map((match) => {
        const link = document.createElement('a');
        link.href = match.url;
        const title = document.createElement('strong');
        title.textContent = match.title;
        link.append(title, document.createTextNode(match.heading));
        return link;
      }),
    );
  }
  function openSearch() {
    input.value = '';
    findMatches();
    dialog.showModal();
    input.focus();
    results.scrollTop = 0;
  }
  search.addEventListener('click', openSearch);
  input.addEventListener('input', findMatches);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || (event.target instanceof Element && event.target.closest('a')))
      dialog.close();
  });
  dialog.addEventListener('keydown', (event) => {
    const links = [...results.querySelectorAll('a')];
    if (event.key === 'Enter' && event.target === input) links[0]?.click();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const index = links.findIndex((a) => a === event.target);
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    (links[next] ?? input).focus();
  });
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (!dialog.open) openSearch();
    }
    if (event.key === 'Escape' && grid.classList.contains('topics-open')) {
      toggle();
      topics.focus();
    }
  });
  document.addEventListener('languagechange', translate);
  element('a', '.skip').addEventListener('click', (event) => {
    event.preventDefault();
    element('h1', '.edition:not([hidden]) article:not([hidden]) h1').focus();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  window.addEventListener('hashchange', () => navigate(true));
  document.addEventListener('click', (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest('a')?.getAttribute('href') === location.hash
    )
      navigate(true);
  });
  if (/Mac|iPhone|iPad/.test(navigator.platform)) element('kbd').textContent = '⌘ K';
  search.hidden = contents.hidden = false;
  translate();
}
enhance(setupManual, 'docs-ready');

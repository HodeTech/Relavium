"""Compile the manual's small Markdown subset into one offline, CSP-safe page."""

import argparse
from html import escape
from pathlib import Path
import re
import tempfile

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/usermanuals"
OUTPUT = ROOT / "site/docs/index.html"
LINK = r"\[([^\]]+)\]\(([^)]+)\)"
INLINE = re.compile(r"`([^`]+)`|\*\*([^*]+)\*\*|" + LINK)
BLOCK = re.compile(r"```(bash|powershell|cmd|yaml|json|text)\n([\s\S]+?)\n```")
LINKS = {"site/index.html#playground": "/#playground", "site/hello.relavium.yaml": "/hello.relavium.yaml",
         "site/install.sh": "/install.sh", "site/install.ps1": "/install.ps1", "site/install.cmd": "/install.cmd"}


def read(path):
    if path.is_symlink() or not path.resolve().is_relative_to(GUIDE):
        raise ValueError(f"Unexpected source {path}")
    text = path.read_text(encoding="utf-8").strip()
    if not re.match(r"^# [^\n]+\n\n", text) or text.count("\n# "):
        raise ValueError(f"Expected one title in {path}")
    return text


def index(directory, categories=False):
    entries = []
    for name, ref in re.findall(r"^- " + LINK + r"$", read(directory / "README.md"), re.M):
        suffix = r"/README\.md" if categories else r"\.md"
        if not re.fullmatch(r"[a-z][a-z0-9-]*" + suffix, ref):
            raise ValueError(f"Invalid index path {ref}")
        path = directory / ref
        if read(path).splitlines()[0] != "# " + name:
            raise ValueError(f"Check index title for {path}")
        entries.append((name, path))
    if not entries:
        raise ValueError(f"Empty index in {directory}")
    return entries


def pages(language):
    base = GUIDE / language
    paths = {}
    for group, contents in index(base, True):
        for title, path in index(contents.parent):
            if path.stem in paths:
                raise ValueError(f"Duplicate page {path}")
            paths[path.stem] = (group, title, path)
    files = {p for p in base.rglob("*.md") if p.name != "README.md"}
    if files != {p for _, _, p in paths.values()}:
        raise ValueError(f"Unlisted pages under {base}")
    return paths


def destination(source, ref, book):
    if ref.startswith("https://"):
        return ref
    name, sep, fragment = ref.partition("#")
    target = (source.parent / name).resolve()
    if not target.is_file() or not target.is_relative_to(ROOT):
        raise ValueError(f"Bad link {ref} in {source}")
    if target.is_relative_to(GUIDE):
        if target != book[target.stem][2] or sep:
            raise ValueError(f"Invalid manual link {ref} in {source}")
        return "#" + target.stem
    path = target.relative_to(ROOT).as_posix() + sep + fragment
    return LINKS.get(path, "https://github.com/HodeTech/Relavium/blob/main/" + path)


def inline(line, source, book):
    parts = []
    start = 0
    for match in INLINE.finditer(line):
        parts.append(escape(line[start:match.start()]))
        code, bold, label, ref = match.groups()
        if code:
            parts.append(f"<code>{escape(code)}</code>")
        elif bold:
            parts.append(f"<strong>{escape(bold)}</strong>")
        else:
            url = escape(destination(source, ref, book))
            attrs = ' data-home' if url.startswith('/#') else ''
            if url == '/hello.relavium.yaml':
                attrs = ' download'
            parts.append(f'<a href="{url}"{attrs}>{escape(label)}</a>')
        start = match.end()
    return "".join(parts) + escape(line[start:])


def blocks(source):
    """Blank lines separate paragraphs only outside a fenced sample."""
    body = read(source).split("\n\n", 1)[1]
    start = 0
    while start < len(body):
        if body.startswith("```", start):
            fence = BLOCK.match(body, start)
            if not fence or body[fence.end():fence.end() + 2] not in ("", "\n\n"):
                raise ValueError(f"Invalid code sample in {source}")
            end = fence.end()
        else:
            end = body.find("\n\n", start)
            if end == -1:
                end = len(body)
        yield body[start:end]
        start = end + 2


def render(source, book, language, anchors):
    copy = 'Copy code' if language == 'en' else 'Kodu kopyala'
    result = []
    headings = 0
    for block in blocks(source):
        fence = BLOCK.fullmatch(block)
        if fence:
            syntax, code = fence.groups()
            result.append(f'<div class="snippet command" dir="ltr"><div>{syntax}'
                          f'<button type="button" class="copy" aria-label="{copy}" title="{copy}">'
                          '<svg aria-hidden="true" class="icon"><use href="#copy"/></svg></button></div>'
                          f'<pre><code>{escape(code)}</code></pre></div>')
            continue
        if block.startswith("## ") and "\n" not in block:
            if headings >= len(anchors):
                raise ValueError(f"Extra section in {source}: {block}")
            key = anchors[headings]
            headings += 1
            result.append(f'<h2 data-anchor="{key}" tabindex="-1">{escape(block[3:])}</h2>')
            continue
        if block.startswith("- ") or block.startswith("1. "):
            tag = "ul" if block.startswith("- ") else "ol"
            items = []
            for row in block.splitlines():
                prefix = "- " if tag == "ul" else f"{len(items)+1}. "
                if not row.startswith(prefix):
                    raise ValueError(f"Invalid list in {source}: {row}")
                items.append('<li>' + inline(row[len(prefix):], source, book) + '</li>')
            result.append(f'<{tag}>' + ''.join(items) + f'</{tag}>')
            continue
        if "\n" in block or block.startswith(("#", "```")):
            raise ValueError(f"Unexpected block in {source}: {block[:60]}")
        tag = "blockquote" if block.startswith("> ") else "p"
        result.append(f'<{tag}>' + inline(block.removeprefix("> "), source, book) + f'</{tag}>')
    if headings != len(anchors):
        raise ValueError(f"Unmatched sections in {source}")
    return "\n".join(result)


def edition(language, book, english):
    tr = language == 'tr'
    nav, stories = [], []
    previous = None
    ordered = list(book)
    for position, (slug, (group, title, path)) in enumerate(book.items()):
        origin = english[slug][2]
        if path.parent.name != origin.parent.name:
            raise ValueError(f"Category mismatch in {path}")
        if group != previous:
            nav.append(f'<h3>{escape(group)}</h3>')
            previous = group
        nav.append(f'<a href="#{slug}">{escape(title)}</a>')
        anchors = [re.sub('[^a-z0-9]+', '-', text.lower()).strip('-')
                   for text in (b[3:] for b in blocks(origin) if b.startswith("## "))]
        if len(anchors) != len(set(anchors)) or not all(anchors):
            raise ValueError(f"Ambiguous heading in {origin}")
        samples = [BLOCK.findall(read(p)) for p in (origin, path)]
        original, translated = [[s for s in sample if s[0] != "text"] for sample in samples]
        if original != translated:
            raise ValueError(f"Translated command or code mismatch in {path}")
        if slug == "first-run" and ("yaml", (ROOT / "site/hello.relavium.yaml").read_text().strip()) not in samples[0]:
            raise ValueError("First run differs from the downloadable example")
        content = render(path, book, language, anchors)
        if slug == "welcome":
            content = re.sub(r'<li><a (.*?)>(.*?)</a> — (.*?)</li>',
                             r'<li><a \1><strong>\2</strong>\3</a></li>', content)
        links = []
        for i, caption in ((position-1, '← Önceki' if tr else '← Previous'),
                           (position+1, 'Sonraki →' if tr else 'Next →')):
            if 0 <= i < len(ordered):
                target = ordered[i]
                links.append(f'<a href="#{target}"><small>{caption}</small>{escape(book[target][1])}</a>')
        alias = '<span id="agents"></span>' if not tr and slug == "build-an-agent" else ""
        stories.append(f'<article id="{"tr-" if tr else ""}{slug}" data-page="{slug}" data-source="{path.relative_to(GUIDE)}">'
                       f'{alias}<div class="chapter">{escape(group)}</div><h1 tabindex="-1">{escape(title)}</h1>\n'
                       f'{content}\n<div class="adjacent">{"".join(links)}</div></article>')
    label = "Konular" if tr else "Topics"
    return (f'<div class="edition" lang="{language}" dir="ltr"{" hidden" if tr else ""}>'
            f'<aside class="topics" aria-label="{label}">' + "\n".join(nav) + '</aside>'
            '<div class="reading">' + "\n".join(stories) + '</div></div>')


def build():
    en, tr = pages("en"), pages("tr")
    if list(en) != list(tr):
        raise ValueError("Both manuals must have the same pages in the same order")
    template = Path(__file__).with_name("docs.html").read_text(encoding="utf-8")
    if template.count('<!-- manuals -->') != 1:
        raise ValueError("Expected one manual placeholder in docs.html")
    return template.replace('<!-- manuals -->', edition('en', en, en) + edition('tr', tr, en))


def main(argv=None, output=OUTPUT):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--revision", help="Full Git commit of the release being packaged")
    args = parser.parse_args(argv)
    html = build()
    if args.revision is not None:
        if not re.fullmatch(r"[a-f0-9]{40}", args.revision):
            parser.error("Expected a full, lowercase Git revision")
        if html.count('<html lang="en">') != 1:
            parser.error("Expected one revision marker in the manual template")
        html = html.replace('<html lang="en">', f'<html lang="en" data-revision="{args.revision}">')
        base = "https://github.com/HodeTech/Relavium/blob/"
        html = html.replace(base + "main/", base + args.revision + "/")
    data = html.encode()
    if args.check:
        if not output.exists() or output.read_bytes() != data:
            raise SystemExit("Regenerate the guide with python3 tools/website/build-docs.py")
    else:
        output.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
            staged = Path(scratch) / output.name
            staged.write_bytes(data)
            staged.replace(output)
    print(f"Manuals verified ({len(data)} bytes)")


if __name__ == "__main__":
    main()

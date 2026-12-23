# Relavium user manuals

Open the [English guide](en/README.md) or [Türkçe kullanım kılavuzu](tr/README.md).
Start with [Home in English](en/getting-started/home.md) or [Türkçe Home rehberi](tr/getting-started/home.md).
Both editions cover the development CLI. Product contracts remain in [reference](../reference/README.md).

## Updating the guide

- Document a task from Home or chat first. Put optional shell equivalents last. Mark prerequisites, charges, confirmation and expected outcomes. Check against the current executable and implementation before publishing.
- Edit the matching Markdown pages in both languages. Keep directory names, page slugs, section order, command names and executable examples aligned. Use unique page slugs across categories.
- Each language README orders the categories. Each category README orders its pages. Use one Markdown list link per entry, with the linked file's title. These indexes also drive the website.
- Use one H1, H2 sections, one paragraph per line, simple lists, single-line blockquotes, links, bold, inline code and fenced code blocks. Keep technical references relative.
- Run `python3 tools/website/build-docs.py` from the repository root. Review the [generated site](../../site/docs/index.html) and follow the [website checks](../../site/README.md). Commit the regenerated page with its sources.

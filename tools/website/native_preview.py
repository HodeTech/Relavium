"""Add the native installer experience to a disposable website copy only (ADR-0276)."""
import stat
from pathlib import Path

from native_installers import validate_release

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1] / "site"
SYSTEMS = {
    "apple-darwin": ("mac", "macOS"),
    "pc-windows-msvc": ("win", "Windows"),
    "unknown-linux-gnu": ("linux", "Linux · glibc"),
    "unknown-linux-musl": ("linux", "Linux · musl"),
}


def _options(releases):
    if not releases:
        raise ValueError("No approved targets")
    choices = []
    for target, record in sorted(releases.items()):
        _, size, _ = validate_release(target, record)
        arch, suffix = target.split("-", 1)
        system, label = SYSTEMS[suffix]
        processor = "arm64" if arch == "aarch64" else "x64"
        choices.append(
            f'<option value="{target}" data-system="{system}" dir="ltr" '
            f'data-version="{record["version"]}" data-helper="{record["helper"]}" '
            f'data-size="{size}" data-bytes="{record["bytes"]}">{label} · {processor}</option>'
        )
    return "\n".join(choices)


def _section(text, start, end):
    if text.count(start) != 1 or text.count(end) != 1:
        raise ValueError("Website template changed, review the native preview")
    first = text.index(start)
    return text[first:text.index(end, first)]


def render(site: Path, releases: dict):
    """Render validated installer pins without changing the deployable npm site."""
    if site.resolve() == SOURCE:
        raise ValueError("Native preview requires a separate site copy")
    output = {}
    for name in ("index.html", "script.js", "styles.css"):
        path = site / name
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or path.samefile(SOURCE / name):
            raise ValueError("Expected an independent, regular website file")
        output[name] = path.read_text(encoding="utf-8")

    page = output["index.html"]
    switch = '<fieldset\n            class="install-switch"'
    shell = _section(page, switch, '<p class="install-tip" data-method="bash"')
    shell = shell.replace("macOS / Linux", "Bash")
    old_command = "(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)"
    if shell.count(old_command) != 1:
        raise ValueError("Expected the current Bash installation command")
    shell = shell.replace(old_command, "bash -o pipefail -c 'curl -fsS "
                          "https://site.rehearsal.invalid/install-v1.sh | bash'")
    template = (HERE / "native-preview.html").read_text(encoding="utf-8")
    template = template.replace("<!-- native-targets -->", _options(releases))
    template = template.replace("<!-- native-shell -->", shell)
    output["index.html"] = page.replace(
        _section(page, '<p data-i18n="installSubtitle"', '<a class="guide-link" data-home href="/docs#build-an-agent"'),
        '<p data-i18n="nativeSubtitle" class="subtitle">Install the CLI and try a small workflow '
        'without an API key.</p>\n',
    ).replace(
        _section(page, switch, '<p class="home-start"'),
        template,
    )
    script = output["script.js"]
    output["script.js"] = script.replace(
        _section(script, "function setupInstallers()", "function setupCopy()"), "",
    ).replace(
        _section(script, "if (document.querySelector('.install-switch'))", "enhance(bindPage,"),
        (HERE / "native-preview.js").read_text(encoding="utf-8"),
    )
    output["styles.css"] += (HERE / "native-preview.css").read_text(encoding="utf-8")
    for name, contents in output.items():
        (site / name).write_text(contents, encoding="utf-8")

"""Add the native installer experience to a disposable website copy only (ADR-0276)."""
import json
import stat
from html import escape
from pathlib import Path

from native_installers import pin_downloads, sha, site_origin, validate_release, windows_commands

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1] / "site"
PAGE = "index.html"
SCRIPT = "script.js"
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


def _bash_command(script, production):
    if not script:
        raise ValueError("Missing Bash installer")
    # Older curl versions enforce --max-filesize only for known lengths.
    # Limit file writes in the download subshell too, allowing 512-byte blocks.
    # Use explicit success checks. Bash 3.2 can continue past a false [[ ]] with -e.
    blocks = (len(script) + 511) // 512
    return (
        "bash -c '"
        'umask 077; cleanup() { rm -f "$f"; }; '
        '[[ ${TMPDIR:-/tmp} = /* ]] && f=$(mktemp "${TMPDIR:-/tmp}/relavium.XXXXXXXX") && '
        'trap cleanup EXIT && '
        f'c=$(ulimit -f {blocks} && curl -q -fsS --proto =https --connect-timeout 10 --max-time 30 --max-filesize {len(script)} '
        '-o "$f" -w "%{http_code}" ' + site_origin(production) + '/install-v1.sh) && '
        '[[ $c = 200 && -s $f ]] && '
        'h=$(sha256sum <"$f" 2>/dev/null || shasum -a 256 <"$f") && '
        '[[ ${h%% *} = ' + sha(script) + ' ]] && bash "$f"\''
    )


def render(site: Path, releases: dict, *, production=False):
    """Render validated installer pins without changing the deployable npm site."""
    if site.resolve() == SOURCE:
        raise ValueError("Native preview requires a separate site copy")
    output = {}
    for name in (PAGE, SCRIPT, "styles.css"):
        path = site / name
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or path.samefile(SOURCE / name):
            raise ValueError("Expected an independent, regular website file")
        output[name] = path.read_text(encoding="utf-8")

    page = output[PAGE]
    switch = '<fieldset\n            class="install-switch"'
    shell = _section(page, switch, '<p class="install-tip" data-method="bash"')
    shell = shell.replace("macOS / Linux", "Bash")
    old_command = "(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)"
    if shell.count(old_command) != 1:
        raise ValueError("Expected the current Bash installation command")
    command = _bash_command((site / "install-v1.sh").read_bytes(), production)
    shell = shell.replace(old_command, escape(command, quote=False))
    template = pin_downloads((HERE / "native-preview.html").read_text(encoding="utf-8"), production)
    template = template.replace("<!-- native-targets -->", _options(releases))
    template = template.replace("<!-- native-shell -->", shell)
    output[PAGE] = page.replace(
        _section(page, '<p data-i18n="installSubtitle"', '<a class="guide-link" data-home href="/docs#build-an-agent"'),
        '<p data-i18n="nativeSubtitle" class="subtitle">Install the CLI and try a small workflow '
        'without an API key.</p>\n',
    ).replace(
        _section(page, switch, '<p class="home-start"'),
        template,
    )
    script = output[SCRIPT]
    controls = pin_downloads((HERE / "native-preview.js").read_text(encoding="utf-8"), production)
    marker = "['@POWERSHELL@', '@CMD@']"
    if controls.count(marker) != 1:
        raise ValueError("Missing Windows installer commands")
    commands = windows_commands((site / "install-v1.ps1").read_bytes(), production=production)
    output[SCRIPT] = script.replace(
        _section(script, "function setupInstallers()", "function setupCopy()"), "",
    ).replace(
        _section(script, "if (document.querySelector('.install-switch'))", "enhance(bindPage,"),
        controls.replace(marker, json.dumps(commands)),
    )
    output["styles.css"] += (HERE / "native-preview.css").read_text(encoding="utf-8")
    for name, contents in output.items():
        (site / name).write_text(contents, encoding="utf-8")

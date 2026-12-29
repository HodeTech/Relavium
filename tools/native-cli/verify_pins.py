"""Offline pin-rotation check against a separately reviewed Node release keyring."""
import argparse
from pathlib import Path
import re
import subprocess
import tempfile

from build import PINS, require, verify
from local_files import private_directory, read_file


def verify_pins():
    """Read two fixed public inputs from the operator's private staging directory."""
    directory = Path.cwd()
    private_directory(directory)
    keyring = directory / "reviewed.gpg"
    manifest = directory / "SHASUMS256.txt.asc"
    pin = PINS["signedChecksums"]
    require(manifest.name == pin["file"] and re.fullmatch("[A-F0-9]{40}", pin["signer"]),
            "invalid checksum inputs")
    signed = verify(read_file(manifest, 1 << 20), pin)
    with tempfile.TemporaryDirectory() as scratch:
        work = Path(scratch)
        keys = work / "reviewed.gpg"
        keys.write_bytes(read_file(keyring, 16 << 20))
        # gpgv verifies only this keyring. Consume the authenticated output,
        # never separately parse an unverified clear-signed document.
        # Use the same relative spelling for native Windows and MSYS2 gpgv.
        result = subprocess.run(["gpgv", "--homedir", ".", "--keyring", "./reviewed.gpg",
                                 "--status-fd", "2", "--output", "-", "-"],
                                cwd=work, input=signed, capture_output=True, timeout=30)
        signatures = [line.split() for line in result.stderr.splitlines()
                      if line.startswith(b"[GNUPG:] VALIDSIG ")]
        require(result.returncode == 0 and len(signatures) == 1 and len(signatures[0]) >= 11
                and pin["signer"].encode() in (signatures[0][2], signatures[0][-1]),
                "unverified runtime checksum signer")
        entries = {}
        for row in result.stdout.decode("ascii").splitlines():
            match = re.fullmatch(r"([0-9a-f]{64}) [ *](\S+)", row)
            require(match and match[2] not in entries, "invalid or duplicate runtime checksum")
            entries[match[2]] = match[1]
        for item in [*PINS["targets"].values(), PINS["headers"], *PINS["libraries"].values()]:
            if item is not None:
                require(entries.get(item["file"]) == item["sha256"], "runtime checksum pin mismatch")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    verify_pins()

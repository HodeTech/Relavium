"""Read-only native trust checks for the release operator (ADR-0276, ADR-0277)."""
import argparse
from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import http.client
import json
from pathlib import Path
import re
import ssl
import sys

import repository as repo


PIN = Path(__file__).resolve().parent / "host" / "production" / "1.root.json"
ORIGIN = "updates.relavium.ai"
RENEW = {"root": timedelta(days=90), "targets": timedelta(days=30),
         "snapshot": timedelta(days=7), "timestamp": timedelta(hours=36)}


def _bootstrap(data):
    envelope = repo._object(data)
    trust = repo.TrustedMetadataSet(data, repo.EnvelopeType.METADATA)
    root = trust.root
    repo._profile(root)
    repo._require(repo._positive(root.version, 1) and root.roles.keys() == RENEW.keys()
                  and envelope.keys() == {"signed", "signatures"}
                  and not root.unrecognized_fields, "unexpected bootstrap root")
    for key in root.keys.values():
        repo._require(key.keyval.keys() == {"public"} and not key.unrecognized_fields,
                      "expected only public keys")
    for role in root.roles.values():
        repo._require(not role.unrecognized_fields, "unexpected role fields")
    metadata = repo.Metadata.from_bytes(data)
    for key_id, signature in metadata.signatures.items():
        repo._require(not signature.unrecognized_fields
                      and key_id in root.roles["root"].keyids,
                      "unexpected bootstrap signature")
        root.keys[key_id].verify_signature(signature, metadata.signed_bytes)
    return trust


def production_root() -> bytes:
    """Load the reviewed public pin. Expiry applies to the final root after rotation."""
    try:
        for directory in (PIN.parent.parent, PIN.parent):
            repo._ordinary(directory, directory=True)
        data = repo._read(PIN, repo.LIMIT["root"])
        _bootstrap(data)
        return data
    except FileNotFoundError:
        raise ValueError("Missing reviewed production pin at host/production/1.root.json") from None
    except Exception:
        raise ValueError("Invalid production pin. Check the public root and offline quorum.") from None


def _fetch(context, name, role, *, allow_missing=False):
    # No redirects, proxy discovery, cookies, credentials or content decoding.
    with closing(http.client.HTTPSConnection(ORIGIN, timeout=10, context=context)) as conn:
        headers = {"Cache-Control": "no-cache", "Accept-Encoding": "identity"}
        conn.request("GET", "/metadata/" + name, headers=headers)
        with conn.getresponse() as response:
            repo._require(response.getheader("Age", "0") == "0"
                          and response.getheader("CF-Cache-Status", "").upper()
                          in {"", "DYNAMIC", "BYPASS"}, "cached response")
            if allow_missing and response.status == 404:
                return None
            policy = response.getheader("Cache-Control", "").lower().split(",")
            sizes = response.headers.get_all("Content-Length", [])
            repo._require(response.status == 200 and "no-store" in {v.strip() for v in policy}
                          and not response.getheader("Content-Encoding")
                          and not response.getheader("Transfer-Encoding")
                          and len(sizes) == 1 and re.fullmatch(r"[1-9]\d{0,6}", sizes[0], re.ASCII)
                          and int(sizes[0]) <= repo.LIMIT[role], "invalid metadata response")
            data = response.read(int(sizes[0]) + 1)
            repo._require(len(data) == int(sizes[0]), "truncated metadata")
            repo._object(data)
            return data


def _numbered(context, link, role):
    repo._require(repo._positive(link.version, 10**16 - 1)
                  and repo._positive(link.length, repo.LIMIT[role])
                  and link.hashes and link.hashes.keys() == {"sha256"},
                  "invalid metadata link")
    return _fetch(context, f"{link.version}.{role}.json", role)


def _live_roles(pin):
    trust = _bootstrap(pin)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_default_certs()
    repo._require(_fetch(context, "1.root.json", "root") == pin, "public pin differs")
    for version in range(2, repo.MAX_ROOTS + 2):
        data = _fetch(context, f"{version}.root.json", "root", allow_missing=True)
        if data is None:
            break
        repo._require(version <= repo.MAX_ROOTS, "root chain too long")
        repo._profile(trust.update_root(data))
    data = _fetch(context, "timestamp.json", "timestamp")
    repo._require(repo._object(data)["signed"]["meta"].keys() == {"snapshot.json"},
                  "unexpected timestamp entry")
    timestamp = trust.update_timestamp(data)
    snapshot = trust.update_snapshot(_numbered(context, timestamp.snapshot_meta, "snapshot"))
    repo._require(snapshot.meta.keys() == {"targets.json"}, "unexpected snapshot")
    targets = trust.update_targets(_numbered(context, snapshot.meta["targets.json"], "targets"))
    repo._require(targets.delegations is None, "unexpected delegation")
    return {"root": trust.root, "timestamp": timestamp, "snapshot": snapshot, "targets": targets}


def _report(roles, now):
    report = {}
    for name, role in roles.items():
        left = role.expires - now
        repo._require(repo._positive(role.version, 10**16 - 1)
                      and timedelta() < left <= timedelta(days=repo.LIFETIME[name]),
                      "invalid metadata lifetime")
        status = "ok"
        if name == "timestamp" and left < timedelta(hours=24):
            status = "page"
        elif left <= RENEW[name]:
            status = "due"
        report[name] = {"version": role.version, "expires": role.expires.isoformat(), "status": status}
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("check", choices=("root", "watch"),
                        help="Check the offline bootstrap pin or live metadata freshness")
    args = parser.parse_args(argv)
    try:
        pin = production_root()
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    try:
        roles = _live_roles(pin) if args.check == "watch" else {"root": _bootstrap(pin).root}
        report = _report(roles, datetime.now(timezone.utc))
    except Exception:
        # Neither untrusted responses nor local exception details belong in a CI log.
        print("Native trust check failed. Check the clock, expiry, signatures and origin.",
              file=sys.stderr)
        return 1
    print(json.dumps({"check": args.check, "pinSha256": hashlib.sha256(pin).hexdigest(),
                      "roles": report}, sort_keys=True))
    return int(any(row["status"] != "ok" for row in report.values()))


if __name__ == "__main__":
    sys.exit(main())

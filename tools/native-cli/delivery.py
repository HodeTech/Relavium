"""Protected release.yml jobs. No private signer, package or R2 credentials here."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.parse import urlencode, urlsplit

from local_files import ordinary, read_file

PRODUCTION = Path(__file__).resolve().parent / "host" / "production"
CUSTODIAN = "native-release.relavium.ai"
REPOSITORY = "HodeTech/Relavium"
PHASES = {"sign": "native-signing", "stage": "native-publish", "finalize": "native-publish"}
LIMIT = 65536


def check(ok):
    if not ok:
        raise ValueError("unconfirmed delivery")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def pin(value):
    check(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value))
    return value


def _unique(pairs):
    obj = dict(pairs)
    check(len(obj) == len(pairs))
    return obj


def _decode(data):
    obj = json.loads(data.decode("utf-8"), object_pairs_hook=_unique)
    check(isinstance(obj, dict))
    return obj


def _read(name):
    return read_file(PRODUCTION / name, LIMIT)


def plan(*, verify_root=True):
    """Absence is npm-only. A partial rollout cannot silently lose a platform."""
    ordinary(PRODUCTION.parent, directory=True)
    try:
        ordinary(PRODUCTION, directory=True)
    except FileNotFoundError:
        return None
    root = _read("1.root.json")
    publishers = _read("publishers.json")
    release = _read("delivery.json")
    check(_decode(release) == {"service": "https://" + CUSTODIAN, "root": sha(root),
                               "publishers": sha(publishers)})
    check(_decode(root).get("signed", {}).get("_type") == "root" and _decode(publishers))
    if verify_root:
        # The unprivileged planning job and independent operator verify the
        # bootstrap quorum. Protected OIDC jobs use only the standard library.
        from trust_status import _bootstrap
        try:
            _bootstrap(root)
        except Exception:
            raise ValueError("invalid production trust root") from None
    return sha(release)


def job_name(phase):
    return "native-signing" if phase == "sign" else "native-" + phase


def identity(phase, env, *, preview=False):
    config = plan(verify_root=False)
    ref = env["GITHUB_REF"]
    check(config and phase in PHASES and env["GITHUB_REPOSITORY"] == REPOSITORY
          and env["GITHUB_REPOSITORY_ID"] == "1258511665"
          and env["GITHUB_EVENT_NAME"] == "push" and env["GITHUB_REF_PROTECTED"] == "true"
          and re.fullmatch(r"refs/tags/v0(?:\.(?:0|[1-9]\d{0,8})){2}", ref, re.ASCII)
          and env["GITHUB_WORKFLOW_REF"] == f"{REPOSITORY}/.github/workflows/release.yml@{ref}"
          and env["GITHUB_JOB"] == ("native-plan" if preview else job_name(phase))
          and re.fullmatch("[0-9a-f]{40}", env["GITHUB_SHA"])
          and all(re.fullmatch(r"[1-9]\d{0,18}", env[k], re.ASCII)
                  for k in ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT")))
    request = {"phase": phase, "config": config, "source": env["GITHUB_SHA"],
               "tag": ref.split("/")[-1], "run": int(env["GITHUB_RUN_ID"]),
               "attempt": int(env["GITHUB_RUN_ATTEMPT"]), "npm_sha256": pin(env["NPM_SHA256"])}
    if phase != "sign":
        request.update(inventory=pin(env["INVENTORY_SHA256"]), approval=pin(env["APPROVAL_SHA256"]))
    if phase == "finalize":
        check(env.get("NATIVE_STAGE_ATTEMPT") == env["GITHUB_RUN_ATTEMPT"])
    return request


def _https(host, path, token, body=None):
    # No ambient proxy, automatic redirects, unbounded payloads or HTTP retries.
    check(not os.environ.get("SSLKEYLOGFILE") and not http.client.HTTPConnection.debuglevel
          and not http.client.HTTPSConnection.debuglevel)
    conn = http.client.HTTPSConnection(host, timeout=30)
    conn.set_debuglevel(0)
    try:
        conn.request("GET" if body is None else "POST", path, body, {
            "Authorization": "Bearer " + token, "Content-Type": "application/json",
            "Cache-Control": "no-store"})
        with conn.getresponse() as response:
            check(response.status in (200, 202) and not response.getheader("Content-Encoding"))
            data = response.read(LIMIT + 1)
            check(0 < len(data) <= LIMIT)
            return response.status, _decode(data)
    finally:
        conn.close()


def _token(env, phase):
    url = urlsplit(env["ACTIONS_ID_TOKEN_REQUEST_URL"])
    check(url.scheme == "https" and url.hostname and url.netloc == url.hostname
          and url.hostname.endswith(".actions.githubusercontent.com")
          and url.path.startswith("/") and not url.fragment)
    query = urlencode({"audience": f"https://{CUSTODIAN}/v1/{phase}"})
    path = url.path + "?" + (url.query + "&" if url.query else "") + query
    status, result = _https(url.hostname, path, env["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])
    token = result["value"]
    check(status == 200 and isinstance(token, str) and re.fullmatch(r"[\w.-]{80,16384}", token))
    return token


def deliver(phase, env):
    request = identity(phase, env)
    data = (json.dumps(request, sort_keys=True, separators=(",", ":")) + "\n").encode()
    path = "/v1/" + phase
    token = _token(env, phase)
    issued = time.monotonic()
    status, response = _https(CUSTODIAN, path, token, data)
    # A lost POST reply requires reconciliation. Only poll a confirmed request.
    for polls in range(101):
        check(response.get("request") == sha(data))
        if status == 200:
            check(response.keys() == {"request", "inventory", "approval", "state"}
                  and response["state"] == {"sign": "qualified", "stage": "staged",
                                             "finalize": "published"}[phase])
            refs = {key: pin(response[key]) for key in ("inventory", "approval")}
            check(phase == "sign" or all(request[k] == v for k, v in refs.items()))
            return refs
        check(status == 202 and response == {"request": sha(data), "state": "pending"})
        if polls == 100:
            break
        time.sleep(15)
        if time.monotonic() - issued > 120:
            token = _token(env, phase)
            issued = time.monotonic()
        status, response = _https(CUSTODIAN, path + "/" + sha(data), token)
    raise ValueError("custodian timeout")


def review_text(phase, source, tag, npm, run, attempt, refs=None):
    prefix = f"native {tag} {source} {npm} run {run} attempt {attempt}"
    if phase == "sign":
        return "Sign " + prefix
    check(phase in {"stage", "finalize"} and refs is not None)
    return (f"{phase.capitalize()} {prefix} inventory {pin(refs['inventory'])} "
            f"approval {pin(refs['approval'])}")


def _summary(phase, env, refs=None):
    # Validate before rendering any text supplied by the workflow into Markdown.
    request = identity("stage" if phase == "finalize" else "sign", env, preview=phase == "sign")
    message = review_text(phase, request["source"], request["tag"], request["npm_sha256"],
                          request["run"], request["attempt"], refs)
    with open(env["GITHUB_STEP_SUMMARY"], "a", encoding="ascii") as out:
        print("### Review the native " + phase + " request", file=out)
        print("Compare the private evidence first. Only if it matches, paste the following "
              "line into the next environment approval.", file=out)
        print("\n```text\n" + message + "\n```", file=out)


def main():
    try:
        _, phase = sys.argv
        if phase == "plan":
            outputs = {"enabled": "true" if plan() else "false"}
            if outputs["enabled"] == "true" and os.environ.get("GITHUB_JOB") == "native-plan":
                _summary("sign", os.environ)
        else:
            outputs = deliver(phase, os.environ)
            if phase == "stage":
                outputs["attempt"] = os.environ["GITHUB_RUN_ATTEMPT"]
                _summary("finalize", os.environ, outputs)
            if phase == "sign":
                _summary("stage", os.environ, outputs)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="ascii") as out:
            for key, value in outputs.items():
                print(f"{key}={value}", file=out)
        return 0
    except Exception:
        print("Native delivery stopped. Check the reviewed pins and the private release "
              "journal before retrying. See docs/runbooks/native-delivery.md.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

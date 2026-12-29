"""Private release operator behind a managed OIDC verifier (ADR-0276).

Never pass decoded, unverified claims or public request headers here. The gateway
owns signature, issuer, audience, lifetime and replay checks. Independent providers
own GitHub evidence, platform signing, scoped sessions and npm provenance.
"""
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable

from build import digest, require
from bundle import encode
import delivery
from inventory import Attempt, production_review, read, sha
from promotion import Approval, operate


@dataclass(frozen=True)
class Evidence:
    attempt: Attempt
    # None for the request to qualify. A reviewed approval is mandatory for publication.
    approval: Approval | None


@dataclass(frozen=True)
class Operator:
    vault: Path
    journal: Path
    # Read the protected workflow, CI, source, artifact and human approvals independently.
    admission: Callable[[str, int, int], Evidence]
    # Reuse the same immutable result for a repeated request from the same run and attempt.
    qualify: Callable[[Attempt], Approval]
    account_id: str
    issue: Callable
    registry: object


def _context(phase, claims, request):
    """Constrain authenticated Actions claims to this exact source and release attempt."""
    scope = delivery.PHASES[phase]
    ref = "refs/tags/" + request["tag"]
    path = f"{delivery.REPOSITORY}/.github/workflows/release.yml@{ref}"
    expected = {
        "iss": "https://token.actions.githubusercontent.com",
        "aud": f"https://{delivery.CUSTODIAN}/v1/{phase}",
        "repository": delivery.REPOSITORY, "repository_id": "1258511665",
        "repository_owner_id": "91323970", "event_name": "push", "environment": scope,
        "ref_type": "tag", "ref": ref, "sha": request["source"],
        "workflow_ref": path, "workflow_sha": request["source"],
        "run_id": str(request["run"]), "run_attempt": str(request["attempt"]),
        "runner_environment": "github-hosted",
    }
    # GitHub documents the job_workflow_* pair for reusable workflows.
    # This workflow is direct. If supplied, require both claims to match.
    if "job_workflow_ref" in claims or "job_workflow_sha" in claims:
        expected.update(job_workflow_ref=path, job_workflow_sha=request["source"])
    require(all(claims.get(k) == value for k, value in expected.items()),
            "unexpected verified release identity")


def handle(operator: Operator, phase: str, claims: dict, body: bytes) -> dict:
    """Run one authenticated request. Return a receipt only after durable confirmation."""
    require(phase in delivery.PHASES and 0 < len(body) <= delivery.LIMIT, "invalid delivery")
    request = delivery._decode(body)
    require(encode(request) == body and request["phase"] == phase
            and request["config"] == sha(delivery.plan()), "unexpected delivery request")
    _context(phase, claims, request)
    require(all(type(request[k]) is int and request[k] > 0 for k in ("run", "attempt")),
            "unexpected attempt")
    evidence = operator.admission(phase, request["run"], request["attempt"])
    plan = evidence.attempt
    fields = {"source", "tag", "npm_sha256", "run", "attempt"}
    extra = set() if phase == "sign" else {"inventory", "approval"}
    require(plan.action == "release" and request.keys() == fields | extra | {"phase", "config"}
            and all(plan.checked()[key] == request[key] for key in fields),
            "GitHub release evidence mismatch")
    if phase == "sign":
        require(evidence.approval is None, "unexpected prior authorization")
        approval = operator.qualify(plan)
    else:
        approval = evidence.approval
        require(isinstance(approval, Approval), "missing protected approval")
    identity = sha(approval.inventory_sha256)
    data = encode(asdict(approval))
    refs = {"inventory": identity, "approval": digest(data)}
    require(read(operator.vault / identity / "approval.json") == data,
            "unrecognized approval record")
    if phase == "sign":
        head = production_review(operator.vault, identity, refs["approval"])
        require(head["plan"] == plan.checked(), "different release attempt")
    else:
        require(all(request[k] == v for k, v in refs.items()), "incorrect reviewed approval")
        operate(operator.vault, operator.journal, plan, approval, phase=phase,
                account_id=operator.account_id, issue=operator.issue, registry=operator.registry)
    state = {"sign": "qualified", "stage": "staged", "finalize": "published"}[phase]
    return dict(request=digest(body), state=state, **refs)

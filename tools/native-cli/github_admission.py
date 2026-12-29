"""Independent, read-only release admission for the private custodian (ADR-0276).

read(path) supplies fresh bounded GitHub REST JSON for a repository-relative
GET. The adapter must reject redirects, partial pages and any unavailable data.
lookup supplies authenticated event evidence and independently checked package
bytes from the private ledger. Never derive these from the delivery request.
"""
from dataclasses import asdict, dataclass
import re
from typing import Callable
from urllib.parse import quote

from build import digest, require
from bundle import encode
from custodian import Evidence
from delivery import PHASES, REPOSITORY, review_text
from inventory import Attempt, sha
from promotion import Approval

CHECK = "lint · typecheck · test"
SIGN = "native-signing"
STAGE = "native-publish"
TAG_CHANGED = "tag changed"


@dataclass(frozen=True)
class Candidate:
    evidence: Evidence
    # The original push event and verified run context are absent from the REST run.
    push: dict
    workflow_sha: str
    ref_protected: bool


def _id(value):
    return type(value) is int and value > 0


def _repository(repo):
    return (repo["full_name"] == REPOSITORY and type(repo["id"]) is int
            and repo["id"] == 1258511665 and type(repo["owner"]["id"]) is int
            and repo["owner"]["id"] == 91323970)


def _one(page, name):
    rows = page[name]
    require(isinstance(rows, list) and len(rows) == 1 and _id(page["total_count"])
            and page["total_count"] == 1, "expected one GitHub record")
    return rows[0]


def _success(job):
    return job["status"] == "completed" and job["conclusion"] == "success"


def _main_ci(read, source):
    runs = read(f"actions/workflows/ci.yml/runs?branch=main&event=push&head_sha={source}&per_page=2")
    run = _one(runs, "workflow_runs")
    suite = run["check_suite_id"]
    require(run["path"] == ".github/workflows/ci.yml" and run["event"] == "push"
            and run["head_branch"] == "main" and run["head_sha"] == source
            and _repository(run["repository"]) and _repository(run["head_repository"])
            and _id(suite) and _id(run["id"]) and _success(run), "missing main push CI")
    checks = read(f"check-suites/{suite}/check-runs?check_name={quote(CHECK)}&filter=latest&per_page=2")
    job = _one(checks, "check_runs")
    url = f"https://github.com/{REPOSITORY}/actions/runs/{run['id']}/job/{job['id']}"
    require(job["name"] == CHECK and job["head_sha"] == source and _id(job["id"])
            and job["app"]["slug"] == "github-actions" and _id(job["check_suite"]["id"])
            and job["check_suite"]["id"] == suite and job["details_url"] == url
            and _success(job), "missing required GitHub Actions check")


def _environment(read, name):
    env = read(f"environments/{name}")
    policy = env["deployment_branch_policy"]
    rules = [r for r in env["protection_rules"] if r["type"] == "required_reviewers"]
    require(env["name"] == name and _id(env["id"]) and env["can_admins_bypass"] is False
            and policy["custom_branch_policies"] is True and policy["protected_branches"] is False
            and len(rules) == 1, "missing native environment protection")
    reviewers = {r["reviewer"]["id"] for r in rules[0]["reviewers"]
                 if r["type"] == "User" and _id(r["reviewer"]["id"])}
    page = read(f"environments/{name}/deployment-branch-policies?per_page=2")
    tag = _one(page, "branch_policies")
    require(reviewers and tag["type"] == "tag" and tag["name"] == "v0.*.*",
            "missing direct human reviewer or release tag policy")
    return env["id"], reviewers


def _reviews(read, phase, plan, approval):
    fields = (plan.source, plan.tag, plan.npm_sha256, plan.run, plan.attempt)
    expected = [(SIGN, review_text("sign", *fields))]
    if approval is not None:
        require(isinstance(approval, Approval), "invalid native approval")
        for value in asdict(approval).values():
            sha(value)
        refs = {"inventory": approval.inventory_sha256, "approval": digest(encode(asdict(approval)))}
        expected.append((STAGE, review_text("stage", *fields, refs)))
        if phase == "finalize":
            expected.append((PHASES["finalize"], review_text("finalize", *fields, refs)))
    policies = {name: _environment(read, name) for name in (SIGN, STAGE)}
    require(policies[SIGN][0] != policies[STAGE][0], "distinct native environments required")
    reviews = read(f"actions/runs/{plan.run}/approvals")
    require(isinstance(reviews, list), "missing review history")
    for name, comment in expected:
        env_id, reviewers = policies[name]
        matching = [r for r in reviews if r.get("comment") == comment]
        require(len(matching) == 1, "missing or ambiguous release approval")
        review = matching[0]
        user = review["user"]
        envs = review["environments"]
        require(review["state"] == "approved" and user["type"] == "User"
                and _id(user["id"]) and user["id"] in reviewers
                and isinstance(envs, list) and len(envs) == 1 and envs[0]["name"] == name
                and _id(envs[0]["id"]) and envs[0]["id"] == env_id, "untrusted human approval")


def _run(read, phase, plan):
    workflow = read("actions/workflows/release.yml")
    run = read(f"actions/runs/{plan.run}")
    require(_id(workflow["id"]) and _id(run["workflow_id"]) and run["workflow_id"] == workflow["id"]
            and run["path"] == workflow["path"] == ".github/workflows/release.yml"
            and run["event"] == "push" and run["head_branch"] == plan.tag
            and run["head_sha"] == plan.source and _repository(run["repository"])
            and _repository(run["head_repository"]) and _id(run["id"]) and run["id"] == plan.run
            and _id(run["run_attempt"]) and run["run_attempt"] == plan.attempt
            and run["status"] == "in_progress" and run["conclusion"] is None, "wrong release run")
    page = read(f"actions/runs/{plan.run}/attempts/{plan.attempt}/jobs?per_page=100")
    jobs = page["jobs"]
    require(isinstance(jobs, list) and _id(page["total_count"])
            and page["total_count"] == len(jobs), "incomplete release jobs")
    active = {"sign": SIGN, "stage": "native-stage", "finalize": "native-finalize"}[phase]
    required = ["native-plan", "require all installed CLI consumers"]
    if phase != "sign":
        required.append(SIGN)
    if phase == "finalize":
        required.extend(["native-stage", "publish to npm (provenance)"])
    for name in [*required, active]:
        rows = [job for job in jobs if job["name"] == name]
        require(len(rows) == 1, "missing or ambiguous release job")
        job = rows[0]
        require(_id(job["id"]) and _id(job["run_id"]) and job["run_id"] == plan.run
                and _id(job["run_attempt"]) and job["run_attempt"] == plan.attempt
                and job["head_sha"] == plan.source, "wrong release job")
        if name == active:
            require(job["status"] == "in_progress" and job["conclusion"] is None,
                    "inactive native release job")
        else:
            require(_success(job), "unsuccessful prerequisite job")


@dataclass(frozen=True)
class Admission:
    read: Callable[[str], object]
    lookup: Callable[[str, int, int], Candidate]

    def __call__(self, phase: str, run: int, attempt: int) -> Evidence:
        require(phase in PHASES and _id(run) and _id(attempt), "invalid requested run")
        try:
            return self._check(phase, run, attempt)
        except (KeyError, TypeError, AttributeError, IndexError):
            raise ValueError("incomplete GitHub release evidence") from None

    def _check(self, phase, run, attempt):
        candidate = self.lookup(phase, run, attempt)
        evidence = candidate.evidence
        plan = evidence.attempt
        require(isinstance(candidate, Candidate) and isinstance(evidence, Evidence)
                and isinstance(plan, Attempt) and plan.action == "release"
                and (plan.run, plan.attempt) == (run, attempt)
                and (evidence.approval is None) == (phase == "sign"), "wrong release attempt")
        plan.checked()
        push = candidate.push
        ref = "refs/tags/" + plan.tag
        require(_repository(push["repository"]) and candidate.workflow_sha == plan.source
                and candidate.ref_protected is True and push["ref"] == ref
                and push["created"] is True and push["deleted"] is False and push["forced"] is False
                and push["before"] == "0" * 40,
                "expected original protected direct tag push")
        _main_ci(self.read, plan.source)
        _reviews(self.read, phase, plan, evidence.approval)
        _run(self.read, phase, plan)
        comparison = self.read(f"compare/{plan.source}...main?per_page=1")
        require(comparison["status"] in ("identical", "ahead")
                and comparison["merge_base_commit"]["sha"] == plan.source, "tag outside main")
        current = self.read(f"git/ref/tags/{plan.tag}")
        require(current["ref"] == ref, TAG_CHANGED)
        target = current["object"]
        if target["type"] == "tag":
            annotation = target["sha"]
            require(re.fullmatch("[0-9a-f]{40}", annotation), "invalid annotation")
            tag = self.read(f"git/tags/{annotation}")
            require(tag["sha"] == annotation and tag["tag"] == plan.tag, TAG_CHANGED)
            target = tag["object"]
        require(target["type"] == "commit" and target["sha"] == plan.source
                and push["after"] in (plan.source, current["object"]["sha"]), TAG_CHANGED)
        return evidence


def confirm_not_dispatched(read, plan):
    """Positive evidence of a stopped attempt. Absence or a failed publish cannot settle it."""
    plan.checked()
    base = f"actions/runs/{plan.run}/attempts/{plan.attempt}"
    run = read(base)
    require(run["id"] == plan.run and run["run_attempt"] == plan.attempt
            and run["head_sha"] == plan.source and run["head_branch"] == plan.tag
            and run["event"] == "push" and run["path"] == ".github/workflows/release.yml"
            and _repository(run["repository"]) and _repository(run["head_repository"])
            and run["status"] == "completed" and run["conclusion"] in {"failure", "cancelled"},
            "unresolved npm run")
    page = read(base + "/jobs?per_page=100")
    jobs = page["jobs"]
    matches = [j for j in jobs if j["name"] == "publish to npm (provenance)"]
    require(page["total_count"] == len(jobs) and len(matches) == 1, "incomplete npm history")
    job = matches[0]
    require(job["run_id"] == plan.run and job["run_attempt"] == plan.attempt
            and job["head_sha"] == plan.source and job["status"] == "completed",
            "wrong npm attempt")
    steps = [s for s in job["steps"] if s["name"] == "Publish"]
    return ((not steps and job["conclusion"] == "skipped")
            or (len(steps) == 1 and steps[0]["status"] == "completed"
                and steps[0]["conclusion"] == "skipped"))

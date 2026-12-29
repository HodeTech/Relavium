"""No network or production credentials. Exercise the custodian with REST fixtures."""
from dataclasses import asdict, replace
import unittest
from unittest.mock import patch

from build import digest
from bundle import encode
from custodian import Evidence
from github_admission import Admission, Candidate
from inventory import Attempt
from promotion import Approval


class GitHubAdmission(unittest.TestCase):
    def setUp(self):
        self.plan = Attempt("a" * 40, "v0.3.1", 52, 3, ("x86_64-unknown-linux-gnu",), "b" * 64)
        source = self.plan.source
        repo = dict(id=1258511665, full_name="HodeTech/Relavium", owner=dict(id=91323970))
        self.approval = Approval("c" * 64, "d" * 64, "e" * 64)
        self.push = dict(repository=repo, created=True, deleted=False, forced=False,
                         ref="refs/tags/v0.3.1", before="0" * 40, after=source)
        self.candidate = Candidate(Evidence(self.plan, self.approval), self.push, source, True)
        self.run = dict(id=52, head_branch="v0.3.1", head_sha=source, event="push",
                        path=".github/workflows/release.yml", workflow_id=11, run_attempt=3,
                        repository=repo, head_repository=repo, status="in_progress", conclusion=None)
        self.ci = dict(self.run, id=42, head_branch="main", check_suite_id=122,
                       path=".github/workflows/ci.yml", status="completed", conclusion="success")
        self.check = dict(id=7, name="lint · typecheck · test", check_suite={"id": 122},
                          app={"slug": "github-actions"}, head_sha=source, status="completed",
                          details_url="https://github.com/HodeTech/Relavium/actions/runs/42/job/7",
                          conclusion="success")
        self.tag = dict(ref=self.push["ref"], object=dict(type="commit", sha=source))
        self.jobs = [{"id": i, "run_id": 52, "run_attempt": 3, "head_sha": source,
                      "name": name, "status": "completed", "conclusion": "success"}
                     for i, name in enumerate(["native-plan", "require all installed CLI consumers",
                                              "native-signing", "native-stage", "publish to npm (provenance)",
                                              "native-finalize"], 1)]
        prefix = f"native v0.3.1 {source} {self.plan.npm_sha256} run 52 attempt 3"
        stage = (f"Stage {prefix} inventory {self.approval.inventory_sha256} "
                 f"approval {digest(encode(asdict(self.approval)))}")
        self.reviews = []
        self.pages = {
            "actions/runs/52": self.run,
            "actions/workflows/release.yml": {"id": 11, "path": self.run["path"]},
            "actions/runs/52/attempts/3/jobs?per_page=100": dict(total_count=6, jobs=self.jobs),
            "actions/runs/52/approvals": self.reviews,
            f"compare/{source}...main?per_page=1": dict(status="ahead", merge_base_commit=dict(sha=source)),
            "git/ref/tags/v0.3.1": self.tag,
            f"actions/workflows/ci.yml/runs?branch=main&event=push&head_sha={source}&per_page=2":
                dict(total_count=1, workflow_runs=[self.ci]),
            "check-suites/122/check-runs?check_name=lint%20%C2%B7%20typecheck%20%C2%B7%20test&filter=latest&per_page=2":
                dict(total_count=1, check_runs=[self.check]),
        }
        for i, name, comment in [(8, "native-signing", "Sign " + prefix), (9, "native-publish", stage),
                                 (9, "native-publish", "Finalize " + stage.removeprefix("Stage "))]:
            env = dict(id=i, name=name)
            reviewers = [dict(type="User", reviewer={"id": 110})]
            self.pages["environments/" + name] = dict(
                env, can_admins_bypass=False,
                deployment_branch_policy=dict(custom_branch_policies=True, protected_branches=False),
                protection_rules=[dict(type="required_reviewers", reviewers=reviewers)])
            self.pages[f"environments/{name}/deployment-branch-policies?per_page=2"] = dict(
                total_count=1, branch_policies=[dict(type="tag", name="v0.*.*")])
            self.reviews.append(dict(comment=comment, state="approved", environments=[env],
                                     user={"id": 110, "type": "User"}))

    def admit(self, phase="finalize", candidate=None):
        def lookup(p, run, attempt):
            self.assertEqual((p, run, attempt), (phase, 52, 3))
            return candidate or self.candidate

        return Admission(self.pages.__getitem__, lookup)(phase, 52, 3)

    def test_approval_is_bound_to_phase_and_requires_live_job(self):
        with patch.dict(self.jobs[-1], status="in_progress", conclusion=None):
            self.assertEqual(self.admit(), self.candidate.evidence)
            with self.assertRaises(ValueError):
                self.admit("stage")
            final = self.reviews.pop()
            with self.assertRaisesRegex(ValueError, "approval"):
                self.admit()
            for comment in ("", self.reviews[1]["comment"], final["comment"] + " "):
                self.reviews.append(dict(final, comment=comment))
                with self.assertRaisesRegex(ValueError, "approval"):
                    self.admit()
                self.reviews.pop()
        with patch.dict(self.jobs[3], status="in_progress", conclusion=None):
            self.assertEqual(self.admit("stage"), self.candidate.evidence)
        self.reviews.pop()
        unsigned = replace(self.candidate, evidence=Evidence(self.plan, None))
        with patch.dict(self.jobs[2], status="in_progress", conclusion=None):
            self.assertEqual(self.admit("sign", unsigned), unsigned.evidence)
            with self.assertRaises(ValueError):
                self.admit("sign")
            with self.assertRaises(ValueError):
                self.admit("stage", unsigned)

    def test_independent_source_and_approval_are_mandatory(self):
        different = replace(self.approval, native_evidence_sha256="0" * 64)
        with patch.dict(self.jobs[-1], status="in_progress", conclusion=None):
            for change in [dict(workflow_sha="0" * 40), dict(ref_protected=False),
                           dict(evidence=Evidence(self.plan, different)),
                           dict(evidence=Evidence(replace(self.plan, attempt=2), self.approval))]:
                with self.subTest(change=list(change)), self.assertRaises(ValueError):
                    self.admit(candidate=replace(self.candidate, **change))

    def test_incomplete_mismatched_or_ambiguous_github_evidence_fails_closed(self):
        self.jobs[-1].update(status="in_progress", conclusion=None)
        env = self.pages["environments/native-publish"]
        policies = self.pages["environments/native-signing/deployment-branch-policies?per_page=2"]
        for record, change in [
            (self.push, dict(forced=True)), (self.push, dict(deleted=True)),
            (self.push, dict(created=False)), (self.push, dict(before="1" * 40)),
            (self.push, dict(after="2" * 40)), (self.push, dict(ref="refs/heads/main")),
            (self.tag["object"], dict(type="tag")), (self.tag["object"], dict(sha="3" * 40)),
            (self.run, dict(repository=dict(self.run["repository"], id=1))),
            (self.run, dict(workflow_id=33)), (self.run, dict(run_attempt=4)),
            (self.run, dict(event="workflow_dispatch")), (self.run, dict(head_branch="main")),
            (self.run, dict(path=".github/workflows/test.yml")),
            (self.ci, dict(head_sha="4" * 40)), (self.ci, dict(conclusion="failure")),
            (self.check, dict(app=dict(slug="other"))), (self.check, dict(details_url="stale")),
            (self.check, dict(conclusion="skipped")), (self.check, dict(check_suite=dict(id=44))),
            (self.pages[f"compare/{self.plan.source}...main?per_page=1"], dict(status="behind")),
            (self.pages["actions/runs/52/attempts/3/jobs?per_page=100"], dict(total_count=7)),
            (self.jobs[-2], dict(conclusion="failure")), (self.jobs[-2], dict(run_attempt=2)),
            (self.jobs[3], dict(status="queued")), (self.jobs[2], dict(run_id=53)),
            (env, dict(can_admins_bypass=True)), (env, dict(protection_rules=[])),
            (env["deployment_branch_policy"], dict(protected_branches=True)),
            (policies, dict(total_count=2)), (policies["branch_policies"][0], dict(type="branch")),
            (policies["branch_policies"][0], dict(name="v*")),
            (self.reviews[0], dict(comment=self.reviews[0]["comment"].replace("attempt 3", "attempt 2"))),
            (self.reviews[1], dict(comment=self.reviews[1]["comment"] + " ")),
            (self.reviews[0], dict(state="rejected")), (self.reviews[0]["user"], dict(type="Bot")),
            (self.reviews[1]["user"], dict(id=109)), (self.reviews[1], dict(environments=[])),
            (self.pages, {"actions/runs/52/approvals": self.reviews * 2}),
        ]:
            with self.subTest(change=change), patch.dict(record, change), self.assertRaises(ValueError):
                self.admit()

    def test_one_annotated_tag_must_resolve_to_the_reviewed_commit(self):
        self.jobs[-1].update(status="in_progress", conclusion=None)
        commit = self.tag["object"]
        annotation = {"tag": self.plan.tag, "sha": "1" * 40, "object": commit}
        self.tag["object"] = {"type": "tag", "sha": annotation["sha"]}
        self.pages["git/tags/" + annotation["sha"]] = annotation
        for after in (self.plan.source, annotation["sha"]):
            self.push["after"] = after
            self.assertEqual(self.admit(), self.candidate.evidence)
        for obj, change in [(self.push, dict(after="2" * 40)), (annotation, dict(tag="v0.9.9")),
                            (annotation, dict(sha="4" * 40)), (commit, dict(type="tag")),
                            (commit, dict(sha="3" * 40))]:
            with patch.dict(obj, change), self.assertRaises(ValueError):
                self.admit()

    def test_ambiguous_publication_never_counts_as_non_dispatch(self):
        from github_admission import confirm_not_dispatched
        read = self.pages.__getitem__
        self.pages["actions/runs/52/attempts/3"] = self.run
        with self.assertRaises(ValueError):
            confirm_not_dispatched(read, self.plan)
        self.run.update(status="completed", conclusion="failure")
        job = self.jobs[-2]
        step = dict(name="Publish", status="completed", conclusion="skipped")
        job.update(steps=[step], conclusion="failure")
        self.assertTrue(confirm_not_dispatched(read, self.plan))
        for result in ("success", "failure", "cancelled", None):
            step["conclusion"] = result
            self.assertFalse(confirm_not_dispatched(read, self.plan))
        job.update(steps=[])
        self.assertFalse(confirm_not_dispatched(read, self.plan))
        job.update(conclusion="skipped")
        self.assertTrue(confirm_not_dispatched(read, self.plan))

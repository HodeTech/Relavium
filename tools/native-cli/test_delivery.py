"""Run the real job, private inventory and two publication barriers in isolation."""
from dataclasses import asdict, replace
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from bundle import encode
import custodian
import delivery
import inventory
import promotion
import test_promotion as fixtures
import trust_status


class Plan(unittest.TestCase):
    def test_missing_or_partial_configuration(self):
        with tempfile.TemporaryDirectory() as work:
            directory = Path(work) / "production"
            with patch.object(delivery, "PRODUCTION", directory):
                self.assertIsNone(delivery.plan())
                directory.mkdir()
                with self.assertRaises(FileNotFoundError):
                    delivery.plan()
                for name in ["1.root.json", "delivery.json", "publishers.json"]:
                    (directory / name).write_bytes(b"{}")
                with self.assertRaises(ValueError):
                    delivery.plan()
                with patch.object(delivery, "PRODUCTION", directory / "absent" / "production"):
                    with self.assertRaises(FileNotFoundError):
                        delivery.plan()

    def test_token_request_bound_to_actions(self):
        env = {"ACTIONS_ID_TOKEN_REQUEST_URL": "https://pipelines.actions.githubusercontent.com/id?q=1",
               "ACTIONS_ID_TOKEN_REQUEST_TOKEN": "disposable"}
        with patch.object(delivery, "_https", return_value=(200, {"value": "x" * 100})) as send:
            delivery._token(env, "stage")
            send.assert_called_once_with("pipelines.actions.githubusercontent.com",
                "/id?q=1&audience=https%3A%2F%2Fnative-release.relavium.ai%2Fv1%2Fstage", "disposable")
            for url in ("http://other.actions.githubusercontent.com/", "https://example.org/",
                        "https://other.invalid@pipelines.actions.githubusercontent.com/"):
                with self.assertRaises(ValueError):
                    delivery._token(dict(env, ACTIONS_ID_TOKEN_REQUEST_URL=url), "sign")
            self.assertEqual(send.call_count, 1)


class Delivery(unittest.TestCase):
    def setUp(self):
        self.f = f = fixtures.PromotionTest()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.config = config = f.home / "production"
        config.mkdir()
        root = config / "1.root.json"
        root.write_bytes(f.trust)
        self.enterContext(patch.object(delivery, "PRODUCTION", config))
        self.enterContext(patch.object(trust_status, "PIN", root))
        self.enterContext(patch.object(inventory, "PIN", root))
        self.publishers = {k: {"key": proof.signing.publisher["key"]} for k, proof in f.proofs.items()}
        self.configure(self.publishers)
        self.storage = self.enterContext(patch.object(promotion, "ProductionR2", return_value=f.origin))
        self.enterContext(patch.object(delivery, "_token", return_value="disposable"))
        self.operator = custodian.Operator(f.vault, f.journal, self.admit, self.qualify, "a" * 32,
                                           Mock(), f.registry)
        self.env = dict(GITHUB_REPOSITORY="HodeTech/Relavium", GITHUB_REPOSITORY_ID="1258511665",
                        GITHUB_REF="refs/tags/v0.2.1", GITHUB_REF_PROTECTED="true",
                        GITHUB_EVENT_NAME="push", GITHUB_RUN_ID="456", GITHUB_RUN_ATTEMPT="1",
                        GITHUB_SHA=f.attempt.source, NPM_SHA256=f.attempt.npm_sha256,
                        GITHUB_WORKFLOW_REF="HodeTech/Relavium/.github/workflows/release.yml@refs/tags/v0.2.1")

    def configure(self, publishers):
        data = encode(publishers)
        (self.config / "publishers.json").write_bytes(data)
        (self.config / "delivery.json").write_bytes(encode({
            "service": "https://native-release.relavium.ai",
            "root": delivery.sha(self.f.trust), "publishers": delivery.sha(data)}))

    def admit(self, phase, run, attempt):
        self.assertEqual((run, attempt), (456, 1))
        return custodian.Evidence(self.f.attempt, None if phase == "sign" else self.approval)

    def qualify(self, attempt):
        f = self.f
        identity = inventory.prepare_production(f.vault, f.repo.directory, attempt,
                                                npm=f.npm, proofs=f.proofs)
        self.approval = promotion.Approval(identity, "e" * 64, "f" * 64)
        inventory.write(f.vault / identity / "approval.json", encode(asdict(self.approval)))
        return self.approval

    def execute(self, phase, **overrides):
        job = "native-signing" if phase == "sign" else "native-" + phase
        self.env.update(GITHUB_JOB=job)
        claims = dict(iss="https://token.actions.githubusercontent.com",
                      aud="https://native-release.relavium.ai/v1/" + phase,
                      environment=delivery.PHASES[phase], repository="HodeTech/Relavium",
                      repository_id="1258511665", repository_owner_id="91323970", event_name="push",
                      ref_type="tag", ref=self.env["GITHUB_REF"], sha=self.f.attempt.source,
                      workflow_ref=self.env["GITHUB_WORKFLOW_REF"], workflow_sha=self.f.attempt.source,
                      run_id="456", run_attempt="1", runner_environment="github-hosted")
        claims.update(overrides)

        def dispatch(host, path, token, body):
            self.assertEqual((host, path), ("native-release.relavium.ai", "/v1/" + phase))
            return 200, custodian.handle(self.operator, phase, claims, body)

        with patch.object(delivery, "_https", side_effect=dispatch):
            result = delivery.deliver(phase, self.env)
        if phase == "sign":
            self.env.update(INVENTORY_SHA256=result["inventory"], APPROVAL_SHA256=result["approval"])
        return result

    def test_job_to_origin_and_maintenance(self):
        f = self.f
        refs = self.execute("sign")
        with self.assertRaises(ValueError):
            inventory.reviewed(f.vault, refs["inventory"])
        self.assertFalse(f.origin.calls)
        self.assertEqual(self.execute("stage"), refs)
        self.assertTrue(f.origin.objects)
        self.assertTrue(all(key.startswith("targets/") for key in f.origin.objects))
        with self.assertRaises(ValueError):
            self.execute("finalize")
        self.assertFalse(f.registry.objects)
        self.assertNotIn("metadata/timestamp.json", f.origin.objects)
        # The separate, protected npm workflow supplies the original bytes.
        f.registry.publish(f.attempt, f.npm.read_bytes())
        self.assertEqual(self.execute("finalize"), refs)
        before = f.origin.read("metadata/timestamp.json")
        self.assertIsNotNone(before)
        self.assertEqual(self.execute("finalize"), refs)
        self.assertEqual(f.origin.read("metadata/timestamp.json"), before)
        self.assertEqual(sum(c[0] == "npm" for c in f.origin.calls), 1)
        f.repo.renew()
        renew = replace(f.attempt, action="renew", previous=refs["inventory"], attempt=2)
        identity = inventory.prepare_production(f.vault, f.repo.directory, renew)
        approval = promotion.Approval(identity, "1" * 64, "2" * 64)
        data = encode(asdict(approval))
        inventory.write(f.vault / identity / "approval.json", data)
        with self.assertRaises(ValueError):
            inventory.production_review(f.vault, identity, delivery.sha(data))
        promotion.operate(f.vault, f.journal, renew, approval, phase="maintain",
                          account_id="a" * 32, issue=Mock(), registry=f.registry)
        self.assertNotEqual(f.origin.read("metadata/timestamp.json"), before)

    def test_only_qualified_release_can_stage(self):
        self.configure({fixtures.LINUX: {"key": "a" * 64}})
        with self.assertRaisesRegex(ValueError, "publisher"):
            self.execute("sign")
        self.configure({**self.publishers, fixtures.MAC: {}})
        with self.assertRaisesRegex(ValueError, "incomplete"):
            self.execute("sign")
        self.configure(self.publishers)
        self.execute("sign")
        self.env["APPROVAL_SHA256"] = "1" * 64
        with self.assertRaisesRegex(ValueError, "approval"):
            self.execute("stage")
        self.storage.assert_not_called()

    def test_wrong_identity_never_reaches_private_operator(self):
        for name, value in dict(aud="wrong", workflow_sha="e" * 39, run_attempt="2",
                                environment="release", repository_id="123", event_name="pull_request",
                                job_workflow_ref="elsewhere", runner_environment="self-hosted").items():
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.execute("sign", **{name: value})
        self.env["GITHUB_EVENT_NAME"] = "workflow_dispatch"
        with self.assertRaises(ValueError):
            self.execute("sign")
        self.assertFalse(list(self.f.vault.iterdir()))

    def test_no_rehearsal_or_foreign_response(self):
        f = self.f
        identity = f.approve()
        f.promote()
        with self.assertRaises(ValueError):
            inventory.production_review(f.vault, identity, delivery.sha(encode(asdict(f.approval))))
        self.env["GITHUB_JOB"] = "native-signing"
        with patch.object(delivery, "_https", return_value=(200, {"request": "0" * 64})):
            with self.assertRaises(ValueError):
                delivery.deliver("sign", self.env)

    def test_summary_human_approval_matches_admission(self):
        output = self.f.home / "approval.md"
        env = dict(self.env, GITHUB_STEP_SUMMARY=str(output), GITHUB_JOB="native-plan")
        delivery._summary("sign", env)
        refs = self.execute("sign")
        delivery._summary("stage", dict(env, GITHUB_JOB="native-signing"), refs)
        message = output.read_text()
        expected = f"native v0.2.1 {'e' * 40} {self.env['NPM_SHA256']} run 456 attempt 1"
        self.assertIn(f"Sign {expected}\n", message)
        self.assertIn(f"Stage {expected} inventory {refs['inventory']} approval {refs['approval']}\n",
                      message)
        with self.assertRaises(ValueError):
            delivery._summary("sign", dict(env, GITHUB_REF="refs/tags/v0.2.1\nchanged"))
        self.assertEqual(message, output.read_text())

    def test_confirmed_queue_polls_without_reposting(self):
        self.env["GITHUB_JOB"] = "native-signing"
        request = delivery.identity("sign", self.env)
        identifier = delivery.sha(encode(request))
        replies = [(202, {"request": identifier, "state": "pending"}),
                   (200, dict(state="qualified", request=identifier,
                              inventory="a"*64, approval="b"*64))]
        with patch.object(delivery, "_https", side_effect=replies) as send, patch("time.sleep"):
            delivery.deliver("sign", self.env)
        self.assertEqual(send.call_count, 2)
        self.assertEqual(send.call_args.args, (delivery.CUSTODIAN, "/v1/sign/" + identifier,
                                                "disposable"))
        with patch.object(delivery, "_https", side_effect=[replies[0]] * 100 + [replies[1]]) as send, \
                patch("time.sleep"):
            delivery.deliver("sign", self.env)
            self.assertEqual(send.call_count, 101)
        with patch.object(delivery, "_https", side_effect=TimeoutError) as send:
            with self.assertRaises(TimeoutError):
                delivery.deliver("sign", self.env)
            send.assert_called_once()

    def test_stage_and_finalize_need_original_bytes(self):
        refs = self.execute("sign")
        self.execute("stage")
        self.f.registry.publish(self.f.attempt, b"changed")
        with self.assertRaises(ValueError):
            self.execute("finalize")
        self.assertTrue(all(key.startswith("targets/") for key in self.f.origin.objects))
        head = inventory.production_review(self.f.vault, refs["inventory"], refs["approval"])
        directory = self.f.vault / refs["inventory"]
        (directory / head["proofs"][fixtures.LINUX]["helper"]).write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "release object changed"):
            inventory.production_review(self.f.vault, refs["inventory"], refs["approval"])

    def test_unexpected_publication_cannot_replace_interrupted_staging(self):
        f = self.f
        refs = self.execute("sign")
        record = inventory.production_review(f.vault, refs["inventory"], refs["approval"])
        last_target = max(key for key in record["objects"] if key.startswith("targets/"))
        public = f.origin.public

        def interrupted(key, *, cold):
            if key == last_target and not cold:
                raise TimeoutError
            return public(key, cold=cold)

        with patch.object(f.origin, "public", side_effect=interrupted), self.assertRaises(TimeoutError):
            self.execute("stage")
        f.registry.publish(f.attempt, f.npm.read_bytes())
        with self.assertRaisesRegex(promotion.Uncertain, "staging"):
            promotion.operate(f.vault, f.journal, f.attempt, self.approval, phase="reconcile",
                              account_id="a" * 32, issue=Mock(), registry=f.registry)
        self.assertEqual(f.events()[-1][:2], ("exposed", "npm"))
        self.assertNotIn("metadata/timestamp.json", f.origin.objects)

    def test_completed_stage_allows_reissue_after_npm_publication(self):
        f = self.f
        refs = self.execute("sign")
        self.execute("stage")
        f.registry.publish(f.attempt, f.npm.read_bytes())
        opts = dict(account_id="a" * 32, issue=Mock(), registry=f.registry)
        promotion.operate(f.vault, f.journal, f.attempt, self.approval, phase="reconcile", **opts)
        self.assertEqual(f.events()[-1][0], "partial")
        f.repo.renew()
        renew = replace(f.attempt, action="renew", previous=refs["inventory"], attempt=2)
        identity = inventory.prepare_production(f.vault, f.repo.directory, renew)
        approval = promotion.Approval(identity, "1" * 64, "2" * 64)
        inventory.write(f.vault / identity / "approval.json", encode(asdict(approval)))
        promotion.operate(f.vault, f.journal, renew, approval, phase="maintain", **opts)
        self.assertIn("metadata/timestamp.json", f.origin.objects)
        self.assertEqual(sum(c[0] == "npm" for c in f.origin.calls), 1)

    def test_recovery_after_expiry_requires_exact_pins_and_fresh_metadata(self):
        refs = self.execute("sign")
        f = self.f
        scratch = f.home / "reissue"
        args = (f.vault, scratch, refs["inventory"], refs["approval"])
        inventory.restore_production(f.vault, f.home / "audit", *args[2:])
        with fixtures.after_outage(3):
            with self.assertRaises(fixtures.ExpiredMetadataError):
                inventory.restore_production(*args)
            with self.assertRaisesRegex(ValueError, "approval"):
                inventory.restore_production_for_reissue(*args[:3], "0" * 64, f.repo.sign)
            self.assertFalse(scratch.exists())
            fresh = inventory.restore_production_for_reissue(*args, f.repo.sign)
            self.assertNotEqual(fresh.checkpoint.timestamp_sha256, f.repo.checkpoint.timestamp_sha256)
            self.assertEqual(fixtures.verify_repository(scratch, f.trust),
                             inventory.reviewed(f.vault, refs["inventory"],
                                                purpose=inventory.PRODUCTION)["channels"])
        self.storage.assert_not_called()

    def test_confirmation_is_required_before_a_fresh_attempt_can_stage_identical_files(self):
        f = self.f
        refs = self.execute("sign")
        self.execute("stage")
        args = (f.vault, f.journal, f.attempt, self.approval)
        opts = dict(phase="reconcile", account_id="a" * 32, issue=Mock(), registry=f.registry)
        with self.assertRaises(promotion.Uncertain):
            promotion.operate(*args, **opts)
        f.registry.confirm_not_dispatched = Mock(return_value=True)
        promotion.operate(*args, **opts)
        f.registry.confirm_not_dispatched.assert_called_once_with(f.attempt)
        self.assertEqual(f.events()[-1][0], "unpublished")
        f.repo.renew()
        stale = replace(f.attempt, previous=refs["inventory"])
        with self.assertRaisesRegex(ValueError, "authorization"):
            self.qualify(stale)
        f.attempt = replace(stale, attempt=2)
        with self.assertRaisesRegex(ValueError, "signing"):
            self.qualify(f.attempt)
        # Simulate a fresh independent verifier on the same retained Linux bytes.
        target = fixtures.LINUX
        old = f.proofs[target]
        result = {**old.signing.final, "attempt": 2}
        pin = delivery.sha(encode(result))
        receipt = replace(old.signing, request=pin, result=pin, final=result)
        f.proofs[target] = replace(old, signing=receipt, checks={**old.checks, **receipt.checks()})
        approval = self.qualify(f.attempt)
        opts["phase"] = "stage"
        before = list(f.origin.calls)
        promotion.operate(f.vault, f.journal, f.attempt, approval, **opts)
        self.assertFalse(any(call[0] == "put" for call in f.origin.calls[len(before):]))
        self.assertEqual(f.events()[-1][0], "staged")

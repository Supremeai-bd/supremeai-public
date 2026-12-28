#!/usr/bin/env python3
"""B6 read-only release circuit breaker and canonical deduped alert tests."""
from __future__ import annotations

import json
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

import public_release_preflight as preflight
from public_release_preflight import evaluate, http_get, reconcile_alert

ENV = {
    "GITHUB_REPOSITORY": "Supremeai-bd/supremeai-public", "GITHUB_TOKEN": "gh-secret",
    "CLOUDFLARE_API_TOKEN": "cf-secret", "CLOUDFLARE_ACCOUNT_ID": "cf-account",
    "VITE_SUPABASE_URL": "https://example.supabase.co", "SUPREMEAI_SUPABASE_ANON_KEY": "sb-secret",
}


class FakeAlertApi:
    def __init__(self):
        self.issues = [{"number": 999, "body": "foreign cross-repo conflict", "state": "open"}]
        self.calls = []

    def get(self, path, params=None):
        self.calls.append(("GET", path, params))
        return [dict(i) for i in self.issues if i["state"] == "open"]

    def post(self, path, payload):
        self.calls.append(("POST", path, payload))
        if path == "/labels":
            raise urllib.error.HTTPError(path, 422, "exists", {}, None)  # canonical writer's existing-label path
        if path == "/issues":
            issue = {"number": 77, "state": "open", **payload}
            self.issues.append(issue)
            return issue
        return {}

    def patch(self, path, payload):
        self.calls.append(("PATCH", path, payload))
        number = int(path.rsplit("/", 1)[1])
        next(i for i in self.issues if i["number"] == number).update(payload)
        return {}


class ReleasePreflightTests(unittest.TestCase):
    def test_workflow_gates_release_fanout_and_preserves_android_preflight(self):
        root = Path(__file__).resolve().parents[2]
        unified = (root / ".github/workflows/unified-pipeline.yml").read_text()
        self.assertIn("release-preflight:", unified)
        self.assertEqual(unified.count("needs: [smart-pr-guard, release-preflight, deploy-window]"), 3)
        self.assertIn("needs: [release-preflight, build-web", unified)
        self.assertIn("needs: [release-preflight, smart-pr-guard", unified)
        self.assertIn("needs: [smart-pr-guard, ci-twin-parity, release-preflight, deploy-window]", unified)
        self.assertIn("uses: ./.github/workflows/post-merge-watch.yml", unified)
        self.assertIn("with: { gate_only: true }", unified)
        # Caller ceiling must cover reusable post-merge-watch jobs: watch needs
        # actions: read, but #1189 prune-caches needs actions: write +
        # pull-requests: read — a lower ceiling makes GitHub fail the whole
        # caller run with startup_failure at compile time.
        self.assertIn(
            "permissions: { actions: write, contents: read, issues: write, pull-requests: read }",
            unified,
        )
        self.assertNotIn("public_release_preflight.py", unified)  # one reusable owner, no parallel inline probe
        e2e = unified.split("  e2e-playwright:\n", 1)[1].split("  release-preflight:\n", 1)[0]
        e2e_if = next(line for line in e2e.splitlines() if line.strip().startswith("if:"))
        self.assertIn("!cancelled()", e2e_if)  # PR-only skipped preflight must not suppress Playwright
        self.assertIn("needs.build-web.result == 'success'", e2e_if)
        # No store connected yet: APK is a GitHub artifact only, so missing signing
        # secrets must warn-and-continue (ephemeral cert), never hard-fail the run.
        # Present-but-invalid secrets still fail fast in the preflight below.
        self.assertIn("Preflight Android Release Signing Secrets (warn if unsigned)", unified)
        self.assertNotIn("Stable Android signing secrets are required for release", unified)
        self.assertNotIn("Missing repository secrets:", unified)
        watch = (root / ".github/workflows/post-merge-watch.yml").read_text()
        self.assertIn("group: public-release-preflight-${{ github.repository }}", watch)
        self.assertIn("cancel-in-progress: false", watch)
        self.assertEqual(watch.count("run: python3 ops/ci/public_release_preflight.py"), 1)
        self.assertLess(watch.index("public_release_preflight.py"), watch.index("post_merge_watch.py"))

    def test_all_providers_pass_with_aliases_and_no_secret_output(self):
        urls = []
        def transport(url, headers):
            urls.append(url)
            return 200
        report = evaluate(ENV, transport)
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(len(urls), 4)
        encoded = json.dumps(report)
        for secret in ("gh-secret", "cf-secret", "cf-account", "sb-secret"):
            self.assertNotIn(secret, encoded)

    def test_missing_invalid_and_outage_are_honest_without_unsafe_transport(self):
        missing = evaluate({}, lambda _u, _h: self.fail("network must not run without config"))
        self.assertEqual(missing["status"], "BLOCKED")
        no_key = evaluate({**ENV, "SUPREMEAI_SUPABASE_ANON_KEY": ""}, lambda u, _h: self.fail(f"unexpected {u}") if "supabase" in u else 200)
        self.assertEqual(no_key["checks"][-1]["reason"], "missing:SUPABASE_ANON_KEY")
        for bad_url in ("https://attacker.invalid", "https://user:pw@example.supabase.co", "https://["):
            report = evaluate({**ENV, "VITE_SUPABASE_URL": bad_url}, lambda u, _h: self.fail(f"unsafe {u}") if "attacker" in u or "example.supabase" in u else 200)
            self.assertEqual(report["checks"][-1]["reason"], "invalid_or_missing_url")
        self.assertEqual(evaluate(ENV, lambda _u, _h: 401)["status"], "BLOCKED")
        self.assertEqual(evaluate(ENV, lambda _u, _h: 503)["status"], "UNKNOWN")
        def offline(_url, _headers):
            raise urllib.error.URLError("offline secret must not serialize")
        self.assertEqual(evaluate(ENV, offline)["status"], "UNKNOWN")

    def test_vite_alias_accepted_and_missing_key_hint_is_actionable(self):
        # #1050/#2382: VITE_SUPABASE_ANON_KEY-ও বৈধ alias — এটা দিলেই প্রিফ্লাইট PASS।
        urls = []
        vite_env = {**ENV, "SUPREMEAI_SUPABASE_ANON_KEY": "", "VITE_SUPABASE_ANON_KEY": "vite-anon"}
        self.assertEqual(evaluate(vite_env, lambda u, _h: urls.append(u) or 200)["status"], "PASS")
        self.assertEqual(len(urls), 4)
        encoded = json.dumps(evaluate(vite_env, lambda _u, _h: 200))
        self.assertNotIn("vite-anon", encoded)
        # মিসিং-কি BLOCKED-এ কারণ-স্ট্রিং অপরিবর্তিত (fingerprint dedup চুক্তি),
        # কিন্তু hint-এ মেরামত-নির্দেশনা থাকবে এবং কোনো মান/রেসপন্স-বডি নয়।
        no_key = evaluate({**ENV, "SUPREMEAI_SUPABASE_ANON_KEY": ""},
                          lambda u, _h: self.fail(f"unexpected {u}") if "supabase" in u else 200)
        self.assertEqual(no_key["checks"][-1]["reason"], "missing:SUPABASE_ANON_KEY")
        hint = no_key["checks"][-1]["hint"]
        for alias in ("SUPABASE_ANON_KEY", "SUPREMEAI_SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY"):
            self.assertIn(alias, hint)
        self.assertIn("anon/publishable", hint)
        bad_url = evaluate({**ENV, "VITE_SUPABASE_URL": "https://[", },
                           lambda u, _h: self.fail(f"must not probe {u}") if "supabase" in u else 200)
        self.assertIn("SUPABASE_URL", bad_url["checks"][-1]["hint"])
        # hint অ্যালার্ট বডিতেও পৌঁছায় — মানুষ ইস্যু থেকেই মেরামত করতে পারে।
        api = FakeAlertApi()
        reconcile_alert(no_key, "token", "run/hint", api=api)
        created = next(i for i in api.issues if i["number"] == 77)
        self.assertIn("repair: add any one repo secret", created["body"])

    def test_redirect_is_not_followed(self):
        opener = mock.Mock()
        opener.open.side_effect = urllib.error.HTTPError("https://api.github.com", 302, "redirect", {}, None)
        with mock.patch("urllib.request.build_opener", return_value=opener) as build:
            self.assertEqual(http_get("https://api.github.com", {"Authorization": "secret"}), 302)
        handler = build.call_args.args[0]
        self.assertIsNone(handler().redirect_request(None, None, 302, "", {}, "https://attacker.invalid"))

    def test_single_owned_alert_uses_canonical_label_writer_dedups_and_recovers(self):
        api = FakeAlertApi()
        self.assertEqual(preflight.create_ci_failure_issue.__module__, "post_merge_watch")
        report = evaluate({}, lambda _u, _h: 200)
        self.assertEqual(reconcile_alert(report, "token", "run/1", api=api), "created issue=#77")
        writes = lambda: [c for c in api.calls if c[0] != "GET"]
        count = len(writes())
        self.assertEqual(reconcile_alert(report, "token", "run/2", api=api), "dedup issue=#77")
        self.assertEqual(len(writes()), count)
        api.issues.append({**api.issues[1], "number": 78})
        self.assertEqual(reconcile_alert(report, "token", "run/2b", api=api), "dedup issue=#77 duplicates_closed=1")
        self.assertEqual(api.issues[2]["state_reason"], "not_planned")
        outage = evaluate(ENV, lambda _u, _h: 503)
        self.assertEqual(reconcile_alert(outage, "token", "run/3", api=api), "updated issue=#77")
        recovered = evaluate(ENV, lambda _u, _h: 200)
        self.assertEqual(reconcile_alert(recovered, "token", "run/4", api=api), "recovered=1")
        self.assertEqual(len([i for i in api.issues if i["number"] == 77]), 1)
        self.assertEqual(api.issues[0]["state"], "open")  # foreign #999 never touched
        self.assertEqual(api.issues[1]["state_reason"], "completed")


if __name__ == "__main__":
    unittest.main()

"""বাংলা: dependency-free tests for the shared, privacy-safe CI reporter."""
import importlib.util
import os
import re
import tempfile
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

SPEC = importlib.util.spec_from_file_location("workflow_annotation_summary", Path(__file__).with_name("workflow_annotation_summary.py"))
summary = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(summary)

SHA = "a" * 40


def source_fetch(path, _token):
    if "/attempts/" in path:
        yield {"jobs": [{"id": 10, "status": "completed", "conclusion": "success",
                         "check_run_url": "https://api.github.com/repos/org/repo/check-runs/99"}]}
    elif "/commits/" in path:
        yield {"check_runs": []}
    elif "/check-runs/99/annotations" in path:
        yield [{"annotation_level": "warning", "message": "SECRET_FIXTURE"}]
    else:
        raise AssertionError("Actions job ID must not be used as check-run ID")


class ReporterTests(unittest.TestCase):
    def test_plain_log_counts_without_message_copy(self):
        text = "WARNING SECRET_FIXTURE\nDeprecationWarning SECRET_FIXTURE\nfalling back SECRET_FIXTURE\nskipping SECRET_FIXTURE"
        report = summary.report("org/repo", "5", "2", SHA, "token", source_fetch, log_fetch=lambda *_: text)
        self.assertIn("| Actions job `10` | 0 | 1 | 0 | 1 | 1 | 1 |", report)
        self.assertIn("**Total:** 0 error, 1 warning, 0 hint", report)
        self.assertIn("job/10", report)
        self.assertNotIn("job/99", report)
        self.assertNotIn("SECRET_FIXTURE", report)
        self.assertNotIn("token", report)

    def test_unavailable_log_is_not_clean(self):
        def logs(*args):
            raise RuntimeError("SECRET_FIXTURE")
        report = summary.report("org/repo", "5", "2", SHA, "token", source_fetch, log_fetch=logs)
        self.assertIn("INCOMPLETE LOG SCAN", report)
        self.assertIn("1 unavailable", report)
        self.assertNotIn("SECRET_FIXTURE", report)

    def test_redirect_has_no_token_and_requires_https(self):
        req = urllib.request.Request("https://api.github.com/repos/org/repo/actions/jobs/10/logs",
                                     headers={"Authorization": "Bearer SECRET_FIXTURE"})
        handler = summary.LogRedirectHandler()
        redirected = handler.redirect_request(req, None, 302, "Found", {}, "https://logs.blob.core.windows.net/signed")
        self.assertFalse(any(k.lower() == "authorization" for k in redirected.headers))
        with self.assertRaises(ValueError):
            handler.redirect_request(req, None, 302, "Found", {}, "http://example.com/logs")

    def test_download_limits_and_empty_evidence(self):
        for raw in (b"x" * (summary.MAX_LOG_BYTES + 1), b""):
            with self.subTest(size=len(raw)):
                response = mock.MagicMock()
                response.__enter__.return_value.read.return_value = raw
                opener = mock.Mock()
                opener.open.return_value = response
                with mock.patch.object(summary.urllib.request, "build_opener", return_value=opener):
                    with self.assertRaises(ValueError):
                        summary.job_log("org/repo", 10, "token")
                response.__enter__.return_value.read.assert_called_once_with(summary.MAX_LOG_BYTES + 1)
                self.assertEqual(opener.open.call_args.kwargs["timeout"], 10)

    def test_deadline_does_not_silently_skip(self):
        with mock.patch.object(summary.time, "monotonic", side_effect=[0, 100]):
            logs = mock.Mock(side_effect=AssertionError("Expired deadline"))
            report = summary.report("org/repo", "5", "2", SHA, "token", source_fetch, log_fetch=logs)
        logs.assert_not_called()
        self.assertIn("1 unavailable", report)
        self.assertIn("INCOMPLETE LOG SCAN", report)

    def test_missing_annotation_link_is_unknown(self):
        def fetch(path, _token):
            if "/attempts/" in path:
                yield {"jobs": [{"id": 10, "status": "in_progress"}]}
            elif "/commits/" in path:
                yield {"check_runs": []}
            else:
                raise AssertionError("Cannot guess check ID")
        report = summary.report("org/repo", "5", "2", SHA, "token", fetch, log_fetch=mock.Mock())
        self.assertIn("INCOMPLETE ANNOTATIONS", report)
        self.assertIn("1 pending", report)

    def test_main_enables_log_scan(self):
        with tempfile.TemporaryDirectory() as directory:
            dest = Path(directory) / "summary"
            with mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(dest)}):
                with mock.patch.object(summary, "report", return_value="fixture summary\n") as reporter:
                    self.assertEqual(summary.main(), 0)
            self.assertIs(reporter.call_args.kwargs["log_fetch"], summary.job_log)
            self.assertEqual(dest.read_text(), "fixture summary\n")

    def test_api_failure_never_prints_sensitive_exception(self):
        with tempfile.TemporaryDirectory() as directory:
            dest = Path(directory) / "summary"
            with mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(dest)}):
                with mock.patch.object(summary, "report", side_effect=RuntimeError("SECRET_FIXTURE")):
                    with mock.patch("sys.stderr") as err:
                        self.assertEqual(summary.main(), 1)
            self.assertIn("INCOMPLETE", dest.read_text())
            self.assertNotIn("SECRET_FIXTURE", dest.read_text() + str(err.mock_calls))


class WorkflowWiringTests(unittest.TestCase):
    def test_reporter_workflows_have_terminal_nonblocking_readonly_reporter(self):
        root = Path(__file__).resolve().parents[2]
        files = [root / ".github/workflows" / name for name in ("apply-dependabot-update.yml", "unified-pipeline.yml")]
        self.assertNotIn("warning-summary:", (root / ".github/workflows/cross-repo-issue-sync.yml").read_text())  # বাংলা: high-frequency relay — reporter নয় (owner সিদ্ধান্ত)
        for path in files:
            with self.subTest(workflow=path.name):
                text = path.read_text()
                jobs = set(re.findall(r"^  ([A-Za-z0-9_-]+):$", text.split("\njobs:\n", 1)[1], re.M))
                start = text.index("  warning-summary:\n")
                following = re.search(r"^  [A-Za-z0-9_-]+:$", text[start + 1:], re.M)
                end = start + 1 + following.start() if following else len(text)
                reporter = text[start:end]
                self.assertRegex(reporter, r"    if: always\(\)")
                self.assertIn("    continue-on-error: true\n", reporter)
                self.assertIn("    timeout-minutes: 5\n", reporter)
                dependencies = re.search(r"    needs: \[(.*?)\]", reporter, re.S)[1]
                self.assertEqual({x.strip() for x in dependencies.split(",")}, jobs - {"warning-summary"})
                self.assertIn("      actions: read\n      checks: read\n      contents: read\n", reporter)
                self.assertNotIn("secrets.", reporter)
                self.assertNotIn("environment:", reporter)
                self.assertIn("ref: ${{ github.event.repository.default_branch }}", reporter)
                self.assertIn("persist-credentials: false", reporter)
                self.assertIn("run: python3 ops/ci/workflow_annotation_summary.py", reporter)
                self.assertNotRegex(text[:start] + text[end:], r"needs:.*warning-summary")


if __name__ == "__main__":
    unittest.main()

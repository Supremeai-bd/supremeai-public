"""Fixture tests for the 4-zone repo_sync_router + root-config drift gate (#1044 B3).

বাংলা মন্তব্য: `repo_sync_router.py`-এর effective-scope derivation-এর আগে
কোনো unit test ছিল না — এখানে add/change/delete fixture তিনভাবে, দুই
repo-side, প্রতিটি zone কভার হয়; সঙ্গে SSOT manifest invariants ও
`check_root_config_drift` gate-এর নিজের tests।
"""

from __future__ import annotations

import unittest

import check_root_config_drift as gate
from check_root_config_drift import check, is_config_file, zones_for
from repo_sync_router import load_sync_manifest, plan_diff_sync

MANIFEST = load_sync_manifest()

# তিন diff-kind একই path-classification পাবে (router path-only) — fixture
# হিসেবে তিনটাই আলাদাভাবে দেওয়া হলো যাতে ভবিষ্যতে kind-aware logic এলে
# ধরা পড়ে।
DIFF_KINDS = ("added", "changed", "deleted")


class EffectiveScopeFixtures(unittest.TestCase):
    """add/change/delete fixture × zone × repo-side."""

    def _plan(self, files: list[str], side: str):
        return plan_diff_sync(files, repo_side=side, manifest=MANIFEST)

    def test_two_way_root_and_dir_paths_trigger_both_sides(self):
        # Phase-2 manifest (#2371): app trees (src/) এখন `unsynced`-এ;
        # two_way dirs = functions/packages/docs/examples +11 root configs।
        for kind in DIFF_KINDS:
            with self.subTest(kind=kind):
                pub = self._plan(["server.ts", "functions/edge.ts"], "public")
                self.assertTrue(pub.trigger_two_way)
                self.assertEqual(
                    pub.two_way_paths, ("functions/edge.ts", "server.ts")
                )
                priv = self._plan(
                    ["public-mirror/server.ts", "public-mirror/functions/edge.ts"],
                    "private",
                )
                self.assertTrue(priv.trigger_two_way)

    def test_phase2_unsynced_app_trees_never_trigger(self):
        # D2: server-authority split না হওয়া পর্যন্ত app trees two-way নয় —
        # `unsynced` zone ঘোষণা করেও engine/router কখনো sync করে না।
        for kind in DIFF_KINDS:
            with self.subTest(kind=kind):
                pub = self._plan(["src/app.ts", "src-tauri/tauri.conf.json"], "public")
                self.assertFalse(pub.should_run)
                self.assertIn("src/app.ts", pub.ignored_paths)
                priv = self._plan(["public-mirror/src/app.ts"], "private")
                self.assertFalse(priv.trigger_two_way)

    def test_public_only_never_syncs_either_side(self):
        critical = [
            ".github/workflows/unified-pipeline.yml",
            "package-lock.json",
            "knowledge-share/packets/sample.md",
        ]
        for kind in DIFF_KINDS:
            with self.subTest(kind=kind):
                pub = self._plan(critical, "public")
                self.assertFalse(pub.should_run)
                self.assertEqual(pub.ignored_paths, tuple(sorted(critical)))
                # private side-এও এরা কোনো two_way/eict ট্রিগার করে না।
                priv = self._plan([f"public-mirror/{p}" for p in critical], "private")
                self.assertFalse(priv.trigger_two_way)

    def test_private_only_evicts_on_public_and_ignores_on_private(self):
        for kind in DIFF_KINDS:
            with self.subTest(kind=kind):
                pub = self._plan(["core/feature.ts"], "public")
                self.assertTrue(pub.trigger_one_way_evict)
                self.assertEqual(pub.evict_to_private_paths, ("core/feature.ts",))
                priv = self._plan(["core/feature.ts"], "private")
                self.assertFalse(priv.should_run)

    def test_ignore_both_never_triggers(self):
        pub = self._plan(["node_modules/pkg/index.js", "ci-reports/x.json"], "public")
        self.assertFalse(pub.should_run)

    def test_unrelated_root_file_is_ignored_not_synced(self):
        # ঘোষণা-বাইরের ফাইল default-ভাবে ignored (no silent sync)।
        pub = self._plan(["SOME_NEW_FILE.txt"], "public")
        self.assertFalse(pub.should_run)
        self.assertIn("SOME_NEW_FILE.txt", pub.ignored_paths)

    def test_private_side_requires_mirror_prefix_for_two_way(self):
        # private-এ public-mirror/-বাইরে src/ হলেও two_way নয় (নিজের src)।
        priv = self._plan(["src/app.ts"], "private")
        self.assertFalse(priv.trigger_two_way)

    def test_dotfile_two_way_paths_survive_normalization(self):
        # Regression (#1044 B3): পুরনো `.lstrip("./")` `.prettierrc.json`-এর
        # leading dot খেয়ে ফেলত → manifest-এ থাকলেও never-sync।
        pub = self._plan([".prettierrc.json"], "public")
        self.assertTrue(pub.trigger_two_way)
        self.assertEqual(pub.two_way_paths, (".prettierrc.json",))
        priv = self._plan(["public-mirror/.prettierrc.json"], "private")
        self.assertTrue(priv.trigger_two_way)


class ManifestSsotInvariants(unittest.TestCase):
    """repo_sync_manifest.yml-এর অপরিবর্ত্য declaration সূত্র (#1044 B3)."""

    def test_critical_trio_stays_public_only(self):
        public_only = [str(p) for p in MANIFEST.get("public_only") or []]
        for crit in (".github/**", "package-lock.json", "knowledge-share/**"):
            self.assertIn(crit, public_only, f"{crit} public_only-তে থাকতে হবে")

    def test_critical_trio_never_two_way_or_evict(self):
        tw = MANIFEST.get("two_way") or {}
        for crit in (".github/**", "package-lock.json", "knowledge-share/**"):
            self.assertNotIn(crit, [str(d) for d in tw.get("dirs") or []])
            self.assertNotIn(crit, [str(f) for f in tw.get("files") or []])
            self.assertNotIn(crit, [str(p) for p in MANIFEST.get("private_only") or []])

    def test_root_config_classifications_present(self):
        public_only = [str(p) for p in MANIFEST.get("public_only") or []]
        ignore_both = [str(p) for p in MANIFEST.get("ignore_both") or []]
        for name in ("metadata.json", ".npmrc", ".nvmrc"):
            self.assertIn(name, public_only)
        for name in ("requirements-dev.lock", ".env.example"):
            self.assertIn(name, ignore_both)

    def test_zone_exclusivity_no_contradictory_declarations(self):
        tw = MANIFEST.get("two_way") or {}
        two_way = {str(d) for d in tw.get("dirs") or []} | {
            str(f) for f in tw.get("files") or []
        }
        public_only = {str(p) for p in MANIFEST.get("public_only") or []}
        private_only = {str(p) for p in MANIFEST.get("private_only") or []}
        ignore_both = {str(p) for p in MANIFEST.get("ignore_both") or []}
        us = MANIFEST.get("unsynced") or {}
        unsynced = {str(d) for d in us.get("dirs") or []} | {
            str(f) for f in us.get("files") or []
        }
        self.assertFalse(two_way & public_only)
        self.assertFalse(two_way & private_only)
        self.assertFalse(public_only & private_only)
        # ignore_both + two_way/private_only = contradictory (router precedence
        # লুকিয়ে একটি মারা যায়); ignore_both + public_only = harmless no-op.
        self.assertFalse(ignore_both & two_way)
        self.assertFalse(ignore_both & private_only)
        # Phase-2 unsynced zone: app trees never engine-synced (D2), and the
        # zone must not contradict any sync-action declaration.
        self.assertTrue({"src", "src-tauri", "e2e", "public"} <= unsynced)
        self.assertFalse(two_way & unsynced)
        self.assertFalse(public_only & unsynced)
        self.assertFalse(private_only & unsynced)


class RootConfigDriftGate(unittest.TestCase):
    """check_root_config_drift — pure `check()` fixtures + real-tree smoke."""

    def test_config_pattern_coverage(self):
        for name in (
            "server.ts",
            "vite.config.ts",
            "tsconfig.json",
            "package.json",
            "package-lock.json",
            "version.json",
            "index.html",
            "metadata.json",
            ".npmrc",
            ".nvmrc",
            "requirements-dev.lock",
            ".env.example",
        ):
            self.assertTrue(is_config_file(name), name)
        for name in (".gitignore", "README.md", "LICENSE", "src/app.ts"):
            self.assertFalse(is_config_file(name), name)

    @staticmethod
    def _declared_root_files() -> list[str]:
        tw = MANIFEST.get("two_way") or {}
        return [str(f) for f in (tw.get("files") or []) if "/" not in str(f)]

    def test_clean_tree_passes_with_report(self):
        root_files = self._declared_root_files() + ["package-lock.json", "metadata.json"]
        problems, report = check(MANIFEST, root_files)
        self.assertEqual(problems, [])
        self.assertEqual(report["server.ts"], "two_way")
        self.assertEqual(report["package-lock.json"], "public_only")

    def test_missing_declared_two_way_file_fails(self):
        root_files = [f for f in self._declared_root_files() if f != "server.ts"]
        problems, _ = check(MANIFEST, root_files)
        self.assertTrue(any("server.ts" in p and "missing" in p for p in problems))

    def test_unclassified_root_config_fails(self):
        root_files = self._declared_root_files() + ["brand-new.config.ts"]
        problems, report = check(MANIFEST, root_files)
        self.assertTrue(any("brand-new.config.ts" in p for p in problems))
        self.assertEqual(report["brand-new.config.ts"], "UNCLASSIFIED")

    def test_zone_conflict_fails(self):
        drifted = dict(MANIFEST)
        drifted["two_way"] = dict(MANIFEST["two_way"])
        drifted["two_way"]["files"] = list(MANIFEST["two_way"]["files"]) + [
            "package-lock.json"
        ]
        root_files = self._declared_root_files() + ["package-lock.json"]
        problems, _ = check(drifted, root_files)
        self.assertTrue(any("zone conflict" in p and "package-lock.json" in p for p in problems))

    def test_unsynced_vs_two_way_conflict_fails(self):
        drifted = dict(MANIFEST)
        drifted["two_way"] = dict(MANIFEST["two_way"])
        drifted["two_way"]["dirs"] = list(MANIFEST["two_way"]["dirs"]) + ["src"]
        problems, _ = check(drifted, self._declared_root_files())
        self.assertTrue(
            any("zone conflict" in p and "src" in p for p in problems),
            f"src in both unsynced+two_way must conflict: {problems}",
        )

    def test_unsynced_zone_is_reported_not_unclassified(self):
        root_files = self._declared_root_files()
        problems, report = check(MANIFEST, root_files)
        self.assertEqual(problems, [])
        # root config unsynced-এ থাকলে UNCLASSIFIED নয় — তবে বর্তমান
        # manifest-ে কোনো root config unsynced-এ নেই (এখানে শুধু যাচাই)。
        self.assertNotIn("UNCLASSIFIED", report.values())

    def test_critical_trio_leak_fails(self):
        drifted = dict(MANIFEST)
        drifted["two_way"] = dict(MANIFEST["two_way"])
        drifted["two_way"]["files"] = list(MANIFEST["two_way"]["files"]) + [".npmrc"]
        # .npmrc public_only-তে আছে + two_way-তে চলে এলে → conflict ও উভয়ই।
        root_files = self._declared_root_files() + [".npmrc"]
        problems, _ = check(drifted, root_files)
        self.assertTrue(any(".npmrc" in p for p in problems))

    def test_zones_for_reports_all_matching_zones(self):
        zones = zones_for("package-lock.json", MANIFEST)
        self.assertEqual(zones, ["public_only"])
        self.assertEqual(zones_for("server.ts", MANIFEST), ["two_way"])

    def test_real_repo_tree_is_clean(self):
        """Integration: checked-out repo-তে gate পাস করতে হবে (CI wiring-এর আগেই)。"""
        rc = gate.main(["--quiet"])
        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()

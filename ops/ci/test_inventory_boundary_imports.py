"""Tests for the Phase-3 boundary import inventory (#1044 B4)."""

from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from inventory_boundary_imports import _resolve, collect, main


class ResolveSpec(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name).resolve()
        (self.root / "src" / "components").mkdir(parents=True)
        (self.root / "src" / "services").mkdir(parents=True)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_relative_import_resolves(self):
        importer = self.root / "src" / "components" / "App.tsx"
        got = _resolve("../services/authService", importer, self.root)
        self.assertEqual(str(got), "src/services/authService")

    def test_alias_import_resolves(self):
        importer = self.root / "src" / "components" / "App.tsx"
        got = _resolve("@/src/services/authService", importer, self.root)
        self.assertEqual(str(got), "src/services/authService")

    def test_bare_package_import_is_none(self):
        importer = self.root / "src" / "components" / "App.tsx"
        self.assertIsNone(_resolve("react", importer, self.root))
        self.assertIsNone(_resolve("node:fs", importer, self.root))


class CollectFixtures(unittest.TestCase):
    def _write(self, rel: str, text: str) -> None:
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")

    def setUp(self) -> None:
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name).resolve()

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_outside_value_and_type_edges_counted(self):
        self._write(
            "src/components/Panel.tsx",
            "import { auth } from '../services/authService';\n"
            "import type { Row } from '../server/types';\n",
        )
        self._write("src/services/authService.ts", "export const auth = 1;\n")
        self._write("src/server/types.ts", "export type Row = 1;\n")
        inv = collect(self.root)
        o2b = inv["outside_to_boundary"]
        self.assertEqual(o2b["edges"], 2)
        self.assertEqual(o2b["value"], 1)
        self.assertEqual(o2b["type_only"], 1)
        self.assertEqual(o2b["distinct_importers"], 1)
        self.assertEqual(o2b["by_target"], {"src/services": 1, "src/server": 1})

    def test_boundary_internal_imports_are_excluded(self):
        self._write(
            "src/server/app.ts",
            "import { api } from '../api/routes';\nimport { svc } from '../services/x';\n",
        )
        inv = collect(self.root)
        self.assertEqual(inv["outside_to_boundary"]["edges"], 0)
        self.assertEqual(inv["boundary_to_outside"]["edges"], 0)

    def test_boundary_to_client_edge_is_recorded(self):
        self._write(
            "src/services/ttsService.ts",
            "import { fmt } from '../utils/format';\n",
        )
        self._write("src/utils/format.ts", "export const fmt = 1;\n")
        inv = collect(self.root)
        b2o = inv["boundary_to_outside"]
        self.assertEqual(b2o["edges"], 1)
        self.assertEqual(b2o["value"], 1)

    def test_server_ts_is_scanned_as_root_importer(self):
        self._write("server.ts", "import { app } from './src/api/app';\n")
        self._write("src/api/app.ts", "export const app = 1;\n")
        inv = collect(self.root)
        o2b = inv["outside_to_boundary"]
        self.assertEqual(o2b["edges"], 1)
        self.assertIn("(root)", o2b["by_importer_area"])

    def test_fail_on_outside_ratchet(self):
        self._write(
            "src/components/Panel.tsx",
            "import { auth } from '../services/authService';\n",
        )
        self._write("src/services/authService.ts", "export const auth = 1;\n")
        # imported main() returns the exit code (SystemExit only in __main__)
        rc = main(["--root", str(self.root), "--fail-on-outside"])
        self.assertEqual(rc, 1)

    def test_clean_tree_passes_fail_on_outside(self):
        self._write("src/components/Panel.tsx", "export const x = 1;\n")
        rc = main(["--root", str(self.root), "--fail-on-outside"])
        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()

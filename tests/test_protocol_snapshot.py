"""Verify that the public replay and rivalry data agrees with Rating history."""
from base64 import b64encode
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_pages
import build_standalone
from fetch_data import API, TEAM_ID, VERSION, derive, tournament_resources
from protocol_snapshot import FILENAME, ensure_protocols, protocol_script
from test_update_dashboard import edit_history, write_snapshot


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        (self.root / "data/raw").mkdir(parents=True)
        rows = [
            {"teamId": TEAM_ID, "teamName": "Мы", "resultsAvailable": True,
             "score": 1, "mask": "1X0", "players": [{"name": "Участник"}]},
            {"teamId": 2, "teamName": "Соперник </script>", "resultsAvailable": True,
             "score": 1, "mask": "?X1", "extra": "не публиковать"},
            {"teamId": 3, "teamName": "Без маски", "resultsAvailable": True, "score": 0},
            {"teamId": 4, "teamName": "Скрыто", "resultsAvailable": False, "score": 1},
        ]
        route, filename, _ = tournament_resources(101)["results"]
        self.raw_file = self.root / "data/raw" / filename
        self.cache = {"schemaVersion": VERSION, "source": API + route,
                      "fetchedAt": "2026-11-07T10:00:00+00:00", "refreshRunId": "a", "data": rows}
        self.raw_file.write_text(json.dumps(self.cache))
        self.game = derive({"id": 101, "questionQty": [3], "canceledQuestions": [2],
                            "dateStart": "2026-11-01"}, rows, "2026-11-09")
        self.game.update(sourceFetchedAt={"results": self.cache["fetchedAt"]},
                         sourceRefreshRunId={"results": "a"})

    def projection(self):
        script = protocol_script(self.root, {"tournaments": [self.game]}).decode("utf-8")
        self.assertNotIn("</script", script.lower())
        return json.loads(script.removeprefix("window.SAMURAI_PROTOCOLS=").rstrip(";\n"))["tournaments"]

    def test_public_fields_only_and_missing_mask_is_not_zero(self):
        rows = self.projection()["101"]
        self.assertEqual(rows, [
            {"id": TEAM_ID, "name": "Мы", "score": 1, "mask": "1X0"},
            {"id": 2, "name": "Соперник </script>", "score": 1, "mask": "?X1"},
            {"id": 3, "name": "Без маски", "score": 0, "mask": ""},
        ])
        self.game["included"] = False
        self.assertFalse(self.projection())

    def test_stale_or_incomplete_protocol_is_not_exposed(self):
        for mutation in ({"source": "other"}, {"fetchedAt": "yesterday"}, {"refreshRunId": "b"},
                         {"data": self.cache["data"][:2]}):
            with self.subTest(mutation=next(iter(mutation))):
                self.raw_file.write_text(json.dumps({**self.cache, **mutation}))
                self.assertFalse(self.projection())
        altered = deepcopy(self.cache)
        altered["data"][1]["mask"] = "1X?"  # Same score and length, different questions.
        self.raw_file.write_text(json.dumps(altered))
        self.assertFalse(self.projection())

    def test_legacy_history_with_and_without_saved_results(self):
        del self.game["sourceRefreshRunId"]
        self.assertIn("101", self.projection())
        self.raw_file.unlink()
        self.assertFalse(self.projection())

    def test_rebuild_standalone_and_pages_with_shared_integrity(self):
        write_snapshot(self.root)
        edit_history(self.root, lambda h: h.update(tournaments=[self.game]))
        index = self.root / "index.html"
        index.write_text('<html><body><script src="data.js"></script>'
                         '<script type="application/json" data-view-src="protocols-data.js" '
                         'data-view-global="SAMURAI_PROTOCOLS" data-views="rivals race"></script>'
                         '</body></html>')
        (self.root / "vendor").mkdir()
        (self.root / "vendor/ECHARTS-LICENSE.txt").write_text("License")
        source = self.root / FILENAME
        source.unlink()
        build_standalone.main(self.root)
        self.assertFalse(ensure_protocols(self.root))
        self.assertIn(source.read_bytes(), (self.root / "samurai-dashboard.html").read_bytes())
        build_pages.build_pages(self.root)
        site = self.root / "_site"
        self.assertEqual((site / FILENAME).read_bytes(), source.read_bytes())
        self.assertFalse((site / "data/raw").exists())
        digest = b64encode(sha256(source.read_bytes()).digest()).decode("ascii")
        self.assertIn(f'data-view-integrity="sha256-{digest}"', (site / "index.html").read_text())
        self.raw_file.unlink()
        with self.assertRaisesRegex(RuntimeError, "Протоколы"):
            build_pages.build_pages(self.root)
        self.assertEqual((site / FILENAME).read_bytes(), source.read_bytes())


if __name__ == "__main__":
    unittest.main()

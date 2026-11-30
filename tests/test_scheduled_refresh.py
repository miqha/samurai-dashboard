"""The scheduled updater reuses only verified archives within their check windows."""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_data as games
import fetch_training_year as packs
from refresh_policy import PACK_CATALOG_FIELDS, RefreshPolicy
from test_training_year import fixture_pack, store
from update_dashboard import UpdateError, validate_scheduled_freshness


NOW = datetime(2026, 11, 30, 9, 17, tzinfo=timezone.utc)
RUN_ID = "a" * 32


def days_ago(days):
    return (NOW - timedelta(days=days)).isoformat()


def marker(root):
    (root / ".refresh-context.json").write_text(json.dumps(
        {"mode": "scheduled", "startedAt": NOW.isoformat(), "runId": RUN_ID}))


class ScheduledPolicyTests(unittest.TestCase):
    def setUp(self):
        self.policy = RefreshPolicy(NOW, RUN_ID, scheduled=True)

    def test_old_rating_game_reuses_current_archive_receipts_only(self):
        game = {"id": 101, "dateEnd": days_ago(45), "resultsAvailable": True, "included": True,
                "rating": {"b": 0}, "knownQuestions": 4, "totalQuestions": 5, "canceledQuestions": [3]}
        self.assertTrue(self.policy.reuse_game(game, days_ago(2)))
        self.assertFalse(self.policy.reuse_game(game, days_ago(7)))
        self.assertFalse(self.policy.reuse_game(game, days_ago(-2)))
        self.assertFalse(self.policy.reuse_game({**game, "dateEnd": days_ago(3)}, days_ago(2)))
        self.assertFalse(self.policy.reuse_game({**game, "resultsHiddenUntil": days_ago(4)}, days_ago(2)))
        self.assertFalse(self.policy.reuse_game({**game, "knownQuestions": 3}, days_ago(2)))
        self.assertFalse(self.policy.reuse_game({**game, "rating": {"b": None}}, days_ago(2)))
        self.assertFalse(RefreshPolicy(NOW, RUN_ID).reuse_game(game, days_ago(2)))
        self.assertTrue(self.policy.archive_check_is_current(1, days_ago(4)))
        self.assertFalse(self.policy.archive_check_is_current(73, days_ago(4)))
        self.assertFalse(self.policy.checked_this_run(NOW.isoformat(), "b" * 32))
        self.assertTrue(self.policy.checked_this_run(NOW.isoformat(), RUN_ID))

    def test_rating_cache_requires_both_parts_and_exact_source_urls(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            meta = {"id": 101, "dateStart": days_ago(51), "dateEnd": days_ago(50), "questionQty": [1]}
            results = [{"teamId": games.TEAM_ID, "mask": "1", "score": 1,
                        "resultsAvailable": True, "rating": {"b": 123}}]
            resources = games.tournament_resources(101)
            with patch.object(games, "RAW", root):
                for key, payload in (("meta", meta), ("results", results)):
                    route, filename, _cleaner = resources[key]
                    (root / filename).write_text(json.dumps({"data": payload, "schemaVersion": games.VERSION,
                        "source": games.API + route, "fetchedAt": days_ago(2)}))
                self.assertTrue(games.reuse_tournament(101, resources, self.policy, "2026-11-30"))
                path = root / resources["results"][1]
                contents = json.loads(path.read_text())
                contents["source"] = games.API + "/tournaments/102/results"
                path.write_text(json.dumps(contents))
                self.assertFalse(games.reuse_tournament(101, resources, self.policy, "2026-11-30"))

    def test_annual_pack_refresh_keeps_old_dates_and_rechecks_changed_or_recent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            marker(root)
            catalog_rows = []
            cache_paths = []
            for identifier in (1, 2, 3, 4):
                pack = fixture_pack(identifier=identifier)
                pack.update(endDate=days_ago(90), pubDate=days_ago(1 if identifier == 2 else 89))
                store(root, pack)
                cache_path = packs.cache_path(root, identifier)
                cache = json.loads(cache_path.read_text())
                cache.update(checkedAt=days_ago(8 if identifier == 3 else 2))
                packs.write_json(cache_path, cache)
                row = {**{key: pack.get(key) for key in PACK_CATALOG_FIELDS},
                       "id": identifier, "questionCount": 1}
                if identifier == 4:
                    row["title"] = "Новое название"
                catalog_rows.append(row)
                cache_paths.append(cache_path)
            catalog = {"meta": {"complete": True, "terminalEmptyPage": True, "totalResults": 4,
                                "sourceQuestions": 4, "fetchedAt": NOW.isoformat()},
                       "packages": catalog_rows}
            saved = cache_paths[0].read_bytes()

            def recheck(root, row, pacer, *, refresh):
                self.assertTrue(refresh)
                path = packs.cache_path(root, row["id"])
                cache = json.loads(path.read_text())
                cache.update(checkedAt=NOW.isoformat(), refreshRunId=RUN_ID)
                packs.write_json(path, cache)
                return cache

            with patch.object(packs, "fetch_one", side_effect=recheck) as fetch:
                packs.download(root, catalog, refresh=True)
            self.assertEqual({call.args[1]["id"] for call in fetch.call_args_list}, {2, 3, 4})
            self.assertEqual(cache_paths[0].read_bytes(), saved)
            status = json.loads((root / "data/training-year-status.json").read_text())
            self.assertEqual(status["verifiedInRunPacks"], 3)
            self.assertEqual(status["refresh"]["reusedPacks"], 1)
            self.assertEqual(status["refresh"]["archiveOldestCheckedAt"], days_ago(2))

    def test_publication_requires_matching_rating_receipt_and_unexpired_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            raw = root / "data/raw"
            raw.mkdir(parents=True)
            for name in ("team.json", "tournaments.json"):
                (raw / name).write_text(json.dumps({"fetchedAt": NOW.isoformat(), "refreshRunId": RUN_ID}))
            game = {"id": 101, "dateEnd": days_ago(45), "resultsAvailable": True, "included": True,
                    "rating": {"b": 123}, "knownQuestions": 1, "totalQuestions": 1,
                    "sourceFetchedAt": {"metadata": days_ago(2), "results": days_ago(2)}}
            for route, filename, _cleaner in games.tournament_resources(game["id"]).values():
                (raw / filename).write_text(json.dumps({"schemaVersion": games.VERSION,
                                                       "source": games.API + route, "fetchedAt": days_ago(2)}))
            (root / "data/team-intersections.json").write_text(json.dumps({"tournaments": [
                {"id": game["id"], "relatedIds": [], "sourceFetchedAt": days_ago(2),
                 "sourceUrl": f"{games.API}/tournaments/{game['id']}/intersections"}]}))
            status = {"verifiedInRunPacks": 0,
                      "refresh": {"mode": "scheduled", "checkedPacks": 0, "reusedPacks": 0}}
            args = (root, {"tournaments": [game]}, {"packages": []}, {}, status, self.policy)
            validate_scheduled_freshness(*args)
            game["sourceFetchedAt"]["results"] = NOW.isoformat()
            with self.assertRaises(UpdateError):
                validate_scheduled_freshness(*args)
            game["sourceFetchedAt"]["results"] = days_ago(2)
            game["dateEnd"] = days_ago(1)
            with self.assertRaises(UpdateError):
                validate_scheduled_freshness(*args)


if __name__ == "__main__":
    unittest.main()

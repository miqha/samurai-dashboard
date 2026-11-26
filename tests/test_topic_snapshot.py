"""Thematic sidecars must stay tied to the source snapshot and survive transfer."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from topic_snapshot import ensure_topics, validate_topics
from test_update_dashboard import write_snapshot


class TopicSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="samurai-topic-snapshot-")
        self.root = Path(self.temp.name)
        write_snapshot(self.root)

    def tearDown(self):
        self.temp.cleanup()

    def test_no_source_text_is_invented_for_unmapped_played_positions(self):
        bundle = validate_topics(self.root)
        self.assertEqual(set(bundle["played"]), {"101:1", "101:2"})
        self.assertTrue(all(q["status"] == "unavailable" and q["tags"] == [] for q in bundle["played"].values()))
        self.assertEqual(bundle["coverage"]["playedUnavailable"], 2)

    def test_changed_source_invalidates_and_offline_rebuild_preserves_text_bytes(self):
        path = self.root / "data/training.json"
        path.write_bytes(path.read_bytes() + b"\n")
        before = path.read_bytes()
        with self.assertRaisesRegex(ValueError, "снимку"):
            validate_topics(self.root)
        self.assertTrue(ensure_topics(self.root))
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse(ensure_topics(self.root))

    def test_corrupted_browser_payload_is_not_silently_accepted(self):
        (self.root / "topic-tags-data.js").write_text('window.SAMURAI_TOPICS={};')
        with self.assertRaisesRegex(ValueError, "различаются"):
            validate_topics(self.root)
        self.assertTrue(ensure_topics(self.root))

    def test_missing_annotation_and_wrong_threshold_fail_validation(self):
        path = self.root / "data/topic-tags.json"
        bundle = json.loads(path.read_text())
        bundle["played"].pop("101:2")
        path.write_text(json.dumps(bundle))
        with self.assertRaisesRegex(ValueError, "позиции"):
            validate_topics(self.root)
        self.assertTrue(ensure_topics(self.root))
        bundle = json.loads(path.read_text())
        bundle["threshold"]["denominator"] = 1000000
        path.write_text(json.dumps(bundle))
        with self.assertRaisesRegex(ValueError, "2%"):
            validate_topics(self.root)


if __name__ == "__main__":
    unittest.main()

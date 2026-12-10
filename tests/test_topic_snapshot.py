"""Thematic sidecars must stay tied to the source snapshot and survive transfer."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from topic_snapshot import ensure_topics, validate_topics
from test_update_dashboard import write_snapshot
import build_topic_tags as builder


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
        with self.assertRaisesRegex(ValueError, "1%"):
            validate_topics(self.root)
        self.assertTrue(ensure_topics(self.root))
        bundle = json.loads(path.read_text())
        bundle["threshold"]["share"] = .02
        path.write_text(json.dumps(bundle))
        with self.assertRaisesRegex(ValueError, "1%"):
            validate_topics(self.root)
        before = {name: (self.root / name).read_bytes() for name in builder.INPUT_FILES}
        self.assertTrue(ensure_topics(self.root), "Previous 2% metadata must be rebuilt under the current 1% contract")
        self.assertEqual(validate_topics(self.root)["threshold"]["share"], .01)
        self.assertEqual({name: (self.root / name).read_bytes() for name in builder.INPUT_FILES}, before)

    def test_training_is_classified_once_and_threshold_uses_the_entire_bank(self):
        questions = [{"id": f"q{number}", "text": str(number)} for number in range(101)]
        (self.root / "data/training.json").write_text(json.dumps({"questions": questions}))

        def candidates_once(question):
            tag = "literature" if question["id"] in {"q0", "q1"} else "anime" if question["id"] == "q2" else None
            return ({"tagId": tag, "marker": question["id"], "score": 3, "basis": "answer_subject"},) if tag else ()

        with patch.object(builder, "topic_candidates", side_effect=candidates_once) as classify, patch.object(
                builder, "definitions", return_value=[{"id": "literature", "label": "Литература"},
                                                      {"id": "anime", "label": "Аниме"}]):
            result = builder.build(self.root)
        self.assertEqual(classify.call_count, 101)
        self.assertEqual(result["threshold"], {"share": .01, "minCount": 2, "denominator": 101,
                                               "basis": "all_unique_local_training_question_ids"})
        self.assertEqual([row["id"] for row in result["taxonomy"]], ["literature"])
        self.assertEqual(result["taxonomy"][0]["candidateCount"], 2)
        self.assertEqual(result["training"]["q0"]["tags"], ["literature"])
        self.assertEqual(result["training"]["q0"]["evidence"][0]["marker"], "q0")
        self.assertNotIn("score", result["training"]["q0"]["evidence"][0])
        self.assertEqual(result["training"]["q2"]["tags"], [])
        self.assertEqual(result["training"]["q2"]["status"], "unclassified")
        self.assertEqual(result["training"]["q2"]["evidence"], [])
        self.assertEqual(next(row for row in result["candidates"] if row["id"] == "anime")["trainingCount"], 1, "A removed tag keeps its fixed raw assignment count")
        self.assertEqual(builder.tag_density(result)["training"], {
            "tagAssignments": 2, "denominator": 101, "meanTagsPerQuestion": 2 / 101,
            "distribution": {"0": 99, "1": 2, "2": 0, "3+": 0},
            "basis": "all_local_training_question_ids"})
        self.assertIsNone(builder.tag_density(result)["played"]["meanTagsPerQuestion"])

    def test_threshold_only_filters_fixed_tags_and_never_promotes_an_alternative(self):
        # The first candidate is the fixed tag. History is a frequent alternative,
        # and cinema is also an alternative to science. Neither may replace a
        # dropped tag, even when its candidate support clears the new threshold.
        choices = ([['literature', 'history']] * 5 + [['cinema', 'history']] * 3
                   + [['music', 'history'], ['science', 'cinema']])
        raw_counts = {'literature': 5, 'cinema': 3, 'music': 1, 'science': 1, 'history': 0}
        candidate_counts = {'literature': 5, 'cinema': 4, 'music': 1, 'science': 1, 'history': 9}
        questions = [{"id": str(i)} for i in range(200)]
        (self.root / "data/training.json").write_text(json.dumps({"questions": questions}))
        inputs = {name: (self.root / name).read_bytes() for name in builder.INPUT_FILES}

        def ranked(question):
            i = int(question['id'])
            return tuple({'tagId': tag, 'score': 3 - j / 10} for j, tag in enumerate(choices[i])) if i < len(choices) else ()

        def fixed_selection(rows):
            # Deliberately accepts no whitelist: selecting with allowed=... is
            # the regression this integration boundary must reject.
            row = rows[0] if rows else None
            return {'tags': [row['tagId']] if row else [], 'status': 'tagged' if row else 'unclassified',
                    'evidence': [{'tagId': row['tagId'], 'marker': 'fixed'}] if row else []}

        results = {}
        with patch.object(builder, 'definitions', return_value=[{'id': tag, 'label': tag} for tag in raw_counts]):
            for share, kept in ((.005, {'literature', 'cinema', 'music', 'science'}),
                                (.01, {'literature', 'cinema'}), (.02, {'literature'})):
                with self.subTest(share=share), patch.object(builder, 'topic_candidates', side_effect=ranked) as candidates, patch.object(
                        builder, 'topic_result', side_effect=fixed_selection) as selection:
                    result = builder.build(self.root, share=share)
                    self.assertEqual(candidates.call_count, 200)
                    self.assertEqual(selection.call_count, 200, 'Fixed choices are made once per question, without reselection')
                results[share] = result
                self.assertEqual({tag['id'] for tag in result['taxonomy']}, kept)
                self.assertEqual(result['threshold']['minCount'], { .005: 1, .01: 2, .02: 4 }[share])
                for tag in result['candidates']:
                    self.assertEqual(tag['trainingCount'], raw_counts[tag['id']], 'Removed tags retain the original fixed count')
                    self.assertEqual(tag['candidateCount'], candidate_counts[tag['id']])
                    self.assertEqual(tag['trainingShare'], raw_counts[tag['id']] / 200)
                    self.assertEqual(tag['retained'], tag['id'] in kept)
                for i, row in result['training'].items():
                    original = choices[int(i)][0] if int(i) < len(choices) else None
                    self.assertEqual(row['tags'], [original] if original in kept else [])
                self.assertEqual(result['training']['9']['tags'], [] if share >= .01 else ['science'], 'A removed science tag must not become cinema')
        for lower, higher in ((.005, .01), (.01, .02)):
            higher_tags = {tag['id'] for tag in results[higher]['taxonomy']}
            for identifier, original in results[lower]['training'].items():
                filtered = results[higher]['training'][identifier]
                self.assertEqual(filtered['tags'], [tag for tag in original['tags'] if tag in higher_tags])
                self.assertEqual(filtered['evidence'], [hit for hit in original['evidence'] if hit['tagId'] in higher_tags])
        self.assertEqual({name: (self.root / name).read_bytes() for name in builder.INPUT_FILES}, inputs)
        builder.publish(self.root, results[.01])
        validate_topics(self.root)

    def test_changed_classifier_rebuilds_saved_metadata_without_changing_sources(self):
        before = {name: (self.root / name).read_bytes() for name in builder.INPUT_FILES}
        with patch.object(builder, "classifier_fingerprint", return_value="new-context-rules"):
            with self.assertRaisesRegex(ValueError, "правила"):
                validate_topics(self.root)
            self.assertTrue(ensure_topics(self.root))
            self.assertEqual(validate_topics(self.root)["source"]["classifierSha256"], "new-context-rules")
            self.assertFalse(ensure_topics(self.root))
        self.assertEqual({name: (self.root / name).read_bytes() for name in builder.INPUT_FILES}, before)

    def test_browser_keeps_played_reasons_and_never_uses_another_packet_revision(self):
        questions = [{"id": "q1", "packageId": 10, "canonicalQuestionId": 777, "text": "ZQPX", "answer": "QRZ"},
                     {"id": "q2", "packageId": 10, "canonicalQuestionId": 778, "text": "ZQPX", "answer": "QRZ",
                      "provenance": {"sourcePackSha256": "different-revision"}}]
        mapping = [{"tournamentId": 101, "number": 1, "packageId": 10, "questionId": 777},
                   {"tournamentId": 101, "number": 2, "packageId": 10, "questionId": 778,
                    "provenance": {"sourcePackSha256": "played-revision"}}]
        (self.root / "data/training.json").write_text(json.dumps({"questions": questions}))
        (self.root / "data/played-questions.json").write_text(json.dumps({"questions": mapping}))
        result = builder.build(self.root)
        self.assertEqual(result["played"]["101:1"]["reason"], "insufficient_evidence")
        self.assertEqual(result["played"]["101:1"]["textSource"], "verified_training_record")
        self.assertEqual(result["played"]["101:2"]["status"], "unavailable")
        self.assertEqual(result["played"]["101:2"]["reason"], "exact_source_text_unavailable")
        browser = builder.browser_topics(result)
        self.assertEqual(browser["played"], result["played"], "Played evidence and specific reasons reach the browser unchanged")
        self.assertNotIn("evidence", browser["training"]["q1"], "Training sidecar never exposes answer-derived evidence")


if __name__ == "__main__":
    unittest.main()

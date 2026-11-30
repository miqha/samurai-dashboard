"""Thematic evidence, threshold boundaries, exact played joins and unknowns."""

import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import topic_tags as T
import build_topic_tags as B


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


class ClassifierTests(unittest.TestCase):
    def test_hundred_unique_candidates_and_no_parent_cycles(self):
        definitions = T.definitions()
        self.assertEqual(len(definitions), 100)
        by_id = {row["id"]: row for row in definitions}
        self.assertEqual(len(by_id), 100)
        for row in definitions:
            seen = {row["id"]}
            parent = row["parent"]
            while parent:
                self.assertIn(parent, by_id)
                self.assertNotIn(parent, seen)
                seen.add(parent)
                parent = by_id[parent]["parent"]

    def test_answer_comment_and_handout_are_real_inputs(self):
        answer = T.classify({"text": "Назовите этого человека.", "answer": "Пу́шкин."})
        self.assertIn("russian_literature", answer["tags"])
        self.assertIn("literature", answer["tags"])
        self.assertTrue(all(e["field"] == "answer" for e in answer["evidence"]))
        comment = T.classify({"text": "Назовите объект.", "comment": "Это созвездие Большой Медведицы."})
        self.assertIn("astronomy", comment["tags"])
        self.assertIn("science", comment["tags"])
        self.assertTrue(all(e["field"] == "comment" for e in comment["evidence"]))
        handout = T.classify({"text": "Укажите автора.", "razdatkaText": "На раздатке шахматный гамбит."})
        self.assertIn("chess", handout["tags"])

    def test_source_credit_and_package_text_do_not_contaminate_topics(self):
        row = T.classify({"text": "Назовите объект.", "answer": "Неизвестно.",
                          "sourceUrl": "https://cinema.example.com/sport", "sources": "Книга о футболе",
                          "authors": [{"name": "Оскар Пушкин"}], "package": {"name": "Математика"}})
        self.assertEqual(row["tags"], [])

    def test_ambiguous_common_words_are_not_subject_claims(self):
        negative = [
            ("Роман Абрамович купил яхту.", "literature"),
            ("Оскар Уайльд написал книгу.", "cinema"),
            ("Толпа собиралась линчевать обвиняемого.", "directors"),
            ("Физическая культура укрепляет здоровье.", "physics"),
            ("Он занимался физическим трудом.", "physics"),
            ("Картина мира меняется.", "painting"),
            ("Он шагал по улице.", "painting"),
            ("Поэтому он пошёл домой.", "poetry"),
            ("Армения находится на Кавказе.", "military"),
            ("Название образовано от слова.", "education"),
            ("Лев Толстой написал книгу.", "animals"),
            ("Робототехника развивается.", "science_fiction"),
            ("Робототехника развивается.", "literature"),
            ("В сериале Доктор Кто показана машина времени.", "medicine"),
            ("В сериале Доктор Кто показана машина времени.", "transport"),
            ("Исследовали природу эроса.", "nature"),
            ("Закончите фразу: лодка вернётся домой.", "law"),
            ("Когда это закончится?", "law"),
            ("По закону Ньютона тело движется.", "law"),
            ("Теория ложек описывает физические ограничения при болезни.", "physics"),
            ("Черепашки-ниндзя стали героями видеоигры.", "medicine"),
            ("Теннисистка Билли Джин Кинг победила.", "alcohol"),
            ("В фильме «Паразиты» есть эпизод.", "animals"),
            ("В романе «Война и мир» есть эта фраза.", "military"),
            ("Миссия «Аполлон-17» отправилась на Луну.", "mythology"),
            ("Греческая богиня этого пантеона отличалась этим.", "architecture"),
            ("На иллюстрации в Википедии показан объект.", "internet"),
            ("Акция протеста прошла во вторник.", "economics"),
            ("Изменился театр боевых действий.", "theatre"),
            ("Назовите ИГРЕКа словами.", "wordplay"),
        ]
        for text, tag in negative:
            with self.subTest(text=text, tag=tag):
                self.assertNotIn(tag, T.classify({"text": text})["tags"])

    def test_multi_label_parent_rollup_and_preserved_russian_short_i(self):
        row = T.classify({"text": "В фильме звучит песня о шахматном турнире."})
        self.assertTrue({"cinema", "music", "chess", "boardgames"} <= set(row["tags"]))
        # A removed narrow category can support its real parent, never a sibling.
        row = T.classify({"answer": "Аниме."}, allowed={"cinema", "sport"})
        self.assertEqual(row["tags"], ["cinema"])
        self.assertEqual(row["evidence"][0]["basis"], "subject_parent")
        self.assertEqual(T.normalize("Йо́га, ёлка, Шекспи́р"), "йога, елка, шекспир")
        self.assertIn("poetry", T.classify({"text": "В греческой поэзии есть этот образ."})["tags"])


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="samurai-topics-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        questions = [{"id": f"q{i}", "text": "Неопределённый объект", "answer": "Ответ", "comment": ""} for i in range(100)]
        questions[0]["text"] = "Документальный фильм"
        questions[1]["text"] = "Аниме"
        questions[2]["text"] = "Литература"
        self.training = {"questions": questions}
        self.history = {"tournaments": [{"id": 10, "included": True, "totalQuestions": 3, "canceledQuestions": [3]},
                                         {"id": 11, "included": False, "totalQuestions": 5}]}
        pack = {"id": 20, "published": True, "tours": [{"questions": [{"id": 30, "text": "Аниме", "answer": "", "comment": ""}]}]}
        sha = hashlib.sha256(json.dumps(pack, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        self.cache = {"pack": pack, "packSha256": sha}
        self.played = {"questions": [{"tournamentId": 10, "number": 1, "packageId": 20, "questionId": 30,
                                      "sourceUrl": "https://gotquestions.online/question/30", "provenance": {"sourcePackSha256": sha}}]}
        write(self.root / "data/training.json", self.training)
        write(self.root / "data/dashboard.json", self.history)
        write(self.root / "data/played-questions.json", self.played)
        write(self.root / "data/played-question-sources/packs/20.json", self.cache)

    def test_threshold_counts_our_bank_once_per_tag_and_second_pass_rolls_to_retained_parent(self):
        result = B.build(self.root)
        self.assertEqual(result["threshold"], {"share": .02, "minCount": 2, "denominator": 100, "basis": "all_unique_local_training_question_ids"})
        self.assertEqual([tag["id"] for tag in result["taxonomy"]], ["cinema"])
        candidates = {row["id"]: row for row in result["candidates"]}
        self.assertEqual(candidates["cinema"]["trainingCount"], 2)
        self.assertEqual(candidates["anime"]["trainingCount"], 1)
        self.assertFalse(candidates["anime"]["retained"])
        self.assertEqual(result["training"]["q1"]["tags"], ["cinema"])
        self.assertEqual(result["training"]["q2"]["status"], "unclassified")
        self.assertEqual(result["played"]["10:1"]["tags"], ["cinema"])
        self.assertEqual(result["played"]["10:2"]["status"], "unavailable")
        self.assertTrue(result["played"]["10:3"]["cancelled"])
        self.assertEqual(result["coverage"]["playedTotal"], 3)
        self.assertEqual(result["coverage"]["playedWithText"], 1)
        self.assertEqual(result["coverage"]["playedUnavailable"], 2)

    def test_cache_corruption_or_wrong_revision_is_unknown_not_guessed(self):
        self.cache["pack"]["tours"][0]["questions"][0]["text"] = "Медицина"
        write(self.root / "data/played-question-sources/packs/20.json", self.cache)
        result = B.build(self.root)
        self.assertEqual(result["played"]["10:1"]["status"], "unavailable")
        self.assertEqual(result["played"]["10:1"]["tags"], [])
        self.assertEqual(result["coverage"]["playedWithText"], 0)

    def test_same_question_never_counts_twice_in_a_topic_and_boundary_uses_ceiling(self):
        self.training["questions"][0]["text"] = "Фильм, кино, кинофильм, документальное кино"
        self.training["questions"].append({"id": "q100", "text": "Объект", "answer": "Ответ"})
        write(self.root / "data/training.json", self.training)
        result = B.build(self.root)
        self.assertEqual(result["threshold"]["minCount"], 3)
        self.assertEqual(next(row for row in result["candidates"] if row["id"] == "cinema")["trainingCount"], 2)
        self.assertEqual(result["taxonomy"], [])

    def test_empty_bank_has_no_invented_tags_and_all_played_positions_remain_known_unknowns(self):
        write(self.root / "data/training.json", {"questions": []})
        result = B.build(self.root)
        self.assertEqual(result["threshold"]["denominator"], 0)
        self.assertEqual(result["threshold"]["minCount"], 0)
        self.assertEqual(result["taxonomy"], [])
        self.assertEqual(len(result["candidates"]), 100)
        self.assertTrue(all(row["trainingShare"] == 0 and not row["retained"] for row in result["candidates"]))
        self.assertEqual(result["coverage"]["playedUnclassified"], 1)

    def test_duplicate_training_ids_or_played_positions_fail(self):
        self.training["questions"].append(self.training["questions"][0])
        write(self.root / "data/training.json", self.training)
        with self.assertRaisesRegex(ValueError, "повторяющиеся"):
            B.build(self.root)
        self.training["questions"].pop()
        write(self.root / "data/training.json", self.training)
        self.played["questions"].append(self.played["questions"][0])
        write(self.root / "data/played-questions.json", self.played)
        with self.assertRaisesRegex(ValueError, "повторяется"):
            B.build(self.root)

    def test_publish_roundtrip_and_incremental_fingerprint(self):
        result = B.build(self.root)
        B.publish(self.root, result)
        saved = json.loads((self.root / "data/topic-tags.json").read_text())
        script = (self.root / "topic-tags-data.js").read_text()
        decoded = json.loads(script.removeprefix("window.SAMURAI_TOPICS = ").removesuffix(";\n"))
        self.assertEqual(B.browser_topics(saved), decoded)
        self.assertTrue(all("evidence" not in row for row in decoded["training"].values()))
        self.assertEqual(saved["played"], decoded["played"])
        self.assertEqual(saved["source"]["inputSha256"], B.input_hashes(self.root))
        self.assertEqual(saved["source"]["classifierSha256"], B.classifier_fingerprint())
        self.assertFalse(B.ensure(self.root))
        self.training["questions"][0]["answer"] = "Математика"
        write(self.root / "data/training.json", self.training)
        self.assertTrue(B.ensure(self.root))
        (self.root / "topic-tags-data.js").unlink()
        self.assertTrue(B.ensure(self.root))


if __name__ == "__main__":
    unittest.main()

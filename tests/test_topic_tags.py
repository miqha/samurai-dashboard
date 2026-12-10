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
    def test_unique_candidates_and_no_parent_cycles(self):
        definitions = T.definitions()
        by_id = {row["id"]: row for row in definitions}
        self.assertEqual(len(by_id), len(definitions))
        for row in definitions:
            seen = {row["id"]}
            parent = row["parent"]
            while parent:
                self.assertIn(parent, by_id)
                self.assertNotIn(parent, seen)
                seen.add(parent)
                parent = by_id[parent]["parent"]

    def test_humor_and_memes_share_a_tag_but_wordplay_stays_separate(self):
        labels = {row["id"]: row["label"] for row in T.definitions()}
        self.assertEqual(labels["jokes"], "Юмор, анекдоты и мемы")
        self.assertNotIn("internet_memes", labels)
        joke = T.classify({"text": "Назовите героя этого анекдота.", "answer": "Штирлиц"})
        meme = T.classify({"text": "Назовите мем, в котором отсылают к этой песне.", "answer": "Рикролл"})
        wordplay = T.classify({"text": "Назовите этот языковой приём.", "answer": "Каламбур"})
        self.assertEqual(joke["tags"], ["jokes"])
        self.assertEqual(meme["tags"].count("jokes"), 1)
        self.assertNotIn("internet", meme["tags"])
        self.assertEqual(wordplay["tags"], ["wordplay"])

    def test_answer_comment_and_handout_are_real_inputs(self):
        answer = T.classify({"text": "Назовите этого человека.", "answer": "Пу́шкин."})
        self.assertEqual(answer["tags"], ["russian_literature"])
        self.assertTrue(all(e["field"] == "answer" for e in answer["evidence"]))
        comment = T.classify({"text": "Назовите объект.", "comment": "Это созвездие Большой Медведицы."})
        self.assertEqual(comment["tags"], ["astronomy"])
        self.assertTrue(all(e["field"] == "comment" for e in comment["evidence"]))
        handout = T.classify({"text": "Назовите дебют.", "razdatkaText": "Шахматный дебют, в котором пешка приносится в жертву.",
                              "comment": "Это шахматный гамбит."})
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

    def test_multiple_subjects_without_parent_duplicates(self):
        row = T.classify({"text": "Назовите сериал, в саундтреке которого звучит «Рапсодия в стиле блюз».",
                          "comment": "Рапсодия и другие композиции из саундтрека намекают на главного героя."})
        self.assertEqual(row["tags"], ["series", "music"])
        self.assertEqual(T.filter_topics(row, {"cinema", "music"})["tags"], ["music"])
        # A related topic may be a valid candidate without being assigned.
        # Hiding a rare tag never substitutes its parent or its sibling.
        question = {"answer": "Аниме."}
        row = T.topic_result(T.topic_candidates(question), {"cinema", "sport"})
        self.assertEqual(row, T.classify(question, allowed={"cinema", "sport"}))
        self.assertEqual(row["tags"], [])
        self.assertEqual(row["reason"], "below_catalog_threshold")
        self.assertEqual(T.normalize("Йо́га, ёлка, Шекспи́р"), "йога, елка, шекспир")
        self.assertIn("poetry", T.classify({"text": "Назовите греческого поэта."})["tags"])

    def test_given_occupation_is_not_the_tested_subject(self):
        anecdote = T.classify({"text": "Актёр Игорь Старыгин вспоминал, что в детстве гримировался. "
                                       "Заполните пропуск двумя словами, начинающимися на соседние буквы алфавита.",
                               "answer": "рисовал синяки.",
                               "comment": "Мальчик изображал следы драк. Источник: интервью актёра."})
        self.assertEqual(anecdote["tags"], [])
        role = T.classify({"text": "Назовите актёра, сыгравшего Иннокентия в этом фильме.",
                           "answer": "Юрий Никулин"})
        self.assertEqual(role["tags"], ["actors"])

    def test_inflected_question_words_identify_the_requested_subject(self):
        explicit = T.classify({"text": "В каком театре впервые показали эту постановку?", "answer": "Современник"})
        incidental = T.classify({"text": "В каком-то театре рядом с площадью продавались такие билеты. Назовите валюту.",
                                 "answer": "Франк"})
        self.assertIn("theatre", explicit["tags"])
        self.assertNotIn("theatre", incidental["tags"])
        possessive = T.classify({"text": "Чья музыка звучит в постановке?", "answer": "Radiohead"})
        with_comma = T.classify({"text": "Назовите, этот новый вид спорта.", "answer": "Хэмсбол"})
        self.assertIn("music", possessive["tags"])
        self.assertIn("sport", with_comma["tags"])

    def test_different_clues_need_a_connection_to_the_answer(self):
        question = {"text": "В этом футбольном матче всё решилось в конце. Назовите вратаря команды.",
                    "answer": "Лев Яшин"}
        explained = T.classify({**question, "comment": "Лев Яшин отразил пенальти на последней минуте."})
        aside = T.classify({**question, "comment": "Этот эпизод описал журналист. "
                                                  "К слову, Лев Яшин не любил смотреть серии пенальти."})
        unlinked = T.classify({**question, "comment": "Пенальти пробивали на последней минуте."})
        football = next(row for row in explained["evidence"] if row["tagId"] == "football")
        self.assertEqual((football["field"], football["marker"]), ("comment", "пенальти"))
        for row, tag in ((aside, "sport"), (unlinked, "football")):
            fallback = next(item for item in row["evidence"] if item["tagId"] == tag)
            self.assertEqual((fallback["field"], fallback["basis"]), ("text", "supporting_context"))

    def test_depicted_character_does_not_count_as_a_species(self):
        question = {"text": "Какая птица была изображена на стене?", "answer": "Road Runner"}
        fictional = T.classify({**question, "comment": "На стене было граффити с птичкой из «Looney Tunes»."})
        real_bird = T.classify({**question, "answer": "орёл", "comment": "Это беркут."})
        self.assertNotIn("animals", fictional["tags"])
        self.assertIn("animals", real_bird["tags"])

    def test_one_name_from_a_longer_answer_is_not_enough_corroboration(self):
        row = T.classify({"text": "В музее есть рисунки животного. Назовите героя этих рисунков.",
                          "answer": "Любознательный Джордж",
                          "comment": "Посетители рассматривают черновики обезьянки по имени Джордж."})
        self.assertNotIn("animals", row["tags"])

    def test_filtering_distinguishes_uncertain_and_below_threshold(self):
        filtered = T.classify({"text": "Что это за знак?", "answer": "ти́льда"}, allowed={"cinema"})
        unknown = T.classify({"text": "Назовите ЕГО."}, allowed={"cinema"})
        self.assertEqual(filtered["reason"], "below_catalog_threshold")
        self.assertEqual(unknown["reason"], "insufficient_evidence")
        self.assertEqual(filtered["tags"], unknown["tags"])
        self.assertEqual(filtered["evidence"], unknown["evidence"])

    def test_chess_pieces_do_not_make_a_zoological_question(self):
        row = T.classify({"text": "В поэме дублируются три слова. Напишите их в любом порядке.",
                          "answer": "Тура, конь, слон.",
                          "comment": "Это отрывок про шахматы. Тура. Конь. Слон. Ферзь."})
        self.assertIn("chess", row["tags"])
        self.assertNotIn("boardgames", row["tags"])
        self.assertFalse({"animals", "nature"} & set(row["tags"]))
        self.assertEqual(T.classify({"answer": "Тура, конь, слон.",
                                     "comment": "Это отрывок про шахматы."}, allowed={"animals", "nature"})["tags"], [])

    def test_context_can_supply_one_tag_but_not_fill_three_slots(self):
        question = {"text": "Поднявшись на орбиту, космонавт столкнулся с необычным явлением. Назовите его.",
                    "answer": "вспышки",
                    "comment": "На космической станции экипаж в тот день читал роман и слушал симфонию."}
        candidates = T.topic_candidates(question)
        row = T.topic_result(candidates)
        self.assertIn("spaceflight", row["tags"])
        self.assertLessEqual(len(row["tags"]), 2)
        self.assertGreater(len(candidates), len(row["tags"]))
        self.assertTrue(all("score" not in hit for hit in row["evidence"]))

    def test_three_independent_direct_targets_can_make_three_tags(self):
        row = T.classify({"text": "Назовите растение. Назовите композитора. Назовите футбольный клуб.",
                          "answer": "мак, Равель, Факел"})
        self.assertEqual(set(row["tags"]), {"plants", "music", "football"})

    def test_relaxed_context_recognizes_words_rather_than_substrings(self):
        cases = [
            ("В перечне рецепторов он выделил два. Назовите гормон.", "Окситоцин", "food"),
            ("Герой мечется между дверями. Назовите его.", "Марио", "military"),
            ("В рассказе Хичкока она тонет. Напишите обстоятельство.", "наркоз", "cinema"),
            ("Эту песню слышали в исполнении Льва Лещенко. Кто её автор?", "Пахмутова", "animals"),
        ]
        for text, answer, tag in cases:
            with self.subTest(tag=tag):
                self.assertNotIn(tag, T.classify({"text": text, "answer": answer})["tags"])

    def test_functional_clue_and_figurative_attribution(self):
        row = T.classify({
            "text": "При повышении температуры спектр излучения тел смещается в более коротковолновую часть. "
                    "Популяризатор науки в шутку жалуется, что ИКС раньше был астрофизиком. Кто такой ИКС?",
            "answer": "Сантехник.",
            "comment": "Для астрофизиков горячее соответствует синему цвету, а холодное — красному. "
                       "Эти же цвета у вентилей водопроводного крана.",
        })
        self.assertIn("physics", row["tags"])
        self.assertNotIn("jokes", row["tags"])

    def test_late_comment_can_explain_answer_but_bibliography_cannot(self):
        row = T.classify({
            "text": "Какое слово было изменено?",
            "answer": "меланжа",
            "comment": "Общий контекст. Сначала дан один намёк. Затем ещё один. "
                       "В романе «Дюна» при употреблении меланжа глаза окрашиваются в синий цвет. "
                       "Источники: роман про шахматы.",
        })
        self.assertIn("science_fiction", row["tags"])
        self.assertNotIn("chess", row["tags"])


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="samurai-topics-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        questions = [{"id": f"q{i}", "text": "Неопределённый объект", "answer": "Ответ", "comment": ""} for i in range(101)]
        questions[0]["answer"] = "Фильм"
        questions[1]["answer"] = "Кинематограф"
        questions[2]["answer"] = "Аниме"
        self.training = {"questions": questions}
        self.history = {"tournaments": [{"id": 10, "included": True, "totalQuestions": 3, "canceledQuestions": [3]},
                                         {"id": 11, "included": False, "totalQuestions": 5}]}
        pack = {"id": 20, "published": True, "tours": [{"questions": [{"id": 30, "text": "Определите жанр.", "answer": "Аниме", "comment": ""}]}]}
        sha = hashlib.sha256(json.dumps(pack, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        self.cache = {"pack": pack, "packSha256": sha}
        self.played = {"questions": [{"tournamentId": 10, "number": 1, "packageId": 20, "questionId": 30,
                                      "sourceUrl": "https://gotquestions.online/question/30", "provenance": {"sourcePackSha256": sha}}]}
        write(self.root / "data/training.json", self.training)
        write(self.root / "data/dashboard.json", self.history)
        write(self.root / "data/played-questions.json", self.played)
        write(self.root / "data/played-question-sources/packs/20.json", self.cache)

    def test_threshold_hides_rare_tag_in_training_and_played_questions(self):
        result = B.build(self.root)
        self.assertEqual(result["threshold"], {"share": .01, "minCount": 2, "denominator": 101, "basis": "all_unique_local_training_question_ids"})
        self.assertEqual([tag["id"] for tag in result["taxonomy"]], ["cinema"])
        candidates = {row["id"]: row for row in result["candidates"]}
        self.assertEqual(candidates["cinema"]["trainingCount"], 2)
        self.assertEqual(candidates["anime"]["trainingCount"], 1)
        self.assertEqual(candidates["anime"]["candidateCount"], 1)
        self.assertFalse(candidates["anime"]["retained"])
        self.assertEqual(result["training"]["q1"]["tags"], ["cinema"])
        self.assertEqual(result["training"]["q2"]["status"], "unclassified")
        self.assertEqual(result["played"]["10:1"]["tags"], [])
        self.assertEqual(result["played"]["10:1"]["reason"], "below_catalog_threshold")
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
        self.training["questions"][0]["answer"] = "Фильм, кино, кинофильм"
        self.training["questions"].extend({"id": f"q{i}", "text": "Объект", "answer": "Ответ"} for i in range(101, 201))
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
        self.assertEqual(len(result["candidates"]), len(T.definitions()))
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

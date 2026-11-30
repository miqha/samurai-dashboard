#!/usr/bin/env python3
"""Annotate this site's saved bank and exactly mapped played questions offline."""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path

from topic_tags import VERSION, classify, definitions

ROOT = Path(__file__).resolve().parents[1]
INPUT_FILES = ("data/training.json", "data/played-questions.json", "data/dashboard.json")
SHARE = 0.02


def _read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def input_hashes(root=ROOT):
    return {name: _sha(Path(root) / name) for name in INPUT_FILES}


def classifier_fingerprint():
    digest = hashlib.sha256()
    for name in ("topic_tags.py", "build_topic_tags.py"):
        digest.update(name.encode())
        digest.update(Path(__file__).with_name(name).read_bytes())
    return digest.hexdigest()


def _pack_cache(root, identifier, expected_sha):
    """Use only the exact source packet version already verified by the join."""
    for folder in ("training-year-sources", "played-question-sources"):
        path = root / "data" / folder / "packs" / f"{identifier}.json"
        if not path.exists():
            continue
        try:
            cached = _read(path)
            pack = cached["pack"]
            encoded = json.dumps(pack, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
            actual = hashlib.sha256(encoded).hexdigest()
            if (pack.get("id") != identifier or pack.get("published") is not True
                    or cached.get("packSha256") != actual or (expected_sha and actual != expected_sha)):
                continue
            rows = [q for tour in pack.get("tours", []) for q in tour.get("questions", [])]
            ids = [q.get("id") for q in rows]
            if len(set(ids)) != len(ids) or any(type(qid) is not int for qid in ids):
                continue
            return {q["id"]: q for q in rows}
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return {}


def build(root=ROOT):
    root = Path(root).resolve()
    bank, played, history = [_read(root / name) for name in INPUT_FILES]
    questions = bank.get("questions", [])
    if not isinstance(questions, list):
        raise ValueError("Для тематической разметки нужен список вопросов тренировочной базы сайта.")
    identifiers = [q.get("id") for q in questions]
    if any(not isinstance(identifier, str) or not identifier for identifier in identifiers) or len(set(identifiers)) != len(identifiers):
        raise ValueError("В тренировочной базе некорректные или повторяющиеся ID вопросов.")
    # Pass one learns only support in OUR bank, once per question and per tag.
    count = Counter(tag for question in questions for tag in classify(question)["tags"])
    denominator = len(questions)
    minimum = math.ceil(denominator * SHARE)
    candidates = [{**definition, "trainingCount": count[definition["id"]],
                   "trainingShare": count[definition["id"]] / denominator if denominator else 0,
                   "retained": bool(denominator) and count[definition["id"]] >= minimum} for definition in definitions()]
    taxonomy = [{key: value for key, value in candidate.items() if key != "retained"}
                for candidate in candidates if candidate["retained"]]
    retained = {row["id"] for row in taxonomy}
    # Pass two really re-reads all content against the final output vocabulary.
    # Narrow marker knowledge is kept, so a dropped child still supports its
    # retained parent; it never becomes another, unrelated frequent label.
    training = {q["id"]: classify(q, allowed=retained) for q in questions}
    canonical = {}
    for question in questions:
        if type(question.get("canonicalQuestionId")) is int:
            canonical.setdefault((question.get("packageId"), question["canonicalQuestionId"]), question)
    mapping = {}
    for row in played.get("questions", []):
        key = (row.get("tournamentId"), row.get("number"))
        if key in mapping:
            raise ValueError("В сыгранных вопросах повторяется позиция турнира.")
        mapping[key] = row
    packs, annotations = {}, {}
    text_sources = Counter()
    for game in history.get("tournaments", []):
        if game.get("included") is not True:
            continue
        quantity = game.get("totalQuestions")
        if type(quantity) is not int or quantity < 0:
            raise ValueError("В истории некорректное число вопросов.")
        for number in range(1, quantity + 1):
            key = f"{game['id']}:{number}"
            row = mapping.get((game["id"], number))
            extra = {"tournamentId": game["id"], "number": number,
                     "cancelled": number in game.get("canceledQuestions", [])}
            question, text_source = None, None
            if row:
                package_id, question_id = row.get("packageId"), row.get("questionId")
                source_sha = row.get("provenance", {}).get("sourcePackSha256")
                pack_key = (package_id, source_sha)
                if pack_key not in packs:
                    packs[pack_key] = _pack_cache(root, package_id, source_sha)
                question = packs[pack_key].get(question_id)
                text_source = "verified_played_pack_cache" if question else None
                if question is None:
                    candidate = canonical.get((package_id, question_id))
                    # Never substitute a different revision when the exact
                    # played record identifies its verified source packet SHA.
                    if candidate and (not source_sha or candidate.get("provenance", {}).get("sourcePackSha256") == source_sha):
                        question, text_source = candidate, "verified_training_record"
                extra.update({"questionId": question_id, "packageId": package_id,
                              "sourceUrl": row.get("sourceUrl"), "sourcePackSha256": source_sha})
            has_text = bool(question and (str(question.get("text") or "").strip()
                                         or str(question.get("answer") or "").strip()
                                         or str(question.get("comment") or "").strip()))
            if has_text:
                annotations[key] = {**classify(question, allowed=retained), **extra,
                                    "textSource": text_source}
                text_sources[text_source] += 1
            else:
                annotations[key] = {**extra, "tags": [], "status": "unavailable", "evidence": [],
                                    "reason": "no_exact_text_mapping" if not row else "exact_source_text_unavailable"}
    training_tagged = sum(bool(row["tags"]) for row in training.values())
    played_tagged = sum(bool(row["tags"]) for row in annotations.values())
    played_available = sum(row["status"] != "unavailable" for row in annotations.values())
    coverage = {"trainingTotal": denominator, "trainingTagged": training_tagged,
                "trainingUnclassified": denominator - training_tagged,
                "playedTotal": len(annotations), "playedWithText": played_available,
                "playedTagged": played_tagged, "playedUnclassified": played_available - played_tagged,
                "playedUnavailable": len(annotations) - played_available,
                "playedTextSources": dict(text_sources)}
    return {"schemaVersion": 1, "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "classifierVersion": VERSION,
            "source": {"inputSha256": input_hashes(root), "classifierSha256": classifier_fingerprint()},
            "threshold": {"share": SHARE, "minCount": minimum, "denominator": denominator,
                          "basis": "all_unique_local_training_question_ids"},
            "taxonomy": taxonomy, "candidates": candidates,
            "training": training, "played": annotations, "coverage": coverage,
            "methodology": {
                "method": "curated_multilabel_subject_rules_with_named_entities",
                "label": "Автоматическая тематическая разметка по словарю предметных признаков",
                "fields": ["text", "answer", "comment"], "includesTextHandouts": True,
                "candidateCount": len(candidates), "retainedCount": len(taxonomy), "passes": 2,
                "thresholdScope": "Только тренировочная база этого сайта; не весь GotQuestions и не история команды.",
                "secondPass": "Повторная разметка текста, ответа и комментария; редкие дочерние темы подтверждают только свои сохранённые родительские темы.",
                "questionWeight": "Каждый ID вопроса учитывается один раз в доле каждого тега; один вопрос может иметь несколько тегов.",
                "playedPositions": "Все позиции включённых игр, включая отменённые. В статистике взятий отменённые позиции должны исключаться.",
                "unavailable": "Нет точного сопоставления опубликованного текста: тема неизвестна, а не отсутствует.",
                "limitations": [
                    "Это воспроизводимая словарная разметка, а не ручная экспертная оценка и не языковая модель.",
                    "Именованные сущности и явные термины могут описывать контекст, а не центральную тему; возможны пропуски и ложные срабатывания.",
                    "Проверяются текст вопроса, ответ и комментарий; авторы, редакторы, URL, названия пакетов и библиографический список исключены.",
                    "Содержание изображений и аудио не распознаётся, если его нет в тексте.",
                    "Без подходящей сохранённой темы вопрос остаётся без метки; неизвестные тексты не размечаются предположительно.",
                    "Теги пересекаются; суммы долей и количества вопросов по тегам могут превышать 100% и число вопросов."]}}


def browser_topics(result):
    """Retain evidence for played questions, where the site displays it."""
    return {**result, "training": {
        question_id: {"tags": row["tags"], "status": row["status"]}
        for question_id, row in result["training"].items()
    }}


def publish(root, result):
    root = Path(root)
    path = root / "data/topic-tags.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(encoded + "\n", encoding="utf-8")
    temporary.replace(path)
    browser_json = json.dumps(browser_topics(result), ensure_ascii=False, separators=(",", ":"))
    javascript = "window.SAMURAI_TOPICS = " + browser_json.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ";\n"
    js_path = root / "topic-tags-data.js"
    temporary = js_path.with_suffix(".js.tmp")
    temporary.write_text(javascript, encoding="utf-8")
    temporary.replace(js_path)


def ensure(root=ROOT):
    """Build the sidecar only when its code/inputs changed or an output is absent."""
    root = Path(root)
    try:
        existing = _read(root / "data/topic-tags.json")
        current = existing.get("source", {})
        if (existing.get("schemaVersion") == 1 and current.get("inputSha256") == input_hashes(root)
                and current.get("classifierSha256") == classifier_fingerprint()
                and (root / "topic-tags-data.js").is_file()):
            return False
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    publish(root, build(root))
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    result = build(args.root)
    publish(args.root, result)
    print(json.dumps({"candidates": len(result["candidates"]), "retained": len(result["taxonomy"]),
                      "threshold": result["threshold"], "coverage": result["coverage"]}, ensure_ascii=False))

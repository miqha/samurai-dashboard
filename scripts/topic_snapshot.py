"""Cache and verify thematic annotations against their exact local inputs."""
import hashlib
import json
from pathlib import Path
import re

INPUTS = ("data/training.json", "data/played-questions.json", "data/dashboard.json")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def input_hashes(root):
    return {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in INPUTS}


def require(value, message):
    if not value:
        raise ValueError(message)


def validate_topics(root):
    from build_topic_tags import browser_topics, classifier_fingerprint, topic_threshold
    root = Path(root)
    bundle = read(root / "data/topic-tags.json")
    bank = read(root / "data/training.json")
    history = read(root / "data/dashboard.json")
    require(bundle.get("schemaVersion") == 1, "Неизвестный формат тематической разметки")
    source = bundle.get("source", {})
    hashes = source.get("inputSha256", {})
    require(all(hashes.get(name) == digest for name, digest in input_hashes(root).items()),
            "Тематическая разметка рассчитана по другому снимку")
    require(source.get("classifierSha256") == classifier_fingerprint(), "Изменились правила тематической разметки")
    training = bundle.get("training")
    played = bundle.get("played")
    require(isinstance(training, dict) and isinstance(played, dict), "Нет полного списка размеченных вопросов")
    question_ids = {str(question["id"]) for question in bank.get("questions", [])}
    require(set(training) == question_ids and len(question_ids) == len(bank.get("questions", [])),
            "Разметка не покрывает точный состав тренировочной базы")
    positions = {f'{game["id"]}:{number}' for game in history.get("tournaments", [])
                 if game.get("included") is True for number in range(1, game["totalQuestions"] + 1)}
    require(set(played) == positions, "Не совпадают позиции сыгранных вопросов")
    threshold = bundle.get("threshold", {})
    expected_threshold = topic_threshold(len(training))
    minimum = expected_threshold["minCount"]
    percent = expected_threshold["share"] * 100
    require(threshold == expected_threshold, f"Порог тегов не равен {percent:g}% собственной тренировочной базы")
    taxonomy = bundle.get("taxonomy", [])
    require(isinstance(taxonomy, list) and all(isinstance(tag, dict) and isinstance(tag.get("id"), str)
            and isinstance(tag.get("label"), str) and tag["label"].strip() for tag in taxonomy), "Некорректный словарь тегов")
    identifiers = {tag["id"] for tag in taxonomy}
    require(len(identifiers) == len(taxonomy), "Теги повторяются в словаре")
    counts = dict.fromkeys(identifiers, 0)
    for collection, allowed_statuses in ((training, {"tagged", "unclassified"}),
                                         (played, {"tagged", "unclassified", "unavailable"})):
        for row in collection.values():
            require(isinstance(row, dict) and row.get("status") in allowed_statuses, "Неизвестный статус разметки")
            tags = row.get("tags")
            require(isinstance(tags, list) and all(isinstance(tag, str) for tag in tags)
                    and len(set(tags)) == len(tags) and set(tags) <= identifiers, "Вопрос содержит удалённые или повторные теги")
            require(bool(tags) == (row["status"] == "tagged"), "Статус вопроса не соответствует тегам")
            if collection is training:
                for tag in tags:
                    counts[tag] += 1
    for tag in taxonomy:
        require(tag.get("trainingCount") == counts[tag["id"]] and counts[tag["id"]] >= minimum
                and abs(tag.get("trainingShare", -1) - counts[tag["id"]] / max(1, len(training))) < 1e-8,
                "Частота тега не подтверждена тренировочными вопросами")
    coverage = bundle.get("coverage", {})
    expected = {"trainingTotal": len(training),
                "trainingTagged": sum(row["status"] == "tagged" for row in training.values()),
                "trainingUnclassified": sum(row["status"] == "unclassified" for row in training.values()),
                "playedTotal": len(played),
                "playedWithText": sum(row["status"] != "unavailable" for row in played.values()),
                "playedTagged": sum(row["status"] == "tagged" for row in played.values()),
                "playedUnclassified": sum(row["status"] == "unclassified" for row in played.values()),
                "playedUnavailable": sum(row["status"] == "unavailable" for row in played.values())}
    require(all(coverage.get(name) == value for name, value in expected.items()), "Не сходятся счётчики охвата тем")
    javascript = (root / "topic-tags-data.js").read_text(encoding="utf-8")
    match = re.search(r"window\.SAMURAI_TOPICS\s*=\s*(\{.*\})\s*;\s*$", javascript, re.S)
    require(match is not None and json.loads(match[1].replace("<\\/", "</")) == browser_topics(bundle),
            "Разметка JSON и данные страницы различаются")
    return bundle


def ensure_topics(root):
    """Derive missing/stale metadata offline; never alter source question texts."""
    root = Path(root)
    try:
        validate_topics(root)
        return False
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        from build_topic_tags import build, publish
        publish(root, build(root))
        validate_topics(root)
        return True

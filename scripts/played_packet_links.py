"""Suggest public packages for review and check manually verified links."""

from datetime import date
from difflib import SequenceMatcher
import hashlib
import json
import re
import unicodedata
from urllib.parse import urlsplit


# A reviewed link requires independent public evidence for the exact edition,
# and a digest of its ordered question IDs. Add only after checking the original
# Rating record, GotQuestions package, tour lengths and all question positions.
# A catalogue recommendation is not evidence of identity.
# Each entry has tournamentId, packageId, reviewedAt (ISO date), evidenceUrls
# (include the Rating record, GotQuestions package and any supporting source),
# note (what established identity), and questionIdsSha256 from question_digest.
REVIEWED_LINKS = ()

_MODE = re.compile(r"\((?:[аa]синхрон|синхрон|очный|очник|онлайн|асинхрон и онлайн|асинхрон/онлайн)\)$", re.I)
_MONTH = re.compile(r"\b(январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр)[ияьа]?\b")
_EDITION_NUMBER = re.compile(r"\b\d+\b")


def normalized_text(value):
    text = unicodedata.normalize("NFKD", str(value or "").replace("№", " ")).casefold()
    text = "".join(char for char in text if not unicodedata.combining(char))
    return " ".join(re.findall(r"[^\W_]+", text))


def normalized_title(value):
    return normalized_text(_MODE.sub("", str(value or "").strip()))


def editor_names(editors):
    names = {}
    for editor in editors or ():
        if isinstance(editor, dict):
            person = editor.get("person") or editor
            name = person.get("name") if isinstance(person, dict) else None
            if name and normalized_text(name):
                names[normalized_text(name)] = name
    return names


def day(value):
    try:
        return date.fromisoformat(value[:10])
    except (ValueError, TypeError):
        return None


def conflicting_editions(left, right):
    for pattern in (_MONTH, _EDITION_NUMBER):
        lvalues = set(pattern.findall(left))
        rvalues = set(pattern.findall(right))
        if lvalues and rvalues and lvalues.isdisjoint(rvalues):
            return True
    return False


def shortlist(tournament, packages, related_ids=(), limit=3):
    """Find plausible records in the current public catalogue without extra GETs."""
    title = normalized_title(tournament.get("name"))
    if not title:
        return []
    started = day(tournament.get("date"))
    editors = editor_names(tournament.get("editors"))
    related = set(related_ids)
    suggestions = []
    for package in packages:
        if package.get("published") is not True or package.get("type") not in (None, "kvrm"):
            continue
        pack_start = day(package.get("startDate"))
        distance = abs((started - pack_start).days) if started and pack_start else None
        linked = sorted(related.intersection(package.get("tIds") or ()))
        if not linked and (distance is None or distance > 120):
            continue
        titles = [value for key in ("title", "longTitle") if (value := normalized_title(package.get(key)))]
        if not linked:
            titles = [candidate for candidate in titles if not conflicting_editions(title, candidate)]
        if not titles:
            continue
        similarity = max(SequenceMatcher(None, title, candidate).ratio() for candidate in titles)
        common = sorted(editors.keys() & editor_names(package.get("editors")).keys())
        exact_name = title in titles
        same_size = package.get("questionCount") == tournament.get("totalQuestions")
        # A nearby edition of a series with the same editors can look very
        # similar. Require at least two signals except for published overlap.
        if not linked and not (
            exact_name and (common or distance <= 14)
            or similarity >= 0.65 and common and distance <= 45
        ):
            continue
        rank = (bool(linked), exact_name, bool(common), same_size, similarity, len(common), -(distance or 0))
        suggestions.append((rank, {
            "packageId": package["id"], "name": package.get("title") or package.get("longTitle") or "",
            "url": f"https://gotquestions.online/pack/{package['id']}",
            "startDate": package.get("startDate"), "endDate": package.get("endDate"),
            "questionCount": package.get("questionCount"), "tourCount": package.get("tourCount"),
            "daysBetweenStarts": distance, "exactTitle": exact_name,
            "commonEditors": [editors[key] for key in common], "relatedTournamentIds": linked,
        }))
    suggestions.sort(key=lambda row: (row[0], -row[1]["packageId"]), reverse=True)
    return [row for _, row in suggestions[:limit]]


def _public_url(value):
    if not isinstance(value, str):
        return False
    try:
        url = urlsplit(value)
    except ValueError:
        return False
    return url.scheme == "https" and bool(url.hostname) and not (url.username or url.password)


def reviewed_index(entries=None):
    """Validate the tracked registry before considering any of its links."""
    index = {}
    for row in REVIEWED_LINKS if entries is None else entries:
        tournament_id = row.get("tournamentId")
        package_id = row.get("packageId")
        urls = row.get("evidenceUrls")
        digest = row.get("questionIdsSha256")
        note = row.get("note")
        if (type(tournament_id) is not int or tournament_id <= 0 or tournament_id in index
                or type(package_id) is not int or package_id <= 0
                or not isinstance(urls, (list, tuple)) or not all(_public_url(url) for url in urls) or len(set(urls)) < 2
                or f"https://gotquestions.online/pack/{package_id}" not in urls
                or not any(url in urls for url in (f"https://rating.chgk.info/tournament/{tournament_id}",
                                                   f"https://api.rating.chgk.info/tournaments/{tournament_id}"))
                or not isinstance(note, str) or not note.strip()
                or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                or not day(row.get("reviewedAt"))):
            raise ValueError("Invalid or duplicate manually reviewed played package link")
        index[tournament_id] = row
    return index


def question_digest(mapping):
    ids = [question["id"] for _, question, _ in mapping]
    return hashlib.sha256(json.dumps(ids, separators=(",", ":")).encode()).hexdigest()


def verified_order(review, tournament, mapping):
    """A reviewed link remains eligible only while the exact positions agree."""
    quantity = tournament.get("questionQty", [])
    if not isinstance(quantity, list) or not quantity:
        return False
    tour_lengths = []
    previous_tour = None
    for _, _, tour in mapping:
        if tour is previous_tour:
            tour_lengths[-1] += 1
        else:
            tour_lengths.append(1)
            previous_tour = tour
    return quantity == tour_lengths and review["questionIdsSha256"] == question_digest(mapping)

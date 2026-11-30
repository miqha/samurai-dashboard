"""Bounded reuse of checked public records in scheduled updates."""

from datetime import datetime, timedelta
import json
from pathlib import Path

from refresh_http import refresh_run_id

RECENT_DAYS = 30
# Different IDs become due at different hours, even after a full refresh.
ARCHIVE_MIN_HOURS = 4 * 24
ARCHIVE_MAX_HOURS = 7 * 24
PACK_CATALOG_FIELDS = ("title", "type", "startDate", "endDate", "pubDate", "tIds", "truedls", "teams", "tourCount")


def timestamp(value):
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return result if result.tzinfo is not None else None


class RefreshPolicy:
    def __init__(self, started=None, run_id=None, scheduled=False):
        self.started = started
        self.run_id = run_id
        self.scheduled = scheduled

    @classmethod
    def from_root(cls, root):
        marker = Path(root) / ".refresh-context.json"
        if not marker.exists():
            return cls()
        context = json.loads(marker.read_text(encoding="utf-8"))
        started = timestamp(context.get("startedAt"))
        if started is None:
            raise ValueError("Invalid refresh start timestamp")
        return cls(started, refresh_run_id(root), context.get("mode") == "scheduled")

    def checked_this_run(self, checked_at, run_id):
        checked = timestamp(checked_at)
        return bool(self.started and checked and self.run_id and run_id == self.run_id and checked >= self.started)

    def archive_check_is_current(self, identifier, checked_at):
        checked = timestamp(checked_at)
        if not self.scheduled or not self.started or not checked or type(identifier) is not int:
            return False
        interval = ARCHIVE_MAX_HOURS - ARCHIVE_MIN_HOURS + 1
        ttl = timedelta(hours=ARCHIVE_MIN_HOURS + identifier % interval)
        return timedelta() <= self.started - checked < ttl

    def archive_date(self, *values):
        if not self.scheduled or self.started is None:
            return False
        dates = [timestamp(value) for value in values]
        return bool(dates and all(dates) and max(dates) <= self.started - timedelta(days=RECENT_DAYS))

    def reuse_game(self, game, checked_at):
        if not self.scheduled:
            return False
        rating = game.get("rating")
        ending = game.get("dateEnd")
        visibility = game.get("resultsHiddenUntil") or ending
        return (
            game.get("included") is True
            and game.get("resultsAvailable") is True
            and type(rating) is dict
            and type(rating.get("b")) in (int, float)
            and 0 <= rating["b"] < float("inf")
            and not game.get("dataIssues")
            and type(game.get("knownQuestions")) is int
            and game["knownQuestions"] + len(game.get("canceledQuestions") or []) == game.get("totalQuestions")
            and self.archive_date(ending, visibility)
            and self.archive_check_is_current(game.get("id"), checked_at)
        )

    def reuse_pack(self, cached, identifier, catalog_row=None):
        if not self.scheduled or not cached:
            return False
        pack = cached.get("pack") or {}
        return (
            cached.get("sourceUrl") == f"https://gotquestions.online/pack/{identifier}"
            and pack.get("id") == identifier
            and pack.get("published") is True
            and self.archive_date(pack.get("pubDate"), pack.get("endDate"))
            and self.archive_check_is_current(identifier, cached.get("checkedAt") or cached.get("fetchedAt"))
            and (catalog_row is None or all(pack.get(key) == catalog_row.get(key) for key in PACK_CATALOG_FIELDS))
        )

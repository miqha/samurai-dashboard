"""Derive public team-level protocols from the exact Rating caches used by history."""
from collections import Counter
import json
from pathlib import Path

from fetch_data import API, TEAM_ID, VERSION, tournament_resources

FILENAME = "protocols-data.js"


def _protocol(root, game):
    """Omit a game entirely if its saved field cannot be verified.

    Older seeds can lack a raw file or run IDs. Never fill gaps from another
    snapshot, count a missing mask as zero, or publish a partial leaderboard.
    """
    route, filename, _ = tournament_resources(game["id"])["results"]
    path = root / "data/raw" / filename
    if path.is_symlink() or root not in path.resolve().parents:
        return None
    try:
        cache = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    receipt = game.get("sourceFetchedAt") or {}
    runs = game.get("sourceRefreshRunId") or {}
    if not isinstance(receipt, dict) or not isinstance(runs, dict):
        return None
    stamp = receipt.get("results")
    if (not isinstance(cache, dict) or cache.get("schemaVersion") != VERSION
            or cache.get("source") != API + route or not isinstance(cache.get("data"), list)
            or not isinstance(stamp, str) or not stamp or cache.get("fetchedAt") != stamp
            or ("results" in runs and runs["results"] != cache.get("refreshRunId"))):
        return None

    teams = {}
    length = game["totalQuestions"]
    for row in cache["data"]:
        if not isinstance(row, dict):
            return None
        if row.get("resultsAvailable") is not True or row.get("score") is None:
            continue
        identifier, score = row.get("teamId"), row["score"]
        if (type(identifier) is not int or identifier <= 0 or identifier in teams
                or type(score) not in (int, float) or not 0 <= score <= length or score != int(score)):
            return None
        mask, name = row.get("mask"), row.get("teamName")
        # A published total remains useful for head-to-heads without a mask.
        if not isinstance(mask, str) or len(mask) != length or not set(mask).issubset("01?X"):
            mask = ""
        teams[identifier] = {"id": identifier, "name": name if isinstance(name, str) else "",
                             "score": int(score), "mask": mask}

    own = teams.get(TEAM_ID)
    distribution = {entry["score"]: entry["count"] for entry in game.get("scoreDistribution", [])}
    if (not own or own["score"] != game["score"] or own["mask"] != game["mask"]
            or len(teams) != game.get("fieldSize")
            or Counter(team["score"] for team in teams.values()) != distribution):
        return None
    # Equal totals need not mean the same answers; check the saved field for
    # each position too. Canceled slots keep their absolute index in the mask.
    counts, taken = [0] * length, [0] * length
    for identifier, team in teams.items():
        if identifier == TEAM_ID:
            continue
        for i, answer in enumerate(team["mask"]):
            if answer in "01":
                counts[i] += 1
                taken[i] += answer == "1"
    if counts != game["fieldCounts"] or taken != game["fieldSuccesses"]:
        return None
    return list(teams.values())


def protocol_script(root, history):
    root = Path(root).resolve()
    tournaments = {}
    for game in history["tournaments"]:
        if game.get("included") is not True or game.get("resultsAvailable") is not True:
            continue
        if type(game.get("id")) is not int or game["id"] <= 0:
            continue
        rows = _protocol(root, game)
        if rows:
            tournaments[str(game["id"])] = rows
    payload = json.dumps({"schemaVersion": 1, "tournaments": tournaments},
                         ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return ("window.SAMURAI_PROTOCOLS=" + payload + ";\n").encode("utf-8")


def ensure_protocols(root):
    root = Path(root).resolve()
    history = json.loads((root / "data/dashboard.json").read_text(encoding="utf-8"))
    payload = protocol_script(root, history)
    target = root / FILENAME
    if target.is_symlink():
        raise ValueError(f"Unsafe public asset: {FILENAME}")
    if target.is_file() and target.read_bytes() == payload:
        return False
    temporary = target.with_suffix(".js.tmp")
    temporary.write_bytes(payload)
    temporary.replace(target)
    return True


if __name__ == "__main__":
    ensure_protocols(Path(__file__).resolve().parents[1])

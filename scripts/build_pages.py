#!/usr/bin/env python3
"""Validate a saved snapshot and prepare an isolated GitHub Pages artifact.

No network or credentials are needed. Only assets referenced by index.html,
ECharts' license and the published catalog reach the artifact. The release hash
covers those assets and runtime settings; generated release metadata cannot hash
itself, and its publication timestamp deliberately does not change the version.
"""

import argparse
from base64 import b64encode
from datetime import date, datetime, timezone
import hashlib
from html import escape, unescape
import json
import os
from pathlib import Path
import re
import shutil
import tempfile

from build_standalone import PageReferences
from update_dashboard import validate_snapshot

ROOT = Path(__file__).resolve().parents[1]
BUILD_TOOL = "samurai-pages-v1"
ADDITIONAL_ASSETS = ("vendor/ECHARTS-LICENSE.txt", "data/catalog.json")
REPOSITORY_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+\Z")


class PagesBuildError(ValueError):
    """The input or destination is unsafe or incomplete."""


def public_asset_paths(root=ROOT):
    """Return the explicit public source allowlist, also usable by exporters."""
    root = Path(root).resolve()
    page = PageReferences((root / "index.html").read_text(encoding="utf-8"))
    return _public_assets(root, page)


def _public_assets(root, page):
    try:
        assets = {asset.local_path(root).relative_to(root).as_posix() for asset in page.assets}
    except (ValueError, FileNotFoundError) as error:
        raise PagesBuildError(str(error)) from error
    for name in ADDITIONAL_ASSETS:
        path = root / name
        if not path.is_file() or path.is_symlink() or root not in path.resolve().parents:
            raise PagesBuildError(f"Missing or unsafe public asset: {name}")
        assets.add(name)
    return tuple(sorted(assets))


def _inject_configuration(html, page):
    position = page.script_position
    if position is None:
        raise PagesBuildError("index.html contains no scripts")
    if any(asset.relative == "site-config.js" for asset in page.assets):
        raise PagesBuildError("Source index.html must keep its local configuration")
    return html[:position] + '<script src="site-config.js"></script>\n  ' + html[position:]


def _version_assets(html, version, integrity):
    """Give every executable/style URL this release's cache key."""
    result = []
    cursor = 0
    for asset in PageReferences(html).assets:
        result.append(html[cursor:asset.start])
        tag = html[asset.start:asset.end]
        reference = asset.reference
        def replace_attribute(attr):
            value = attr.group(3) if attr.group(2) else attr.group(4)
            if unescape(value) != reference:
                return attr.group(0)
            quote = attr.group(2) or '"'
            return attr.group(1) + quote + escape(reference + "?v=" + version, quote=True) + quote
        rewritten = re.sub(r"((?<![\w-])(?:data-view-src|src|href)\s*=\s*)(?:([\"'])(.*?)\2|([^\s\"'=<>`]+))",
                      replace_attribute, tag, flags=re.IGNORECASE | re.DOTALL)
        if asset.deferred:
            rewritten = rewritten[:-1] + f' data-view-integrity="{integrity[asset.relative]}">'
        result.append(rewritten)
        cursor = asset.end
    result.append(html[cursor:])
    return "".join(result)


def actions_url(repository):
    if not repository:
        return None
    if not REPOSITORY_PATTERN.fullmatch(repository) or repository.split("/", 1)[1] in (".", ".."):
        raise PagesBuildError("Repository must have the form OWNER/REPO")
    return f"https://github.com/{repository}/actions/workflows/pages.yml"


def _timestamp(value):
    try:
        instant = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (ValueError, TypeError, AttributeError) as error:
        raise PagesBuildError("Publication time must be an ISO timestamp with timezone") from error
    if instant.tzinfo is None:
        raise PagesBuildError("Publication time must include a timezone")
    return instant.astimezone(timezone.utc).isoformat(timespec="seconds")


def _destination(root, output):
    target = Path(output)
    if not target.is_absolute():
        target = root / target
    if target.is_symlink():
        raise PagesBuildError("The artifact destination cannot be a symbolic link")
    target = target.resolve()
    protected = [root, *(root / name for name in ("data", "scripts", "tests", "vendor", "bootstrap", ".github", ".updates", ".checks"))]
    if target in root.parents or any(target == path or path in target.parents for path in protected[1:]) or target == root:
        raise PagesBuildError("The artifact destination overlaps project sources")
    if target.exists():
        if not target.is_dir():
            raise PagesBuildError("The artifact destination is not a directory")
        if any(target.iterdir()):
            try:
                manifest = json.loads((target / "site-manifest.json").read_text(encoding="utf-8"))
            except (OSError, ValueError) as error:
                raise PagesBuildError("Refusing to replace a nonempty directory not created by build_pages.py") from error
            if manifest.get("buildTool") != BUILD_TOOL:
                raise PagesBuildError("Refusing to replace a directory not created by build_pages.py")
    return target


def validate_saved_snapshot(root=ROOT):
    root = Path(root).resolve()
    history = json.loads((root / "data/dashboard.json").read_text(encoding="utf-8"))
    cutoff = history.get("cutoff")
    if not isinstance(cutoff, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cutoff):
        raise PagesBuildError("Snapshot cutoff must have the form YYYY-MM-DD")
    try:
        date.fromisoformat(cutoff)
    except ValueError as error:
        raise PagesBuildError("Snapshot cutoff is not a real date") from error
    validate_snapshot(root, history, cutoff)
    return history


def _frame(digest, name, size):
    """Preserve the release hash format, including unambiguous length boundaries."""
    encoded = name.encode("utf-8")
    digest.update(len(encoded).to_bytes(8, "big"))
    digest.update(encoded)
    digest.update(size.to_bytes(8, "big"))


def _stage_assets(root, stage, assets, deferred, html, configuration):
    """Hash the exact bytes being staged, including each deferred script's SRI."""
    digest = hashlib.sha256()
    settings = json.dumps(configuration, sort_keys=True, separators=(",", ":"))
    for name, value in (("index.html", html), ("runtime-settings", settings)):
        payload = value.encode("utf-8")
        _frame(digest, name, len(payload))
        digest.update(payload)
    integrity = {}
    for name in assets:
        source, destination = root / name, stage / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        size = source.stat().st_size
        _frame(digest, name, size)
        checksum = hashlib.sha256() if name in deferred else None
        with source.open("rb") as reader, destination.open("wb") as writer:
            while chunk := reader.read(1024 * 1024):
                writer.write(chunk)
                digest.update(chunk)
                if checksum is not None:
                    checksum.update(chunk)
            if writer.tell() != size:
                raise PagesBuildError(f"Asset changed during build: {name}")
        shutil.copystat(source, destination)
        if checksum is not None:
            integrity[name] = "sha256-" + b64encode(checksum.digest()).decode("ascii")
    return digest.hexdigest(), integrity


def build_pages(root=ROOT, output="_site", repository=None, published_at=None):
    root = Path(root).resolve()
    target = _destination(root, output)
    repository = repository if repository is not None else os.environ.get("GITHUB_REPOSITORY")
    action_link = actions_url(repository)
    history = validate_saved_snapshot(root)
    html = (root / "index.html").read_text(encoding="utf-8")
    page = PageReferences(html)
    assets = _public_assets(root, page)
    deferred = {asset.relative for asset in page.assets if asset.deferred}
    html = _inject_configuration(html, page)
    catalog = (root / "data/catalog.json").read_bytes()
    configuration = {"mode": "static", "actionsUrl": action_link,
                     "dataUpdatedAt": history["fetchedAt"], "cutoff": history["cutoff"],
                     "refreshMode": (history.get("source") or {}).get("refresh", {}).get("mode", "full"),
                     "catalogVersion": hashlib.sha256(catalog).hexdigest(),
                     "catalogFetchedAt": json.loads(catalog)["fetchedAt"]}
    timestamp = _timestamp(published_at or datetime.now(timezone.utc).isoformat())
    target.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=f".{target.name}-build-", dir=target.parent))
    backup = None
    keep_backup = False
    try:
        version, integrity = _stage_assets(root, stage, assets, deferred, html, configuration)
        manifest = {**configuration, "version": version, "publishedAt": timestamp, "buildTool": BUILD_TOOL}
        html = _version_assets(html, version, integrity)
        (stage / "index.html").write_text(html, encoding="utf-8")
        (stage / "site-config.js").write_text("window.SAMURAI_SITE=" + json.dumps(manifest, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
        (stage / "site-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (stage / ".nojekyll").write_text("", encoding="utf-8")
        if target.exists():
            backup = Path(tempfile.mkdtemp(prefix=f".{target.name}-previous-", dir=target.parent))
            backup.rmdir()
            os.replace(target, backup)
        try:
            os.replace(stage, target)
        except OSError as error:
            if backup is not None:
                try:
                    os.replace(backup, target)
                except OSError:
                    keep_backup = True
                    raise PagesBuildError(f"Cannot restore the previous artifact; recovery copy retained at {backup}") from error
                backup = None
            raise
    finally:
        shutil.rmtree(stage, ignore_errors=True)
        if backup is not None and not keep_backup:
            shutil.rmtree(backup, ignore_errors=True)
    return {"output": str(target), "files": len(assets) + 4, **manifest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--validate-only", action="store_true", help="Check the complete saved snapshot without building an artifact")
    parser.add_argument("--output", default="_site", help="Artifact directory; relative to project root")
    parser.add_argument("--repository", help="GitHub OWNER/REPO, otherwise GITHUB_REPOSITORY")
    parser.add_argument("--published-at", help="Override UTC publication timestamp for reproducible checks")
    args = parser.parse_args()
    try:
        if args.validate_only:
            history = validate_saved_snapshot()
            result = {"status": "valid", "cutoff": history["cutoff"], "dataUpdatedAt": history["fetchedAt"]}
        else:
            result = build_pages(output=args.output, repository=args.repository, published_at=args.published_at)
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        parser.exit(1, f"Pages build failed: {error}\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

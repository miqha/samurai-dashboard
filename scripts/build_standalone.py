#!/usr/bin/env python3
"""Inline scripts, styles and saved text data into one shareable HTML file.

Training illustrations and audio retain their public source links and may need
an internet connection; the interface explains this before a training starts.
"""
from html import escape
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import re
from typing import NamedTuple
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SCRIPT_END = re.compile(r"</script", re.IGNORECASE)
EMPTY_SCRIPT_END = re.compile(r"\s*</script\s*>", re.IGNORECASE)


class Asset(NamedTuple):
    reference: str
    start: int
    end: int
    script: bool
    deferred: bool

    @property
    def relative(self):
        parsed = urlsplit(self.reference)
        decoded = unquote(parsed.path)
        path = PurePosixPath(decoded)
        if (parsed.scheme or parsed.netloc or parsed.query or parsed.fragment
                or not decoded or path.is_absolute() or ".." in path.parts
                or "\\" in decoded or "\x00" in decoded or re.match(r"^[A-Za-z]:", decoded)):
            raise ValueError(f"Unsupported public asset URL: {self.reference!r}")
        if path.suffix not in (".js", ".css"):
            raise ValueError(f"Unexpected public asset type: {self.reference!r}")
        return path.as_posix()

    def local_path(self, root):
        source = root / self.relative
        if source.is_symlink() or root not in source.resolve().parents:
            raise ValueError(f"Unsafe public asset: {self.reference!r}")
        if not source.is_file():
            raise FileNotFoundError(f"Missing public asset: {self.reference!r}")
        return source


class PageReferences(HTMLParser):
    """One source of truth for the portable file and GitHub Pages asset graph."""

    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.assets = []
        self.script_position = None
        self.line_offsets = [0, *(m.end() for m in re.finditer("\n", html))]
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attributes):
        if tag not in ("script", "link"):
            return
        attrs = dict(attributes)
        line, column = self.getpos()
        start = self.line_offsets[line - 1] + column
        deferred = False
        reference = None
        if tag == "script":
            if self.script_position is None:
                self.script_position = start
            reference = attrs.get("src")
            if not reference and attrs.get("type") == "application/json":
                reference = attrs.get("data-view-src")
                deferred = True
        elif "stylesheet" in attrs.get("rel", "").lower().split():
            reference = attrs.get("href")
        if reference:
            end = start + len(self.get_starttag_text())
            self.assets.append(Asset(reference, start, end, tag == "script", deferred))


def _inline_script(source, output):
    # After escaping complete matches, keep a possible unfinished closing tag
    # until the next block. This also handles a single very long line of JSON.
    tail = ""
    while block := source.read(256 * 1024):
        escaped = SCRIPT_END.sub(r"<\\/script", tail + block)
        split = escaped.rfind("<", 1 - len("</script"))
        if split < 0:
            output.write(escaped)
            tail = ""
        else:
            output.write(escaped[:split])
            tail = escaped[split:]
    output.write(tail)


def _write_page(root, html, assets, output):
    cursor = 0
    for asset in assets:
        output.write(html[cursor:asset.start])
        cursor = asset.end
        path = asset.local_path(root)
        if asset.script:
            closing = EMPTY_SCRIPT_END.match(html, cursor)
            if not closing:
                raise ValueError(f"Expected an empty script tag for {asset.reference}")
            cursor = closing.end()
            output.write("<script>\n")
            with path.open(encoding="utf-8") as source:
                _inline_script(source, output)
            output.write("\n</script>")
        else:
            output.write("<style>\n")
            output.write(path.read_text(encoding="utf-8"))
            output.write("\n</style>")
    body_end = html.rfind("</body>", cursor)
    if body_end < 0:
        raise ValueError("Missing closing body tag after assets")
    license_text = (root / "vendor/ECHARTS-LICENSE.txt").read_text(encoding="utf-8")
    output.write(html[cursor:body_end])
    output.write('<template id="third-party-license"><pre>' + escape(license_text) + '</pre></template>\n')
    output.write(html[body_end:])


def main(root=ROOT):
    root = Path(root).resolve()
    html = (root / "index.html").read_text(encoding="utf-8")
    assets = PageReferences(html).assets
    if any(asset.relative == "topic-tags-data.js" for asset in assets):
        from topic_snapshot import ensure_topics
        ensure_topics(root)
    if any(asset.relative == "protocols-data.js" for asset in assets):
        from protocol_snapshot import ensure_protocols
        ensure_protocols(root)
    output = root / "samurai-dashboard.html"
    temporary = output.with_suffix(".html.tmp")
    try:
        with temporary.open("w", encoding="utf-8") as stream:
            _write_page(root, html, assets, stream)
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Built {output.name}: {output.stat().st_size:,} bytes; scripts/styles/data inline")


if __name__ == "__main__":
    main()

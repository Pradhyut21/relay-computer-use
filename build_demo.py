"""Build a single-file Relay demo for browsers without a server."""
import argparse
from pathlib import Path
import re

PUBLIC = Path(__file__).resolve().parent / "public"


def build():
    html = (PUBLIC / "index.html").read_text(encoding="utf-8")
    css = (PUBLIC / "style.css").read_text(encoding="utf-8")
    sources = []
    for name in ("engine.mjs", "workspace.mjs", "app.mjs"):
        source = (PUBLIC / name).read_text(encoding="utf-8")
        source = re.sub(r"^import [^\n]+\n", "", source, flags=re.M)
        source = re.sub(r"^export ", "", source, flags=re.M)
        sources.append(source)
    script = "\n".join(sources).replace("fetch('/api/config')", "Promise.resolve({ json: () => ({ vision: false }) })")
    html = html.replace('<link rel="stylesheet" href="/style.css">', f"<style>\n{css}</style>")
    return html.replace('<script src="/app.mjs" type="module"></script>', f"<script type=\"module\">\n{script}</script>")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(build(), encoding="utf-8")

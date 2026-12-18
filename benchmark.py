"""Run Relay's controlled browser benchmark and write JSON results."""
import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=12, help="trials per case per mode")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--browser", help="path to a Chromium or Chrome executable")
    parser.add_argument("--out", type=Path, default=ROOT / "benchmark-results.json")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive")
    base = f"http://127.0.0.1:{args.port}"
    server = subprocess.Popen(
        [sys.executable, str(ROOT / "serve.py"), "--port", str(args.port)],
        stdout=subprocess.DEVNULL,
        env={key: val for key, val in os.environ.items() if key.upper() != "OPENAI_API_KEY"},
    )
    try:
        for _ in range(80):
            if server.poll() is not None:
                raise RuntimeError("The benchmark server exited before startup")
            try:
                with urlopen(f"{base}/api/config", timeout=0.2):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("The benchmark server did not start")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=args.browser)
            page = browser.new_page()
            page.goto(base)
            report = page.evaluate(
                "async runs => (await import('/benchmark.mjs')).benchmark(runs)", args.runs
            )
            report["chromium"] = browser.version
            browser.close()
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        for row in report["summary"]:
            print(json.dumps(row))
        if any(not row["passed"] for row in report["trials"]):
            raise SystemExit("At least one benchmark trial failed its expected behavior")
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    main()

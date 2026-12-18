"""Launch Relay on a loopback address."""
import argparse
import functools
import importlib.util
import json
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Timer

import vision

PUBLIC = Path(__file__).resolve().parent / "public"
STATIONS = {"lake", "ember", "iris", "solar"}
MAX_BODY = 1_000_000


class Handler(SimpleHTTPRequestHandler):
    def local_host(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def reply(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_HEAD(self):
        if not self.local_host():
            return self.reply(403, {"error": "Open Relay on 127.0.0.1"})
        super().do_HEAD()

    def do_GET(self):
        if not self.local_host():
            return self.reply(403, {"error": "Open Relay on 127.0.0.1"})
        if self.path == "/api/config":
            return self.reply(200, {"vision": bool(self.server.vision), "model": vision.MODEL})
        super().do_GET()

    def do_POST(self):
        if self.path != "/api/plan":
            return self.reply(404, {"error": "Route not found"})
        origin = f"http://127.0.0.1:{self.server.server_port}"
        if not self.local_host() or self.headers.get("Origin") != origin:
            return self.reply(403, {"error": "Only the local Relay page can request vision"})
        if not self.server.vision:
            return self.reply(503, {"error": "Set OPENAI_API_KEY and install httpx to enable vision"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                raise ValueError
            body = json.loads(self.rfile.read(length))
            image, target = body["image"], body["target"]
            if not isinstance(image, str) or not image.startswith("data:image/jpeg;base64,") or target not in STATIONS:
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "Invalid board image or station"})

        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        def send(event):
            self.wfile.write((json.dumps(event) + "\n").encode())
            self.wfile.flush()

        prompt = f"Locate the {target.title()} station in this 800 by 450 pixel dispatch board."
        try:
            for action in vision.locate(self.server.vision, image, prompt):
                send({"action": action})
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return
        except RuntimeError as error:
            try:
                send({"error": str(error)})
            except OSError:
                return
        except Exception:
            try:
                send({"error": "Vision connection failed or returned an invalid response"})
            except OSError:
                return

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return

    def log_message(self, fmt, *args):
        if self.server.verbose:
            super().log_message(fmt, *args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="open the demo in your browser")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    handler = functools.partial(Handler, directory=PUBLIC)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    server.verbose = args.verbose
    server.vision = vision.client() if vision.KEY and importlib.util.find_spec("httpx") else None
    address = f"http://127.0.0.1:{server.server_port}"
    print(f"Relay is running at {address}", flush=True)
    if args.open:
        Timer(0.3, webbrowser.open, args=(address,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if server.vision:
            server.vision.close()


if __name__ == "__main__":
    main()

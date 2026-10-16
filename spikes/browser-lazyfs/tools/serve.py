"""Static server for the browser-lazyfs spike.

Serves the page (--web), the test documents (--testdocs) and the built site
(--site: engine, index, TeX trees). It sends:
  - COOP/COEP, so the page is cross-origin isolated and Chromium allows
    performance.measureUserAgentSpecificMemory();
  - Cache-Control: no-store (unless --cache), so every worker starts cold;
  - no compression and no Range support, like a plain file server.

Every request is counted; GET /api/requests returns the counts (cross-check
for the worker's own XHR log) and ?reset=1 clears them. POST /api/results
saves a results JSON into --results; with --exit-after-results the server
then exits, which is how tools/run_browser.py knows a run finished.
"""

import argparse
import json
import os
import socket
import sys
import threading
import time
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

SITE_PREFIXES = ("busytex/", "index/", "bundles/", "texlive/")
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".json": "application/json",
    ".wasm": "application/wasm",
    ".css": "text/css",
    ".tex": "text/plain; charset=utf-8",
}


def make_handler(args, stats, done):
    class Handler(SimpleHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def setup(self):
            super().setup()
            # Headers and body go out as separate writes; with Nagle's algorithm
            # and delayed ACKs that stalls every keep-alive response by ~40 ms.
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

        def translate_path(self, path):
            relative_path = urlparse(path).path.lstrip("/")
            if relative_path.startswith(SITE_PREFIXES):
                root = args.site
            elif relative_path.startswith("testdocs/"):
                root, relative_path = args.testdocs, relative_path[len("testdocs/"):]
            else:
                root = args.web
            return os.path.join(root, *[part for part in relative_path.split("/") if part not in ("", ".", "..")])

        def end_headers(self):
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Cache-Control", "max-age=3600" if args.cache else "no-store")
            super().end_headers()

        def count(self):
            with stats["lock"]:
                stats["requests"][self.command] += 1

        def do_HEAD(self):
            self.count()
            super().do_HEAD()

        def do_GET(self):
            url = urlparse(self.path)
            if url.path == "/api/requests":
                with stats["lock"]:
                    body = json.dumps(dict(stats["requests"])).encode()
                    if "reset" in parse_qs(url.query):
                        stats["requests"].clear()
                return self.reply(200, body, "application/json")
            self.count()
            super().do_GET()

        def do_POST(self):
            if urlparse(self.path).path != "/api/results":
                return self.reply(404, b"not found", "text/plain")
            body = self.rfile.read(int(self.headers["Content-Length"]))
            results = json.loads(body)
            name = f"{time.strftime('%Y%m%d-%H%M%S')}-{results.get('meta', {}).get('browser', 'browser')}.json"
            output_path = Path(args.results) / name
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_text(json.dumps(results, indent=1))
            print(f"results saved to {output_path}", flush=True)
            self.reply(200, json.dumps({"saved": str(output_path)}).encode(), "application/json")
            if args.exit_after_results:
                done.set()

        def reply(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def guess_type(self, path):
            return next((t for ext, t in TYPES.items() if path.endswith(ext)), "application/octet-stream")

        def log_message(self, message_format, *message_args):
            if args.verbose:
                super().log_message(message_format, *message_args)

    return Handler


def main():
    here = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", required=True, help="output of `nix build .#site`")
    parser.add_argument("--web", default=str(here / "web"))
    parser.add_argument("--testdocs", default=str(here / "testdocs"))
    parser.add_argument("--results", default="results")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8040)
    parser.add_argument("--cache", action="store_true", help="allow HTTP caching")
    parser.add_argument("--exit-after-results", action="store_true")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    stats = {"lock": threading.Lock(), "requests": Counter()}
    done = threading.Event()
    server = ThreadingHTTPServer((args.host, args.port), make_handler(args, stats, done))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"serving on http://{args.host}:{server.server_port}/", flush=True)
    try:
        done.wait()
    except KeyboardInterrupt:
        pass
    server.shutdown()
    sys.exit(0)


if __name__ == "__main__":
    main()

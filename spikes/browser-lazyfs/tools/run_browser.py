"""Run the browser-lazyfs suite headlessly and save the results.

Starts tools/serve.py, opens the page in a headless browser with ?suite=1,
waits until the page POSTs its results, then prints a summary. Exits non-zero
if any check failed.

  python3 tools/run_browser.py --site $(nix build .#site --print-out-paths) [--configs all]
"""

import argparse
import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def browser_command(name, binary, url, profile):
    if name == "chromium":
        return [
            binary or shutil.which("chromium"),
            "--headless=new",
            f"--user-data-dir={profile}",
            "--no-first-run",
            "--no-default-browser-check",
            # Resolve measureUserAgentSpecificMemory() right away instead of at the next GC.
            "--enable-blink-features=ForceEagerMeasureMemory",
            url,
        ]
    if name == "firefox":
        return [binary or shutil.which("firefox"), "--headless", "--no-remote", "--profile", profile, url]
    raise SystemExit(f"unknown browser {name}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", required=True)
    parser.add_argument("--browser", default="chromium", choices=["chromium", "firefox"])
    parser.add_argument("--binary", help="browser executable (default: from PATH)")
    parser.add_argument("--configs", default="quick", choices=["quick", "all", "formats"])
    parser.add_argument("--memory", action="store_true")
    parser.add_argument("--cache", action="store_true", help="allow HTTP caching (default: every worker starts cold)")
    parser.add_argument("--results", default=str(HERE.parent / "results"))
    parser.add_argument("--timeout", type=int, default=1800)
    args = parser.parse_args()

    port = free_port()
    before = set(Path(args.results).glob("*.json")) if Path(args.results).exists() else set()
    server_cmd = [sys.executable, str(HERE / "serve.py"), "--site", args.site, "--port", str(port),
                  "--results", args.results, "--exit-after-results"]
    if args.cache:
        server_cmd.append("--cache")
    server = subprocess.Popen(server_cmd)
    time.sleep(0.5)

    query = f"suite=1&report=1&browser={args.browser}&configs={args.configs}"
    if args.memory:
        query += "&memory=1"
    if args.cache:
        query += "&cache=1"
    url = f"http://127.0.0.1:{port}/?{query}"
    with tempfile.TemporaryDirectory() as profile:
        browser = subprocess.Popen(browser_command(args.browser, args.binary, url, profile),
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            server.wait(timeout=args.timeout)
        except subprocess.TimeoutExpired:
            server.kill()
            raise SystemExit("timed out waiting for results")
        finally:
            browser.terminate()
            try:
                browser.wait(timeout=10)
            except subprocess.TimeoutExpired:
                browser.kill()

    new_result_files = sorted(set(Path(args.results).glob("*.json")) - before)
    if not new_result_files:
        raise SystemExit("no results file was written")
    results = json.loads(new_result_files[-1].read_text())
    print(f"\n{results['meta']['userAgent']}\nresults: {new_result_files[-1]}\n")
    for config_result in results["configs"]:
        registration, format_build = config_result["init"]["registration"], config_result["format"]
        print(f"{config_result['name']}: register {registration['files']} files {registration['ms']:.0f} ms; format {format_build['runMs']:.0f} ms, "
              f"{format_build['requests']['count']} req ({format_build['requests']['head']} HEAD), {format_build['requests']['bytes'] / 1024:.0f} KB")
        for document_name, document_result in config_result["docs"].items():
            cold_run, *warm_runs = document_result["runs"]
            print(f"  {document_name:14} cold {cold_run['runMs']:6.0f} ms {cold_run['requests']['count']:4} req {cold_run['requests']['bytes'] / 1024:6.0f} KB"
                  f" | warm {', '.join(f'{run['runMs']:.0f}' for run in warm_runs)} ms | reset {cold_run['resetMs']:.0f} ms"
                  f" | worker start -> PDF {document_result['coldToPdfMs']:.0f} ms")
    formats = results.get("formats")
    if formats:
        for format_name, build in formats["builds"].items():
            print(f"format {format_name:14} built in {build['runMs']:6.0f} ms, {build['requests']['count']:3} req, "
                  f"{build['fmtBytes'] / 1024:6.0f} KB ({(build['gzipBytes'] or 0) / 1024:5.0f} KB gzip)")
        for document_name, kinds in formats["documents"].items():
            for kind, kind_result in kinds.items():
                cold_run, *warm_runs = kind_result["runs"]
                own_build = kind_result["ownBuild"]
                own = f"own format {own_build['runMs']:5.0f} ms {own_build['fmtBytes'] / 1024:5.0f} KB | " if own_build else ""
                print(f"  {document_name:14} {kind:14} {own}cold {cold_run['runMs']:6.0f} ms {cold_run['requests']['count']:4} req "
                      f"{cold_run['requests']['bytes'] / 1024:6.0f} KB | warm {', '.join(f'{run['runMs']:.0f}' for run in warm_runs)} ms"
                      f" | empty job {kind_result['emptyJobMs']:.0f} ms")
    failed = [check for check in results["checks"] if not check["pass"]]
    print(f"\nchecks: {len(results['checks']) - len(failed)}/{len(results['checks'])} passed")
    for check in failed:
        print(f"  FAIL {check['config']}: {check['what']} {json.dumps(check.get('detail'))}")
    if results.get("error"):
        print("ERROR", results["error"])
    sys.exit(1 if failed or results.get("error") else 0)


if __name__ == "__main__":
    main()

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
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


class PssSampler(threading.Thread):
    """Sample the PSS of a process and all its descendants (Linux /proc).

    PSS (proportional set size) is the resident memory of a process, with
    each shared page divided between the processes that share it. The sum
    over a process tree therefore counts shared libraries one time.
    Each sample is [time_ms, total_kb, largest_process_kb].
    """

    def __init__(self, root_pid, interval=0.05):
        super().__init__(daemon=True)
        self.root_pid = root_pid
        self.interval = interval
        self.samples = []
        self.stopped = threading.Event()

    def descendants(self):
        children = {}
        for stat_file in Path("/proc").glob("[0-9]*/stat"):
            try:
                # The process name can hold spaces, so split after its closing ")".
                fields = stat_file.read_text().rsplit(")", 1)[1].split()
                children.setdefault(int(fields[1]), []).append(int(stat_file.parent.name))
            except (OSError, IndexError, ValueError):
                continue
        tree, pending = [], [self.root_pid]
        while pending:
            pid = pending.pop()
            tree.append(pid)
            pending.extend(children.get(pid, []))
        return tree

    @staticmethod
    def pss_kb(pid):
        try:
            for line in Path(f"/proc/{pid}/smaps_rollup").read_text().splitlines():
                if line.startswith("Pss:"):
                    return int(line.split()[1])
        except (OSError, ValueError):
            pass
        return 0

    def run(self):
        while not self.stopped.is_set():
            values = [self.pss_kb(pid) for pid in self.descendants()]
            self.samples.append([int(time.time() * 1000), sum(values), max(values, default=0)])
            self.stopped.wait(self.interval)


def pss_segments(samples, marks):
    """Peak PSS between each "start X" and "end X" mark of the page."""
    starts = {label[len("start "):]: t for t, label in marks if label.startswith("start ")}
    segments = {}
    for t, label in marks:
        if not label.startswith("end "):
            continue
        name = label[len("end "):]
        inside = [sample for sample in samples if starts.get(name, t) <= sample[0] <= t]
        if inside:
            segments[name] = {"peakTotalKB": max(sample[1] for sample in inside),
                              "peakProcessKB": max(sample[2] for sample in inside)}
    return segments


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
    parser.add_argument("--configs", default="quick", choices=["quick", "all", "formats", "hybrid", "reset", "scopes"])
    parser.add_argument("--memory", action="store_true")
    parser.add_argument("--cache", action="store_true", help="allow HTTP caching (default: every worker starts cold; always on for hybrid)")
    parser.add_argument("--pss", action="store_true", help="sample the browser's resident memory (PSS) every 50 ms")
    parser.add_argument("--results", default=str(HERE.parent / "results"))
    parser.add_argument("--testdocs", help="the test documents (default: the server's default, tex/testdocs)")
    parser.add_argument("--timeout", type=int, default=1800)
    args = parser.parse_args()
    # The hybrid suite measures HTTP-cached workers, and cache keys keep its cold workers cold.
    if args.configs == "hybrid":
        args.cache = True

    port = free_port()
    before = set(Path(args.results).glob("*.json")) if Path(args.results).exists() else set()
    server_cmd = [sys.executable, str(HERE / "serve.py"), "--site", args.site, "--port", str(port),
                  "--results", args.results, "--exit-after-results"]
    if args.cache:
        server_cmd.append("--cache")
    if args.testdocs:
        server_cmd += ["--testdocs", args.testdocs]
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
        sampler = PssSampler(browser.pid) if args.pss else None
        if sampler:
            sampler.start()
        try:
            server.wait(timeout=args.timeout)
        except subprocess.TimeoutExpired:
            server.kill()
            raise SystemExit("timed out waiting for results")
        finally:
            if sampler:
                sampler.stopped.set()
                sampler.join()
            browser.terminate()
            try:
                browser.wait(timeout=10)
            except subprocess.TimeoutExpired:
                browser.kill()

    new_result_files = sorted(set(Path(args.results).glob("*.json")) - before)
    if not new_result_files:
        raise SystemExit("no results file was written")
    results = json.loads(new_result_files[-1].read_text())
    if sampler:
        samples = sampler.samples
        results["pss"] = {
            "method": "sum of /proc/<pid>/smaps_rollup Pss over the browser process tree, every 50 ms",
            "peakTotalKB": max((sample[1] for sample in samples), default=0),
            "peakProcessKB": max((sample[2] for sample in samples), default=0),
            "segments": pss_segments(samples, results.get("marks", [])),
            "samples": samples[::4],  # every 200 ms is enough for a plot
        }
        new_result_files[-1].write_text(json.dumps(results, indent=1))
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
    hybrid = results.get("hybrid")
    if hybrid:
        for bundle_name, documents in hybrid["results"].items():
            for document_name, result in documents.items():
                cold, warm, cached = result["cold"], result["warm"], result["httpCached"]
                print(f"  {bundle_name:5} {document_name:14} bundle {cold['init']['bundleFetch']['bytes'] / 1024:7.0f} KB "
                      f"fetch {cold['init']['bundleFetch']['ms']:5.0f} ms preload {cold['init']['preload']['ms']:4.0f} ms | "
                      f"cold {cold['run']['runMs']:5.0f} ms {cold['run']['requests']['count']:3} lazy req "
                      f"{cold['run']['requests']['bytes'] / 1024:5.0f} KB | warm {', '.join(f'{run['runMs']:.0f}' for run in warm)} ms | "
                      f"to PDF cold {cold['toPdfMs']:5.0f} ms, HTTP-cached {cached['toPdfMs']:5.0f} ms")
    for scope, runs in (results.get("scopes") or {}).items():
        for run in runs:
            init = run["init"]
            chess = run["chess"]
            print(f"  {scope:15} index {init['indexBytes'] / 1024:6.0f} KB {init['indexMs']:5.0f} ms | register {init['registration']['files']:6} files "
                  f"{init['registration']['ms']:5.0f} ms | init {init['pageMs']:5.0f} ms | minimal cold {run['cold']['runMs']:5.0f} ms "
                  f"warm {run['warm']['runMs']:5.0f} ms | start -> PDF {run['toPdfMs']:5.0f} ms | chessboard "
                  + (f"{chess['runMs']:5.0f} ms {chess['requests']['count']} req" if chess["exitCode"] == 0 else "fails")
                  + (f" | dirs made {chess['materializedDirectories']}" if chess.get("materializedDirectories") is not None else ""))
    if results.get("pss"):
        pss = results["pss"]
        print(f"\nPSS peak: {pss['peakTotalKB'] / 1024:.0f} MB total, {pss['peakProcessKB'] / 1024:.0f} MB largest process")
        for segment, peaks in pss["segments"].items():
            print(f"  {segment:40} {peaks['peakTotalKB'] / 1024:6.0f} MB total {peaks['peakProcessKB'] / 1024:6.0f} MB process")
    failed = [check for check in results["checks"] if not check["pass"]]
    print(f"\nchecks: {len(results['checks']) - len(failed)}/{len(results['checks'])} passed")
    for check in failed:
        print(f"  FAIL {check['config']}: {check['what']} {json.dumps(check.get('detail'))}")
    if results.get("error"):
        print("ERROR", results["error"])
    sys.exit(1 if failed or results.get("error") else 0)


if __name__ == "__main__":
    main()

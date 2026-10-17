"""Pack the preloaded bundle from the trace of trace_bundle.cjs.

The bundle holds every package file that the traced runs read, plus
pdflatex.fmt. The run that builds pdflatex.fmt is not used: the bundle ships
that format, so the device never reads its inputs (mostly hyphenation
patterns). It holds no generated file (ls-R, texmf-var): those differ
between the scopes, and come with the index (tex/index). Writes into --out:

  bundle.bin    the files, one after another
  bundle.json   {"manifest": [[path, offset, size], ...]}
  stats.json    sizes, and what each traced run still loads lazily

  python3 make_bundle.py --site SITE --trace TRACE --out OUT
"""

import argparse
import gzip
import json
from pathlib import Path

# The engine reads formats from here (FORMAT_DIRECTORY in web/engine.js).
FORMAT_DIRECTORY = "/home/web_user/fmt"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", required=True, help="has index/ and texlive/texmf-dist")
    parser.add_argument("--trace", required=True, help="output of trace_bundle.cjs")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    site, trace, out = Path(args.site), Path(args.trace), Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    index = json.loads((site / "index" / "index.json").read_text())
    package_files = {entry[0]: entry for entry in index["files"]}
    generated_paths = {entry[0] for entries in index["generated"].values() for entry in entries}
    files_read = json.loads((trace / "files-read.json").read_text())

    read_paths = sorted({path for run, paths in files_read.items() if run != "format:pdflatex" for path in paths})
    unknown = [path for path in read_paths if path not in package_files and path not in generated_paths]
    if unknown:
        raise SystemExit(f"files read but not in the index: {unknown[:5]}")
    bundle_paths = [path for path in read_paths if path in package_files]

    entries = [(path, site / path.lstrip("/")) for path in bundle_paths]
    entries.append((f"{FORMAT_DIRECTORY}/pdflatex.fmt", trace / "fmt" / "pdflatex.fmt"))
    manifest = []
    offset = 0
    with open(out / "bundle.bin", "wb") as blob:
        for path, source in entries:
            data = source.read_bytes()
            blob.write(data)
            manifest.append([path, offset, len(data)])
            offset += len(data)
    (out / "bundle.json").write_text(json.dumps({"manifest": manifest}, separators=(",", ":")))

    packages = index["packages"]
    bundle_packages = sorted({packages[package_files[path][2]][0] for path in bundle_paths})
    stats = {
        "files": len(manifest),
        "bytes": offset,
        "gzipBytes": len(gzip.compress((out / "bundle.bin").read_bytes(), compresslevel=6)),
        "formatBytes": manifest[-1][2],
        "packages": bundle_packages,
        # What each traced run loads lazily with the bundle: generated files only.
        "lazyWithBundle": {
            run: {"files": len([path for path in paths if path not in package_files]),
                  "bytes": sum(entry[1] for entries in index["generated"].values() for entry in entries
                               if entry[0] in paths and entry[2].startswith("generated/medium/"))}
            for run, paths in files_read.items() if run != "format:pdflatex"
        },
    }
    (out / "stats.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()

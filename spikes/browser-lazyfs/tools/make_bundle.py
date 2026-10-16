"""Pack the preloaded standard bundles for the hybrid test.

Writes into --out, for each bundle:
  <name>.bin    the files, one after another
  <name>.json   {"manifest": [[fs_path, offset, size], ...]}
and stats.json with the size of each bundle, raw and gzipped.

Bundles:
  full  every index entry in the standard bundle (the agreed package set),
        plus the formats
  read  the standard-bundle files that the test documents read
        (files-read.json from tools/prepare_hybrid.cjs), plus the formats

  python3 make_bundle.py --site SITE_BASE --hybrid HYBRID_INPUTS --out OUT
"""

import argparse
import gzip
import json
from pathlib import Path

# The engine reads formats from here (FORMAT_DIRECTORY in web/engine.js).
FORMAT_DIRECTORY = "/home/web_user/fmt"
FORMATS = ["pdflatex", "tikz-package"]


def pack(name, entries, out):
    """entries: list of (fs_path, source_file). Writes the blob and manifest."""
    manifest = []
    offset = 0
    with open(out / f"{name}.bin", "wb") as blob:
        for fs_path, source in entries:
            data = Path(source).read_bytes()
            blob.write(data)
            manifest.append([fs_path, offset, len(data)])
            offset += len(data)
    (out / f"{name}.json").write_text(json.dumps({"manifest": manifest}, separators=(",", ":")))
    blob_bytes = (out / f"{name}.bin").read_bytes()
    return {"files": len(manifest), "bytes": offset, "gzipBytes": len(gzip.compress(blob_bytes, compresslevel=6))}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", required=True, help="site without bundles: busytex, index, texlive")
    parser.add_argument("--hybrid", required=True, help="output of tools/prepare_hybrid.cjs")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    site, hybrid, out = Path(args.site), Path(args.hybrid), Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    index = json.loads((site / "index" / "index.json").read_text())["files"]
    by_path = {entry[0]: entry for entry in index}

    def source_of(entry):
        """A file is served at its own path, or at its URL override (the generated ls-R)."""
        return site / (entry[3] if len(entry) > 3 else entry[0].lstrip("/"))

    format_entries = [(f"{FORMAT_DIRECTORY}/{name}.fmt", hybrid / "fmt" / f"{name}.fmt") for name in FORMATS]

    files_read = json.loads((hybrid / "files-read.json").read_text())
    read_paths = sorted({path for paths in files_read.values() for path in paths})
    unknown = [path for path in read_paths if path not in by_path]
    if unknown:
        raise SystemExit(f"files read but not in the index: {unknown[:5]}")

    bundles = {
        "full": [(entry[0], source_of(entry)) for entry in index if entry[2]] + format_entries,
        "read": [(path, source_of(by_path[path])) for path in read_paths if by_path[path][2]] + format_entries,
    }
    stats = {name: pack(name, entries, out) for name, entries in bundles.items()}
    # What each document still loads lazily with the read bundle: files outside the standard set.
    stats["lazyWithReadBundle"] = {
        document: {
            "files": sum(1 for path in paths if not by_path[path][2]),
            "bytes": sum(by_path[path][1] for path in paths if not by_path[path][2]),
        }
        for document, paths in files_read.items()
    }
    (out / "stats.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()

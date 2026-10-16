"""Write the lazy-file index for the browser-lazyfs spike.

Walks one or more TeX trees and writes, into --out:
  index.json   every file the engine may read: [fs_path, size, standard?, url?]
  ls-R/<root>  a kpathsea filename database per root, matching the index
  stats.json   counts and sizes, per root and top_directory-level directory

fs_path is the absolute path in the worker's filesystem; the server serves the
same file at the same path (without the leading slash) unless the entry has a
url, relative to the site root (used for the generated ls-R). Files under --standard
roots that also exist in the lazy tree are flagged as part of the standard
(preloaded) bundle.
"""

import argparse
import json
import os
from collections import defaultdict
from pathlib import Path

# Top-level directories pdfTeX/kpathsea can read from. Docs, sources, scripts
# and other engines' trees are left out.
INCLUDE_TOP = {"tex", "fonts", "web2c"}
# Generated caches for other engines.
EXCLUDE_TOP = {"luatex-cache", "luajittex-cache", "luametatex-cache"}
# Formats dumped by the native engines: the wasm engine can only load formats
# it dumped itself, so these must not be found.
EXCLUDE_SUFFIX = (".fmt", ".base", ".mem", ".log")


def walk(tree):
    """Yield (relative path, size) for every regular file under tree."""
    for top_directory in sorted(os.listdir(tree)):
        if top_directory not in INCLUDE_TOP or top_directory in EXCLUDE_TOP:
            continue
        for dirpath, dirnames, filenames in os.walk(os.path.join(tree, top_directory), followlinks=True):
            dirnames.sort()
            for name in sorted(filenames):
                full = os.path.join(dirpath, name)
                if os.path.isfile(full) and not name.endswith(EXCLUDE_SUFFIX):
                    yield os.path.relpath(full, tree), os.path.getsize(full)


def parse_roots(values):
    roots = []
    for value in values:
        mount, _, tree = value.partition("=")
        roots.append((mount.strip("/"), tree))
    return roots


def write_ls_r(path, rel_paths):
    """kpathsea ls-R: a listing of each directory, as `ls -R` prints it."""
    dirs = defaultdict(set)
    for relative_path in rel_paths:
        parts = relative_path.split("/")
        for i in range(len(parts)):
            dirs["/".join(parts[:i])].add(parts[i])
    with open(path, "w") as handle:
        handle.write("% ls-R -- filename database for kpathsea; do not change this line.\n")
        for directory in sorted(dirs):
            handle.write(f"./{directory}:\n" if directory else "./:\n")
            for entry in sorted(dirs[directory]):
                handle.write(entry + "\n")
            handle.write("\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", action="append", required=True, help="MOUNT=TREE, lazily served")
    parser.add_argument("--standard", action="append", default=[], help="MOUNT=TREE, the standard bundle")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    out = Path(args.out)
    (out / "ls-R").mkdir(parents=True, exist_ok=True)

    standard = set()
    for mount, tree in parse_roots(args.standard):
        standard.update(f"/{mount}/{relative_path}" for relative_path, _ in walk(tree))

    files = []
    stats = {"roots": {}}
    for mount, tree in parse_roots(args.root):
        relative_paths = []
        per_top_directory = defaultdict(lambda: {"files": 0, "bytes": 0})
        for relative_path, size in walk(tree):
            fs_path = f"/{mount}/{relative_path}"
            files.append([fs_path, size, fs_path in standard])
            relative_paths.append(relative_path)
            top_directory = relative_path.split("/")[0]
            per_top_directory[top_directory]["files"] += 1
            per_top_directory[top_directory]["bytes"] += size
        # Our own ls-R, so kpathsea's database matches exactly what is indexed.
        ls_r_name = mount.replace("/", "_")
        write_ls_r(out / "ls-R" / ls_r_name, relative_paths)
        ls_r_size = (out / "ls-R" / ls_r_name).stat().st_size
        files.append([f"/{mount}/ls-R", ls_r_size, True, f"index/ls-R/{ls_r_name}"])
        stats["roots"][mount] = {"tree": tree, "ls-R": f"ls-R/{ls_r_name}", "dirs": dict(per_top_directory)}

    lazy_paths = {entry[0] for entry in files}
    standard_files = [entry for entry in files if entry[2]]
    stats["total"] = {"files": len(files), "bytes": sum(entry[1] for entry in files)}
    stats["standard"] = {
        "files": len(standard_files),
        "bytes": sum(entry[1] for entry in standard_files),
        # Standard-tree files absent from the lazy tree (expected: none).
        "missing_from_lazy": sorted(standard - lazy_paths),
    }

    with open(out / "index.json", "w") as handle:
        json.dump({"version": 1, "files": files}, handle, separators=(",", ":"))
    with open(out / "stats.json", "w") as handle:
        json.dump(stats, handle, indent=2)


if __name__ == "__main__":
    main()

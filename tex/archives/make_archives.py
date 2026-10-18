"""Pack the TeX package archives that a release publishes.

  hosted/<package>.r<revision>.tar.xz
                one archive for each hosted package: the "hosted" list of
                package-sets.json with its dependencies, and every package
                that has a file in the bundle (on a miss, quartz downloads the
                whole package, so these are the likely ones)
  medium.tar.xz all files of the medium layer, in one archive, for offline use
  archives.json each archive with its SHA-512, size and file count. The
                release step (tex/release) copies these values into the index
                (releaseArchive) and into the release manifest. This file is
                not part of the release.

Each archive holds the package's files as the index lists them, at their
paths relative to texmf-dist (for example "tex/latex/pgfplots/..."), as in
TeX Live's own archives, so one unpack step serves both. The archives are
repacks of nixpkgs' unpacked packages, so they are not byte-identical to TeX
Live's archives. Their own SHA-512 values (in the index and the release
manifest) verify them. The output is reproducible: sorted entries, fixed time
stamps and owners, and xz with a fixed block size.

  python3 make_archives.py --index INDEX_DIR --tlpdb TLPDB --package-sets SETS \
      --bundle-stats BUNDLE_STATS --tree FULL_TREE --out OUT
"""

import argparse
import hashlib
import json
import subprocess
import sys
import tarfile
from collections import defaultdict
from pathlib import Path

# make_index.py reads texlive.tlpdb (PYTHONPATH in Nix builds).
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "index"))
from make_index import dependency_closure, read_tlpdb  # noqa: E402

XZ = ["xz", "--format=xz", "-9", "--threads=8", "--block-size=16MiB", "--check=crc64", "--stdout"]


def write_tar(relative_paths, tree, handle):
    """A tar of the files, in path order, with fixed metadata."""
    with tarfile.open(fileobj=handle, mode="w|", format=tarfile.PAX_FORMAT) as archive:
        for relative_path in sorted(relative_paths):
            source = tree / relative_path
            info = tarfile.TarInfo(relative_path)
            info.size = source.stat().st_size
            info.mtime = 0
            info.mode = 0o644
            with open(source, "rb") as data:
                archive.addfile(info, data)


def write_archive(path, relative_paths, tree):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as output:
        compressor = subprocess.Popen(XZ, stdin=subprocess.PIPE, stdout=output)
        write_tar(relative_paths, tree, compressor.stdin)
        compressor.stdin.close()
        if compressor.wait() != 0:
            raise SystemExit(f"xz failed for {path}")
    digest = hashlib.sha512()
    with open(path, "rb") as data:
        for chunk in iter(lambda: data.read(1 << 20), b""):
            digest.update(chunk)
    return {"sha512": digest.hexdigest(), "bytes": path.stat().st_size, "files": len(relative_paths),
            "fileBytes": sum((tree / relative_path).stat().st_size for relative_path in relative_paths)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", required=True, help="the output of tex/index (index-medium.json, index-full-extra.json)")
    parser.add_argument("--tlpdb", required=True, help="texlive.tlpdb.xz, for the dependencies")
    parser.add_argument("--package-sets", required=True)
    parser.add_argument("--bundle-stats", required=True, help="stats.json of tex/bundle")
    parser.add_argument("--tree", required=True, help="share/texmf of the full tree")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    tree, out = Path(args.tree), Path(args.out)
    scope_packages = {scope: json.loads((Path(args.index) / f"index-{scope}.json").read_text())["packages"]
                      for scope in ("medium", "full-extra")}

    packages, _ = read_tlpdb(args.tlpdb)
    listed = dependency_closure(json.loads(Path(args.package_sets).read_text())["hosted"], packages)
    bundle_packages = set(json.loads(Path(args.bundle_stats).read_text())["packages"])
    archives = {"hosted": {}, "medium": None}
    for scope, entries in scope_packages.items():
        for name, package in entries.items():
            if name in listed or name in bundle_packages:
                file_name = f"hosted/{name}.r{package['revision']}.tar.xz"
                archives["hosted"][name] = dict(write_archive(out / file_name, list(package["files"]), tree),
                                                file=file_name, scope=scope, listed=name in listed,
                                                inBundle=name in bundle_packages)

    medium_paths = [relative_path for package in scope_packages["medium"].values() for relative_path in package["files"]]
    archives["medium"] = dict(write_archive(out / "medium.tar.xz", medium_paths, tree),
                              file="medium.tar.xz", packages=len(scope_packages["medium"]))
    (out / "archives.json").write_text(json.dumps(archives, indent=2))


if __name__ == "__main__":
    main()

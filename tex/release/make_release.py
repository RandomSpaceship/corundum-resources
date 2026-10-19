"""Assemble the files of a release of the TeX resources, with their manifest.

Writes into --out (docs/index-format.md describes each file):

  manifest.json                 every other file with its size and SHA-512,
                                and the upstream versions (quartz-tex-release)
  busytex/busytex.js, busytex/busytex.wasm
                                the engine (tex/engine)
  bundle.tar                    the preloaded bundle (tex/bundle)
  index/index-medium.json, index/index-full-extra.json
                                the index (tex/index), with a releaseArchive
                                entry for each package that the release hosts
                                (its URL as a GitHub release asset),
                                and the measured loads records (tex/index,
                                measure_loads.cjs)
  index/generated/<scope>/<tree>/<path>
                                the generated files of each scope
  archives/hosted/<package>.r<revision>.tar.xz, archives/medium.tar.xz
                                the package archives (tex/archives)
  js/client.js, js/worker.js, js/types/*.d.ts
                                the wrapper library (js/)

  python3 make_release.py --engine ENGINE --bundle BUNDLE --index INDEX --loads LOADS \
      --archives ARCHIVES --js JS --release TAG --repository OWNER/REPO --out OUT

The release name is the git tag of the GitHub release. The URL of each
release archive is https://github.com/OWNER/REPO/releases/download/TAG/NAME,
where NAME is the archive's file name (GitHub release assets cannot be in
folders). The Nix build (`nix build .#tex-release`) uses the tag
"development", which is never published. The release workflow runs this
script with the real tag (`nix run .#tex-release-assemble`).
"""

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path


def sha512_of(path):
    digest = hashlib.sha512()
    with open(path, "rb") as data:
        for chunk in iter(lambda: data.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def copy(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", required=True)
    parser.add_argument("--bundle", required=True)
    parser.add_argument("--index", required=True)
    parser.add_argument("--loads", required=True, help="the output of measure_loads.cjs (loads.json)")
    parser.add_argument("--archives", required=True)
    parser.add_argument("--js", required=True, help="the output of nix build .#tex-js")
    parser.add_argument("--release", required=True, help="the release name: the git tag, for example tex-2025.1")
    parser.add_argument("--repository", required=True, help="the GitHub repository of the release, OWNER/REPO")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", args.release):
        raise SystemExit(f"not a safe tag for a URL: {args.release!r}")
    if not re.fullmatch(r"[A-Za-z0-9._-]+/[A-Za-z0-9._-]+", args.repository):
        raise SystemExit(f"not OWNER/REPO: {args.repository!r}")
    asset_base_url = f"https://github.com/{args.repository}/releases/download/{args.release}/"
    engine, bundle, index_dir, archives_dir, out = (Path(value) for value in
                                                    (args.engine, args.bundle, args.index, args.archives, args.out))

    for name in ("busytex.js", "busytex.wasm"):
        copy(engine / name, out / "busytex" / name)
    copy(bundle / "bundle.tar", out / "bundle.tar")
    shutil.copytree(index_dir / "generated", out / "index" / "generated")
    archives = json.loads((archives_dir / "archives.json").read_text())
    asset_names = [Path(archive["file"]).name for archive in archives["hosted"].values()] + ["medium.tar.xz"]
    if len(set(asset_names)) != len(asset_names):
        raise SystemExit("two release archives have the same file name, so they would have the same asset name")
    # GitHub changes other characters in asset names, and the URL would not match.
    unsafe = [name for name in asset_names if not re.fullmatch(r"[A-Za-z0-9._-]+", name)]
    if unsafe:
        raise SystemExit(f"archive file names that are not safe asset names: {unsafe}")
    shutil.copytree(archives_dir / "hosted", out / "archives" / "hosted")
    copy(archives_dir / "medium.tar.xz", out / "archives" / "medium.tar.xz")
    # The library for quartz. core.cjs is for Node tools only.
    js_dir = Path(args.js)
    for name in ("client.js", "worker.js"):
        copy(js_dir / name, out / "js" / name)
    for declaration in sorted((js_dir / "types").glob("*.d.ts")):
        copy(declaration, out / "js" / "types" / declaration.name)

    # The index files, with a releaseArchive entry for each hosted package, and
    # the loads records of each measured package (docs/index-format.md).
    loads = json.loads((Path(args.loads) / "loads.json").read_text())
    texlive = None
    for scope in ("medium", "full-extra"):
        index = json.loads((index_dir / f"index-{scope}.json").read_text())
        texlive = index["texlive"]
        for name, package in index["packages"].items():
            archive = archives["hosted"].get(name)
            record = loads.get(name)
            files = package.pop("files")
            if record:
                package["loads"] = record["loads"]
                for relative_path, file_loads in record["files"].items():
                    files[relative_path] = {"bytes": files[relative_path], "loads": file_loads}
            if archive:
                package["releaseArchive"] = {"url": asset_base_url + Path(archive["file"]).name,
                                             "bytes": archive["bytes"], "sha512": archive["sha512"]}
            package["files"] = files
        (out / "index" / f"index-{scope}.json").write_text(json.dumps(index, separators=(",", ":")))

    engine_info = json.loads((engine / "engine.json").read_text())
    manifest = {
        "format": "quartz-tex-release",
        "version": 1,
        "release": args.release,
        "upstream": {
            "busytex": engine_info["busytex"],
            "texliveSource": engine_info["texliveSource"],
            "emscripten": engine_info["emscripten"],
            "texliveData": texlive,
        },
        "files": {},
    }
    for path in sorted(item for item in out.rglob("*") if item.is_file()):
        relative_path = path.relative_to(out).as_posix()
        manifest["files"][relative_path] = {"bytes": path.stat().st_size, "sha512": sha512_of(path)}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()

"""Check a release of the TeX resources (tex/release): the formats and the
consistency of its files. A flake check (tex-release) runs it.

- index-medium.json and index-full-extra.json match docs/index.schema.json,
  and manifest.json matches docs/release-manifest.schema.json.
- No package is in both index files. Each depends and loads entry names a
  package of the same index file or of index-medium.json. Each loads set is
  in order and does not have its own package. A file has its own loads record
  only in a measured package, and only if the set differs from the package's.
- manifest.json lists every other file of the release, with the correct size
  and SHA-512.
- Each releaseArchive URL names this release's tag and an archive of this
  release by its file name, and agrees with the manifest. Each release archive
  holds exactly the indexed files of its package, at safe paths. No two
  archives have the same file name (their asset names).
- medium.tar.xz holds exactly the files of the medium packages.
- Each generated file is in the release, with the indexed size.
- bundle.tar is a plain ustar file, and holds only indexed files and
  pdflatex.fmt.
- The library (js/client.js, js/worker.js, js/types/client.d.ts) is in
  the release.

  python3 check_release.py --release RELEASE --schemas DOCS
"""

import argparse
import hashlib
import json
import re
import sys
import tarfile
from pathlib import Path

import jsonschema

FORMAT_PATH = "home/web_user/fmt/pdflatex.fmt"
ASSET_URL = re.compile(r"https://github\.com/[^/]+/[^/]+/releases/download/(?P<tag>[^/]+)/(?P<asset>[^/]+)")
problems = []


def problem(text):
    problems.append(text)


def sha512_of(path):
    digest = hashlib.sha512()
    with open(path, "rb") as data:
        for chunk in iter(lambda: data.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_sizes(package):
    """{path: size} of a package. A file entry is a size, or {bytes, loads}."""
    return {path: entry if isinstance(entry, int) else entry["bytes"] for path, entry in package["files"].items()}


def safe_member(member):
    name = member.name
    return member.isfile() and not name.startswith("/") and ".." not in name.split("/")


def archive_listing(path):
    """{path: size} of the regular files of an archive; unsafe entries are problems."""
    listing = {}
    try:
        with tarfile.open(path) as archive:
            for member in archive.getmembers():
                if not safe_member(member):
                    problem(f"{path.name}: unsafe or non-file entry {member.name!r}")
                    continue
                listing[member.name] = member.size
    except (tarfile.TarError, EOFError, OSError) as error:
        problem(f"{path.name}: cannot read the archive ({error.__class__.__name__})")
        return None
    return listing


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", required=True)
    parser.add_argument("--schemas", required=True, help="the docs directory with the JSON Schemas")
    args = parser.parse_args()
    release, schemas = Path(args.release), Path(args.schemas)

    index_schema = json.loads((schemas / "index.schema.json").read_text())
    manifest_schema = json.loads((schemas / "release-manifest.schema.json").read_text())
    indexes = {scope: json.loads((release / "index" / f"index-{scope}.json").read_text()) for scope in ("medium", "full-extra")}
    manifest = json.loads((release / "manifest.json").read_text())
    for scope, index in indexes.items():
        for error in jsonschema.Draft202012Validator(index_schema).iter_errors(index):
            problem(f"index-{scope}.json: {error.json_path}: {error.message}")
    for error in jsonschema.Draft202012Validator(manifest_schema).iter_errors(manifest):
        problem(f"manifest.json: {error.json_path}: {error.message}")
    if problems:
        return

    both = set(indexes["medium"]["packages"]) & set(indexes["full-extra"]["packages"])
    if both:
        problem(f"packages in both index files: {sorted(both)[:5]}")
    for scope, index in indexes.items():
        known = set(index["packages"]) | set(indexes["medium"]["packages"])
        for name, package in index["packages"].items():
            unknown = [dependency for dependency in package.get("depends", []) if dependency not in known]
            if unknown:
                problem(f"index-{scope}.json: {name} depends on packages that are not in the index: {unknown}")
            file_sets = {relative_path: entry["loads"] for relative_path, entry in package["files"].items() if isinstance(entry, dict)}
            if file_sets and "loads" not in package:
                problem(f"index-{scope}.json: {name} has loads records for files but not for the package")
            for where, loads in ([("package", package["loads"])] if "loads" in package else []) + list(file_sets.items()):
                if loads != sorted(loads) or name in loads or any(other not in known for other in loads):
                    problem(f"index-{scope}.json: {name}: the loads of {where} are not in order, have the package itself, "
                            f"or name packages that are not in the index")
                if where != "package" and loads == package.get("loads"):
                    problem(f"index-{scope}.json: {name}: {where} has the same loads as its package")
    if indexes["medium"]["texlive"] != indexes["full-extra"]["texlive"] or indexes["medium"]["texlive"] != manifest["upstream"]["texliveData"]:
        problem("the index files and the manifest disagree on the TeX Live release")

    # The manifest lists every other file, with the correct size and SHA-512.
    on_disk = {path.relative_to(release).as_posix() for path in release.rglob("*") if path.is_file()} - {"manifest.json"}
    if on_disk != set(manifest["files"]):
        problem(f"manifest and files differ: not listed {sorted(on_disk - set(manifest['files']))[:5]}, "
                f"missing {sorted(set(manifest['files']) - on_disk)[:5]}")
    for relative_path, entry in manifest["files"].items():
        path = release / relative_path
        if path.is_file() and (path.stat().st_size != entry["bytes"] or sha512_of(path) != entry["sha512"]):
            problem(f"{relative_path}: size or SHA-512 differs from the manifest")

    # Release archives: each URL names this release and one of its archives by
    # its file name (the asset name), agrees with the manifest, and the archive
    # holds the package's files.
    archive_paths = {}
    for relative_path in manifest["files"]:
        if relative_path.startswith("archives/"):
            asset_name = relative_path.rsplit("/", 1)[-1]
            if asset_name in archive_paths:
                problem(f"two archives have the asset name {asset_name}")
            archive_paths[asset_name] = relative_path
    for scope, index in indexes.items():
        for name, package in index["packages"].items():
            archive = package.get("releaseArchive")
            if not archive:
                continue
            match = ASSET_URL.fullmatch(archive["url"])
            relative_path = match and archive_paths.get(match["asset"])
            if not match or match["tag"] != manifest["release"] or not relative_path:
                problem(f"{name}: releaseArchive URL {archive['url']} does not name an archive of release {manifest['release']}")
                continue
            listed = manifest["files"][relative_path]
            if listed != {"bytes": archive["bytes"], "sha512": archive["sha512"]}:
                problem(f"{name}: releaseArchive differs from the manifest")
                continue
            if archive_listing(release / relative_path) != file_sizes(package):
                problem(f"{name}: the release archive does not hold exactly the indexed files")
    medium_files = {path: size for package in indexes["medium"]["packages"].values() for path, size in file_sizes(package).items()}
    if archive_listing(release / "archives" / "medium.tar.xz") != medium_files:
        problem("medium.tar.xz does not hold exactly the files of the medium packages")

    # Generated files.
    for scope, index in indexes.items():
        for tree, entries in index["generated"].items():
            for relative_path, size in entries.items():
                path = release / "index" / "generated" / scope / tree / relative_path
                if not path.is_file() or path.stat().st_size != size:
                    problem(f"generated/{scope}/{tree}/{relative_path}: missing or wrong size")

    # The library.
    for relative_path in ("js/client.js", "js/worker.js", "js/types/client.d.ts"):
        if relative_path not in manifest["files"]:
            problem(f"{relative_path} is not in the release")

    # The bundle.
    dist = indexes["medium"]["trees"]["texmf-dist"].lstrip("/")
    with tarfile.open(release / "bundle.tar", format=tarfile.USTAR_FORMAT) as bundle:
        for member in bundle.getmembers():
            if not member.isfile():
                problem(f"bundle.tar: entry {member.name!r} is not a regular file")
            elif member.name != FORMAT_PATH:
                relative_path = member.name.removeprefix(dist + "/")
                if medium_files.get(relative_path) != member.size:
                    problem(f"bundle.tar: {member.name} is not an indexed medium file of that size")
        if FORMAT_PATH not in bundle.getnames():
            problem("bundle.tar: no pdflatex.fmt")
    if (release / "bundle.tar").read_bytes()[257:262] != b"ustar":
        problem("bundle.tar: not in ustar format")


if __name__ == "__main__":
    main()
    for text in problems[:30]:
        print(text)
    print(f"{len(problems)} problems" if problems else "release OK")
    sys.exit(1 if problems else 0)

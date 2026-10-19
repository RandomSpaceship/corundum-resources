"""Write the file index of the TeX resources (lazytex-index, version 1).

Reads the TeX Live package database (texlive.tlpdb.xz) and one TeX tree for
each scope ("medium" and "full"), and writes into --out:

  index-medium.json      the packages of the medium scope (the default)
  index-full-extra.json  the other packages: with index-medium.json, the full
                         scope
                Each package has its revision, archive size and SHA-512 (from
                texlive.tlpdb), and its files with their sizes. Format:
                docs/index-format.md, schema: docs/index.schema.json. The
                release step (tex/release) adds the releaseArchive entries.
  generated/<scope>/<tree>/<path>
                files that are in no TeX Live package and differ between the
                scopes: kpathsea's file lists (ls-R), and the texmf-var files
                that pdfTeX reads (pdftex.map, language.dat). The list is
                "generatedFiles" in package-sets.json.
  stats.json    counts and sizes, for docs/findings/phase-3-tex-resources.md.

  python3 make_index.py --tlpdb texlive.tlpdb.xz --package-sets package-sets.json \
      --scope medium=TREE --scope full=TREE --out OUT
"""

import argparse
import gzip
import json
import lzma
import os
import re
from collections import defaultdict
from pathlib import Path

# Mount points in the engine's file system.
DIST_MOUNT = "/texlive/texmf-dist"
VAR_MOUNT = "/texlive/texmf-var"
# Top-level directories that pdfTeX and kpathsea read. Docs, sources and
# scripts are not included.
INCLUDE_TOP = {"tex", "fonts", "web2c"}
# Formats made by the native engines: the wasm engine can only load formats
# that it made itself, so kpathsea must not find these.
EXCLUDE_SUFFIX = (".fmt", ".base", ".mem", ".log")
# updmap writes the paths of its inputs into comments of pdftex.map. In a Nix
# build these are store paths: they would make the release depend on the
# whole TeX tree, and they mean nothing on a device.
STORE_PATH = re.compile(rb"/nix/store/[0-9a-z]{32}-[^/\s]*")


def read_tlpdb(path):
    """Return {name: package} from texlive.tlpdb.xz, and the values of the
    00texlive.config entry ("release", "frozen", "revision", ...)."""
    packages = {}
    current = None
    section = None
    with lzma.open(path, "rt", encoding="utf-8", errors="replace") as handle:
        for line in handle:
            line = line.rstrip("\n")
            if not line:
                current = None
                section = None
                continue
            if line.startswith("name "):
                current = {"name": line[5:], "revision": 0, "category": "", "containerBytes": 0,
                           "sha512": "", "depends": [], "runfiles": []}
                packages[current["name"]] = current
                section = None
            elif current is None:
                continue
            elif line.startswith(" "):
                if section == "run":
                    # Paths are "RELOC/..." for files under texmf-dist.
                    current["runfiles"].append(line.strip().split(" ")[0].replace("RELOC/", "texmf-dist/", 1))
            else:
                key, _, value = line.partition(" ")
                section = "run" if key == "runfiles" else None
                if key == "revision":
                    current["revision"] = int(value)
                elif key == "category":
                    current["category"] = value
                elif key == "containersize":
                    current["containerBytes"] = int(value)
                elif key == "containerchecksum":
                    current["sha512"] = value
                elif key == "depend":
                    current["depends"].append(value)
    config_entry = packages.pop("00texlive.config")
    config = dict(value.split("/", 1) for value in config_entry["depends"] if "/" in value)
    config.setdefault("revision", str(config_entry["revision"]))
    return packages, config


def walk(tree, exclude_paths):
    """Yield (relative path, size) for every regular file under tree."""
    for top_directory in sorted(os.listdir(tree)):
        if top_directory not in INCLUDE_TOP:
            continue
        for directory, directory_names, file_names in os.walk(os.path.join(tree, top_directory), followlinks=True):
            relative_directory = os.path.relpath(directory, tree)
            directory_names[:] = sorted(
                name for name in directory_names
                if not any(f"{relative_directory}/{name}" == excluded or f"{relative_directory}/{name}".startswith(excluded + "/")
                           for excluded in exclude_paths))
            for name in sorted(file_names):
                full_path = os.path.join(directory, name)
                if os.path.isfile(full_path) and not name.endswith(EXCLUDE_SUFFIX):
                    yield os.path.relpath(full_path, tree), os.path.getsize(full_path)


def write_ls_r(path, relative_paths):
    """kpathsea's ls-R: a listing of each directory, as `ls -R` prints it."""
    directories = defaultdict(set)
    for relative_path in relative_paths:
        parts = relative_path.split("/")
        for i in range(len(parts)):
            directories["/".join(parts[:i])].add(parts[i])
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as handle:
        handle.write("% ls-R -- filename database for kpathsea; do not change this line.\n")
        for directory in sorted(directories):
            handle.write(f"./{directory}:\n" if directory else "./:\n")
            for entry in sorted(directories[directory]):
                handle.write(entry + "\n")
            handle.write("\n")
    return path.stat().st_size, len(directories)


def dependency_closure(names, packages):
    """The packages in names and everything they depend on (not collections)."""
    result = set()
    pending = list(names)
    while pending:
        name = pending.pop()
        if name in result or name not in packages:
            continue
        result.add(name)
        pending.extend(dependency for dependency in packages[name]["depends"] if not dependency.startswith("collection-"))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tlpdb", required=True)
    parser.add_argument("--package-sets", required=True)
    parser.add_argument("--scope", action="append", required=True, help="NAME=TREE (TREE has share/texmf and share/texmf-var)")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    package_sets = json.loads(Path(args.package_sets).read_text())
    exclude_paths = package_sets["excludePaths"]
    scopes = dict(value.split("=", 1) for value in args.scope)
    if list(scopes) != ["medium", "full"]:
        raise SystemExit("give --scope medium=... then --scope full=...")

    packages, config = read_tlpdb(args.tlpdb)
    file_to_package = {}
    for package in packages.values():
        for runfile in package["runfiles"]:
            file_to_package[runfile] = package["name"]

    # The files of each scope's tree, under texmf-dist.
    scope_files = {}
    for scope, tree in scopes.items():
        scope_files[scope] = dict(walk(os.path.join(tree, "share", "texmf"), exclude_paths))
    full_files = scope_files["full"]
    medium_files = scope_files["medium"]
    problems = []
    for relative_path, size in medium_files.items():
        if relative_path not in full_files:
            problems.append(f"in medium but not in full: {relative_path}")
        elif full_files[relative_path] != size:
            problems.append(f"different size in medium and full: {relative_path}")
    if problems:
        raise SystemExit("\n".join(problems[:20]))

    # The packages of each scope file: medium packages go into
    # index-medium.json, all others into index-full-extra.json.
    unmapped = []
    files_of_package = defaultdict(dict)
    for relative_path, size in full_files.items():
        package_name = file_to_package.get("texmf-dist/" + relative_path)
        if package_name is None:
            unmapped.append(relative_path)
        else:
            files_of_package[package_name][relative_path] = size
    if unmapped:
        # Files that are in the tree but in no TeX Live package. The index
        # cannot say where to download them from.
        problems.append(f"{len(unmapped)} files are in no TeX Live package, for example {unmapped[:5]}")
    scope_packages = {"medium": {}, "full-extra": {}}
    for name in sorted(files_of_package):
        in_medium = [relative_path in medium_files for relative_path in files_of_package[name]]
        if any(in_medium) and not all(in_medium):
            problems.append(f"package {name} is only partly in the medium tree")
        package = packages[name]
        entry = {
            "revision": package["revision"],
            "archiveBytes": package["containerBytes"],
            "sha512": package["sha512"],
            "files": dict(sorted(files_of_package[name].items())),
        }
        # Direct dependencies that the index has. Collections and packages
        # without engine files (for example binaries) are left out.
        depends = sorted({dependency for dependency in package["depends"] if dependency in files_of_package and dependency != name})
        if depends:
            entry["depends"] = depends
        scope_packages["medium" if all(in_medium) else "full-extra"][name] = entry
    for name, entry in scope_packages["medium"].items():
        for dependency in entry.get("depends", []):
            if dependency not in scope_packages["medium"]:
                problems.append(f"medium package {name} depends on {dependency}, which is not in the medium scope")
    if problems:
        raise SystemExit("\n".join(problems[:20]))

    texlive = {"year": int(config["release"]), "revision": int(config["revision"]), "frozen": config.get("frozen") == "1"}
    keep_generated = set(package_sets["generatedFiles"])
    stats = {"texlive": config, "scopes": {}}
    for scope_file, tree_scope in (("medium", "medium"), ("full-extra", "full")):
        tree = scopes[tree_scope]
        # Generated files: the texmf-var files that pdfTeX reads, and an ls-R
        # for each tree. The release has them at generated/<scope>/<tree>/<path>.
        generated_root = out / "generated" / scope_file
        var_tree = os.path.join(tree, "share", "texmf-var")
        var_files = {}
        for relative_path in sorted(keep_generated):
            source = os.path.join(var_tree, relative_path)
            target = generated_root / "texmf-var" / relative_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(STORE_PATH.sub(b"<tree>", Path(source).read_bytes()))
            var_files[relative_path] = target.stat().st_size
        dist_paths = sorted(scope_files[tree_scope])
        dist_ls_r_bytes, dist_directories = write_ls_r(generated_root / "texmf-dist" / "ls-R", dist_paths)
        var_ls_r_bytes, _ = write_ls_r(generated_root / "texmf-var" / "ls-R", list(var_files))
        var_files["ls-R"] = var_ls_r_bytes
        index = {
            "format": "lazytex-index",
            "version": 1,
            "scope": scope_file,
            **({"extends": "medium"} if scope_file == "full-extra" else {}),
            "texlive": texlive,
            **({"trees": {"texmf-dist": DIST_MOUNT, "texmf-var": VAR_MOUNT}} if scope_file == "medium" else {}),
            "packages": scope_packages[scope_file],
            "generated": {"texmf-dist": {"ls-R": dist_ls_r_bytes}, "texmf-var": dict(sorted(var_files.items()))},
        }
        index_text = json.dumps(index, separators=(",", ":")).encode()
        (out / f"index-{scope_file}.json").write_bytes(index_text)
        packages_in_scope = [package for scope_name in (["medium"] if scope_file == "medium" else ["medium", "full-extra"])
                             for package in scope_packages[scope_name].values()]
        stats["scopes"][tree_scope] = {
            "files": len(dist_paths),
            "bytes": sum(scope_files[tree_scope].values()),
            "directories": dist_directories,
            "packages": len(packages_in_scope),
            "archiveBytes": sum(package["archiveBytes"] for package in packages_in_scope),
            "lsRBytes": dist_ls_r_bytes,
            "lsRGzipBytes": len(gzip.compress((generated_root / "texmf-dist" / "ls-R").read_bytes(), compresslevel=9)),
            "generated": dict(var_files, **{"texmf-dist/ls-R": dist_ls_r_bytes}),
            "indexFile": f"index-{scope_file}.json",
            "indexBytes": len(index_text),
            "indexGzipBytes": len(gzip.compress(index_text, compresslevel=9)),
        }
    largest = sorted(((name, package["archiveBytes"], scope_file) for scope_file, entries in scope_packages.items()
                      for name, package in entries.items()), key=lambda row: -row[1])
    stats["largestArchives"] = {scope_file: [[name, size] for name, size, owner in largest if owner == scope_file][:15]
                                for scope_file in scope_packages}
    (out / "stats.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()

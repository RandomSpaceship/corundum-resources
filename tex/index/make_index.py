"""Write the file index of the TeX resources (index version 2).

Reads the TeX Live package database (texlive.tlpdb.xz) and one TeX tree for
each scope ("medium" and "full"), and writes into --out:

  index.json    every file the engine can read, with its size and its TeX Live
                package, and every package with its archive size, SHA-512 and
                layer. docs/index-format.md describes the format.
  index-medium.json
                the same, with only the files and generated files of the
                medium scope: the engine loads this one by default
  generated/<scope>/
                files that are not in a TeX Live package and differ between
                the scopes: the kpathsea file lists (ls-R) and the files that
                TeX Live generates for the tree (texmf-var: pdftex.map,
                language.dat, ...).
  stats.json    counts and sizes, for docs/findings.md.

  python3 make_index.py --tlpdb texlive.tlpdb.xz --package-sets package-sets.json \
      --scope medium=TREE --scope full=TREE --out OUT
"""

import argparse
import gzip
import json
import lzma
import os
import shutil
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


def json_bytes(value):
    text = json.dumps(value, separators=(",", ":")).encode()
    return {"bytes": len(text), "gzipBytes": len(gzip.compress(text, compresslevel=9))}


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

    # Packages, in name order. Each package that has a file in the index gets a
    # row; its layer is "medium" when its files are in the medium tree.
    unmapped = []
    files_of_package = defaultdict(list)
    for relative_path in full_files:
        package_name = file_to_package.get("texmf-dist/" + relative_path)
        if package_name is None:
            unmapped.append(relative_path)
        else:
            files_of_package[package_name].append(relative_path)
    package_rows = []
    package_number = {}
    for name in sorted(files_of_package):
        in_medium = [relative_path in medium_files for relative_path in files_of_package[name]]
        if any(in_medium) and not all(in_medium):
            problems.append(f"package {name} is only partly in the medium tree")
        package = packages[name]
        package_number[name] = len(package_rows)
        package_rows.append([name, package["revision"], package["containerBytes"], package["sha512"],
                             "medium" if all(in_medium) else "full"])
    if unmapped:
        # Files that are in the tree but in no TeX Live package. The index
        # cannot say where to download them from.
        problems.append(f"{len(unmapped)} files are in no TeX Live package, for example {unmapped[:5]}")
    if problems:
        raise SystemExit("\n".join(problems[:20]))

    files = [[f"{DIST_MOUNT}/{relative_path}", size, package_number[file_to_package["texmf-dist/" + relative_path]]]
             for relative_path, size in sorted(full_files.items())]

    # Generated files of each scope: texmf-var, and the two ls-R files.
    generated = {}
    stats = {"texlive": config, "scopes": {}}
    for scope, tree in scopes.items():
        entries = []
        var_tree = os.path.join(tree, "share", "texmf-var")
        var_paths = []
        for relative_path, size in walk(var_tree, exclude_paths):
            target = out / "generated" / scope / "texmf-var" / relative_path
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(os.path.join(var_tree, relative_path), target)
            entries.append([f"{VAR_MOUNT}/{relative_path}", size, f"generated/{scope}/texmf-var/{relative_path}"])
            var_paths.append(relative_path)
        dist_paths = sorted(scope_files[scope])
        dist_ls_r_bytes, dist_directories = write_ls_r(out / "generated" / scope / "ls-R" / "texmf-dist", dist_paths)
        var_ls_r_bytes, _ = write_ls_r(out / "generated" / scope / "ls-R" / "texmf-var", var_paths)
        entries.append([f"{DIST_MOUNT}/ls-R", dist_ls_r_bytes, f"generated/{scope}/ls-R/texmf-dist"])
        entries.append([f"{VAR_MOUNT}/ls-R", var_ls_r_bytes, f"generated/{scope}/ls-R/texmf-var"])
        generated[scope] = sorted(entries)
        stats["scopes"][scope] = {
            "files": len(dist_paths),
            "bytes": sum(scope_files[scope].values()),
            "directories": dist_directories,
            "packages": sum(1 for row in package_rows if scope == "full" or row[4] == "medium"),
            "archiveBytes": sum(row[2] for row in package_rows if scope == "full" or row[4] == "medium"),
            "lsRBytes": dist_ls_r_bytes,
            "lsRGzipBytes": len(gzip.compress((out / "generated" / scope / "ls-R" / "texmf-dist").read_bytes(), compresslevel=9)),
            "generated": {entry[0]: entry[1] for entry in entries},
        }

    index = {
        "version": 2,
        "texlive": {"year": int(config.get("release", 0)) or None, "revision": int(config["revision"]),
                    "frozen": config.get("frozen") == "1"},
        "packages": package_rows,
        "files": files,
        "generated": generated,
    }
    (out / "index.json").write_text(json.dumps(index, separators=(",", ":")))

    # Index sizes: the whole index, and an index that holds only the medium scope.
    medium_numbers = {number for number, row in enumerate(package_rows) if row[4] == "medium"}
    medium_index = dict(index, files=[entry for entry in files if entry[2] in medium_numbers],
                        generated={"medium": generated["medium"]})
    (out / "index-medium.json").write_text(json.dumps(medium_index, separators=(",", ":")))
    stats["indexSize"] = {"full": json_bytes(index), "medium": json_bytes(medium_index)}
    largest = sorted(package_rows, key=lambda row: -row[2])
    stats["largestArchives"] = {layer: [[row[0], row[2]] for row in largest if row[4] == layer][:15] for layer in ("medium", "full")}
    (out / "stats.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()

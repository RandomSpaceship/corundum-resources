"""Find TikZ libraries and packages that change documents that do not load them.

A shared format preloads its libraries and packages for every document. If a
preloaded library changes the output of a document that does not ask for it
(for example arrows.meta changes the default arrow tips), the format changes
that document. This tool compiles probe pages with native pdfLaTeX, once as
they are and once with each candidate added after \\usepackage{tikz}, and
compares the rendered pages (pdftoppm, 200 dpi).

  screen_libraries.py --docs testdocs                  all candidates below
  screen_libraries.py --docs testdocs --format-contents
      only the contents of testdocs/format-contents.json; exits 1 if one of
      them changes a probe page (the flake check tex-format-contents)

Needs pdflatex and pdftoppm on PATH (`nix run .#tex-screen-libraries` or
`nix develop`). The probe pages only cover ordinary TikZ and math, so a
"same" result is evidence, not proof.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

PROBE_PAGES = ["probe-tikz", "probe-math", "minimal"]

CANDIDATE_LIBRARIES = [
    "arrows.meta", "arrows", "bending", "positioning", "calc", "fit", "backgrounds", "matrix", "chains",
    "intersections", "through", "angles", "quotes", "babel",
    "shapes", "shapes.geometric", "shapes.misc", "shapes.symbols", "shapes.arrows", "shapes.multipart", "shapes.callouts",
    "patterns", "patterns.meta",
    "decorations", "decorations.markings", "decorations.pathmorphing", "decorations.pathreplacing",
    "decorations.shapes", "decorations.text",
    "shadows", "fadings", "plotmarks", "trees", "mindmap", "automata", "petri", "graphs",
    "3d", "perspective", "math", "spy", "svg.path", "topaths", "calligraphy",
]
CANDIDATE_PACKAGES = ["amsmath", "amssymb", "amsfonts", "mathtools", "xcolor", "siunitx"]

ENVIRONMENT = {**os.environ, "SOURCE_DATE_EPOCH": "1700000000", "FORCE_SOURCE_DATE": "1"}


def render(tex_source, work, name):
    """Compile tex_source and return the rendered first page, or None if it fails."""
    (work / f"{name}.tex").write_text(tex_source)
    compiled = subprocess.run(["pdflatex", "-interaction=batchmode", "-halt-on-error", f"{name}.tex"],
                              cwd=work, env=ENVIRONMENT, capture_output=True)
    if compiled.returncode != 0:
        return None
    subprocess.run(["pdftoppm", "-r", "200", "-singlefile", f"{name}.pdf", name], cwd=work, check=True)
    return (work / f"{name}.ppm").read_bytes()


def with_candidate(tex_source, kind, name):
    """Add the candidate right after \\usepackage{tikz}, as a preload would."""
    line = f"\\usetikzlibrary{{{name}}}" if kind == "library" else f"\\usepackage{{{name}}}"
    return tex_source.replace("\\usepackage{tikz}", "\\usepackage{tikz}" + line, 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--docs", required=True, help="the testdocs directory")
    parser.add_argument("--format-contents", action="store_true",
                        help="screen only the contents of format-contents.json and fail if one changes a page")
    args = parser.parse_args()
    docs = Path(args.docs)

    if args.format_contents:
        contents = json.loads((docs / "format-contents.json").read_text())
        candidates = [("library", name) for name in contents["tikzLibraries"]] + \
                     [("package", name) for name in contents["packages"]]
    else:
        candidates = [("library", name) for name in CANDIDATE_LIBRARIES] + \
                     [("package", name) for name in CANDIDATE_PACKAGES]

    probes = {name: (docs / f"{name}.tex").read_text() for name in PROBE_PAGES}
    changed = []
    with tempfile.TemporaryDirectory() as temporary:
        work = Path(temporary)
        references = {name: render(source, work, f"reference-{name}") for name, source in probes.items()}
        for kind, candidate in candidates:
            pages_changed = []
            for probe_name, source in probes.items():
                page = render(with_candidate(source, kind, candidate), work, "candidate")
                if page is None:
                    pages_changed.append(f"{probe_name} (fails)")
                elif page != references[probe_name]:
                    pages_changed.append(probe_name)
            verdict = "CHANGES " + ", ".join(pages_changed) if pages_changed else "same"
            print(f"{kind:8} {candidate:28} {verdict}", flush=True)
            if pages_changed:
                changed.append(candidate)

    if args.format_contents and changed:
        print(f"format-contents.json holds candidates that change other documents: {', '.join(changed)}")
        sys.exit(1)


if __name__ == "__main__":
    main()

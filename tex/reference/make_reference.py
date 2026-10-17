"""Phase 5: make the reference set for PDF to SVG converters from the engine's
PDFs (make_pdfs.cjs).

  python3 make_reference.py --pdfs PDFS --output OUTPUT --resvg RESVG --chromium CHROMIUM

OUTPUT gets:
  reference.json        documents, PNG resolution, tool versions
  pdf/<document>.pdf    the engine's PDF
  png/<document>.png    poppler's page image at PNG_DPI (the pixel reference)
  text/<document>.txt   poppler's text of the page (the text reference)
  svg/<converter>/<document>.svg
                        pdftocairo; dvisvgm with glyphs as paths; dvisvgm
                        with WOFF2 fonts (selectable text)
  baseline/<converter>-<renderer>.json
                        compare_svg.py on each reference converter

pdftoppm, pdftotext, pdftocairo, dvisvgm and mutool (dvisvgm reads PDF with
it) must be on PATH.
"""

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

# Documents that draw nothing, so they have no use as a reference.
LEFT_OUT = {"tikz-library-long-tail"}
PNG_DPI = 600
COMPARE_REDUCTION = 4  # 600 dpi to 150 dpi
CONVERTERS = {
    "pdftocairo": lambda pdf, svg: ["pdftocairo", "-svg", str(pdf), str(svg)],
    "dvisvgm-paths": lambda pdf, svg: ["dvisvgm", "--pdf", "--no-fonts", f"--output={svg}", str(pdf)],
    "dvisvgm-fonts": lambda pdf, svg: ["dvisvgm", "--pdf", "--font-format=woff2", f"--output={svg}", str(pdf)],
}
# resvg cannot draw fonts that an SVG embeds.
RENDERERS_FOR = {"pdftocairo": ["resvg", "chromium"], "dvisvgm-paths": ["resvg", "chromium"], "dvisvgm-fonts": ["chromium"]}


def run(command):
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout


def first_line(command):
    result = subprocess.run(command, capture_output=True, text=True)
    return (result.stdout + result.stderr).strip().splitlines()[0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdfs", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--resvg", required=True)
    parser.add_argument("--chromium", required=True)
    args = parser.parse_args()
    pdfs, output = Path(args.pdfs), Path(args.output)

    documents = sorted(pdf.stem for pdf in pdfs.glob("*.pdf") if pdf.stem not in LEFT_OUT)
    for folder in ["pdf", "png", "text", "baseline", *(f"svg/{converter}" for converter in CONVERTERS)]:
        (output / folder).mkdir(parents=True, exist_ok=True)
    for document in documents:
        pdf = output / "pdf" / f"{document}.pdf"
        shutil.copyfile(pdfs / f"{document}.pdf", pdf)
        page_width = float(re.search(r"^Page size:\s+([\d.]+)", run(["pdfinfo", str(pdf)]), re.MULTILINE).group(1))
        # Width only: poppler keeps the page's proportions, as the renderers do.
        pixel_width = round(page_width * PNG_DPI / 72)
        run(["pdftoppm", "-png", "-singlefile", "-scale-to-x", str(pixel_width), "-scale-to-y", "-1", str(pdf), str(output / "png" / document)])
        run(["pdftotext", str(pdf), str(output / "text" / f"{document}.txt")])
        for converter, command in CONVERTERS.items():
            run(command(pdf, output / "svg" / converter / f"{document}.svg"))

    (output / "reference.json").write_text(json.dumps({
        "documents": documents,
        "pngDpi": PNG_DPI,
        "compareReduction": COMPARE_REDUCTION,
        "tools": {
            "poppler": first_line(["pdftoppm", "-v"]),
            "dvisvgm": first_line(["dvisvgm", "--version"]),
            "mutool": first_line(["mutool", "-v"]),
            "resvg": first_line([args.resvg, "--version"]),
            "chromium": first_line([args.chromium, "--version"]),
        },
    }, indent=2) + "\n")

    compare = Path(__file__).with_name("compare_svg.py")
    for converter, renderers in RENDERERS_FOR.items():
        for renderer in renderers:
            print(f"== {converter}, drawn with {renderer}", flush=True)
            subprocess.run([sys.executable, str(compare), "--reference", str(output), "--svgs", str(output / "svg" / converter),
                            "--renderer", renderer, "--renderer-path", args.resvg if renderer == "resvg" else args.chromium,
                            "--json", str(output / "baseline" / f"{converter}-{renderer}.json")], check=True)


if __name__ == "__main__":
    main()

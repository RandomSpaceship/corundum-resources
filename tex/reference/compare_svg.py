# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow"]
# ///
"""Compare a folder of SVG files with the phase 5 reference set
(nix build .#tex-reference). corundum runs it on the output of its PDF to SVG
converter.

For each reference document, it reports:
- pixels: the SVG drawn at the size of the reference PNG, on white, against
  the PNG that poppler made from the engine's PDF. Both are first reduced
  by compareReduction (reference.json). A pixel is different only
  if no pixel within 1 pixel of it in the other image is near in grey;
- size: raw and gzipped bytes;
- text: the text of the <text> elements against the text of the PDF
  (pdftotext), without white space. "none" means that the glyphs are paths;
- black: how the SVG writes black, which a theme must replace;
- ids: ids that are in more than one SVG of the folder. Inline SVGs on one
  page must not share ids.

  uv run compare_svg.py --reference REFERENCE --svgs FOLDER [--renderer chromium --renderer-path PATH]

The resvg renderer cannot draw fonts that the SVG embeds (@font-face). Use
the Chromium renderer (Chromium, Chrome or Edge) for those SVGs.
"""

import argparse
import difflib
import gzip
import json
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ElementTree
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

SVG_NAMESPACE = "{http://www.w3.org/2000/svg}"
# Elements that paint with the fill colour (black when no fill is set).
PAINTING_ELEMENTS = {"path", "rect", "circle", "ellipse", "polygon", "text", "tspan", "use"}
# A grey difference above this, from all near pixels, makes a pixel different.
PIXEL_THRESHOLD = 64
BLACK_PATTERN = re.compile(r"^(#000|#000000|black|rgb\(\s*0%?\s*,\s*0%?\s*,\s*0%?\s*\))$", re.IGNORECASE)
COLOUR_PATTERN = re.compile(r"(fill|stroke)\s*:\s*([^;\"'}]+)")


# The renderers draw the SVG at the reference PNG's width, and keep its
# proportions. The PNG also has the page's proportions, so both have the same
# scale from the top left corner.
def render_with_resvg(svg_path, width, height, renderer_path, output_path):
    subprocess.run([renderer_path, "--width", str(width), "--background", "white", str(svg_path), str(output_path)],
                   check=True, capture_output=True)


def render_with_chromium(svg_path, width, height, renderer_path, output_path):
    with tempfile.TemporaryDirectory() as directory:
        page = Path(directory) / "page.html"
        page.write_text(f'<!doctype html><body style="margin:0;background:white">'
                        f'<img src="{svg_path.resolve().as_uri()}" style="display:block;width:{width}px"></body>')
        subprocess.run([renderer_path, "--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--allow-file-access-from-files",
                        f"--user-data-dir={directory}/profile", f"--window-size={width},{height}", "--force-device-scale-factor=1",
                        f"--screenshot={output_path}", page.as_uri()],
                       check=True, capture_output=True, timeout=120)


RENDERERS = {"resvg": render_with_resvg, "chromium": render_with_chromium}


def compare_pixels(svg_path, reference_png, reduction, renderer, renderer_path, diff_path):
    reference = Image.open(reference_png).convert("RGB")
    with tempfile.TemporaryDirectory() as directory:
        rendered_path = Path(directory) / "rendered.png"
        RENDERERS[renderer](svg_path, reference.width, reference.height, renderer_path, rendered_path)
        rendered = Image.open(rendered_path).convert("RGB")
    # The heights can differ by a pixel after rounding.
    common_size = (0, 0, min(rendered.width, reference.width), min(rendered.height, reference.height))
    rendered, reference = rendered.crop(common_size), reference.crop(common_size)
    # Renderers draw thin lines differently (poppler makes them thicker). At
    # the PNG's high resolution these rules have almost no effect, and the
    # reduction gives each pixel its true coverage.
    rendered, reference = rendered.reduce(reduction), reference.reduce(reduction)
    difference = ImageChops.difference(rendered, reference)
    # A pixel is different only if no pixel within 1 pixel of it in the other
    # image has a near grey value. This keeps edge smoothing out of the count.
    rendered_grey, reference_grey = rendered.convert("L"), reference.convert("L")
    different_image = ImageChops.lighter(outside_neighbourhood(rendered_grey, reference_grey), outside_neighbourhood(reference_grey, rendered_grey))
    different = different_image.histogram()[255]
    painted = sum(reference_grey.histogram()[:250]) or 1
    if diff_path:
        different_image.save(diff_path)
    return {
        "differentPixels": different,
        "differentPercentOfPainted": round(100 * different / painted, 2),
        "meanDifference": round(sum(value * count for value, count in enumerate(difference.convert("L").histogram())) / (reference.width * reference.height), 3),
    }


def outside_neighbourhood(image, other):
    """255 where image is darker or lighter than all pixels within 1 pixel in other, by more than PIXEL_THRESHOLD."""
    darkest = other.filter(ImageFilter.MinFilter(3)).point(lambda value: max(value - PIXEL_THRESHOLD, 0))
    lightest = other.filter(ImageFilter.MaxFilter(3)).point(lambda value: min(value + PIXEL_THRESHOLD, 255))
    too_dark = ImageChops.subtract(darkest, image).point(lambda value: 255 if value else 0)
    too_light = ImageChops.subtract(image, lightest).point(lambda value: 255 if value else 0)
    return ImageChops.lighter(too_dark, too_light)


def text_of(root):
    parts = []
    for element in root.iter(SVG_NAMESPACE + "text"):
        parts.append("".join(element.itertext()))
    return "".join(parts)


def compare_text(root, expected):
    found = re.sub(r"\s+", "", text_of(root))
    if not found:
        return {"textElements": 0, "similarity": None}
    expected = re.sub(r"\s+", "", expected)
    return {
        "textElements": sum(1 for _ in root.iter(SVG_NAMESPACE + "text")),
        "similarity": round(difflib.SequenceMatcher(None, found, expected, autojunk=False).ratio(), 3),
    }


def black_usage(root, svg_text):
    """Spellings of black in fill and stroke, and elements that are black by default."""
    spellings = {}

    def count(value):
        value = value.strip()
        if BLACK_PATTERN.match(value):
            spellings[value] = spellings.get(value, 0) + 1

    for element in root.iter():
        for attribute in ("fill", "stroke"):
            if attribute in element.attrib:
                count(element.attrib[attribute])
    for _, value in COLOUR_PATTERN.findall(svg_text):
        count(value)

    default_black = 0

    def walk(element, fill_is_set, inside_definitions):
        nonlocal default_black
        tag = element.tag.removeprefix(SVG_NAMESPACE)
        fill_is_set = fill_is_set or "fill" in element.attrib or "fill:" in element.attrib.get("style", "")
        inside_definitions = inside_definitions or tag in {"defs", "font", "symbol", "clipPath", "mask"}
        if tag in PAINTING_ELEMENTS and not fill_is_set and not inside_definitions:
            default_black += 1
        for child in element:
            walk(child, fill_is_set, inside_definitions)

    walk(root, False, False)
    # CSS classes can also set a fill. This count does not read them.
    return {"spellings": spellings, "defaultFillElements": default_black}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--reference", required=True, help="the reference set (nix build .#tex-reference)")
    parser.add_argument("--svgs", required=True, help="a folder with <document>.svg for each reference document")
    parser.add_argument("--renderer", choices=sorted(RENDERERS), default="resvg")
    parser.add_argument("--renderer-path", help="the resvg or Chromium program (default: resvg or chromium on PATH)")
    parser.add_argument("--diff-images", help="a folder for images of the different pixels")
    parser.add_argument("--json", help="write the results to this file")
    args = parser.parse_args()

    reference, svgs = Path(args.reference), Path(args.svgs)
    renderer_path = args.renderer_path or shutil.which("resvg" if args.renderer == "resvg" else "chromium")
    if not renderer_path:
        sys.exit(f"no {args.renderer} program: give --renderer-path")
    if args.diff_images:
        Path(args.diff_images).mkdir(parents=True, exist_ok=True)
    reference_data = json.loads((reference / "reference.json").read_text())

    results, ids_by_document = {}, {}
    for document in reference_data["documents"]:
        svg_path = svgs / f"{document}.svg"
        if not svg_path.is_file():
            results[document] = {"missing": True}
            continue
        svg_bytes = svg_path.read_bytes()
        root = ElementTree.fromstring(svg_bytes)
        ids = [element.attrib["id"] for element in root.iter() if "id" in element.attrib]
        ids_by_document[document] = set(ids)
        diff_path = Path(args.diff_images) / f"{document}.png" if args.diff_images else None
        results[document] = {
            "pixels": compare_pixels(svg_path, reference / "png" / f"{document}.png", reference_data["compareReduction"], args.renderer, renderer_path, diff_path),
            "bytes": len(svg_bytes),
            "gzipBytes": len(gzip.compress(svg_bytes, 9, mtime=0)),
            "text": compare_text(root, (reference / "text" / f"{document}.txt").read_text(encoding="utf-8")),
            "black": black_usage(root, svg_bytes.decode("utf-8", "replace")),
            "duplicateIds": len(ids) - len(set(ids)),
        }
    for document, ids in ids_by_document.items():
        shared = set().union(*(other for name, other in ids_by_document.items() if name != document)) & ids
        results[document]["idsInOtherSvgs"] = len(shared)

    print(f"{'document':24} {'diff %':>7} {'bytes':>8} {'gzip':>7} {'text':>6} {'ids*':>5}  black")
    for document, result in results.items():
        if result.get("missing"):
            print(f"{document:24} missing")
            continue
        similarity = result["text"]["similarity"]
        black = result["black"]
        spellings = ", ".join(f"{spelling} x{count}" for spelling, count in black["spellings"].items())
        print(f"{document:24} {result['pixels']['differentPercentOfPainted']:>7} {result['bytes']:>8} {result['gzipBytes']:>7} "
              f"{'none' if similarity is None else similarity:>6} {result['idsInOtherSvgs']:>5}  {spellings}; default fill x{black['defaultFillElements']}")
    print("diff %: different pixels, as a percentage of the painted pixels of the reference. "
          "text: similarity to the PDF text (1 = same). ids*: ids that other SVGs also use.")
    if args.json:
        Path(args.json).write_text(json.dumps({"renderer": args.renderer, "pixelThreshold": PIXEL_THRESHOLD, "documents": results}, indent=2) + "\n")


if __name__ == "__main__":
    main()

"""Regenerate the packaged PNG watermarks with Pillow and Liberation Sans Regular.

Run from the checkout with the font used by Sheetfed's DocBook house style:
    python3 ci/watermarks.py /usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf
"""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def render(label, font_path):
    """Centre diagonal text on the same canvas and at the same DPI as DocBook DRAFT."""
    canvas = Image.new("L", (652, 694), 255)
    font = ImageFont.truetype(font_path, 224, layout_engine=ImageFont.Layout.BASIC)
    font_size = min(224, int(224 * 820 / font.getlength(label)))
    font = ImageFont.truetype(font_path, font_size, layout_engine=ImageFont.Layout.BASIC)
    left, top, right, bottom = font.getbbox(label)
    text = Image.new("L", (right - left + 8, bottom - top + 8), 255)
    ImageDraw.Draw(text).text((4 - left, 4 - top), label, font=font, fill=235)
    diagonal = text.rotate(45, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=255)
    diagonal.thumbnail((640, 680), Image.Resampling.LANCZOS)
    canvas.paste(diagonal, ((canvas.width - diagonal.width) // 2, (canvas.height - diagonal.height) // 2))
    return canvas


def main():
    """Use the schema's preset labels and write the assets bundled with the Node package."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", help="Path to Liberation Sans Regular")
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    schema = json.loads((repo / "schema/job.schema.json").read_text(encoding="utf-8"))
    output = repo / "src/docbook/watermarks"
    output.mkdir(parents=True, exist_ok=True)
    for label in schema["properties"]["watermark"]["enum"]:
        # DRAFT is supplied by the DocBook tools and retains the original artwork.
        if label != "DRAFT":
            name = label.lower().replace(" ", "-")
            render(label, args.font).save(output / f"{name}.png", dpi=(150, 150), optimize=True)


if __name__ == "__main__":
    main()

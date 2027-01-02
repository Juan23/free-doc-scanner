"""Checks the engine against the limits for real photos. Run it with `engine/check.sh photos <datasets folder>`."""

from __future__ import annotations

import io
import json
import math
import operator
import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path

from PIL import Image, ImageOps

WORKERS = min(4, os.cpu_count() or 1)
CORNER_TOLERANCE = 0.02
A4_ASPECT = 210 / 297
# Receipts on a desk with the phone's shadow across part of the page.
SHADOWED_RECEIPTS = {
    "032": [(258, 383), (1672, 474), (1693, 2578), (212, 2533)],
    "041": [(60, 48), (494, 66), (585, 1002), (20, 1028)],
    "058": [(267, 197), (1505, 195), (1507, 2610), (316, 2653)],
    "074": [(374, 418), (1924, 354), (1934, 3163), (373, 3140)],
    "099": [(186, 155), (657, 170), (686, 1234), (166, 1242)],
}
# 058 misses on the copy of CORD v2 that replaced the lost one (docs/datasets.md).
KNOWN_MISSES = {"058"}
KNOWN_BLOCKY_RECEIPTS = 1
TONES = ("colour", "gray")
# What, its left, right, top and bottom as shares of the page, the quantile of its luma, and the limit for that.
SHADOW_REGIONS = [
    ("shaded paper", (0.09, 0.19, 0.93, 0.97), 0.5, ">", 220),
    ("darkest shaded paper", (0.228, 0.252, 0.951, 0.969), 0.5, ">=", 252),
    ("shaded text", (0.09, 0.20, 0.79, 0.85), 0.1, "<", 110),
    ("paper above GRANDTOTAL", (0.335, 0.365, 0.701, 0.705), 0.5, ">", 220),
    ("paper beside GRANDTOTAL", (0.407, 0.412, 0.735, 0.742), 0.5, ">", 220),
    ("GRANDTOTAL", (0.31, 0.405, 0.71, 0.745), 0.1, "<", 60),
]
COMPARE = {">": operator.gt, ">=": operator.ge, "<": operator.lt}
# Pillow names its turns anticlockwise.
CLOCKWISE_TURNS = (None, Image.Transpose.ROTATE_270, Image.Transpose.ROTATE_180, Image.Transpose.ROTATE_90)


class CheckError(Exception):
    """A check that could not measure its photos."""


@dataclass(frozen=True)
class Result:
    passed: bool
    score: str
    misses: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Engine:
    """The built fds_cli. Its raw copies of the private photos leave the disk again with every call."""

    cli: str

    def find(self, photo):
        numbers, _ = self._draw("find", photo)
        return [(numbers[i], numbers[i + 1]) for i in range(0, 8, 2)]

    def straighten(self, photo, corners):
        return self._draw("straighten", photo, *_flat(corners), has_output=True)[1]

    def crop(self, photo, corners):
        turns, page = self._draw("crop", photo, *_flat(corners), has_output=True)
        return int(turns[0]), page

    def upright(self, page):
        return int(self._draw("upright", page)[0][0])

    def clean(self, page, tone):
        return self._draw("clean", page, 1, tone, has_output=True)[1]

    def aspect(self, corners, width, height):
        return self._call("aspect", width, height, *_flat(corners))[0]

    def _draw(self, command, photo, *args, has_output=False):
        with tempfile.TemporaryDirectory(prefix="fds-photos-") as folder:
            source = Path(folder, "photo.raw")
            output = Path(folder, "output.raw")
            size = b"".join(side.to_bytes(4, "little") for side in photo.size)
            source.write_bytes(size + photo.tobytes())
            numbers = self._call(command, source, *([output] if has_output else []), *args)
            if not has_output:
                return numbers, None
            raw = output.read_bytes()
            drawn = int.from_bytes(raw[:4], "little"), int.from_bytes(raw[4:8], "little")
            return numbers, Image.frombytes("RGBA", drawn, raw[8:])

    def _call(self, command, *args):
        done = subprocess.run([self.cli, command, *map(str, args)], capture_output=True, text=True)
        if done.returncode != 0:
            raise CheckError(f"fds_cli {command}: {done.stderr.strip() or f'exit {done.returncode}'}")
        return [float(number) for number in done.stdout.split()]


def _flat(corners):
    return [value for corner in corners for value in corner]


def load(path):
    try:
        # These two decoders are all that the photos need.
        with Image.open(path, formats=("JPEG", "PNG")) as image:
            return ImageOps.exif_transpose(image).convert("RGBA")
    except OSError as error:
        raise CheckError(f"{path}: {error.strerror or error}") from error


def require_count(items, expected, what):
    if len(items) != expected:
        raise CheckError(f"{len(items)} {what}, expected {expected}")
    return items


def photo_files(folder, pattern, expected):
    files = sorted(path for path in folder.iterdir() if re.search(pattern, path.name))
    return require_count(files, expected, f"photos in {folder}")


def corner_error(found, truth, size):
    """The worst corner as a share of the diagonal. The true corners may start anywhere and run either way."""
    orders = [order[shift:] + order[:shift] for order in (truth, truth[::-1]) for shift in range(4)]
    return min(worst_distance(found, order, size) for order in orders)


def worst_distance(found, truth, size):
    return max(map(math.dist, found, truth)) / math.hypot(*size)


def page_corner_error(engine, folder, truth, name):
    photo = load(folder / name)
    return corner_error(engine.find(photo), truth[name], photo.size)


def page_corners(engine, datasets, pool):
    folder = datasets / "normal-pages"
    truth = json.loads((folder / "corners.json").read_text())
    names = require_count(sorted(truth), 64, "pages in corners.json")
    errors = dict(zip(names, pool.map(partial(page_corner_error, engine, folder, truth), names)))
    misses = [f"{name}  {error:.2%}" for name, error in errors.items() if error > CORNER_TOLERANCE]
    right = len(names) - len(misses)
    return Result(right >= 63, f"{right} of 64 pages within 2%, limit 63", misses)


def shadowed_receipts(engine, datasets, pool):
    folder = datasets / "cord-test/images"
    errors = list(pool.map(partial(receipt_error, engine, folder), SHADOWED_RECEIPTS))
    missed = {name: error for name, error in zip(SHADOWED_RECEIPTS, errors) if error >= CORNER_TOLERANCE}
    misses = [f"{name}.jpg  {error:.2%}{'  (known)' if name in KNOWN_MISSES else ''}" for name, error in missed.items()]
    score = f"{5 - len(missed)} of 5 within 2%, {', '.join(KNOWN_MISSES)} may miss"
    return Result(missed.keys() <= KNOWN_MISSES, score, misses)


def receipt_error(engine, folder, name):
    photo = load(folder / f"{name}.jpg")
    return worst_distance(engine.find(photo), SHADOWED_RECEIPTS[name], photo.size)


def captured_receipts(engine, datasets, pool):
    """The crumpled top and item list of 010 stay in. The patterned fabric above 009 stays out."""
    folder = datasets / "cord-validation/images"
    crumpled = load(folder / "010.jpg")
    curled = load(folder / "009.jpg")
    crumpled_error = worst_distance(
        engine.find(crumpled), [(94, 48), (804, 38), (754, 1204), (48, 1178)], crumpled.size
    )
    top_left, top_right, bottom_right, bottom_left = engine.find(curled)
    top_error = worst_distance([top_left, top_right], [(210, 213), (906, 198)], curled.size)
    # The bottom curls into shadow below the last printed rule.
    bottom = min(bottom_right[1], bottom_left[1])
    misses = []
    if crumpled_error >= CORNER_TOLERANCE:
        misses.append(f"010.jpg  {crumpled_error:.2%}")
    if top_error >= CORNER_TOLERANCE or bottom <= 1400:
        misses.append(f"009.jpg  top {top_error:.2%}, bottom at {bottom:.0f}, limit 1400")
    return Result(not misses, f"{2 - len(misses)} of 2 right, limit 2", misses)


def sharp_rotation(engine, datasets, pool):
    files = photo_files(datasets / "smartdoc-models/03-captured-nexus", r"\.jpg$", 30)
    return rotation(61, pool.map(partial(turns_of_sharp_photo, engine), files))


def flat_rotation(engine, datasets, pool):
    files = photo_files(datasets / "smartdoc-models/02-edited", r"\.png$", 30)
    return rotation(72, pool.map(partial(turns_of_flat_page, engine), files))


def turns_of_sharp_photo(engine, path):
    photo = load(path)
    return path.name, turns_at_each_turn(engine, engine.straighten(photo, engine.find(photo)))


def turns_of_flat_page(engine, path):
    return path.name, turns_at_each_turn(engine, load(path))


def turns_at_each_turn(engine, page):
    return [engine.upright(page.transpose(turn) if turn else page) for turn in CLOCKWISE_TURNS]


def rotation(limit, readings):
    upright = 0
    wrong = []
    left = []
    for photo, turns in readings:
        left_at = [str(turned * 90) for turned, found in enumerate(turns) if turned and found == 0]
        if left_at:
            left.append(f"{photo}  left at {', '.join(left_at)}")
        for turned, found in enumerate(turns):
            if found == (4 - turned) % 4:
                upright += turned > 0
            elif found != 0:
                wrong.append(f"{photo}  WRONG: turned by {found * 90} at {turned * 90}")
    score = f"{upright} of 90 turned copies upright, limit {limit}; {len(wrong)} wrong turns, limit 0"
    return Result(not wrong and upright >= limit, score, wrong + left)


def smartdoc_quads(file):
    """The true corners of each frame that SmartDoc did not reject."""
    quads = {}
    for index, rejected, body in re.findall(
        r'<frame index="(\d+)" rejected="([^"]+)">(.*?)</frame>', file.read_text(encoding="utf-8"), re.DOTALL
    ):
        points = re.findall(r'<point name="(bl|tl|tr|br)" x="([^"]+)" y="([^"]+)"/>', body)
        corners = {name: (float(x), float(y)) for name, x, y in points}
        if rejected != "true" and len(corners) == 4:
            quads[int(index)] = [corners[name] for name in ("tl", "tr", "br", "bl")]
    return list(quads.values())


def page_shape(engine, datasets, pool):
    folder = datasets / "smartdoc-sample/input_sample_groundtruth/background00_gt"
    videos = ("datasheet001", "letter001", "magazine001")
    quads = [quad for video in videos for quad in smartdoc_quads(folder / f"{video}.gt.xml")]
    require_count(quads, 588, "frames")
    aspects = pool.map(partial(engine.aspect, width=1920, height=1080), quads, chunksize=50)
    errors = [abs(aspect - A4_ASPECT) / A4_ASPECT for aspect in aspects]
    within2 = sum(error <= 0.02 for error in errors)
    within5 = sum(error <= 0.05 for error in errors)
    score = f"{within2} of 588 within 2%, limit 367; {within5} within 5%, limit 561"
    return Result(within2 >= 367 and within5 >= 561, score)


def receipt_backgrounds(engine, datasets, pool):
    """Flat areas that are even in the cropped photo stay even under both filters."""
    files = photo_files(datasets / "normal-receipts", r"(?i)\.jpe?g$", 61)
    counts = zip(files, pool.map(partial(steps_under_filters, engine), files))
    misses = [
        f"{path.name}  {steps['colour']} steps in colour, {steps['gray']} in gray, limit 7"
        for path, steps in counts
        if max(steps.values()) >= 8
    ]
    score = f"{len(misses)} of 61 receipts come out in blocks, limit {KNOWN_BLOCKY_RECEIPTS}"
    return Result(len(misses) <= KNOWN_BLOCKY_RECEIPTS, score, misses)


def steps_under_filters(engine, path):
    page = cropped_page(engine, path)
    return {tone: background_steps(page, engine.clean(page, tone)) for tone in TONES}


def cropped_page(engine, path):
    photo = load(path)
    corners = engine.find(photo)
    width, height = photo.size
    turns, page = engine.crop(photo, corners)
    if turns == 0 and corners == [(0, 0), (width, 0), (width, height), (0, height)]:
        return photo
    # The app saves the crop as a JPEG, and the filters read that.
    saved = io.BytesIO()
    page.convert("RGB").save(saved, "JPEG", quality=90)
    return Image.open(saved).convert("RGBA")


def background_steps(page, cleaned):
    """Counts neighbouring flat tiles that are alike on the page and far apart once cleaned."""
    tile = max(1, math.floor(max(page.size) / 72 + 0.5))
    columns, rows = page.width // tile, page.height // tile
    before, after = page.tobytes(), cleaned.tobytes()

    def levels(pixels, column, row, channel):
        start = 4 * (row * tile * page.width + column * tile) + channel
        lines = range(start, start + 4 * tile * page.width, 8 * page.width)
        return b"".join(pixels[line : line + 4 * tile - channel : 8] for line in lines)

    def flat_tile(column, row):
        source = [levels(before, column, row, channel) for channel in range(3)]
        if max(max(level) - min(level) for level in source) > 24 or max(map(max, source)) < 110:
            return None
        filtered = [levels(after, column, row, channel) for channel in range(3)]
        return [[sum(level) / len(level) for level in side] for side in (source, filtered)]

    def gap(a, b):
        return max(abs(x - y) for x, y in zip(a, b))

    tiles = {(column, row): flat_tile(column, row) for row in range(rows) for column in range(columns)}
    steps = 0
    for (column, row), here in tiles.items():
        for there in (tiles.get((column - 1, row)), tiles.get((column, row - 1))):
            if here and there and gap(here[0], there[0]) < 8 and gap(here[1], there[1]) > 35:
                steps += 1
    return steps


def luma(pixels, offset):
    return 0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2]


def phone_shadow(engine, datasets, pool):
    """The dark core of a phone shadow turns white and the text in it stays dark."""
    page = cropped_page(engine, datasets / "cord-test/images/032.jpg")
    misses = []
    for tone in TONES:
        cleaned = engine.clean(page, tone)
        for what, box, quantile, sign, limit in SHADOW_REGIONS:
            level = region_luma(cleaned, box, quantile)
            if not COMPARE[sign](level, limit):
                misses.append(f"032.jpg  {tone}: {what} {level:.1f}, limit {sign} {limit}")
    regions = 2 * len(SHADOW_REGIONS)
    return Result(not misses, f"{regions - len(misses)} of {regions} regions right", misses)


def region_luma(page, box, quantile):
    left, right, top, bottom = box
    pixels = page.tobytes()
    columns = range(math.floor(left * page.width + 0.5), math.ceil(right * page.width))
    rows = range(math.floor(top * page.height + 0.5), math.ceil(bottom * page.height))
    levels = sorted(luma(pixels, 4 * (y * page.width + x)) for y in rows for x in columns)
    return levels[math.floor(len(levels) * quantile)]


def faint_guides(engine, datasets, pool):
    """The dotted leaders before the amounts in the Income section stay readable."""
    page = cropped_page(engine, datasets / "normal-pages/background03-tax001.jpg")
    width, height = page.size
    pixels = page.tobytes()
    guides = []
    for y in range(math.floor(height * 0.475 + 0.5), math.ceil(height * 0.63)):
        for x in range(math.floor(width * 0.531 + 0.5), math.ceil(width * 0.723)):
            dot = 4 * (y * width + x)
            paper = max(dot + 8 * width, dot - 8 * width, key=lambda offset: luma(pixels, offset))
            contrast = luma(pixels, paper) - luma(pixels, dot)
            if 5 <= contrast <= 15 and luma(pixels, paper) >= 145:
                guides.append((dot, paper))
    if len(guides) <= 1000:
        raise CheckError(f"{len(guides)} guide pixels on the form, expected more than 1000")
    kept = {}
    for tone in TONES:
        cleaned = engine.clean(page, tone).tobytes()
        kept[tone] = sum(luma(cleaned, paper) - luma(cleaned, dot) >= 5 for dot, paper in guides) / len(guides)
    score = ", ".join(f"{tone} keeps {share:.1%}" for tone, share in kept.items())
    return Result(min(kept.values()) > 0.4, f"{score}, limit over 40%")


def run_check(check, engine, datasets, pool):
    try:
        return check(engine, datasets, pool)
    except (CheckError, OSError) as error:
        return Result(False, f"could not run: {error}")


CHECKS = (
    page_corners,
    shadowed_receipts,
    captured_receipts,
    page_shape,
    sharp_rotation,
    flat_rotation,
    receipt_backgrounds,
    phone_shadow,
    faint_guides,
)


def main(cli, datasets):
    failed = False
    with ProcessPoolExecutor(WORKERS) as pool:
        for check in CHECKS:
            result = run_check(check, Engine(cli), Path(datasets), pool)
            failed = failed or not result.passed
            name = check.__name__.replace("_", " ")
            print(f"{'pass' if result.passed else 'FAIL'}  {name}: {result.score}")
            for miss in result.misses:
                print(f"        {miss}")
            sys.stdout.flush()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))

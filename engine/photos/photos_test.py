"""Proves on drawn photos that a check passes, and that it fails for the mistakes it exists for."""

import json
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import photos

ENGINE = photos.Engine(sys.argv.pop(1))
PAGE = [[90, 80], [810, 80], [810, 1120], [90, 1120]]
LINES = ["The kitchen opens at seven each morning. Please bring", "the signed form, the blue folder and a small lamp. All",
         "guests should park behind the old mill. Dinner is ready", "by eight. Nobody has to help, but the dogs like company."]


def letter(turned_over=False):
    page = Image.new("RGB", (720, 1040), (246, 245, 241))
    draw = ImageDraw.Draw(page)
    font = ImageFont.load_default(22)
    for line in range(24):
        draw.text((60, 60 + 38 * line), LINES[line % len(LINES)], (40, 38, 36), font)
    return page.rotate(180) if turned_over else page


def on_desk(page):
    photo = Image.new("RGB", (900, 1200), (52, 40, 34))
    photo.paste(page, (90, 80))
    return photo


def receipt(corners):
    size = tuple(int(max(values)) + 200 for values in zip(*corners))
    photo = Image.new("RGB", size, (52, 40, 34))
    ImageDraw.Draw(photo).polygon([tuple(corner) for corner in corners], (246, 245, 241))
    return photo


def copies(image, folder, names):
    folder.mkdir(parents=True)
    image.save(folder / names[0], quality=92)
    for name in names[1:]:
        os.link(folder / names[0], folder / name)


def replace(image, path):
    path.unlink()
    image.save(path, quality=92)


class PhotoChecks(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.datasets = Path(folder.name)
        pool = ThreadPoolExecutor(4)
        self.addCleanup(pool.shutdown)
        self.pool = pool

    def run_check(self, check):
        return photos.run_check(check, ENGINE, self.datasets, self.pool)

    def test_page_corners(self):
        names = [f"page{i:02}.jpg" for i in range(64)]
        folder = self.datasets / "normal-pages"
        copies(on_desk(letter()), folder, names)
        truth = {name: PAGE for name in names}
        wrong = [[x + 60, y] for x, y in PAGE]

        (folder / "corners.json").write_text(json.dumps({**truth, "page07.jpg": wrong}))
        one_miss = self.run_check(photos.page_corners)
        self.assertTrue(one_miss.passed, one_miss)
        self.assertEqual([miss.split()[0] for miss in one_miss.misses], ["page07.jpg"])

        (folder / "corners.json").write_text(json.dumps({**truth, "page07.jpg": wrong, "page08.jpg": wrong}))
        self.assertFalse(self.run_check(photos.page_corners).passed)

        (folder / "corners.json").write_text(json.dumps(truth))
        (folder / "page09.jpg").unlink()
        self.assertFalse(self.run_check(photos.page_corners).passed)

    def test_shadowed_receipts(self):
        folder = self.datasets / "cord-test/images"
        folder.mkdir(parents=True)
        for name, corners in photos.SHADOWED_RECEIPTS.items():
            receipt(corners).save(folder / f"{name}.jpg", quality=92)
        self.assertEqual(self.run_check(photos.shadowed_receipts).misses, [])

        elsewhere = [(x * 0.8, y * 0.8) for x, y in photos.SHADOWED_RECEIPTS["032"]]
        receipt(elsewhere).save(folder / "058.jpg")
        known_miss = self.run_check(photos.shadowed_receipts)
        self.assertTrue(known_miss.passed, known_miss)
        self.assertEqual(len(known_miss.misses), 1)

        receipt(elsewhere).save(folder / "032.jpg")
        self.assertFalse(self.run_check(photos.shadowed_receipts).passed)

    def test_rotation(self):
        folder = self.datasets / "smartdoc-models/03-captured-nexus"
        copies(on_desk(letter()), folder, [f"page{i:02}.jpg" for i in range(30)])
        sharp = self.run_check(photos.sharp_rotation)
        self.assertTrue(sharp.passed, sharp)
        self.assertIn("90 of 90", sharp.score)

        replace(on_desk(letter(turned_over=True)), folder / "page04.jpg")
        wrong = self.run_check(photos.sharp_rotation)
        self.assertFalse(wrong.passed, wrong)
        self.assertEqual({miss.split()[0] for miss in wrong.misses}, {"page04.jpg"})

    def test_page_shape(self):
        a4 = [(750, 243), (1170, 243), (1170, 837), (750, 837)]
        too_wide = [(700, 243), (1220, 243), (1220, 837), (700, 837)]
        self.write_frames([a4] * 367 + [too_wide] * 221)
        self.assertIn("367 of 588 within 2%, limit 367; 367 within 5%", self.run_check(photos.page_shape).score)

        self.write_frames([a4] * 561 + [too_wide] * 27)
        self.assertTrue(self.run_check(photos.page_shape).passed)

        self.write_frames([a4] * 587)
        self.assertIn("587 frames", self.run_check(photos.page_shape).score)

    def test_background_steps(self):
        def with_square(level):
            page = Image.new("RGBA", (720, 720), (200, 200, 200, 255))
            page.paste((level, level, level, 255), (100, 100, 200, 200))
            return page

        even = with_square(200)
        self.assertEqual(photos.background_steps(even, with_square(165)), 0)
        self.assertEqual(photos.background_steps(even, with_square(164)), 40)
        self.assertEqual(photos.background_steps(with_square(193), with_square(100)), 40)
        self.assertEqual(photos.background_steps(with_square(192), with_square(100)), 0)

    def write_frames(self, quads):
        folder = self.datasets / "smartdoc-sample/input_sample_groundtruth/background00_gt"
        folder.mkdir(parents=True, exist_ok=True)
        for start, video in enumerate(("datasheet001", "letter001", "magazine001")):
            frames = '<frame index="0" rejected="true"></frame>'
            for index, corners in enumerate(quads[start::3], 1):
                points = "".join(
                    f'<point name="{name}" x="{x}" y="{y}"/>' for name, (x, y) in zip(("tl", "tr", "br", "bl"), corners)
                )
                frames += f'<frame index="{index}" rejected="false">{points}</frame>'
            (folder / f"{video}.gt.xml").write_text(f"<segmentation_results>{frames}</segmentation_results>")


if __name__ == "__main__":
    unittest.main()

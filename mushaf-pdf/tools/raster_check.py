#!/usr/bin/env python3
"""
raster_check.py - compare every page of a (snap-emulated) PDF build with the
ground-truth screenshots of the site, pixel by pixel.

  raster_check.py <pdf> <capture dir with shots/NNN.png> [--pages a-b] [--json out.json] [--dump-dir DIR]

The PDF is rendered with PDFium at the screenshot resolution (shots taken at
device scale factor 2 => 8 px per pt).  Reported per page:
  * frac96   - share of pixels whose max channel difference exceeds 96/255
  * blob     - largest connected group of such pixels (missing / extra ink shows
               up as a big blob; anti-aliasing noise as isolated pixels)
  * shift    - sub-pixel registration offset (dx, dy) estimated from ink centroids
"""
import argparse, json, os, sys
import numpy as np
import pypdfium2 as pdfium
from PIL import Image
from scipy import ndimage


def check_page(pdf, n, shots, dump_dir=None):
    shot = np.asarray(Image.open(os.path.join(shots, f"{n:03d}.png")).convert("RGB")).astype(np.int16)
    h, w = shot.shape[:2]
    page = pdf[n - 1]
    scale = w / page.get_width()
    img = np.asarray(page.render(scale=scale).to_pil().convert("RGB")).astype(np.int16)
    strip = (img.shape[0] - h) // 2
    img = img[strip:strip + h, :w]
    diff = np.abs(img - shot).max(axis=2)
    big = diff > 96
    lab, k = ndimage.label(big, structure=np.ones((3, 3)))
    blob = int(np.bincount(lab.ravel())[1:].max()) if k else 0
    ink_a = (255 - shot.min(axis=2)).astype(np.float64)
    ink_b = (255 - img.min(axis=2)).astype(np.float64)
    ys, xs = np.mgrid[0:h, 0:w]
    ca = ((ink_a * xs).sum() / ink_a.sum(), (ink_a * ys).sum() / ink_a.sum())
    cb = ((ink_b * xs).sum() / ink_b.sum(), (ink_b * ys).sum() / ink_b.sum())
    res = {"page": n, "frac96": float(big.mean()), "blob": blob, "mean": float(diff.mean()),
           "ink_ratio": float(ink_b.sum() / ink_a.sum()), "shift": [cb[0] - ca[0], cb[1] - ca[1]]}
    if dump_dir and (blob > 40 or res["frac96"] > 0.004):
        os.makedirs(dump_dir, exist_ok=True)
        vis = np.stack([255 - np.clip(diff * 3, 0, 255)] * 3, axis=2).astype(np.uint8)
        Image.fromarray(vis).save(os.path.join(dump_dir, f"diff-{n:03d}.png"))
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf"); ap.add_argument("capture")
    ap.add_argument("--pages", default="1-604"); ap.add_argument("--json"); ap.add_argument("--dump-dir")
    a = ap.parse_args()
    lo, hi = (int(x) for x in a.pages.split("-"))
    pdf = pdfium.PdfDocument(a.pdf)
    out = []
    for n in range(lo, hi + 1):
        r = check_page(pdf, n, os.path.join(a.capture, "shots"), a.dump_dir)
        out.append(r)
        if n % 50 == 0:
            print(f"page {n}", file=sys.stderr)
    worst = sorted(out, key=lambda r: -r["blob"])[:8]
    print("pages", len(out), "max blob", max(r["blob"] for r in out), "max frac96", max(r["frac96"] for r in out),
          "ink ratio", min(r["ink_ratio"] for r in out), max(r["ink_ratio"] for r in out),
          "max |shift|", max(max(abs(r["shift"][0]), abs(r["shift"][1])) for r in out))
    for r in worst:
        print(" worst", r)
    if a.json:
        json.dump(out, open(a.json, "w"))


if __name__ == "__main__":
    main()

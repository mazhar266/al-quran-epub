"""Fit reflowed lines vertically, including tall marks and low flourishes."""

import numpy as np


def line_offsets(page, bounds):
    # For each 4 CSS px column, record the vertical extent of glyphs and frames.
    # This lets marks interleave where their horizontal positions differ.
    columns = (page["width"] + 3) // 4
    tops = np.full((len(page["lines"]), columns), np.inf)
    bottoms = np.full_like(tops, -np.inf)
    for i, line in enumerate(page["lines"]):
        def include(left, top, right, bottom):
            start = max(0, int(left // 4))
            stop = min(columns, int(right // 4) + 1)
            tops[i, start:stop] = np.minimum(tops[i, start:stop], top)
            bottoms[i, start:stop] = np.maximum(bottoms[i, start:stop], bottom)

        if "sura" in line:
            x, y, w, h = line["rect"]
            t, r, b, l = line["padding"]
            width = w - l - r
            include(x + l, y + t, x + w - r, y + t + min(h - t - b, width * 26.55 / 243))
            continue
        svg = line["svg"]
        a, _, _, d, e, f = svg["gMatrix"]
        for item in svg["items"]:
            if item["k"] == "line":
                half = item["strokeWidth"] / 2
                x0, x1 = sorted((item["x1"], item["x2"]))
                include(e + a * x0, f + d * (item["y1"] + half),
                        e + a * x1, f + d * (item["y2"] - half))
                continue
            if item["k"] == "aya":
                sx, _, _, sy, x, y = item["m"]
                outlines = (bounds[part["p"]] for part in item["parts"])
            else:
                sx, sy = a, d
                x, y = e + a * item["x"], f + d * item["y"]
                outlines = (bounds[item["p"]],)
            for x0, y0, x1, y1 in outlines:
                top, bottom = sorted((y + sy * y0, y + sy * y1))
                include(x + sx * x0, top, x + sx * x1, bottom)

    # Work backwards from the footer to reserve space for all following lines.
    # Within those limits keep each baseline as close to its natural position
    # as possible. Coordinates are CSS pixels measured down from the page top.
    clearance = 3
    minimum_step = (bottoms[:-1] - tops[1:]).max(axis=1) + clearance
    latest = page["height"] - bottoms.max(axis=1)
    for i in reversed(range(len(minimum_step))):
        latest[i] = min(latest[i], latest[i + 1] - minimum_step[i])
    offsets = []
    for i, limit in enumerate(latest):
        earliest = -tops[i].min()
        if i:
            earliest = max(earliest, offsets[-1] + minimum_step[i - 1])
        if earliest > limit + 1e-6:
            raise ValueError(f"Cannot fit marks on page {page['page']}, line {i + 1}")
        offsets.append(max(earliest, min(0, limit)))
    return offsets

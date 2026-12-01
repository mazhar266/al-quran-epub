"""Vector cover and linked indexes for the reader edition."""

from dataclasses import dataclass
from math import cos, radians, sin
from os import PathLike, fspath
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

from build_pdf import SourceFont, path_ops


READER_SIZE = (128 * mm, 210 * mm)
WIDTH, HEIGHT = READER_SIZE
FRONT_PAGE_COUNT = 5
HEADER_FONT = Path(__file__).resolve().parents[1] / "upstream/ClientApp/src/assets/fonts/digitalkhatt.otf"
MARGIN = 14
COLUMN_GAP = 16
COLUMN_WIDTH = (WIDTH - 2 * MARGIN - COLUMN_GAP) / 2
SURAHS_PER_COLUMN = 19
SURAHS_PER_PAGE = 2 * SURAHS_PER_COLUMN


@dataclass(frozen=True)
class IndexLink:
    page_index: int
    rect: tuple[float, float, float, float]
    target_kind: str  # front (zero-based), surah or juz (one-based)
    number: int


def _polygon(c, vertices, *, fill=False, stroke=True):
    p = c.beginPath()
    p.moveTo(*vertices[0])
    for point in vertices[1:]:
        p.lineTo(*point)
    p.close()
    c.drawPath(p, fill=fill, stroke=stroke)


def _polar(radius, degrees):
    angle = radians(degrees)
    return radius * cos(angle), radius * sin(angle)


def _star(c, radius, inset, *, fill=False, stroke=True):
    _polygon(c, [_polar(inset if i % 2 else radius, i * 22.5) for i in range(16)],
             fill=fill, stroke=stroke)


def _medallion(c, x, y, radius):
    """Eightfold rosette built on concentric octagons, in a 100-unit radius."""
    c.saveState()
    c.translate(x, y)
    c.scale(radius / 100, radius / 100)
    c.setLineJoin(1)
    for outer, inner, weight in [(100, 79, 1.15), (94, 74, 0.6), (86, 67, 1.3)]:
        c.setLineWidth(weight)
        _star(c, outer, inner)
    for i in range(8):
        c.saveState()
        c.rotate(i * 45)
        c.setLineWidth(0.85)
        for pts in [
            [(19, -22.5), (46, -15), (80, 0), (46, 15), (19, 22.5), (32, 0)],
            [(40, 0), (51, -7), (69, 0), (51, 7)],
            [(41, 22.5), (57, 14), (63, 22.5), (57, 31)],
        ]:
            _polygon(c, [_polar(r, a) for r, a in pts])
        c.restoreState()
    c.setLineWidth(1)
    _star(c, 27, 16)
    _star(c, 15, 8, fill=True, stroke=False)
    c.restoreState()


def _spandrel(c, x, y, xsign, ysign):
    """Compact corner ornaments face towards the centre of the binding."""
    c.saveState()
    c.translate(x, y)
    c.scale(xsign, ysign)
    c.setLineWidth(0.7)
    for a, b in [(54, 7), (44, 13)]:
        p = c.beginPath()
        p.moveTo(a, 0)
        p.lineTo(a - b, b)
        p.lineTo(b, b)
        p.lineTo(b, a - b)
        p.lineTo(0, a)
        c.drawPath(p)
    c.translate(25, 25)
    _star(c, 10.5, 5.5)
    _star(c, 4.2, 2.4, fill=True, stroke=False)
    c.restoreState()


def _tracked(c, label, x, y, size, spacing=1.35, *, center=False):
    width = stringWidth(label, "Helvetica", size) + max(0, len(label) - 1) * spacing
    obj = c.beginText(x - width / 2 if center else x, y)
    obj.setFont("Helvetica", size)
    obj.setCharSpace(spacing)
    obj.textOut(label)
    # Text state persists across BT/ET in PDF, including character spacing.
    obj.setCharSpace(0)
    c.drawText(obj)


def _cover(c, monochrome):
    ground, title, foil = (
        ("#FFFFFF", "#1C1C1C", "#353535") if monochrome
        else ("#123936", "#FCF6DF", "#DFBD7B")
    )
    c.setFillColor(HexColor(ground))
    c.rect(0, 0, WIDTH, HEIGHT, fill=1, stroke=0)
    c.setStrokeColor(HexColor(foil))
    c.setFillColor(HexColor(foil))
    for inset, weight in [(12, 0.55), (16, 1.15), (20, 0.5)]:
        c.setLineWidth(weight)
        c.rect(inset, inset, WIDTH - 2 * inset, HEIGHT - 2 * inset)
    for x, xs in [(20, 1), (WIDTH - 20, -1)]:
        for y, ys in [(20, 1), (HEIGHT - 20, -1)]:
            _spandrel(c, x, y, xs, ys)
    center = WIDTH / 2
    _tracked(c, "MADINAH MUSHAF", center, 521, 9.5, 2.2, center=True)
    _medallion(c, center, 397, 79)
    c.setFillColor(HexColor(title))
    c.setFont("Times-Roman", 43)
    c.drawCentredString(center, 255, "Digitalkhatt")
    c.setFont("Times-Italic", 58)
    c.drawCentredString(center - 2, 201, "Mushaf")
    c.setFillColor(HexColor(foil))
    c.setLineWidth(0.65)
    c.line(center - 43, 151, center - 6, 151)
    c.line(center + 6, 151, center + 43, 151)
    _polygon(c, [(center - 3.2, 151), (center, 154.2), (center + 3.2, 151), (center, 147.8)],
             fill=True, stroke=False)
    c.setFillColor(HexColor(title))
    c.setFont("Times-Roman", 13)
    c.drawCentredString(center, 87, "Black ink edition" if monochrome else "Tajweed colour edition")
    c.showPage()


def _index_header(c, title, entries):
    c.setFillGray(0.20)
    _tracked(c, "DIGITALKHATT MUSHAF", MARGIN, HEIGHT - 31, 8, 1.3)
    c.setFillGray(0.06)
    c.setFont("Times-Roman", 34)
    c.drawString(MARGIN - 1.3, HEIGHT - 78, title)
    c.setFont("Times-Italic", 16)
    c.drawRightString(WIDTH - MARGIN, HEIGHT - 77, entries)
    c.setStrokeGray(0.18)
    c.setLineWidth(0.8)
    c.line(MARGIN, HEIGHT - 92, WIDTH - MARGIN, HEIGHT - 92)


def _index_tabs(c, page_index, links):
    labels = [("SURAHS", "1–38"), ("SURAHS", "39–76"), ("SURAHS", "77–114"), ("JUZ", "1–30")]
    tab_width = (WIDTH - 2 * MARGIN) / len(labels)
    c.setLineWidth(0.45)
    c.setStrokeGray(0.64)
    c.line(MARGIN, 51, WIDTH - MARGIN, 51)
    for target, (section, numbers) in enumerate(labels, 1):
        left = MARGIN + (target - 1) * tab_width
        right = left + tab_width
        middle = (left + right) / 2
        c.setFillGray(0.13)
        _tracked(c, section, middle, 35, 7.2, 1.0, center=True)
        c.setFont("Times-Bold" if target == page_index else "Times-Roman", 13)
        c.drawCentredString(middle, 19.5, numbers)
        if target == page_index:
            c.rect(left + 3, 50.25, tab_width - 6, 1.5, fill=1, stroke=0)
        else:
            links.append(IndexLink(page_index, (left, 11, right, 51), "front", target))


def _arabic_name(c, font, text, left, right, middle):
    # Shape with the same DigitalKhatt font and HarfBuzz code as the source
    # headers, including all joining forms and vowel placements.
    direction, shaped = font.shape(text)
    pen = 0
    glyphs = []
    bounds = []
    for info, pos in shaped:
        if direction != "rtl" or not info.codepoint:
            raise ValueError(f"Unable to shape surah name {text!r}")
        x, y = pen + pos.x_offset, pos.y_offset
        pen += pos.x_advance
        extent = font.font.get_glyph_extents(info.codepoint)
        if extent and extent.width:
            x0, y1 = x + extent.x_bearing, y + extent.y_bearing
            bounds.append((x0, y1 + extent.height, x0 + extent.width, y1))
            glyphs.append((info.codepoint, x, y))
    x0 = min(b[0] for b in bounds)
    y0 = min(b[1] for b in bounds)
    x1 = max(b[2] for b in bounds)
    y1 = max(b[3] for b in bounds)
    scale = min(14 / font.upem, (right - left) / (x1 - x0), 18.3 / (y1 - y0))
    c.saveState()
    c.translate(right - x1 * scale, middle - (y0 + y1) * scale / 2)
    c.scale(scale, scale)
    for gid, x, y in glyphs:
        c.saveState()
        c.translate(x, y)
        c.addLiteral(path_ops(font.outline(gid)) + "\nf")
        c.restoreState()
    c.restoreState()


def _column_x(col):
    return MARGIN + col * (COLUMN_WIDTH + COLUMN_GAP)


def _surah_index(c, page_index, rows, font, links):
    _index_header(c, "Surah index", f"{rows[0]['number']}–{rows[-1]['number']}")
    name_size = 13
    for col in range(2):
        left = _column_x(col)
        right = left + COLUMN_WIDTH
        c.setFillGray(0.23)
        _tracked(c, "SURAH", left, 485, 7.7)
        c.setFont("Helvetica", 7.7)
        c.drawRightString(right, 485, "PAGE")
        for i, row in enumerate(rows[col * SURAHS_PER_COLUMN:(col + 1) * SURAHS_PER_COLUMN]):
            top = 477.5 - i * 21.6
            baseline = top - 15.1
            name, number = row["name_translit"], row["number"]
            c.setFillGray(0.20)
            c.setFont("Helvetica", 9.2)
            c.drawRightString(left + 15, baseline + 0.7, str(number))
            c.setFillGray(0.05)
            c.setFont("Times-Roman", name_size)
            c.drawString(left + 20, baseline, name)
            name_end = left + 20 + stringWidth(name, "Times-Roman", name_size)
            _arabic_name(c, font, row["name_ar_short"], name_end + 4, right - 22, top - 10.7)
            c.setFont("Helvetica", 10.1)
            c.drawRightString(right, baseline + 0.6, str(row["first_ayah_page"]))
            c.setStrokeGray(0.83)
            c.setLineWidth(0.35)
            c.line(left, top - 21.6, right, top - 21.6)
            links.append(IndexLink(page_index, (left - 1, top - 21.6, right + 1, top), "surah", number))
    _index_tabs(c, page_index, links)
    c.showPage()


def _juz_index(c, page_index, meta, links):
    _index_header(c, "Juz index", "1–30")
    names = {s["number"]: s["name_translit"] for s in meta["suras"]}
    for col in range(2):
        left = _column_x(col)
        right = left + COLUMN_WIDTH
        c.setFillGray(0.23)
        _tracked(c, "STARTING AYAH", left, 485, 7.7)
        c.setFont("Helvetica", 7.7)
        c.drawRightString(right, 485, "PAGE")
        for i, row in enumerate(meta["juz"][col * 15:(col + 1) * 15]):
            top = 478.5 - i * 27.5
            c.setFillGray(0.05)
            c.setFont("Times-Bold", 13)
            c.drawString(left, top - 11.5, f"Juz {row['number']}")
            c.setFont("Helvetica", 10)
            c.drawRightString(right, top - 12, str(row["page"]))
            c.setFillGray(0.20)
            c.setFont("Times-Roman", 11)
            c.drawString(left, top - 23.2, f"{names[row['sura']]}, ayah {row['ayah']}")
            c.setStrokeGray(0.83)
            c.setLineWidth(0.35)
            c.line(left, top - 27.5, right, top - 27.5)
            links.append(IndexLink(page_index, (left - 1, top - 27.5, right + 1, top), "juz", row["number"]))
    _index_tabs(c, page_index, links)
    c.showPage()


def render_frontmatter(output, meta, *, monochrome=False):
    """Write the five front pages; return the rectangles to link after assembly."""
    dest = fspath(output) if isinstance(output, PathLike) else output
    c = Canvas(dest, pagesize=READER_SIZE, pageCompression=1, invariant=1)
    c.setTitle("Digitalkhatt Mushaf")
    links = []
    _cover(c, monochrome)
    font = SourceFont(str(HEADER_FONT))
    for page_index in range(1, 4):
        start = (page_index - 1) * SURAHS_PER_PAGE
        _surah_index(c, page_index, meta["suras"][start:start + SURAHS_PER_PAGE], font, links)
    _juz_index(c, 4, meta, links)
    c.save()
    return links

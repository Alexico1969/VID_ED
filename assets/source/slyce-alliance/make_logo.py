"""Redraws the Slyce Alliance logo as clean outlines, from measurements of original.png.

    python make_logo.py

Writes logo.svg (units: original pixels x 6; paths use absolute M, L, C and Z only, which is all
build_stinger.py reads) and ship.png, the ship cut out of the original.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
K = 0.5523  # quarter circle as a cubic


def outline(points):
    """A closed path through (x, y[, radius]) corners, rounded where a radius is given."""
    n = len(points)
    segs = []
    for i in range(n):
        x, y, *r = points[i]
        r = r[0] if r else 0
        px, py = points[i - 1][:2]
        nx, ny = points[(i + 1) % n][:2]
        if not r:
            segs.append(((x, y), None))
            continue
        d0, d1 = math.dist((x, y), (px, py)), math.dist((x, y), (nx, ny))
        r0, r1 = min(r, d0 * 0.95), min(r, d1 * 0.95)
        a = (x + (px - x) * r0 / d0, y + (py - y) * r0 / d0)
        b = (x + (nx - x) * r1 / d1, y + (ny - y) * r1 / d1)
        c0 = (a[0] + (x - a[0]) * K, a[1] + (y - a[1]) * K)
        c1 = (b[0] + (x - b[0]) * K, b[1] + (y - b[1]) * K)
        segs.append((a, (c0, c1, b)))
    p = lambda q: f"{q[0]:.1f} {q[1]:.1f}"
    out = f"M{p(segs[0][0])}"
    for i, (a, curve) in enumerate(segs):
        if i:
            out += f"L{p(a)}"
        if curve:
            out += "C" + " ".join(p(q) for q in curve)
    return out + "Z"


paths = {}

# --- The S: two halves, the lower one the upper turned half a turn -------------------------
OUTER = [(80, 662), (80, 58, 530), (1470, 58, 35), (1470, 410, 35), (462, 410, 255), (462, 662)]
INNER = [(150, 603), (150, 118, 484), (1404, 118), (1404, 350), (403, 350, 250), (403, 603)]


def corner(points, dx=150, dy=120, turn=False):
    out = []
    for x, y, *r in points:
        if turn:
            x, y = 1550 - x, 1383 - y
        out.append((x + dx, y + dy, *r))
    return out


for name, turn in (("top", False), ("bottom", True)):
    paths[f"{name}-outer"] = outline(corner(OUTER, turn=turn))
    paths[f"{name}-inner"] = outline(corner(INNER, turn=turn))

# --- The lettering, on a 326 x 300 cell ----------------------------------------------------
s, b = 12, 66  # small and big corner radii
lens = lambda y: [(0, y, s), (326, y, s), (326, y + 82, b), (0, y + 82, b)]
GLYPHS = {
    "S": [[(0, 0, s), (326, 0, s), (326, 85, b), (78, 85), (78, 108), (326, 108, s), (326, 300, s),
           (0, 300, s), (0, 217, b), (249, 217), (249, 192), (0, 192, s)]],
    "L": [[(0, 0, s), (78, 0, s), (78, 217), (326, 217, s), (326, 300, b), (0, 300, s)]],
    "Y": [[(0, 0, s), (75, 0, s), (75, 38), (162, 131), (248, 38), (248, 0, s), (324, 0, s),
           (324, 78, s), (200, 208), (200, 300, s), (123, 300, s), (123, 208), (0, 78, s)]],
    "C": [[(0, 0, s), (326, 0, s), (326, 82, b), (0, 82, s)],
          [(0, 108, s), (80, 108, s), (80, 217, 16), (326, 217, s), (326, 300, b), (0, 300, b)]],
    "E": [lens(0), lens(108), lens(217)],
    "A": [lens(0), [(0, 108, s), (326, 108, s), (326, 300, s), (248, 300, s), (248, 190),
                    (78, 190), (78, 300, s), (0, 300, s)]],
    "I": [[(0, 0, s), (78, 0, s), (78, 300, s), (0, 300, s)]],
    "N": [[(0, 0, s), (97, 0, s), (254, 168), (254, 0, s), (336, 0, s), (336, 300, s), (266, 300, s),
           (133, 162), (133, 300, s), (50, 300, s), (50, 76)]],
}
ROWS = [
    ("SLYCE", [1717, 2236, 2760, 3277, 3798], 228, 1.5, 1.5),
    ("ALLIANCE", [1728, 2232, 2736, 3244, 3386, 3894, 4394, 4902], 964, 1.454, 1.4),
]
for row, (word, xs, y0, sx, sy) in enumerate(ROWS):
    for i, (ch, x0) in enumerate(zip(word, xs)):
        kx = sy if ch == "N" else sx
        paths[f"w{row}-{i}-{ch}"] = "".join(
            outline([(x0 + x * kx, y0 + y * sy, *[v * sy for v in r]) for x, y, *r in part])
            for part in GLYPHS[ch])

body = "\n".join(f'<path id="{k}" d="{d}"/>' for k, d in paths.items())
(HERE / "logo.svg").write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="220 160 6020 1310">\n{body}\n</svg>\n', newline="\n")

# --- The ship: cropped, enlarged and masked by hand ----------------------------------------
HULL = [(90, 560), (106, 370), (180, 290), (340, 224), (352, 245), (398, 235), (400, 172), (430, 132),
        (520, 88), (560, 108), (640, 104), (668, 76), (790, 76), (868, 76), (874, 110), (1000, 136),
        (1050, 148), (1080, 128), (1108, 160), (1110, 215), (1090, 312), (1027, 344), (988, 332),
        (988, 390), (964, 492), (918, 582), (862, 602), (832, 644), (778, 644), (776, 604), (742, 594),
        (658, 666), (478, 650), (472, 602), (420, 558), (330, 552), (207, 608), (92, 578)]
im = Image.open(HERE / "original.png").convert("RGB")
ship = im.crop((715, 35, 915, 155)).resize((1200, 720), Image.LANCZOS)
mask = Image.new("L", ship.size, 0)
ImageDraw.Draw(mask).polygon(HULL, fill=255)
ship.putalpha(mask.filter(ImageFilter.GaussianBlur(4)))
ship.save(HERE / "ship.png")
print("ok", len(paths))

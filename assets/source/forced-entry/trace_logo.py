"""Redraws the F0rced Entry logo as vector shapes from the 126 px original.

    pip install numpy pillow
    python trace_logo.py            (writes logo.svg)

The flame is fitted to the original's outline; the swords are drawn as geometry over it (they are too
dim against the background to trace cleanly) and mirrored. Units: original pixels x 8.
"""
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).parent
K = 8
im = Image.open(HERE / "original.png").convert("RGB")
W, H = im.size
g = im.getchannel("G").resize((W * K, H * K), Image.LANCZOS)  # the red background has no green
a = np.asarray(g, float)

# The flame darkens downwards, so the cut-off (half its brightness) follows the gradient.
rows = np.arange(a.shape[0]) / K
level = np.interp(rows, [5, 40, 72], [225, 160, 105])
mask = a > (level * 0.5)[:, None]
mask[int(71.8 * K):] = False
edge = mask & ~(np.roll(mask, 1, 0) & np.roll(mask, -1, 0) & np.roll(mask, 1, 1) & np.roll(mask, -1, 1))
ys, xs = np.nonzero(edge)
pts = np.stack([xs, ys], 1).astype(float) + 0.5
soft = np.asarray(Image.fromarray((mask * 255).astype("uint8")).filter(ImageFilter.GaussianBlur(6)), float)
gy, gx = np.gradient(soft)
inward = np.stack([gx[ys, xs], gy[ys, xs]], 1)
inward /= np.hypot(*inward.T)[:, None] + 1e-9

# Every tip and valley of the flame, clockwise from the bottom left (read off the original);
# each edge between two of them becomes one smooth curve fitted to the original's outline.
CORNERS = [(400, 572), (242, 326), (332, 378), (286, 220), (391, 286), (396, 103), (469, 247),
           (480, 42), (581, 288), (649, 190), (647, 332), (703, 250), (688, 384), (755, 360),
           (588, 570), (657, 441), (600, 472), (627, 381), (563, 418), (558, 312), (510, 405),
           (502, 275), (438, 416), (400, 360), (399, 448), (362, 398), (370, 476), (330, 464)]


def fit(p, q):
    """Control points of the cubic p..q closest to the outline between them."""
    p, q = np.array(p, float), np.array(q, float)
    d = q - p
    n = np.hypot(*d)
    u, v = d / n, np.array([-d[1], d[0]]) / n
    rel = pts - p
    t, off = rel @ u / n, rel @ v
    # Outline points beside the chord, away from the rounded-off corners, with the flame on the
    # right-hand side (going clockwise), so the far side of a narrow tongue isn't picked up.
    ok = (t > 0.12) & (t < 0.88) & (np.abs(off) < 0.27 * n) & (inward @ v > 0.35)
    t, off = t[ok], off[ok]
    for _ in range(4):  # drop points of neighbouring edges
        A = np.stack([3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2], 1)
        k, *_ = np.linalg.lstsq(np.vstack([A, np.eye(2) * 0.3]), np.append(off, [0, 0]), rcond=None)
        r = np.abs(A @ k - off)
        keep = r < max(3.0, 1.5 * np.median(r))
        t, off = t[keep], off[keep]
    return p + d / 3 + v * k[0], p + 2 * d / 3 + v * k[1]


flame = f"M{CORNERS[0][0]} {CORNERS[0][1]}"
for p, q in zip(CORNERS, CORNERS[1:] + CORNERS[:1]):
    c1, c2 = fit(p, q)
    flame += f"C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {q[0]} {q[1]}"
flame += "Z"

CX = 497.0  # mirror axis
# One sword: pommel at top left, point at bottom right. Built along its own axis (x = length).
P0, P1 = (143, 580), (871, 934)
L = math.dist(P0, P1)
ang = math.atan2(P1[1] - P0[1], P1[0] - P0[0])


def at(x, y):
    X = P0[0] + x * math.cos(ang) - y * math.sin(ang)
    Y = P0[1] + x * math.sin(ang) + y * math.cos(ang)
    return X, Y


def path(cmds, flip):
    out = ""
    for c in cmds:
        out += c[0]
        for x, y in c[1:]:
            X, Y = at(x, y)
            if flip:
                X = 2 * CX - X
            out += f"{X:.1f} {Y:.1f} "
    return out.strip()


def circle(r):
    k = r * 0.5523
    return [("M", (r, 0)), ("C", (r, k), (k, r), (0, r)), ("C", (-k, r), (-r, k), (-r, 0)),
            ("C", (-r, -k), (-k, -r), (0, -r)), ("C", (k, -r), (r, -k), (r, 0)), ("Z",)]


hilt = circle(21) + [("M", (10, -9)), ("L", (128, -14)), ("L", (128, 14)), ("L", (10, 9)), ("Z",)]
guard = [("M", (166, -87)), ("L", (178, -64)), ("C", (150, -52), (143, -28), (143, 0)),
         ("C", (143, 28), (150, 52), (178, 64)), ("L", (166, 87)),
         ("C", (126, 70), (117, 36), (117, 0)), ("C", (117, -36), (126, -70), (166, -87)), ("Z",)]
blade = [("M", (142, -29)), ("L", (680, -29)), ("C", (730, -26), (775, -14), (L, 0)),
         ("C", (775, 14), (730, 26), (680, 29)), ("L", (142, 29)), ("Z",)]

svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 30 794 920">']
svg.append(f'<path id="flame" d="{flame}"/>')
for name, flip in (("swordL", False), ("swordR", True)):
    svg.append(f'<g id="{name}">')
    for part, d in (("hilt", hilt), ("guard", guard), ("blade", blade)):
        svg.append(f'<path id="{name}-{part}" d="{path(d, flip)}"/>')
    svg.append("</g>")
svg.append("</svg>")
(HERE / "logo.svg").write_text("\n".join(svg) + "\n")
print("wrote logo.svg")

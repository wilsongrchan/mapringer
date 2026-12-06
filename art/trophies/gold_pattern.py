"""The gold ring's carved pattern, defined once and used by both the 2D drafts and the 3D build.

Like the reference: two branches rise from the bottom of the ring, one up each side, and meet at the top.
A main stem runs along the middle of the channel with a gentle wave; a thinner stem twines round it,
crossing over and under; short stalks branch off alternately, angled forwards and out towards the rims,
carrying leaves (stage 2) or berries; small tendrils curl off the twining stem.

Everything is built per branch in branch-local coordinates (x = distance along the branch at the
channel's middle, y = offset across the channel, + towards the outer rim), then mapped onto the ring.

Run this file to write the 2D draft:  python3 art/trophies/gold_pattern.py <stage 1|2> <out.svg>
"""
import math
import sys

TAU = 2 * math.pi
# the ring (same numbers as build.py's ring_gold)
RR = 0.8
R0, RI = RR, RR * 0.69
RMID, HALF = (R0 + RI) / 2, (R0 - RI) / 2
HW = HALF * 0.78            # half-width of the carved channel (the rims sit outside it)
LB = math.pi * RMID         # length of one branch (bottom to top)


def main_y(x):
    return 0.24 * HW * math.sin(TAU * 3 * x / LB)


def twine_y(x):
    return main_y(x) + 0.52 * HW * math.sin(TAU * 3.5 * x / LB + 0.9)


def tangent(fn, x, dx=1e-4):
    return math.atan2(fn(x + dx) - fn(x - dx), 2 * dx)


def pattern():
    """Branch-local motifs: stems [(pts, half_width, kind)], leaves [(centreline, half_width, layer)], berries [(x, y, r)]."""
    stems, leaves, berries, ticks = [], [], [], []
    n = 400
    xs = [LB * (0.015 + 0.975 * i / n) for i in range(n + 1)]
    stems.append(([(x, main_y(x)) for x in xs], 0.0055, "main"))
    # the twining stem, split into over / under runs at each crossing with the main stem
    tw = [(x, twine_y(x)) for x in xs]
    runs, cur, over = [], [tw[0]], True
    for (x0, y0), (x1, y1) in zip(tw[:-1], tw[1:]):
        cur.append((x1, y1))
        if (y0 - main_y(x0)) * (y1 - main_y(x1)) < 0:   # crossed the main stem
            runs.append((cur, over)); cur = [(x1, y1)]; over = not over
    runs.append((cur, over))
    for pts, ov in runs:
        stems.append((pts, 0.0035, "twine-over" if ov else "twine-under"))
    # leaf nodes: alternate sides, a short stalk forward and out, then the leaf
    nodes = 17
    for k in range(nodes):
        x0 = LB * (0.04 + 0.9 * k / (nodes - 1)); y0 = main_y(x0); t = tangent(main_y, x0)
        side = 1 if k % 2 == 0 else -1
        a = t + side * 0.62
        sl = 0.016
        sx, sy = x0 + sl * math.cos(a), y0 + sl * math.sin(a)
        stems.append(([(x0, y0), (sx, sy)], 0.0017, "stalk"))
        la = t + side * (0.48 + 0.06 * math.sin(k * 1.9))
        L = 0.104 - 0.01 * (k % 3 == 2)
        ticks.append(((sx, sy), la, L))
        cl = [(sx + L * j / 24 * math.cos(la) - 0.007 * side * math.sin(math.pi * j / 24) * math.sin(la),
               sy + L * j / 24 * math.sin(la) + 0.007 * side * math.sin(math.pi * j / 24) * math.cos(la)) for j in range(25)]
        leaves.append((cl, L * 0.16, k % 3))
        # berries on a stalk on the other side, every third node
        if k % 3 == 1:
            ba = t - side * 0.9
            bx, by = x0 + 0.017 * math.cos(ba), y0 + 0.017 * math.sin(ba)
            stems.append(([(x0, y0), (bx, by)], 0.0012, "stalk"))
            berries.append((bx, by, 0.0055))
            bx2, by2 = x0 + 0.012 * math.cos(ba + 0.7 * side), y0 + 0.012 * math.sin(ba + 0.7 * side)
            stems.append(([(x0, y0), (bx2, by2)], 0.0011, "stalk"))
            berries.append((bx2, by2, 0.0046))
    # small tendrils curling off the twining stem at every fourth crossing
    crossings = [pts[0] for pts, kind in [(p, k) for p, w, k in stems if k.startswith("twine")]][1:]
    for i, (cx, cy) in enumerate(crossings):
        if i % 2 != 1: continue
        sg = 1 if cy < 0 else -1
        pts = [(cx + 0.012 * j / 8, cy + sg * 0.012 * j / 8) for j in range(9)]
        ex, ey = pts[-1]; c0 = (ex + 0.004, ey)
        a0 = math.atan2(ey - c0[1], ex - c0[0])
        pts += [(c0[0] + 0.004 * (1 - j / 14) * math.cos(a0 - sg * TAU * 0.9 * j / 14),
                 c0[1] + 0.004 * (1 - j / 14) * math.sin(a0 - sg * TAU * 0.9 * j / 14)) for j in range(1, 15)]
        stems.append((pts, 0.0011, "tendril"))
    return stems, leaves, berries, ticks


def to_ring(x, y, side):
    """Branch-local (x, y) -> (theta, rho) on the ring; side +1 = right branch, -1 = left."""
    return -math.pi / 2 + side * x / RMID, RMID + y


# ---------------- 2D draft ----------------
def draft_svg(stage, path):
    stems, leaves, berries, ticks = pattern()
    S = 470 / RR; C = 520
    def P(x, y, side):
        th, rho = to_ring(x, y, side)
        return C + S * rho * math.cos(th), C - S * rho * math.sin(th)
    def poly(pts, side):
        return " ".join(f"{a:.1f},{b:.1f}" for a, b in (P(x, y, side) for x, y in pts))
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {2 * C} {2 * C}" width="{2 * C}" height="{2 * C}">',
           f'<rect width="100%" height="100%" fill="#56657a"/>',
           # the band, the channel and its rims
           f'<circle cx="{C}" cy="{C}" r="{S * (R0 + RI) / 2:.1f}" fill="none" stroke="#e9dcc0" stroke-width="{S * (R0 - RI):.1f}"/>',
           f'<circle cx="{C}" cy="{C}" r="{S * RMID:.1f}" fill="none" stroke="#dccca9" stroke-width="{S * 2 * HW:.1f}"/>']
    for rr in (RMID + HALF * 0.84, RMID - HALF * 0.84):
        out.append(f'<circle cx="{C}" cy="{C}" r="{S * rr:.1f}" fill="none" stroke="#f6eedb" stroke-width="{S * 0.012:.1f}"/>')
    for side in (1, -1):
        if stage == 1:
            for (sx, sy), la, L in ticks:   # where the leaves will go (faint)
                out.append(f'<polyline points="{poly([(sx, sy), (sx + L * math.cos(la), sy + L * math.sin(la))], side)}" fill="none" stroke="#a8936c" stroke-width="1.2" stroke-dasharray="3 3"/>')
        # under-runs first, then the main stem, then over-runs, so crossings read over / under
        order = {"twine-under": 0, "main": 1, "stalk": 2, "tendril": 2, "twine-over": 3}
        for pts, w, kind in sorted(stems, key=lambda s: order[s[2]]):
            col = "#5b3b12"
            if kind == "twine-over":
                out.append(f'<polyline points="{poly(pts, side)}" fill="none" stroke="#dccca9" stroke-width="{S * w * 2 + 3:.1f}" stroke-linecap="round"/>')
            out.append(f'<polyline points="{poly(pts, side)}" fill="none" stroke="{col}" stroke-width="{S * w * 2:.1f}" stroke-linecap="round" stroke-linejoin="round"/>')
        if stage >= 2:
            for cl, wd, layer in sorted(leaves, key=lambda l: l[2]):
                n = len(cl) - 1; left, right = [], []
                for i, (x, y) in enumerate(cl):
                    u = i / n; w_ = wd * math.sin(math.pi * u) ** 0.75 * (1 - 0.25 * u)
                    x0, y0 = cl[max(0, i - 1)]; x1, y1 = cl[min(n, i + 1)]; dx, dy = x1 - x0, y1 - y0; l = math.hypot(dx, dy) or 1
                    left.append((x - dy / l * w_, y + dx / l * w_)); right.append((x + dy / l * w_, y - dx / l * w_))
                out.append(f'<polygon points="{poly(left + right[::-1], side)}" fill="#c9a24e" stroke="#5b3b12" stroke-width="1.4"/>')
                out.append(f'<polyline points="{poly(cl[1:-2], side)}" fill="none" stroke="#5b3b12" stroke-width="1"/>')
        for bx, by, r in berries:
            x_, y_ = P(bx, by, side)
            out.append(f'<circle cx="{x_:.1f}" cy="{y_:.1f}" r="{S * r:.1f}" fill="#e0b85a" stroke="#5b3b12" stroke-width="1.4"/>')
    out.append("</svg>")
    open(path, "w").write("\n".join(out))


if __name__ == "__main__":
    draft_svg(int(sys.argv[1]), sys.argv[2])

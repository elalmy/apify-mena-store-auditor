"""Generates a crisp 256x256 dark-navy & gold geometric Actor icon (4x supersampled)."""

import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT_PATH = Path(__file__).resolve().parent.parent / "store-assets" / "icon-256.png"
SCALE = 4
SIZE = 256 * SCALE  # 1024x1024 supersampled canvas


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_color(c1, c2, t: float):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(lerp(c1[i], c2[i], t))) for i in range(len(c1)))


def draw_star(draw: ImageDraw.ImageDraw, cx: float, cy: float, r_outer: float, r_inner: float, fill):
    pts = []
    for i in range(8):
        angle = -math.pi / 2 + i * (math.pi / 4)
        r = r_outer if i % 2 == 0 else r_inner
        pts.append((cx + math.cos(angle) * r, cy + math.sin(angle) * r))
    draw.polygon(pts, fill=fill)


def regular_polygon(cx: float, cy: float, radius: float, sides: int, rotation_rad: float = 0.0):
    return [
        (
            cx + math.cos(rotation_rad + i * 2 * math.pi / sides) * radius,
            cy + math.sin(rotation_rad + i * 2 * math.pi / sides) * radius,
        )
        for i in range(sides)
    ]


def main():
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    # 1. Background gradient (deep navy to midnight slate-blue)
    bg = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    px = bg.load()
    top_col = (15, 29, 64, 255)      # #0F1D40
    bot_col = (7, 13, 30, 255)       # #070D1E
    glow_col = (34, 58, 112, 255)    # subtle center glow
    cx = SIZE * 0.46
    cy = SIZE * 0.40
    max_d = SIZE * 0.62

    for y in range(SIZE):
        ty = y / (SIZE - 1)
        base = lerp_color(top_col, bot_col, ty)
        dy = y - cy
        for x in range(SIZE):
            dx = x - cx
            dist = math.hypot(dx, dy)
            g = max(0.0, 1.0 - dist / max_d)
            g = g * g * 0.55
            px[x, y] = lerp_color(base, glow_col, g)

    # Rounded-square alpha mask (Apify Store uses square/rounded cards; gentle corners look crisp)
    mask = Image.new("L", (SIZE, SIZE), 0)
    mdraw = ImageDraw.Draw(mask)
    corner_r = int(SIZE * 0.19)
    mdraw.rounded_rectangle([0, 0, SIZE - 1, SIZE - 1], radius=corner_r, fill=255)

    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    canvas.paste(bg, (0, 0), mask)

    overlay = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    gold_bright = (246, 217, 134, 255)  # #F6D986
    gold_mid = (214, 170, 62, 255)      # #D6AA3E
    gold_deep = (158, 118, 32, 255)     # #9E7620
    gold_soft = (214, 170, 62, 72)
    gold_faint = (246, 217, 134, 26)
    navy_inner = (10, 20, 44, 235)

    # 2. Subtle geometric framing & faint Rub-el-Hizb-inspired 8-point star watermark
    pad = int(SIZE * 0.048)
    draw.rounded_rectangle(
        [pad, pad, SIZE - pad, SIZE - pad],
        radius=int(SIZE * 0.155),
        outline=gold_soft,
        width=int(SIZE * 0.009),
    )

    sq1 = regular_polygon(SIZE / 2, SIZE / 2, SIZE * 0.37, 4, math.pi / 4)
    sq2 = regular_polygon(SIZE / 2, SIZE / 2, SIZE * 0.37, 4, 0.0)
    draw.polygon(sq1, outline=gold_faint)
    draw.polygon(sq2, outline=gold_faint)
    for ring_pts in (sq1, sq2):
        draw.line(ring_pts + [ring_pts[0]], fill=gold_faint, width=int(SIZE * 0.007))

    # 3. Magnifying-lens handle (bottom-right)
    lens_cx = SIZE * 0.46
    lens_cy = SIZE * 0.47
    lens_r = SIZE * 0.275
    angle = math.radians(45)
    hx1 = lens_cx + math.cos(angle) * (lens_r + SIZE * 0.008)
    hy1 = lens_cy + math.sin(angle) * (lens_r + SIZE * 0.008)
    hx2 = lens_cx + math.cos(angle) * (lens_r + SIZE * 0.185)
    hy2 = lens_cy + math.sin(angle) * (lens_r + SIZE * 0.185)

    # Handle shadow
    draw.line([(hx1, hy1 + 10), (hx2, hy2 + 10)], fill=(4, 8, 20, 170), width=int(SIZE * 0.072), joint="curve")
    # Handle outer & rounded endcaps
    hw = int(SIZE * 0.068)
    draw.line([(hx1, hy1), (hx2, hy2)], fill=gold_deep, width=hw)
    r_cap = hw / 2
    draw.ellipse([hx1 - r_cap, hy1 - r_cap, hx1 + r_cap, hy1 + r_cap], fill=gold_deep)
    draw.ellipse([hx2 - r_cap, hy2 - r_cap, hx2 + r_cap, hy2 + r_cap], fill=gold_deep)
    # Handle inner bright bevel
    hw_in = int(SIZE * 0.044)
    draw.line([(hx1, hy1), (hx2, hy2)], fill=gold_mid, width=hw_in)
    r_cap_in = hw_in / 2
    draw.ellipse([hx1 - r_cap_in, hy1 - r_cap_in, hx1 + r_cap_in, hy1 + r_cap_in], fill=gold_mid)
    draw.ellipse([hx2 - r_cap_in, hy2 - r_cap_in, hx2 + r_cap_in, hy2 + r_cap_in], fill=gold_mid)
    # Collar ring
    cx_col = lerp(hx1, hx2, 0.24)
    cy_col = lerp(hy1, hy2, 0.24)
    px_d = -math.sin(angle) * (hw * 0.42)
    py_d = math.cos(angle) * (hw * 0.42)
    draw.line([(cx_col - px_d, cy_col - py_d), (cx_col + px_d, cy_col + py_d)], fill=gold_bright, width=int(SIZE * 0.014))

    # 4. Outer lens drop shadow & dark glass fill
    draw.ellipse(
        [lens_cx - lens_r - 12, lens_cy - lens_r + 12, lens_cx + lens_r + 12, lens_cy + lens_r + 36],
        fill=(3, 7, 18, 150),
    )
    draw.ellipse(
        [lens_cx - lens_r, lens_cy - lens_r, lens_cx + lens_r, lens_cy + lens_r],
        fill=navy_inner,
    )

    # Subtle inner radial ring inside lens
    inner_ring_r = lens_r * 0.80
    draw.ellipse(
        [lens_cx - inner_ring_r, lens_cy - inner_ring_r, lens_cx + inner_ring_r, lens_cy + inner_ring_r],
        outline=(214, 170, 62, 55),
        width=int(SIZE * 0.007),
    )

    # 5. Inside lens: minimal ascending 3-bar audit chart + baseline (crisp & iconic)
    bar_w = SIZE * 0.064
    gap = SIZE * 0.036
    base_y = lens_cy + lens_r * 0.44
    heights = [lens_r * 0.36, lens_r * 0.58, lens_r * 0.82]
    colors = [gold_mid, gold_mid, gold_bright]
    total_w = 3 * bar_w + 2 * gap
    start_x = lens_cx - total_w / 2

    # Baseline tick
    draw.rounded_rectangle(
        [start_x - SIZE * 0.025, base_y + SIZE * 0.012, start_x + total_w + SIZE * 0.025, base_y + SIZE * 0.028],
        radius=int(SIZE * 0.008),
        fill=(214, 170, 62, 160),
    )

    for i, (h, col) in enumerate(zip(heights, colors)):
        bx1 = start_x + i * (bar_w + gap)
        bx2 = bx1 + bar_w
        by1 = base_y - h
        by2 = base_y
        draw.rounded_rectangle([bx1, by1, bx2, by2], radius=int(SIZE * 0.014), fill=col)

    # 6. Bold gold lens ring with crisp top-left highlight arc (rounded endcaps)
    ring_w = int(SIZE * 0.044)
    draw.ellipse(
        [lens_cx - lens_r, lens_cy - lens_r, lens_cx + lens_r, lens_cy + lens_r],
        outline=gold_deep,
        width=ring_w,
    )
    mid_offset = int(ring_w * 0.14)
    draw.ellipse(
        [lens_cx - lens_r + mid_offset, lens_cy - lens_r + mid_offset, lens_cx + lens_r - mid_offset, lens_cy + lens_r - mid_offset],
        outline=gold_mid,
        width=ring_w - 2 * mid_offset,
    )
    arc_w = int(ring_w * 0.34)
    arc_inset = int((ring_w - arc_w) / 2)
    arc_r = lens_r - ring_w / 2
    a_start, a_end = 205, 310
    draw.arc(
        [lens_cx - lens_r + arc_inset, lens_cy - lens_r + arc_inset, lens_cx + lens_r - arc_inset, lens_cy + lens_r - arc_inset],
        start=a_start,
        end=a_end,
        fill=gold_bright,
        width=arc_w,
    )
    for deg in (a_start, a_end):
        rad = math.radians(deg)
        ex = lens_cx + math.cos(rad) * arc_r
        ey = lens_cy + math.sin(rad) * arc_r
        er = arc_w / 2
        draw.ellipse([ex - er, ey - er, ex + er, ey + er], fill=gold_bright)

    # 7. Crisp 4-point AI spark accents (top-right of lens + tiny companions)
    draw_star(draw, SIZE * 0.775, SIZE * 0.215, SIZE * 0.090, SIZE * 0.023, gold_bright)
    draw_star(draw, SIZE * 0.655, SIZE * 0.148, SIZE * 0.036, SIZE * 0.010, gold_mid)
    draw_star(draw, SIZE * 0.855, SIZE * 0.335, SIZE * 0.028, SIZE * 0.008, gold_mid)

    # Composite and downsample with LANCZOS for crisp anti-aliasing
    composed = Image.alpha_composite(canvas, overlay)
    final_img = composed.resize((256, 256), Image.Resampling.LANCZOS)
    final_img.save(OUT_PATH, format="PNG", optimize=True)
    print(f"Saved icon: {OUT_PATH} ({final_img.size[0]}x{final_img.size[1]}, {OUT_PATH.stat().st_size} bytes)")


if __name__ == "__main__":
    main()

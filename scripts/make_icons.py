#!/usr/bin/env python3
"""Generates every app icon from navilogofinal.png (the pearl-and-hairline-wings logo from the
Navi redesign). Re-run after changing the logo; the outputs
are committed, so nothing at build time needs Python. Needs Pillow (`pip install pillow`).

    python3 scripts/make_icons.py

Desktop: build/icon.{png,icns,ico}, which electron-builder picks up from build/ by default, and
which src/main/index.ts sets as the dock icon when run unpackaged (`npm start`).
Android: an adaptive icon (night background, fairy foreground, monochrome layer for themed
icons) plus the legacy square and round PNGs for launchers that ignore adaptive icons.
"""

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / "navilogofinal.png"
DESKTOP = ROOT / "build"
RES = ROOT / "android" / "app" / "src" / "main" / "res"

# Night sky she glows against: the logo is pale and translucent, so it needs a dark field.
TOP = (38, 52, 99)
BOTTOM = (12, 17, 38)
GLOW = (150, 190, 255)
ANDROID_BG = "#1A2346"


def fairy() -> Image.Image:
    """The logo cropped to its visible pixels."""
    im = Image.open(LOGO).convert("RGBA")
    return im.crop(im.getchannel("A").getbbox())


def gradient(size: int) -> Image.Image:
    g = Image.new("RGBA", (size, size))
    d = ImageDraw.Draw(g)
    for y in range(size):
        t = y / (size - 1)
        d.line([(0, y), (size, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)) + (255,))
    return g


def glow(size: int, radius: float, alpha: int) -> Image.Image:
    """A soft halo centred in a size×size layer."""
    layer = Image.new("RGBA", (size, size), GLOW + (0,))
    mask = Image.new("L", (size, size), 0)
    c, r = size / 2, radius
    ImageDraw.Draw(mask).ellipse([c - r, c - r, c + r, c + r], fill=alpha)
    layer.putalpha(mask.filter(ImageFilter.GaussianBlur(radius * 0.45)))
    return layer


def place(canvas: Image.Image, art: Image.Image, box: int) -> None:
    """Scales art to fit a box×box square and centres it on the canvas."""
    scale = box / max(art.size)
    art = art.resize((round(art.width * scale), round(art.height * scale)), Image.LANCZOS)
    canvas.alpha_composite(art, ((canvas.width - art.width) // 2, (canvas.height - art.height) // 2))


def tile(size: int, mask: Image.Image, art: float = 0.74) -> Image.Image:
    """Background, halo and fairy (art × size tall), cut to mask (same size)."""
    t = gradient(size)
    t.alpha_composite(glow(size, size * 0.26, 110))
    place(t, fairy(), round(size * art))
    t.putalpha(ImageChops.multiply(t.getchannel("A"), mask))
    return t


def rounded(size: int, inset: int, radius: int) -> Image.Image:
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([inset, inset, size - 1 - inset, size - 1 - inset], radius, fill=255)
    return m


def desktop() -> None:
    DESKTOP.mkdir(exist_ok=True)
    # macOS Big Sur grid: an 824pt body in a 1024pt canvas, corner radius ~185, with a drop shadow.
    size, body = 1024, 824
    inset = (size - body) // 2
    shape = rounded(size, inset, 185)
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow.putalpha(shape.point(lambda a: a * 0.45).filter(ImageFilter.GaussianBlur(14)))
    icon.alpha_composite(shadow, (0, 12))
    icon.alpha_composite(tile(size, shape, art=body / size * 0.76))
    icon.save(DESKTOP / "icon.png")
    icon.save(DESKTOP / "icon.icns")
    icon.save(DESKTOP / "icon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])


def android() -> None:
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    art = fairy()
    silhouette = Image.new("RGBA", art.size, (255, 255, 255, 0))
    # Only the opaque parts: the wing outlines and the pearl. The translucent wing fill and glow
    # would otherwise merge into one solid blob in a themed (single-colour) icon.
    silhouette.putalpha(art.getchannel("A").point(lambda a: 255 if a > 200 else 0))
    for name, k in densities.items():
        out = RES / f"mipmap-{name}"
        out.mkdir(parents=True, exist_ok=True)
        # Adaptive layers are 108dp; only the central 66dp circle is guaranteed visible.
        fg = round(108 * k)
        for layer, src, extra in (("foreground", art, True), ("monochrome", silhouette, False)):
            img = Image.new("RGBA", (fg, fg), (0, 0, 0, 0))
            if extra:
                img.alpha_composite(glow(fg, fg * 0.22, 90))
            place(img, src, round(66 * k * 1.05))
            img.save(out / f"ic_launcher_{layer}.png")
        # Legacy icons are 48dp.
        leg = round(48 * k)
        tile(leg * 4, rounded(leg * 4, 0, leg * 4 // 6)).resize((leg, leg), Image.LANCZOS).save(out / "ic_launcher.png")
        circle = Image.new("L", (leg * 4, leg * 4), 0)
        ImageDraw.Draw(circle).ellipse([0, 0, leg * 4 - 1, leg * 4 - 1], fill=255)
        tile(leg * 4, circle).resize((leg, leg), Image.LANCZOS).save(out / "ic_launcher_round.png")

    anydpi = RES / "mipmap-anydpi-v26"
    anydpi.mkdir(exist_ok=True)
    xml = """<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/make_icons.py. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
"""
    for name in ("ic_launcher", "ic_launcher_round"):
        (anydpi / f"{name}.xml").write_text(xml)
    (RES / "values" / "ic_launcher_background.xml").write_text(
        f"""<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/make_icons.py. -->
<resources>
    <color name="ic_launcher_background">{ANDROID_BG}</color>
</resources>
"""
    )


if __name__ == "__main__":
    desktop()
    android()
    print("icons written")

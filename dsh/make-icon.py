"""Build the Freefall taskbar icon from the same mark used by icon.svg.

The SVG paths are sampled here so the generated .ico stays deterministic and
does not depend on a browser, Inkscape, or an online image service.
"""
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw

VIEW = 38
SCALE = 1024 / VIEW

PATHS = [
    ("#F0FAF6", "M5,21 C7.8,12.4 14,5 23.7,5 L35,5 C31.3,9.9 27.6,12.2 21.6,12.2 L17.5,12.2 C12.1,12.2 8.3,16.2 5,21 Z"),
    ("#72DCC2", "M3,34 C6.1,25.8 10.3,15.5 19.4,15.5 L28.9,15.5 C26.2,19.5 23,21.8 18.6,21.8 L17.4,21.8 C14.7,21.8 12.9,23.7 10.6,26.7 C8.2,29.9 5.9,32.3 3,34 Z"),
]


def sample_path(data: str):
    tokens = re.findall(r"[MLCZ]|-?\d+(?:\.\d+)?", data)
    i = 0
    points = []
    current = None
    while i < len(tokens):
        cmd = tokens[i]
        i += 1
        if cmd in ("M", "L"):
            x, y = float(tokens[i]), float(tokens[i + 1])
            i += 2
            current = (x, y)
            points.append(current)
        elif cmd == "C":
            x1, y1, x2, y2, x3, y3 = map(float, tokens[i:i + 6])
            i += 6
            x0, y0 = current
            for step in range(1, 21):
                t = step / 20
                u = 1 - t
                x = u**3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t**3 * x3
                y = u**3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t**3 * y3
                points.append((x, y))
            current = (x3, y3)
        elif cmd == "Z":
            points.append(points[0])
    return points


def render():
    size = round(VIEW * SCALE)
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        (0, 0, size - 1, size - 1),
        radius=round(10 * SCALE),
        fill="#172B2A",
    )
    for color, data in PATHS:
        polygon = [
            ((2 + x * 0.895) * SCALE, (2 + y * 0.895) * SCALE)
            for x, y in sample_path(data)
        ]
        draw.polygon(polygon, fill=color)
    return image.resize((256, 256), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    out = Path(__file__).with_name("freefall.ico")
    image = render()
    image.save(out, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)])
    print(out)

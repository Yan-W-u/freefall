"""Build the Freefall taskbar icon from the sibling icon.svg.

The SVG paths are sampled here so the generated .ico stays deterministic and
does not depend on a browser, Inkscape, or an online image service.
"""
import re
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageDraw

VIEW = 38
SCALE = 1024 / VIEW
SVG = Path(__file__).with_name("icon.svg")
OUT = Path(__file__).with_name("freefall.ico")
TOKEN = re.compile(r"[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?")
CURVE_STEPS = 20


def sample_path(data: str):
    """Sample SVG path commands into polygons (M, L, C, Q, H, V, Z)."""
    tokens = TOKEN.findall(data)
    i = 0
    command = None
    current = (0.0, 0.0)
    start = current
    points = []
    polygons = []

    def take(count):
        nonlocal i
        values = []
        for _ in range(count):
            if i >= len(tokens) or tokens[i].isalpha():
                raise ValueError(f"SVG path command {command} needs {count} numbers")
            values.append(float(tokens[i]))
            i += 1
        return values

    while i < len(tokens):
        token = tokens[i]
        if token.isalpha():
            command = token
            i += 1
            if command == "Z":
                if not points:
                    raise ValueError("SVG path close without a subpath")
                points.append(start)
                polygons.append(points)
                points = []
                current = start
                command = None
                continue
            if command not in ("M", "L", "C", "Q", "H", "V"):
                raise ValueError(f"Unsupported SVG path command: {command}")

        if command == "M":
            x, y = take(2)
            if points:
                polygons.append(points)
            current = (x, y)
            start = current
            points = [current]
            command = "L"  # Additional coordinate pairs after M are line-tos.
        elif command == "L":
            x, y = take(2)
            current = (x, y)
            points.append(current)
        elif command == "H":
            (x,) = take(1)
            current = (x, current[1])
            points.append(current)
        elif command == "V":
            (y,) = take(1)
            current = (current[0], y)
            points.append(current)
        elif command == "Q":
            x1, y1, x2, y2 = take(4)
            x0, y0 = current
            for step in range(1, CURVE_STEPS + 1):
                t = step / CURVE_STEPS
                u = 1 - t
                points.append((
                    u * u * x0 + 2 * u * t * x1 + t * t * x2,
                    u * u * y0 + 2 * u * t * y1 + t * t * y2,
                ))
            current = (x2, y2)
        elif command == "C":
            x1, y1, x2, y2, x3, y3 = take(6)
            x0, y0 = current
            for step in range(1, CURVE_STEPS + 1):
                t = step / CURVE_STEPS
                u = 1 - t
                points.append((
                    u**3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t**3 * x3,
                    u**3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t**3 * y3,
                ))
            current = (x3, y3)
        else:
            raise ValueError(f"Missing SVG path command before {token}")

    if points:
        polygons.append(points)
    return polygons


def load_paths(svg: Path = SVG):
    """Read filled path data and colors from the icon SVG."""
    root = ElementTree.parse(svg).getroot()
    paths = []
    for element in root.iter():
        if element.tag.rsplit("}", 1)[-1] != "path":
            continue
        data = element.get("d")
        if not data:
            continue
        color = element.get("fill")
        if color is None:
            style = re.search(r"(?:^|;)\s*fill\s*:\s*([^;]+)", element.get("style", ""))
            color = style.group(1).strip() if style else None
        if color is None or color.lower() == "none":
            continue
        paths.append((color, data))
    if not paths:
        raise ValueError(f"No filled paths found in {svg}")
    return paths


def render():
    size = round(VIEW * SCALE)
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        (0, 0, size - 1, size - 1),
        radius=round(10 * SCALE),
        fill="#1B1630",
    )
    for color, data in load_paths():
        for contour in sample_path(data):
            polygon = [(x * SCALE, y * SCALE) for x, y in contour]
            draw.polygon(polygon, fill=color)
    return image.resize((256, 256), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    image = render()
    image.save(OUT, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)])
    print(OUT)

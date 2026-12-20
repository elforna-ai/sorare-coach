"""Genera le icone dell'app (stella dorata su sfondo viola) senza librerie esterne."""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def dentro_stella(x, y, r_est, r_int, punte=5):
    ang = math.atan2(y, x) + math.pi / 2
    d = math.hypot(x, y)
    settore = 2 * math.pi / punte
    a = (ang % settore) - settore / 2  # -s/2..s/2, 0 = punta
    # raggio del bordo della stella lungo questa direzione (interpolazione tra punta e incavo)
    t = abs(a) / (settore / 2)
    p1 = (r_est, 0.0)
    p2 = (r_int * math.cos(settore / 2), r_int * math.sin(settore / 2))
    # intersezione del raggio con il segmento p1-p2
    dx, dy = math.cos(abs(a)), math.sin(abs(a))
    ex, ey = p2[0] - p1[0], p2[1] - p1[1]
    den = dx * ey - dy * ex
    s = (p1[0] * ey - p1[1] * ex) / den if den else r_est
    return d <= s + 0 * t


def png(path, n):
    rows = []
    for y in range(n):
        row = bytearray([0])
        for x in range(n):
            t = (x + y) / (2 * n)
            r, g, b = int(70 - 30 * t), int(45 - 20 * t), int(150 - 60 * t)
            if dentro_stella(x - n / 2, y - n / 2 - n * 0.02, n * 0.36, n * 0.15):
                r, g, b = 255, 207, 74
            row += bytes((r, g, b))
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)

    def chunk(tag, dati):
        return struct.pack(">I", len(dati)) + tag + dati + struct.pack(">I", zlib.crc32(tag + dati) & 0xFFFFFFFF)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0))
                + chunk(b"IDAT", raw) + chunk(b"IEND", b""))


if __name__ == "__main__":
    for n in (180, 512):
        png(os.path.join(ROOT, "app", f"icon-{n}.png"), n)

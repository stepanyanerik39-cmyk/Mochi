/**
 * Generates the downloadable zero-dependency Mochi Code CLI (Node.js 18+),
 * the standalone Python Tkinter transparent desktop overlay mascot (overlay.py),
 * and clean macOS/Linux + Windows installer scripts.
 */

function escapeSingleQuoteSh(value: string): string {
  return value.replace(/'/g, "'\\''");
}

function escapeSingleQuotePs(value: string): string {
  return value.replace(/'/g, "''");
}

export function getInstallShSource(serverUrl: string): string {
  const safeUrl = escapeSingleQuoteSh(serverUrl);
  return `#!/usr/bin/env bash
set -euo pipefail

SERVER_URL='${safeUrl}'
INSTALL_DIR="$HOME/.mochi-code"
BIN_DIR="$HOME/.local/bin"

if ! command -v node >/dev/null 2>&1; then
  echo "Mochi Code needs Node.js 18+. Install it from https://nodejs.org and re-run."
  exit 1
fi

mkdir -p "$INSTALL_DIR" "$BIN_DIR"

echo "Downloading Mochi Code..."
curl -fsSL "$SERVER_URL/api/mochi-code/mochi-code.mjs" -o "$INSTALL_DIR/mochi-code.mjs"
curl -fsSL "$SERVER_URL/api/mochi-code/overlay.py" -o "$INSTALL_DIR/overlay.py"
chmod +x "$INSTALL_DIR/mochi-code.mjs"

cat > "$BIN_DIR/mochi" <<EOF
#!/usr/bin/env bash
MOCHI_SERVER="\${MOCHI_SERVER:-$SERVER_URL}" exec node "$INSTALL_DIR/mochi-code.mjs" "\$@"
EOF
chmod +x "$BIN_DIR/mochi"

echo ""
echo "Installed Mochi Code to $INSTALL_DIR"
echo "Launcher created at $BIN_DIR/mochi"

case ":\$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo ""
    echo "Add $BIN_DIR to your PATH (then restart your terminal):"
    echo "  export PATH=\\"\\$HOME/.local/bin:\\$PATH\\""
    ;;
esac

echo ""
echo "Quick start:"
echo "  cd your-project && mochi        # interactive arrow-key menu + coding agent"
echo "  mochi fly                       # spawn flying Mochi on your desktop"
echo "  mochi screen                    # ask Mochi about your screen"
`;
}

export function getInstallPs1Source(serverUrl: string): string {
  const safeUrl = escapeSingleQuotePs(serverUrl);
  return `$ErrorActionPreference = "Stop"

$ServerUrl = '${safeUrl}'
$InstallDir = Join-Path $env:USERPROFILE ".mochi-code"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Mochi Code needs Node.js 18+. Install it from https://nodejs.org and re-run." -ForegroundColor Yellow
  exit 1
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Write-Host "Downloading Mochi Code..." -ForegroundColor Cyan
Invoke-WebRequest -UseBasicParsing -Uri "$ServerUrl/api/mochi-code/mochi-code.mjs" -OutFile (Join-Path $InstallDir "mochi-code.mjs")
Invoke-WebRequest -UseBasicParsing -Uri "$ServerUrl/api/mochi-code/overlay.py" -OutFile (Join-Path $InstallDir "overlay.py")

$CmdPath = Join-Path $InstallDir "mochi.cmd"
$CmdContent = "@echo off\`r\`nif not defined MOCHI_SERVER set MOCHI_SERVER=$ServerUrl\`r\`nnode \`"%~dp0mochi-code.mjs\`" %*\`r\`n"
Set-Content -Path $CmdPath -Value $CmdContent -Encoding ASCII

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath -or -not ($UserPath.Split(';') -contains $InstallDir)) {
  $NewPath = if ($UserPath) { "$UserPath;$InstallDir" } else { $InstallDir }
  [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
  $env:Path = "$env:Path;$InstallDir"
  Write-Host "Added $InstallDir to your User PATH." -ForegroundColor Green
}

Write-Host ""
Write-Host "Installed Mochi Code!" -ForegroundColor Green
Write-Host "Restart your terminal, then run:"
Write-Host "  cd your-project"
Write-Host "  mochi          # interactive arrow-key menu + coding agent"
Write-Host "  mochi fly      # spawn flying Mochi on your desktop"
Write-Host "  mochi screen   # ask Mochi about your screen"
`;
}

export function getMochiOverlayPySource(): string {
  return `#!/usr/bin/env python3
# MOCHI_OVERLAY_VERSION=12
"""
Mochi Desktop Overlay v12 — borderless, transparent, always-on-top matte plushy Halo Mochi.
Pure Python 3 standard library only:
  • Windows: Per-Monitor DPI aware + true 32-bit premultiplied BGRA UpdateLayeredWindow
             (zero colorkey stair-steps, zero blurry DPI stretch)
  • macOS:   Native Apple CoreGraphics Retina vector halo + rounded capsule pill eyes
  • Linux:   SDF anti-aliased RGBA PNG sprites
Features:
  • Mochi's own independent orange desktop cursor (glides, points & ripples without hijacking your mouse)
  • Live Pilot Mode right inside the floating popup (clicks, selects, pastes multi-line code, runs hotkeys)
  • Animated hollow spotlight highlights over regions Mochi spots on your screen
  • Safe ~/Desktop app saving with inline Save / Skip / Open buttons
  • Adjustable size (right-click → Size, mouse wheel, or terminal /scale)
  • Click Mochi to toggle the compact chat bubble right underneath it
"""

import argparse
import base64
import ctypes
import hmac
import json
import math
import os
import platform
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.server import BaseHTTPRequestHandler, HTTPServer

SYSTEM = platform.system()
OVERLAY_VERSION = 12
PREFS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "overlay-prefs.json")
DEFAULT_USER_SCALE = 0.70
MIN_USER_SCALE = 0.45
MAX_USER_SCALE = 1.40


def clamp_scale(val) -> float:
    try:
        s = float(val)
    except (TypeError, ValueError):
        return DEFAULT_USER_SCALE
    return max(MIN_USER_SCALE, min(MAX_USER_SCALE, round(s, 2)))


def load_overlay_prefs() -> dict:
    try:
        with open(PREFS_PATH, "r", encoding="utf-8") as fh:
            data = json.load(fh)
            if isinstance(data, dict):
                return data
    except (OSError, ValueError):
        pass
    return {"scale": DEFAULT_USER_SCALE}


def save_overlay_prefs(prefs: dict):
    try:
        os.makedirs(os.path.dirname(PREFS_PATH), exist_ok=True)
        with open(PREFS_PATH, "w", encoding="utf-8") as fh:
            json.dump(prefs, fh)
    except OSError:
        pass


def enable_windows_dpi_awareness() -> float:
    """Enable Per-Monitor DPI awareness on Windows BEFORE creating Tk root."""
    if SYSTEM != "Windows":
        return 1.0
    try:
        shcore = ctypes.windll.shcore
        try:
            shcore.SetProcessDpiAwareness(2)
        except Exception:
            shcore.SetProcessDpiAwareness(1)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    try:
        dpi = ctypes.windll.user32.GetDpiForSystem()
        return max(1.0, min(2.25, float(dpi) / 96.0))
    except Exception:
        return 1.0


WIN_DPI_SCALE = enable_windows_dpi_awareness()

try:
    import tkinter as tk
except ImportError:
    sys.stderr.write(
        "Mochi Desktop Overlay needs Python tkinter.\\n"
        "  macOS: brew install python-tk\\n"
        "  Ubuntu/Debian: sudo apt install python3-tk\\n"
        "  Windows: re-run Python installer with 'tcl/tk and IDLE' checked.\\n"
    )
    sys.stderr.flush()
    raise SystemExit(2)

BG_KEY = "#010203"

CORAL_HEX = "#fb923c"
RIM_HEX = "#fed7aa"
HALO_HEX = "#fcd34d"
EYE_HEX = "#111113"
BUBBLE_BG = "#141418"
BUBBLE_BORDER = "#3f3f46"
BUBBLE_FG = "#f4f4f5"

CORAL_RGB = (251, 146, 60)
RIM_RGB = (254, 215, 170)
HALO_RGB = (252, 211, 77)
EYE_RGB = (17, 17, 19)
PALE_RGB = (253, 230, 138)

# Proportions matched to MochiAvatar.tsx (zero shadows, zero gloss, -24° angled halo)
WIN_W = 216
WIN_H = 196
SPRITE_W = 216
SPRITE_H = 168
CORE_R = 52.0
HALO_RX = 80.0
HALO_RY = 23.5
HALO_TILT_DEG = -24.0
HALO_STROKE = 6.8
RIM_STROKE = 3.0
UI_FONT = "Helvetica Neue" if SYSTEM == "Darwin" else "Segoe UI" if SYSTEM == "Windows" else "Helvetica"


def clamp01(v: float) -> float:
    if v <= 0.0:
        return 0.0
    if v >= 1.0:
        return 1.0
    return v


def encode_png_rgba(width: int, height: int, pixels: bytearray) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        start = y * stride
        raw.extend(pixels[start : start + stride])
    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\\x89PNG\\r\\n\\x1a\\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 6))
        + chunk(b"IEND", b"")
    )


def blend_over(dst, src_rgb, src_a: float):
    dr, dg, db, da = dst
    sa = clamp01(src_a)
    if sa <= 0.0:
        return dst
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    r = (src_rgb[0] * sa + dr * da * (1.0 - sa)) / out_a
    g = (src_rgb[1] * sa + dg * da * (1.0 - sa)) / out_a
    b = (src_rgb[2] * sa + db * da * (1.0 - sa)) / out_a
    return (r, g, b, out_a)


def sample_ellipse_segments(rx: float, ry: float, tilt_deg: float, start_deg: float, end_deg: float, steps: int = 64):
    rad = math.radians(tilt_deg)
    ct, st = math.cos(rad), math.sin(rad)
    pts = []
    for i in range(steps + 1):
        a = math.radians(start_deg + (end_deg - start_deg) * (i / steps))
        lx = rx * math.cos(a)
        ly = ry * math.sin(a)
        pts.append((lx * ct - ly * st, lx * st + ly * ct))
    return [(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) for i in range(len(pts) - 1)]


def min_dist_to_segments(px: float, py: float, segs) -> float:
    best_sq = 1e18
    for x1, y1, x2, y2 in segs:
        vx = x2 - x1
        vy = y2 - y1
        denom = vx * vx + vy * vy
        if denom < 1e-9:
            dx = px - x1
            dy = py - y1
        else:
            t = ((px - x1) * vx + (py - y1) * vy) / denom
            if t < 0.0:
                t = 0.0
            elif t > 1.0:
                t = 1.0
            dx = px - (x1 + t * vx)
            dy = py - (y1 + t * vy)
        d2 = dx * dx + dy * dy
        if d2 < best_sq:
            best_sq = d2
    return math.sqrt(best_sq)


def sdf_capsule(px: float, py: float, cx: float, cy: float, half_len: float, radius: float, rot_deg: float) -> float:
    rad = math.radians(rot_deg)
    ct, st = math.cos(rad), math.sin(rad)
    dx = px - cx
    dy = py - cy
    lx = dx * ct + dy * st
    ly = -dx * st + dy * ct
    ly_clamped = max(-half_len, min(half_len, ly))
    return math.hypot(lx, ly - ly_clamped) - radius


def build_mochi_body_png(colorkey_mode: bool, scale: float = 1.0) -> bytes:
    """Renders crisp SDF anti-aliased matte plush Mochi (back halo + core + rim + front halo)."""
    w = max(48, int(round(SPRITE_W * scale)))
    h = max(40, int(round(SPRITE_H * scale)))
    cx, cy = w * 0.5, h * 0.5
    halo_rx, halo_ry = HALO_RX * scale, HALO_RY * scale
    core_r = CORE_R * scale
    back_segs = sample_ellipse_segments(halo_rx, halo_ry, HALO_TILT_DEG, 180.0, 360.0, 44)
    front_segs = sample_ellipse_segments(halo_rx, halo_ry, HALO_TILT_DEG, 0.0, 180.0, 44)
    half_halo = HALO_STROKE * scale * 0.5
    half_rim = RIM_STROKE * scale * 0.5
    core_outer = core_r + half_rim
    core_inner = core_r - half_rim
    rad = math.radians(HALO_TILT_DEG)
    ct, st = math.cos(rad), math.sin(rad)
    inv_rx = 1.0 / halo_rx
    inv_ry = 1.0 / halo_ry

    pixels = bytearray(w * h * 4)
    idx = 0
    for y in range(h):
        dy = (y + 0.5) - cy
        for x in range(w):
            dx = (x + 0.5) - cx
            dist_c = math.hypot(dx, dy)
            col = (0.0, 0.0, 0.0, 0.0)

            # Fast rotated ellipse ring check — skip 64-segment loop far from the halo
            lx = dx * ct + dy * st
            ly = -dx * st + dy * ct
            er = math.hypot(lx * inv_rx, ly * inv_ry)
            near_halo = 0.72 < er < 1.24

            if near_halo:
                db = min_dist_to_segments(dx, dy, back_segs) - half_halo
                if db < 1.0:
                    col = blend_over(col, HALO_RGB, clamp01(0.5 - db) * 0.90)

            # Soft matte plush Coral Core + warm peach rim (zero shadows, zero gloss)
            if dist_c < core_outer + 1.2:
                fill_a = clamp01(0.5 - (dist_c - core_inner))
                col = blend_over(col, CORAL_RGB, fill_a)
                rim_d = abs(dist_c - core_r) - half_rim
                rim_a = clamp01(0.5 - rim_d)
                col = blend_over(col, RIM_RGB, rim_a)

            if near_halo:
                df = min_dist_to_segments(dx, dy, front_segs) - half_halo
                if df < 1.0:
                    col = blend_over(col, HALO_RGB, clamp01(0.5 - df))

            r, g, b, a = col
            if colorkey_mode:
                if a < 0.42:
                    a = 0.0
                    r = g = b = 0.0
                else:
                    a = 1.0
            pixels[idx] = int(round(max(0.0, min(255.0, r))))
            pixels[idx + 1] = int(round(max(0.0, min(255.0, g))))
            pixels[idx + 2] = int(round(max(0.0, min(255.0, b))))
            pixels[idx + 3] = int(round(max(0.0, min(255.0, a * 255.0))))
            idx += 4
    return encode_png_rgba(w, h, pixels)


def build_eyes_png(kind: str, colorkey_mode: bool, scale: float = 1.0) -> bytes:
    """Renders silky anti-aliased symmetrical eyes (neutral pill, happy ^ ^, or blink)."""
    w = max(20, int(round(58 * scale)))
    h = max(12, int(round(36 * scale)))
    cx, cy = w * 0.5, h * 0.5
    sep = 11.8 * scale
    pixels = bytearray(w * h * 4)

    happy_left = []
    happy_right = []
    if kind == "happy":
        for side_cx, target in [(cx - sep, happy_left), (cx + sep, happy_right)]:
            pts = []
            for i in range(21):
                u = i / 20.0
                x0, y0 = side_cx - 6.8 * scale, cy + 4.0 * scale
                x1, y1 = side_cx, cy - 8.2 * scale
                x2, y2 = side_cx + 6.8 * scale, cy + 4.0 * scale
                px = (1 - u) ** 2 * x0 + 2 * (1 - u) * u * x1 + u ** 2 * x2
                py = (1 - u) ** 2 * y0 + 2 * (1 - u) * u * y1 + u ** 2 * y2
                pts.append((px, py))
            for i in range(len(pts) - 1):
                target.append((pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))

    idx = 0
    for y in range(h):
        py = y + 0.5
        for x in range(w):
            px = x + 0.5
            if kind == "happy":
                d1 = min_dist_to_segments(px, py, happy_left) - 2.35 * scale
                d2 = min_dist_to_segments(px, py, happy_right) - 2.35 * scale
                ea = clamp01(0.5 - min(d1, d2))
            elif kind == "blink":
                d1 = sdf_capsule(px, py, cx - sep, cy + 0.5 * scale, 4.2 * scale, 1.55 * scale, 90.0)
                d2 = sdf_capsule(px, py, cx + sep, cy + 0.5 * scale, 4.2 * scale, 1.55 * scale, 90.0)
                ea = clamp01(0.5 - min(d1, d2))
            else:
                d1 = sdf_capsule(px, py, cx - sep, cy, 4.8 * scale, 4.75 * scale, 5.0)
                d2 = sdf_capsule(px, py, cx + sep, cy, 4.8 * scale, 4.75 * scale, -5.0)
                ea = clamp01(0.5 - min(d1, d2))

            if colorkey_mode:
                # Blend directly over CORAL inside the face sphere for 100% smooth AA on Windows
                if ea <= 0.01:
                    pixels[idx] = pixels[idx + 1] = pixels[idx + 2] = pixels[idx + 3] = 0
                else:
                    r = CORAL_RGB[0] * (1.0 - ea) + EYE_RGB[0] * ea
                    g = CORAL_RGB[1] * (1.0 - ea) + EYE_RGB[1] * ea
                    b = CORAL_RGB[2] * (1.0 - ea) + EYE_RGB[2] * ea
                    pixels[idx] = int(round(r))
                    pixels[idx + 1] = int(round(g))
                    pixels[idx + 2] = int(round(b))
                    pixels[idx + 3] = 255
            else:
                pixels[idx] = EYE_RGB[0]
                pixels[idx + 1] = EYE_RGB[1]
                pixels[idx + 2] = EYE_RGB[2]
                pixels[idx + 3] = int(round(ea * 255.0))
            idx += 4
    return encode_png_rgba(w, h, pixels)


def build_bead_png(radius: float, fill_rgb, rim_rgb, colorkey_mode: bool, scale: float = 1.0) -> bytes:
    r_px = max(1.5, radius * scale)
    size = int(math.ceil(r_px * 2.0 + 4.0 * scale))
    c = size * 0.5
    pixels = bytearray(size * size * 4)
    idx = 0
    for y in range(size):
        dy = (y + 0.5) - c
        for x in range(size):
            dx = (x + 0.5) - c
            d = math.hypot(dx, dy)
            col = (0.0, 0.0, 0.0, 0.0)
            outer_a = clamp01(0.5 - (d - (r_px + 0.9 * scale)))
            if outer_a > 0.0:
                col = blend_over(col, rim_rgb, outer_a)
                inner_a = clamp01(0.5 - (d - (r_px - 0.8 * scale)))
                col = blend_over(col, fill_rgb, inner_a)
            r, g, b, a = col
            if colorkey_mode:
                if a < 0.45:
                    a = 0.0
                    r = g = b = 0.0
                else:
                    a = 1.0
            pixels[idx] = int(round(r))
            pixels[idx + 1] = int(round(g))
            pixels[idx + 2] = int(round(b))
            pixels[idx + 3] = int(round(a * 255.0))
            idx += 4
    return encode_png_rgba(size, size, pixels)


def rounded_rect_points(x1, y1, x2, y2, r):
    return [
        x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r,
        x2, y2 - r, x2, y2, x2 - r, y2, x1 + r, y2,
        x1, y2, x1, y2 - r, x1, y1 + r, x1, y1,
    ]


def rotated_ellipse_points(cx, cy, rx, ry, tilt_deg, start_deg, end_deg, steps=72):
    rad = math.radians(tilt_deg)
    ct, st = math.cos(rad), math.sin(rad)
    pts = []
    for i in range(steps + 1):
        a = math.radians(start_deg + (end_deg - start_deg) * (i / steps))
        lx = rx * math.cos(a)
        ly = ry * math.sin(a)
        pts.extend([cx + lx * ct - ly * st, cy + lx * st + ly * ct])
    return pts


def rotated_capsule_polygon(cx, cy, w, h, tilt_deg, steps=10):
    """Smooth rounded pill eye polygon for crisp Retina vector rendering on macOS."""
    r = w * 0.5
    half_straight = max(0.0, (h - w) * 0.5)
    rad = math.radians(tilt_deg)
    ct, st = math.cos(rad), math.sin(rad)
    pts = []
    # Top semicircle (180..360 deg)
    for i in range(steps + 1):
        a = math.pi + math.pi * (i / steps)
        lx = r * math.cos(a)
        ly = -half_straight + r * math.sin(a)
        pts.extend([cx + lx * ct - ly * st, cy + lx * st + ly * ct])
    # Bottom semicircle (0..180 deg)
    for i in range(steps + 1):
        a = math.pi * (i / steps)
        lx = r * math.cos(a)
        ly = half_straight + r * math.sin(a)
        pts.extend([cx + lx * ct - ly * st, cy + lx * st + ly * ct])
    return pts


def render_body_rgba(w: int, h: int, scale: float) -> bytearray:
    cx, cy = w * 0.5, h * 0.5
    core_r = CORE_R * scale
    rim_half = (RIM_STROKE * 0.5) * scale
    halo_rx = HALO_RX * scale
    halo_ry = HALO_RY * scale
    halo_half = (HALO_STROKE * 0.5) * scale
    core_outer = core_r + rim_half
    core_inner = core_r - rim_half
    rad = math.radians(HALO_TILT_DEG)
    ct, st = math.cos(rad), math.sin(rad)
    inv_rx, inv_ry = 1.0 / halo_rx, 1.0 / halo_ry
    back_segs = sample_ellipse_segments(halo_rx, halo_ry, HALO_TILT_DEG, 180.0, 360.0, 56)
    front_segs = sample_ellipse_segments(halo_rx, halo_ry, HALO_TILT_DEG, 0.0, 180.0, 56)
    pixels = bytearray(w * h * 4)
    idx = 0
    for y in range(h):
        dy = (y + 0.5) - cy
        for x in range(w):
            dx = (x + 0.5) - cx
            dist_c = math.hypot(dx, dy)
            col = (0.0, 0.0, 0.0, 0.0)
            lx = dx * ct + dy * st
            ly = -dx * st + dy * ct
            er = math.hypot(lx * inv_rx, ly * inv_ry)
            near_halo = 0.72 < er < 1.24
            if near_halo:
                db = min_dist_to_segments(dx, dy, back_segs) - halo_half
                if db < 1.0:
                    col = blend_over(col, HALO_RGB, clamp01(0.5 - db) * 0.92)
            if dist_c < core_outer + 1.2:
                fill_a = clamp01(0.5 - (dist_c - core_inner))
                col = blend_over(col, CORAL_RGB, fill_a)
                rim_a = clamp01(0.5 - (abs(dist_c - core_r) - rim_half))
                col = blend_over(col, RIM_RGB, rim_a)
            if near_halo:
                df = min_dist_to_segments(dx, dy, front_segs) - halo_half
                if df < 1.0:
                    col = blend_over(col, HALO_RGB, clamp01(0.5 - df))
            r, g, b, a = col
            pixels[idx] = int(round(max(0.0, min(255.0, r))))
            pixels[idx + 1] = int(round(max(0.0, min(255.0, g))))
            pixels[idx + 2] = int(round(max(0.0, min(255.0, b))))
            pixels[idx + 3] = int(round(max(0.0, min(255.0, a * 255.0))))
            idx += 4
    return pixels


def render_eyes_rgba(kind: str, scale: float):
    w = int(round(62 * scale))
    h = int(round(40 * scale))
    cx, cy = w * 0.5, h * 0.5
    sep = 13.0 * scale
    pixels = bytearray(w * h * 4)
    happy_left, happy_right = [], []
    if kind == "happy":
        for side_cx, target in [(cx - sep, happy_left), (cx + sep, happy_right)]:
            pts = []
            for i in range(25):
                u = i / 24.0
                x0, y0 = side_cx - 7.5 * scale, cy + 4.4 * scale
                x1, y1 = side_cx, cy - 8.8 * scale
                x2, y2 = side_cx + 7.5 * scale, cy + 4.4 * scale
                pts.append(((1 - u) ** 2 * x0 + 2 * (1 - u) * u * x1 + u ** 2 * x2,
                            (1 - u) ** 2 * y0 + 2 * (1 - u) * u * y1 + u ** 2 * y2))
            for i in range(len(pts) - 1):
                target.append((pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))
    idx = 0
    for y in range(h):
        py = y + 0.5
        for x in range(w):
            px = x + 0.5
            if kind == "happy":
                d = min(min_dist_to_segments(px, py, happy_left), min_dist_to_segments(px, py, happy_right)) - 2.6 * scale
                ea = clamp01(0.5 - d)
            elif kind == "blink":
                d = min(sdf_capsule(px, py, cx - sep, cy + 0.5 * scale, 4.6 * scale, 1.7 * scale, 90.0),
                        sdf_capsule(px, py, cx + sep, cy + 0.5 * scale, 4.6 * scale, 1.7 * scale, 90.0))
                ea = clamp01(0.5 - d)
            else:
                d = min(sdf_capsule(px, py, cx - sep, cy, 5.2 * scale, 5.2 * scale, 5.0),
                        sdf_capsule(px, py, cx + sep, cy, 5.2 * scale, 5.2 * scale, -5.0))
                ea = clamp01(0.5 - d)
            pixels[idx] = EYE_RGB[0]
            pixels[idx + 1] = EYE_RGB[1]
            pixels[idx + 2] = EYE_RGB[2]
            pixels[idx + 3] = int(round(ea * 255.0))
            idx += 4
    return w, h, pixels


def render_bead_rgba(radius: float, fill_rgb, rim_rgb, scale: float):
    r_px = radius * scale
    size = int(math.ceil(r_px * 2.0 + 4.0 * scale))
    c = size * 0.5
    pixels = bytearray(size * size * 4)
    idx = 0
    for y in range(size):
        dy = (y + 0.5) - c
        for x in range(size):
            dx = (x + 0.5) - c
            d = math.hypot(dx, dy)
            col = (0.0, 0.0, 0.0, 0.0)
            oa = clamp01(0.5 - (d - (r_px + 1.0 * scale)))
            if oa > 0.0:
                col = blend_over(col, rim_rgb, oa)
                ia = clamp01(0.5 - (d - (r_px - 0.85 * scale)))
                col = blend_over(col, fill_rgb, ia)
            r, g, b, a = col
            pixels[idx] = int(round(r))
            pixels[idx + 1] = int(round(g))
            pixels[idx + 2] = int(round(b))
            pixels[idx + 3] = int(round(a * 255.0))
            idx += 4
    return size, size, pixels


def blit_premul_bgra(dst: bytearray, dw: int, dh: int, src: bytearray, sw: int, sh: int, ox: int, oy: int):
    """Alpha-composite straight RGBA sprite onto premultiplied BGRA frame buffer."""
    x0 = max(0, ox)
    y0 = max(0, oy)
    x1 = min(dw, ox + sw)
    y1 = min(dh, oy + sh)
    if x1 <= x0 or y1 <= y0:
        return
    for y in range(y0, y1):
        sy = y - oy
        di = (y * dw + x0) * 4
        si = (sy * sw + (x0 - ox)) * 4
        for _ in range(x1 - x0):
            sa = src[si + 3]
            if sa > 0:
                if sa == 255:
                    dst[di] = src[si + 2]
                    dst[di + 1] = src[si + 1]
                    dst[di + 2] = src[si]
                    dst[di + 3] = 255
                else:
                    inv = 255 - sa
                    sb = (src[si + 2] * sa) // 255
                    sg = (src[si + 1] * sa) // 255
                    sr = (src[si] * sa) // 255
                    dst[di] = sb + (dst[di] * inv) // 255
                    dst[di + 1] = sg + (dst[di + 1] * inv) // 255
                    dst[di + 2] = sr + (dst[di + 2] * inv) // 255
                    dst[di + 3] = sa + (dst[di + 3] * inv) // 255
            di += 4
            si += 4


def rgba_to_premul_bgra(src: bytearray) -> bytes:
    out = bytearray(len(src))
    for i in range(0, len(src), 4):
        a = src[i + 3]
        out[i] = (src[i + 2] * a) // 255
        out[i + 1] = (src[i + 1] * a) // 255
        out[i + 2] = (src[i] * a) // 255
        out[i + 3] = a
    return bytes(out)


class Win32LayeredRenderer:
    """True 32-bit premultiplied BGRA desktop window on Windows (zero jagged colorkey edges!)."""

    def __init__(self, hwnd: int, w: int, h: int):
        from ctypes import wintypes

        self.w = w
        self.h = h
        self.hwnd = hwnd
        self.user32 = ctypes.windll.user32
        self.gdi32 = ctypes.windll.gdi32

        class POINT(ctypes.Structure):
            _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]

        class SIZE(ctypes.Structure):
            _fields_ = [("cx", wintypes.LONG), ("cy", wintypes.LONG)]

        class BLENDFUNCTION(ctypes.Structure):
            _fields_ = [
                ("BlendOp", wintypes.BYTE),
                ("BlendFlags", wintypes.BYTE),
                ("SourceConstantAlpha", wintypes.BYTE),
                ("AlphaFormat", wintypes.BYTE),
            ]

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD),
                ("biWidth", wintypes.LONG),
                ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD),
                ("biBitCount", wintypes.WORD),
                ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD),
                ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG),
                ("biClrUsed", wintypes.DWORD),
                ("biClrImportant", wintypes.DWORD),
            ]

        class BITMAPINFO(ctypes.Structure):
            _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wintypes.DWORD * 3)]

        self.POINT = POINT
        self.SIZE = SIZE
        self.blend = BLENDFUNCTION(0, 0, 255, 1)  # AC_SRC_OVER, AC_SRC_ALPHA
        self.size = SIZE(w, h)
        self.pt_src = POINT(0, 0)

        GetWindowLong = getattr(self.user32, "GetWindowLongPtrW", self.user32.GetWindowLongW)
        SetWindowLong = getattr(self.user32, "SetWindowLongPtrW", self.user32.SetWindowLongW)
        GetWindowLong.argtypes = [wintypes.HWND, ctypes.c_int]
        GetWindowLong.restype = ctypes.c_ssize_t
        SetWindowLong.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
        SetWindowLong.restype = ctypes.c_ssize_t

        ex = GetWindowLong(hwnd, -20)
        SetWindowLong(hwnd, -20, ex | 0x00080000)  # WS_EX_LAYERED

        self.user32.GetDC.argtypes = [wintypes.HWND]
        self.user32.GetDC.restype = wintypes.HDC
        self.user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
        self.gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
        self.gdi32.CreateCompatibleDC.restype = wintypes.HDC
        self.gdi32.DeleteDC.argtypes = [wintypes.HDC]
        self.gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
        self.gdi32.SelectObject.restype = wintypes.HGDIOBJ
        self.gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
        self.gdi32.CreateDIBSection.argtypes = [
            wintypes.HDC, ctypes.POINTER(BITMAPINFO), wintypes.UINT,
            ctypes.POINTER(ctypes.c_void_p), wintypes.HANDLE, wintypes.DWORD,
        ]
        self.gdi32.CreateDIBSection.restype = wintypes.HBITMAP
        self.user32.UpdateLayeredWindow.argtypes = [
            wintypes.HWND, wintypes.HDC, ctypes.POINTER(POINT), ctypes.POINTER(SIZE),
            wintypes.HDC, ctypes.POINTER(POINT), wintypes.DWORD,
            ctypes.POINTER(BLENDFUNCTION), wintypes.DWORD,
        ]
        self.user32.UpdateLayeredWindow.restype = wintypes.BOOL

        self.screen_dc = self.user32.GetDC(None)
        self.mem_dc = self.gdi32.CreateCompatibleDC(self.screen_dc)
        bmi = BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = w
        bmi.bmiHeader.biHeight = -h  # top-down DIB
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = 0
        bmi.bmiHeader.biSizeImage = w * h * 4
        self.bits = ctypes.c_void_p()
        self.hbmp = self.gdi32.CreateDIBSection(
            self.screen_dc, ctypes.byref(bmi), 0, ctypes.byref(self.bits), None, 0
        )
        if not self.hbmp or not self.bits.value:
            raise RuntimeError("CreateDIBSection failed")
        self.old_obj = self.gdi32.SelectObject(self.mem_dc, self.hbmp)

    def present(self, bgra: bytes, x: int, y: int):
        ctypes.memmove(self.bits, bgra, self.w * self.h * 4)
        pt_dst = self.POINT(int(x), int(y))
        self.user32.UpdateLayeredWindow(
            self.hwnd, self.screen_dc, ctypes.byref(pt_dst), ctypes.byref(self.size),
            self.mem_dc, ctypes.byref(self.pt_src), 0, ctypes.byref(self.blend), 2  # ULW_ALPHA
        )

    def close(self):
        try:
            self.gdi32.SelectObject(self.mem_dc, self.old_obj)
            self.gdi32.DeleteObject(self.hbmp)
            self.gdi32.DeleteDC(self.mem_dc)
            self.user32.ReleaseDC(None, self.screen_dc)
        except Exception:
            pass


def validate_server_url(raw_url: str) -> str:
    url = str(raw_url or "").strip().rstrip("/")
    if not url:
        return ""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    return url


def is_pilot_request(text: str) -> bool:
    s = (text or "").strip().lower()
    if not s:
        return False
    if s.startswith(("/pilot", "/control", "/click", "/type")):
        return True
    if ("save " in s or "put " in s or "create " in s or "build " in s) and "desktop" in s and not any(
        w in s for w in ("editor", "page", "browser", "window", "box", "vscode", "vs code", "codepen", "here", "into ")
    ):
        return False
    if s.endswith("?") and not any(w in s for w in ("click", "type", "write it", "write the code", "press", "scroll", "open ")):
        return False
    cues = (
        "write the code", "write code here", "write code in", "write code on", "write code into",
        "write it here", "write it in", "put the code", "paste the code", "paste it", "type the code",
        "type code", "type this", "type it", "type here", "type in ", "fill this", "fill the ",
        "click ", "double click", "double-click", "right click", "right-click", "press ", "scroll ",
        "control my pc", "take control", "use your mouse", "do it for me", "run it", "hit run",
        "open chrome", "open youtube", "open notepad", "open vscode", "open vs code", "open browser",
        "open calculator", "go to ", "search for ", "enter the code", "select all", "submit it",
        "fix it here", "fix it on", "edit this page", "write in this", "write on this",
        "нажми", "кликни", "введи", "вставь", "напечатай", "прокрути", "открой ",
        "напиши код здесь", "напиши код в ", "напиши код на ", "напиши код тут", "напиши здесь",
        "управляй", "сделай сам", "контроль",
    )
    return any(c in s for c in cues)


def is_action_build_request(text: str) -> bool:
    s = (text or "").strip().lower()
    if not s:
        return False
    if is_pilot_request(s):
        return False
    explicit_screen = (
        "on my screen", "see my screen", "look at my screen", "read my screen",
        "what do you see", "what's on my screen", "whats on my screen",
        "на экране", "видишь экран", "посмотри на экран",
    )
    if any(w in s for w in explicit_screen):
        return False
    if "put " in s and "desktop" in s:
        return True
    if "save " in s and "desktop" in s:
        return True
    if s.startswith(("why ", "what ", "how ", "who ", "when ", "where ", "which ", "did ", "do ", "does ", "can you explain", "почему ", "как ", "что ", "зачем ")):
        return False
    if s.endswith("?"):
        return False
    starts = (
        "build ", "create ", "make ", "generate ", "scaffold ", "write ",
        "построй ", "создай ", "сделай ", "напиши ",
    )
    return s.startswith(starts)


def should_capture_screen(text: str) -> bool:
    q = (text or "").lower()
    if not q.strip():
        return False
    if is_action_build_request(q):
        return False
    cues = (
        "screen", "see", "look", "watch", "page", "tab", "window",
        "wallpaper", "monitor", "browser", "website", "which one", "pick",
        "compare", "cheaper", "price", "rating", "review", "popup",
        "read this", "explain this", "what is this", "what's on", "whats on",
        "what's this", "whats this", "this error", "on this", "wildberries",
        "ozon", "chess", "screenshot", "photo", "image", "picture", "chart", "graph",
        "экран", "видишь", "посмотри", "глянь", "выбрать", "какой", "какая",
        "лучше", "дешевле", "здесь", "тут", "что тут", "что это", "страниц", "окн",
    )
    return any(cue in q for cue in cues)


def is_explicit_screen_ask(text: str) -> bool:
    q = (text or "").lower()
    cues = (
        "on my screen", "see my screen", "look at my screen", "read my screen",
        "my screen", "what do you see", "what's on screen", "whats on screen",
        "на экране", "видишь экран", "посмотри на экран",
    )
    return any(cue in q for cue in cues)


def capture_screen_base64() -> str:
    stamp = f"{os.getpid()}-{int(time.time() * 1000)}"
    tmp_jpg = os.path.join(tempfile.gettempdir(), f"mochi-screen-{stamp}.jpg")
    tmp_png = os.path.join(tempfile.gettempdir(), f"mochi-screen-{stamp}.png")
    out_path = tmp_jpg
    try:
        if SYSTEM == "Darwin":
            try:
                subprocess.run(["screencapture", "-x", "-t", "jpg", tmp_jpg], check=True, timeout=10, capture_output=True)
                out_path = tmp_jpg
            except (FileNotFoundError, subprocess.CalledProcessError):
                subprocess.run(["screencapture", "-x", "-t", "png", tmp_png], check=True, timeout=10, capture_output=True)
                out_path = tmp_png
        elif SYSTEM == "Windows":
            safe_out = tmp_jpg.replace(chr(39), chr(39) * 2)
            ps = (
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; "
                "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class MochiDpi { [DllImport(\\\"user32.dll\\\")] public static extern bool SetProcessDPIAware(); }'; "
                "[void][MochiDpi]::SetProcessDPIAware(); "
                "$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; "
                "$bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); "
                "$g=[System.Drawing.Graphics]::FromImage($bmp); "
                "$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size); "
                "$g.Dispose(); "
                "$out=$bmp; "
                "if ($bmp.Width -gt 1600) { "
                "$nh=[int][Math]::Round($bmp.Height * (1600.0 / $bmp.Width)); "
                "$out=New-Object System.Drawing.Bitmap(1600,$nh); "
                "$g2=[System.Drawing.Graphics]::FromImage($out); "
                "$g2.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; "
                "$g2.DrawImage($bmp,0,0,1600,$nh); $g2.Dispose(); "
                "} "
                "$enc=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1; "
                "$ep=New-Object System.Drawing.Imaging.EncoderParameters(1); "
                "$ep.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality,82L); "
                f"$out.Save('{safe_out}',$enc,$ep); "
                "if ($out -ne $bmp) { $out.Dispose() } $bmp.Dispose();"
            )
            subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, timeout=14, capture_output=True)
            out_path = tmp_jpg
        else:
            ok = False
            for cmd, cand in (
                (["scrot", "-q", "80", "-o", tmp_jpg], tmp_jpg),
                (["scrot", "-o", tmp_png], tmp_png),
                (["gnome-screenshot", "-f", tmp_png], tmp_png),
            ):
                try:
                    subprocess.run(cmd, check=True, timeout=10, capture_output=True)
                    if os.path.exists(cand) and os.path.getsize(cand) >= 100:
                        out_path = cand
                        ok = True
                        break
                except (FileNotFoundError, subprocess.CalledProcessError):
                    continue
            if not ok:
                raise RuntimeError("Install scrot or gnome-screenshot to share your screen on Linux.")
        if not os.path.exists(out_path) or os.path.getsize(out_path) < 100:
            raise RuntimeError("PERMISSION_DENIED: Screen capture was blocked. Enable Screen Recording permission in device settings.")
        with open(out_path, "rb") as fh:
            data = fh.read()
        if len(data) > 9_000_000:
            raise RuntimeError("IMAGE_TOO_LARGE: Screen image is too large to send.")
        return base64.b64encode(data).decode("ascii")
    finally:
        for p in (tmp_jpg, tmp_png):
            try:
                if os.path.exists(p):
                    os.remove(p)
            except OSError:
                pass


HL_COLORS = {
    "amber": ("#fbbf24", "#fde68a", "#261704"),
    "teal": ("#2dd4bf", "#99f6e4", "#042422"),
    "coral": ("#fb923c", "#fed7aa", "#2a1205"),
}


def get_desktop_dir() -> str:
    return os.path.realpath(os.path.join(os.path.expanduser("~"), "Desktop"))


def normalize_desktop_rel(rel_path: str) -> str:
    raw = str(rel_path or "").strip().replace("\\\\", "/")
    if not raw:
        return ""
    while raw.startswith("./"):
        raw = raw[2:]
    low = raw.lower()
    for prefix in ("~/desktop/", "/desktop/", "desktop/"):
        if low.startswith(prefix):
            raw = raw[len(prefix):]
            break
    else:
        return ""
    raw = raw.lstrip("/")
    if not raw or ":" in raw:
        return ""
    parts = [p for p in raw.split("/") if p and p != "."]
    if not parts or any(p == ".." for p in parts):
        return ""
    return "/".join(parts)


def resolve_desktop_path(rel_path: str):
    clean = normalize_desktop_rel(rel_path)
    if not clean:
        raise ValueError(f"Blocked path outside Desktop: {rel_path}")
    desk = get_desktop_dir()
    full = os.path.realpath(os.path.join(desk, *clean.split("/")))
    if full != desk and not full.startswith(desk + os.sep):
        raise ValueError(f"Blocked path outside Desktop: {rel_path}")
    return full, clean


def open_path_in_browser(target_path: str) -> bool:
    if not target_path or not os.path.exists(target_path):
        return False
    try:
        if SYSTEM == "Darwin":
            subprocess.Popen(["open", target_path])
        elif SYSTEM == "Windows":
            os.startfile(target_path)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", target_path])
        return True
    except Exception:
        return False


def sanitize_highlights(raw_items):
    if not isinstance(raw_items, list):
        return []
    out = []
    for item in raw_items[:4]:
        if not isinstance(item, dict):
            continue
        try:
            x1 = max(0.0, min(999.0, float(item.get("x1", 0))))
            y1 = max(0.0, min(999.0, float(item.get("y1", 0))))
            x2 = max(0.0, min(1000.0, float(item.get("x2", 0))))
            y2 = max(0.0, min(1000.0, float(item.get("y2", 0))))
        except (TypeError, ValueError):
            continue
        if x2 <= x1 + 6.0 or y2 <= y1 + 6.0:
            continue
        label = str(item.get("label") or "").strip()[:36]
        color = str(item.get("color") or "amber").strip().lower()
        if color not in HL_COLORS:
            color = "amber"
        out.append({"label": label, "x1": x1, "y1": y1, "x2": x2, "y2": y2, "color": color})
    return out


def get_os_cursor_pos():
    if SYSTEM == "Windows":
        try:
            class _PT(ctypes.Structure):
                _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]
            pt = _PT()
            if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
                return int(pt.x), int(pt.y)
        except Exception:
            return None
    elif SYSTEM == "Linux" and shutil.which("xdotool"):
        try:
            out = subprocess.check_output(["xdotool", "getmouselocation", "--shell"], timeout=1.5, text=True)
            vals = {}
            for line in out.splitlines():
                if "=" in line:
                    k, v = line.split("=", 1)
                    vals[k.strip()] = int(v.strip())
            if "X" in vals and "Y" in vals:
                return vals["X"], vals["Y"]
        except Exception:
            return None
    return None


def _win_vk_for_key(name: str):
    k = name.strip().lower()
    special = {
        "ctrl": 0x11, "control": 0x11,
        "alt": 0x12, "option": 0x12,
        "shift": 0x10,
        "win": 0x5B, "cmd": 0x5B, "super": 0x5B, "meta": 0x5B,
        "enter": 0x0D, "return": 0x0D,
        "tab": 0x09,
        "esc": 0x1B, "escape": 0x1B,
        "space": 0x20,
        "backspace": 0x08, "bs": 0x08,
        "delete": 0x2E, "del": 0x2E,
        "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
        "home": 0x24, "end": 0x23, "pgup": 0x21, "pgdn": 0x22,
    }
    if k in special:
        return special[k]
    if len(k) == 1 and ("a" <= k <= "z" or "0" <= k <= "9"):
        return ord(k.upper())
    if k.startswith("f") and k[1:].isdigit():
        fn = int(k[1:])
        if 1 <= fn <= 12:
            return 0x6F + fn
    return None


def _win_set_clipboard_unicode(text: str) -> bool:
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        CF_UNICODETEXT = 13
        GMEM_MOVEABLE = 0x0002
        data = (text + "\\0").encode("utf-16-le")
        kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
        kernel32.GlobalAlloc.restype = ctypes.c_void_p
        kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
        kernel32.GlobalLock.restype = ctypes.c_void_p
        kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
        user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
        user32.SetClipboardData.restype = ctypes.c_void_p
        if not user32.OpenClipboard(None):
            return False
        try:
            user32.EmptyClipboard()
            hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
            if not hmem:
                return False
            ptr = kernel32.GlobalLock(hmem)
            if not ptr:
                return False
            ctypes.memmove(ptr, data, len(data))
            kernel32.GlobalUnlock(hmem)
            user32.SetClipboardData(CF_UNICODETEXT, hmem)
            return True
        finally:
            user32.CloseClipboard()
    except Exception:
        return False


def _win_get_clipboard_unicode():
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        CF_UNICODETEXT = 13
        kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
        kernel32.GlobalLock.restype = ctypes.c_void_p
        kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
        user32.GetClipboardData.argtypes = [ctypes.c_uint]
        user32.GetClipboardData.restype = ctypes.c_void_p
        if not user32.OpenClipboard(None):
            return None
        try:
            h = user32.GetClipboardData(CF_UNICODETEXT)
            if not h:
                return None
            p = kernel32.GlobalLock(h)
            if not p:
                return None
            try:
                return ctypes.wstring_at(p)
            finally:
                kernel32.GlobalUnlock(h)
        finally:
            user32.CloseClipboard()
    except Exception:
        return None


def _win_send_unicode_text(text: str) -> bool:
    user32 = ctypes.windll.user32
    KEYEVENTF_UNICODE = 0x0004
    KEYEVENTF_KEYUP = 0x0002
    INPUT_KEYBOARD = 1

    # Primary path: clipboard Ctrl+V works reliably on ALL Windows browsers, editors & languages!
    prev_clip = _win_get_clipboard_unicode()
    if _win_set_clipboard_unicode(text):
        time.sleep(0.05)
        user32.keybd_event(0x11, 0, 0, 0)          # Ctrl down
        user32.keybd_event(0x56, 0, 0, 0)          # V down
        time.sleep(0.025)
        user32.keybd_event(0x56, 0, KEYEVENTF_KEYUP, 0)
        user32.keybd_event(0x11, 0, KEYEVENTF_KEYUP, 0)
        time.sleep(0.12)
        if prev_clip is not None:
            threading.Thread(target=lambda old=prev_clip: (time.sleep(0.25), _win_set_clipboard_unicode(old)), daemon=True).start()
        return True

    # Fallback: properly-sized 40-byte INPUT struct (must include MOUSEINPUT for x64!)
    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", ctypes.c_long),
            ("dy", ctypes.c_long),
            ("mouseData", ctypes.c_ulong),
            ("dwFlags", ctypes.c_ulong),
            ("time", ctypes.c_ulong),
            ("dwExtraInfo", ctypes.c_void_p),
        ]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", ctypes.c_ushort),
            ("wScan", ctypes.c_ushort),
            ("dwFlags", ctypes.c_ulong),
            ("time", ctypes.c_ulong),
            ("dwExtraInfo", ctypes.c_void_p),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", ctypes.c_ulong), ("u", _INPUT_UNION)]

    sent_total = 0
    for ch in text[:4000]:
        if ch == "\\n":
            user32.keybd_event(0x0D, 0, 0, 0)
            user32.keybd_event(0x0D, 0, KEYEVENTF_KEYUP, 0)
            sent_total += 1
            continue
        code = ord(ch)
        if code > 0xFFFF:
            continue
        dn = INPUT(type=INPUT_KEYBOARD, u=_INPUT_UNION(ki=KEYBDINPUT(0, code, KEYEVENTF_UNICODE, 0, None)))
        up = INPUT(type=INPUT_KEYBOARD, u=_INPUT_UNION(ki=KEYBDINPUT(0, code, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, None)))
        sent_total += int(user32.SendInput(1, ctypes.byref(dn), ctypes.sizeof(INPUT)))
        user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
        time.sleep(0.006)
    return sent_total > 0


def execute_os_action(action: str, px: int, py: int, button: str = "left", text: str = "", keys: str = "", dy: int = 0, submit: bool = False):
    pos = get_os_cursor_pos()
    if pos is not None and pos[0] <= 3 and pos[1] <= 3:
        return {"executed": False, "realControl": True, "error": "Stopped by top-left corner kill switch."}

    if SYSTEM == "Windows":
        try:
            user32 = ctypes.windll.user32
            orig = get_os_cursor_pos()
            if action in ("click", "double_click"):
                btn_dn, btn_up = (0x0008, 0x0010) if button == "right" else (0x0002, 0x0004)
                user32.SetCursorPos(int(px), int(py))
                time.sleep(0.03)
                clicks = 2 if action == "double_click" else 1
                for i in range(clicks):
                    user32.mouse_event(btn_dn, 0, 0, 0, 0)
                    time.sleep(0.025)
                    user32.mouse_event(btn_up, 0, 0, 0, 0)
                    if i + 1 < clicks:
                        time.sleep(0.06)
                time.sleep(0.04)
                if orig is not None:
                    user32.SetCursorPos(orig[0], orig[1])
                return {"executed": True, "realControl": True, "error": ""}
            if action == "scroll":
                user32.SetCursorPos(int(px), int(py))
                time.sleep(0.025)
                delta = int(max(-6, min(6, dy)) * -120)
                if delta == 0:
                    delta = -360
                user32.mouse_event(0x0800, 0, 0, delta, 0)
                time.sleep(0.025)
                if orig is not None:
                    user32.SetCursorPos(orig[0], orig[1])
                return {"executed": True, "realControl": True, "error": ""}
            if action == "type" and text:
                if px > 2 and py > 2:
                    user32.SetCursorPos(int(px), int(py))
                    time.sleep(0.03)
                    user32.mouse_event(0x0002, 0, 0, 0, 0)
                    time.sleep(0.025)
                    user32.mouse_event(0x0004, 0, 0, 0, 0)
                    time.sleep(0.08)
                    if orig is not None:
                        user32.SetCursorPos(orig[0], orig[1])
                ok_typed = _win_send_unicode_text(text)
                if not ok_typed:
                    return {"executed": False, "realControl": True, "error": "Windows blocked typing into that window."}
                if submit:
                    time.sleep(0.06)
                    user32.keybd_event(0x0D, 0, 0, 0)
                    time.sleep(0.02)
                    user32.keybd_event(0x0D, 0, 0x0002, 0)
                return {"executed": True, "realControl": True, "error": ""}
            if action == "hotkey" and keys:
                if px > 2 and py > 2 and any(k in keys.lower() for k in ("ctrl+a", "ctrl+v", "ctrl+s", "ctrl+z")):
                    user32.SetCursorPos(int(px), int(py))
                    time.sleep(0.025)
                    user32.mouse_event(0x0002, 0, 0, 0, 0)
                    time.sleep(0.025)
                    user32.mouse_event(0x0004, 0, 0, 0, 0)
                    time.sleep(0.06)
                    if orig is not None:
                        user32.SetCursorPos(orig[0], orig[1])
                parts = [p for p in keys.split("+") if p.strip()]
                vks = [_win_vk_for_key(p) for p in parts]
                vks = [v for v in vks if v is not None]
                if not vks:
                    return {"executed": False, "realControl": True, "error": f"Unsupported shortcut: {keys}"}
                for v in vks:
                    user32.keybd_event(v, 0, 0, 0)
                    time.sleep(0.015)
                for v in reversed(vks):
                    user32.keybd_event(v, 0, 0x0002, 0)
                    time.sleep(0.015)
                return {"executed": True, "realControl": True, "error": ""}
            return {"executed": False, "realControl": True, "error": ""}
        except Exception as exc:
            return {"executed": False, "realControl": False, "error": str(exc)[:140]}

    if SYSTEM == "Darwin":
        try:
            if action in ("click", "double_click"):
                if shutil.which("cliclick"):
                    verb = "dc" if action == "double_click" else ("rc" if button == "right" else "c")
                    subprocess.run(["cliclick", f"{verb}:{int(px)},{int(py)}"], check=True, timeout=3.0)
                    return {"executed": True, "realControl": True, "error": ""}
                return {
                    "executed": False,
                    "realControl": False,
                    "error": "Showing Mochi's own cursor (install cliclick + allow Accessibility for real macOS clicks).",
                }
            if action == "scroll":
                if shutil.which("cliclick"):
                    subprocess.run(["cliclick", f"m:{int(px)},{int(py)}"], timeout=2.0)
                    time.sleep(0.025)
                ticks = int(max(-6, min(6, dy)))
                if ticks == 0:
                    ticks = 3
                # CoreGraphics scroll wheel: negative = scroll down, positive = scroll up
                wheel_delta = -ticks * 3
                cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
                cg.CGEventCreateScrollWheelEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32]
                cg.CGEventCreateScrollWheelEvent.restype = ctypes.c_void_p
                cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
                cg.CFRelease.argtypes = [ctypes.c_void_p]
                ev = cg.CGEventCreateScrollWheelEvent(None, 0, 1, wheel_delta)
                if not ev:
                    return {"executed": False, "realControl": False, "error": "Could not create macOS scroll event."}
                try:
                    cg.CGEventPost(0, ev)
                finally:
                    cg.CFRelease(ev)
                return {"executed": True, "realControl": True, "error": ""}
            if action == "type" and text:
                if px > 2 and py > 2 and shutil.which("cliclick"):
                    subprocess.run(["cliclick", f"c:{int(px)},{int(py)}"], timeout=2.0)
                    time.sleep(0.08)
                subprocess.run(["pbcopy"], input=text.encode("utf-8"), check=True, timeout=2.0)
                time.sleep(0.04)
                subprocess.run(
                    ["osascript", "-e", 'tell application "System Events" to keystroke "v" using {command down}'],
                    check=True,
                    timeout=3.0,
                )
                if submit:
                    time.sleep(0.06)
                    subprocess.run(["osascript", "-e", 'tell application "System Events" to key code 36'], check=True, timeout=2.0)
                return {"executed": True, "realControl": True, "error": ""}
            if action == "hotkey" and keys:
                parts = [p.strip().lower() for p in keys.split("+") if p.strip()]
                if not parts:
                    return {"executed": False, "realControl": True, "error": ""}
                main_key = parts[-1]
                mods = []
                for m in parts[:-1]:
                    if m in ("cmd", "command", "meta", "super"):
                        mods.append("command down")
                    elif m in ("ctrl", "control"):
                        mods.append("control down")
                    elif m in ("alt", "option"):
                        mods.append("option down")
                    elif m == "shift":
                        mods.append("shift down")
                key_codes = {"enter": 36, "return": 36, "tab": 48, "esc": 53, "escape": 53, "space": 49, "backspace": 51}
                mod_clause = f" using {{{', '.join(mods)}}}" if mods else ""
                if main_key in key_codes:
                    script = f'tell application "System Events" to key code {key_codes[main_key]}{mod_clause}'
                else:
                    safe_k = main_key[:1].replace('"', '\\\\"')
                    script = f'tell application "System Events" to keystroke "{safe_k}"{mod_clause}'
                subprocess.run(["osascript", "-e", script], check=True, timeout=3.0)
                return {"executed": True, "realControl": True, "error": ""}
            return {
                "executed": False,
                "realControl": False,
                "error": "Showing Mochi's own cursor (allow Accessibility in macOS Settings for real control).",
            }
        except Exception:
            return {
                "executed": False,
                "realControl": False,
                "error": "Accessibility permission needed in System Settings → Privacy & Security → Accessibility.",
            }

    # Linux via xdotool (optional)
    if shutil.which("xdotool"):
        try:
            orig = get_os_cursor_pos()
            if action in ("click", "double_click"):
                btn = "3" if button == "right" else "1"
                cmd = ["xdotool", "mousemove", str(int(px)), str(int(py)), "click"]
                if action == "double_click":
                    cmd += ["--repeat", "2", "--delay", "60"]
                cmd.append(btn)
                subprocess.run(cmd, check=True, timeout=3.0)
                if orig is not None:
                    subprocess.run(["xdotool", "mousemove", str(orig[0]), str(orig[1])], timeout=1.5)
                return {"executed": True, "realControl": True, "error": ""}
            if action == "scroll":
                btn = "5" if dy >= 0 else "4"
                reps = str(max(1, min(6, abs(int(dy)) or 3)))
                subprocess.run(["xdotool", "mousemove", str(int(px)), str(int(py)), "click", "--repeat", reps, btn], check=True, timeout=3.0)
                if orig is not None:
                    subprocess.run(["xdotool", "mousemove", str(orig[0]), str(orig[1])], timeout=1.5)
                return {"executed": True, "realControl": True, "error": ""}
            if action == "type" and text:
                if px > 2 and py > 2:
                    subprocess.run(["xdotool", "mousemove", str(int(px)), str(int(py)), "click", "1"], timeout=2.0)
                    time.sleep(0.08)
                if shutil.which("xclip") or shutil.which("xsel"):
                    clip_cmd = ["xclip", "-selection", "clipboard"] if shutil.which("xclip") else ["xsel", "--clipboard", "--input"]
                    subprocess.run(clip_cmd, input=text.encode("utf-8"), check=True, timeout=2.0)
                    time.sleep(0.04)
                    subprocess.run(["xdotool", "key", "ctrl+v"], check=True, timeout=3.0)
                else:
                    subprocess.run(["xdotool", "type", "--delay", "8", text[:4000]], check=True, timeout=8.0)
                if submit:
                    time.sleep(0.06)
                    subprocess.run(["xdotool", "key", "Return"], check=True, timeout=2.0)
                return {"executed": True, "realControl": True, "error": ""}
            if action == "hotkey" and keys:
                xkey = "+".join("Return" if p in ("enter", "return") else "Escape" if p in ("esc", "escape") else p for p in keys.split("+") if p)
                subprocess.run(["xdotool", "key", xkey], check=True, timeout=3.0)
                return {"executed": True, "realControl": True, "error": ""}
            return {"executed": False, "realControl": True, "error": ""}
        except Exception as exc:
            return {"executed": False, "realControl": False, "error": str(exc)[:140]}
    return {
        "executed": False,
        "realControl": False,
        "error": "Showing Mochi's own cursor (install xdotool for real clicks on Linux).",
    }


class MochiOverlay:
    def __init__(self, port: int, token: str, server_url: str = ""):
        self.port = port
        self.token = token
        self.server_url = validate_server_url(server_url or os.environ.get("MOCHI_SERVER", ""))
        self.history = []
        self.state = "IDLE"
        self.message = ""
        self.msg_until = 0.0
        self.happy_until = 0.0
        self.boop_start = 0.0
        self.drift = True
        self.dragging = False
        self.drag_dx = 0
        self.drag_dy = 0
        self.down_pos = (0, 0)
        self.last_click = 0.0
        self.click_timer = None
        self.asking = False
        self.auto_screen = True
        self.auto_screen_var = None
        self.pilot_enabled = False
        self.pilot_active = False
        self.pilot_auto = False
        self.pilot_stop_requested = False
        self.pilot_pending_label = ""
        self.pilot_event = None
        self.pilot_decision = ""
        self.ask_pilot_btn = None
        self.ask_win = None
        self.ask_entry = None
        self.ask_reply_label = None
        self.ask_status_label = None
        self.ask_screen_btn = None
        self.ask_action_row = None
        self.pending_writes = []
        self.last_saved_open_path = ""
        self.last_saved_folder = ""
        self.highlight_entries = []
        self.highlight_started_at = 0.0
        self.highlight_until = 0.0
        self.highlight_timer = None
        self.highlight_focus_until = 0.0
        self.hud_win = None
        self.hud_label = None
        self.hud_prog = None
        self.hud_btn = None
        # Mochi's own independent orange desktop cursor (separate from the user's real OS mouse)
        self.cur_win = None
        self.cur_canvas = None
        self.cur_visible = False
        self.cur_x = 0.0
        self.cur_y = 0.0
        self.cur_tx = 0.0
        self.cur_ty = 0.0
        self.cur_label = ""
        self.cur_ripple_at = 0.0
        self.cur_hide_at = 0.0
        self.cur_bg_key = "#010203"
        self.cur_w = 228
        self.cur_h = 84
        self.cur_tip_ox = 26
        self.cur_tip_oy = 26
        self.start_time = time.time()
        self.canvas_bg = BG_KEY
        self.use_colorkey = False
        self.use_native_vector = (SYSTEM == "Darwin")
        self.layered = None
        self.dpi_scale = WIN_DPI_SCALE if SYSTEM == "Windows" else 1.0
        prefs = load_overlay_prefs()
        self.user_scale = clamp_scale(prefs.get("scale", DEFAULT_USER_SCALE))
        self.eff_scale = self.dpi_scale * self.user_scale
        self.win_w = max(96, int(round(SPRITE_W * self.user_scale)))
        self.win_h = max(84, int(round((SPRITE_H + 18) * self.user_scale)))
        self.layer_w = max(96, int(round(SPRITE_W * self.eff_scale)))
        self.layer_h = max(84, int(round((SPRITE_H + 18) * self.eff_scale)))

        self.root = tk.Tk()
        self.root.title("Mochi")
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)

        if SYSTEM == "Windows":
            try:
                self.sw = max(640, int(ctypes.windll.user32.GetSystemMetrics(0)))
                self.sh = max(480, int(ctypes.windll.user32.GetSystemMetrics(1)))
            except Exception:
                self.sw = max(640, self.root.winfo_screenwidth())
                self.sh = max(480, self.root.winfo_screenheight())
        else:
            self.sw = max(640, self.root.winfo_screenwidth())
            self.sh = max(480, self.root.winfo_screenheight())
        init_w = self.layer_w if SYSTEM == "Windows" else self.win_w
        init_h = self.layer_h if SYSTEM == "Windows" else self.win_h
        self.pos_x = float(max(24, min(self.sw - init_w - 24, int(self.sw * 0.72))))
        self.pos_y = float(max(40, min(self.sh - init_h - 90, int(self.sh * 0.24))))
        self.target_x = self.pos_x
        self.target_y = self.pos_y
        self.next_drift_at = time.time() + 5.0

        # Windows: try true 32-bit premultiplied BGRA layered window first (zero jagged edges!)
        if SYSTEM == "Windows":
            try:
                self.root.geometry(f"{self.layer_w}x{self.layer_h}+{int(self.pos_x)}+{int(self.pos_y)}")
                self.root.deiconify()
                self.root.update_idletasks()
                hwnd = ctypes.windll.user32.GetParent(self.root.winfo_id()) or self.root.winfo_id()
                self.layered = Win32LayeredRenderer(hwnd, self.layer_w, self.layer_h)
                self._init_layered_buffers()
                self._create_windows_hud()
            except Exception as exc:
                sys.stderr.write(f"Win32 layered fallback: {exc}\\n")
                sys.stderr.flush()
                self.layered = None

        if self.layered is None:
            if SYSTEM == "Windows":
                try:
                    self.root.configure(bg=BG_KEY)
                    self.root.attributes("-transparentcolor", BG_KEY)
                    self.canvas_bg = BG_KEY
                    self.use_colorkey = True
                except tk.TclError:
                    self.canvas_bg = "#111113"
                    self.root.configure(bg=self.canvas_bg)
            elif SYSTEM == "Darwin":
                try:
                    self.root.wm_attributes("-transparent", True)
                    self.root.config(bg="systemTransparent")
                    self.canvas_bg = "systemTransparent"
                except tk.TclError:
                    self.canvas_bg = "#111113"
                    self.root.config(bg=self.canvas_bg)
            else:
                self.canvas_bg = "#111113"
                self.root.configure(bg=self.canvas_bg)
                try:
                    self.root.wait_visibility(self.root)
                    self.root.attributes("-alpha", 0.96)
                except tk.TclError:
                    pass

            if not self.use_native_vector:
                self._rebuild_png_sprites()

            self.root.geometry(f"{self.win_w}x{self.win_h}+{int(self.pos_x)}+{int(self.pos_y)}")
            try:
                self.canvas = tk.Canvas(
                    self.root,
                    width=self.win_w,
                    height=self.win_h,
                    bg=self.canvas_bg,
                    highlightthickness=0,
                    bd=0,
                )
            except tk.TclError:
                self.canvas_bg = "#111113"
                self.root.configure(bg=self.canvas_bg)
                self.canvas = tk.Canvas(
                    self.root,
                    width=self.win_w,
                    height=self.win_h,
                    bg=self.canvas_bg,
                    highlightthickness=0,
                    bd=0,
                )
            self.canvas.pack(fill="both", expand=True)
            self.canvas.bind("<ButtonPress-1>", self.on_press)
            self.canvas.bind("<B1-Motion>", self.on_drag)
            self.canvas.bind("<ButtonRelease-1>", self.on_release)
            self.canvas.bind("<Button-3>", self.on_menu)
            self.canvas.bind("<MouseWheel>", self.on_wheel)
            self.canvas.bind("<Button-4>", lambda e: self.set_scale(self.user_scale + 0.08))
            self.canvas.bind("<Button-5>", lambda e: self.set_scale(self.user_scale - 0.08))
            if SYSTEM == "Darwin":
                self.canvas.bind("<Button-2>", self.on_menu)
        else:
            self.root.bind("<ButtonPress-1>", self.on_press)
            self.root.bind("<B1-Motion>", self.on_drag)
            self.root.bind("<ButtonRelease-1>", self.on_release)
            self.root.bind("<Button-3>", self.on_menu)
            self.root.bind("<MouseWheel>", self.on_wheel)

        self.root.deiconify()
        self.root.lift()
        try:
            self.root.attributes("-topmost", True)
        except tk.TclError:
            pass

        # Context menu with Size submenu
        self.menu = tk.Menu(self.root, tearoff=0)
        self.menu.add_command(label="Ask Mochi", command=self.open_ask_box)
        self.menu.add_command(label="Read screen", command=lambda: self.submit_question("What do you see on my screen? Give me your best pick or quick tip.", use_screen=True, auto_triggered=False))
        self.menu.add_command(label="Toggle Pilot Mode", command=self._toggle_pilot_mode)
        self.menu.add_command(label="Stop Pilot", command=self._stop_pilot)
        self.menu.add_command(label="Show own cursor", command=lambda: self.show_cursor(500, 420, "Mochi's own cursor", click=True, ttl=8.0))
        self.menu.add_command(label="Hide own cursor", command=self.hide_cursor)
        size_menu = tk.Menu(self.menu, tearoff=0)
        for label, val in [("Tiny (55%)", 0.55), ("Small (70%)", 0.70), ("Medium (85%)", 0.85), ("Large (100%)", 1.00), ("XL (125%)", 1.25)]:
            size_menu.add_command(label=label, command=lambda v=val: self.set_scale(v))
        size_menu.add_separator()
        size_menu.add_command(label="Smaller (−)", command=lambda: self.set_scale(self.user_scale - 0.1))
        size_menu.add_command(label="Bigger (+)", command=lambda: self.set_scale(self.user_scale + 0.1))
        self.menu.add_cascade(label="Size", menu=size_menu)
        self.menu.add_separator()
        self.menu.add_command(label="Toggle roaming", command=self.toggle_drift)
        self.menu.add_command(label="Boop Mochi", command=self.trigger_boop)
        self.menu.add_separator()
        self.menu.add_command(label="Close Mochi", command=self.shutdown)

        if not self.start_ipc():
            sys.stderr.write(f"Could not bind local IPC port {self.port}.\\n")
            sys.stderr.flush()
            self.shutdown()
            raise SystemExit(3)

        self.trigger_boop()
        self.message = ""
        self.msg_until = 0.0
        self.tick()

    def _rebuild_png_sprites(self):
        u = self.user_scale
        self.body_img = tk.PhotoImage(data=base64.b64encode(build_mochi_body_png(self.use_colorkey, u)))
        self.eye_imgs = {
            "neutral": tk.PhotoImage(data=base64.b64encode(build_eyes_png("neutral", self.use_colorkey, u))),
            "happy": tk.PhotoImage(data=base64.b64encode(build_eyes_png("happy", self.use_colorkey, u))),
            "blink": tk.PhotoImage(data=base64.b64encode(build_eyes_png("blink", self.use_colorkey, u))),
        }
        self.bead_imgs = [
            tk.PhotoImage(data=base64.b64encode(build_bead_png(5.2, HALO_RGB, RIM_RGB, self.use_colorkey, u))),
            tk.PhotoImage(data=base64.b64encode(build_bead_png(3.8, RIM_RGB, HALO_RGB, self.use_colorkey, u))),
            tk.PhotoImage(data=base64.b64encode(build_bead_png(2.6, PALE_RGB, RIM_RGB, self.use_colorkey, u))),
        ]

    def _init_layered_buffers(self):
        s = self.eff_scale
        bw = max(48, int(round(SPRITE_W * s)))
        bh = max(40, int(round(SPRITE_H * s)))
        self.l_body_w = bw
        self.l_body_h = bh
        self.l_body_rgba = render_body_rgba(bw, bh, s)
        self.l_eyes = {
            "neutral": render_eyes_rgba("neutral", s),
            "happy": render_eyes_rgba("happy", s),
            "blink": render_eyes_rgba("blink", s),
        }
        self.l_beads = [
            render_bead_rgba(5.2, HALO_RGB, RIM_RGB, s),
            render_bead_rgba(3.8, RIM_RGB, HALO_RGB, s),
            render_bead_rgba(2.6, PALE_RGB, RIM_RGB, s),
        ]

    def set_scale(self, new_scale: float):
        clamped = clamp_scale(new_scale)
        if abs(clamped - self.user_scale) < 0.01:
            return
        old_w = self.layer_w if self.layered is not None else self.win_w
        old_h = self.layer_h if self.layered is not None else self.win_h
        mid_x = self.pos_x + old_w * 0.5
        mid_y = self.pos_y + old_h * 0.5

        self.user_scale = clamped
        self.eff_scale = self.dpi_scale * self.user_scale
        self.win_w = max(96, int(round(SPRITE_W * self.user_scale)))
        self.win_h = max(84, int(round((SPRITE_H + 18) * self.user_scale)))
        self.layer_w = max(96, int(round(SPRITE_W * self.eff_scale)))
        self.layer_h = max(84, int(round((SPRITE_H + 18) * self.eff_scale)))

        new_w = self.layer_w if self.layered is not None else self.win_w
        new_h = self.layer_h if self.layered is not None else self.win_h
        self.pos_x = float(max(8, min(self.sw - new_w - 8, mid_x - new_w * 0.5)))
        self.pos_y = float(max(8, min(self.sh - new_h - 8, mid_y - new_h * 0.5)))
        self.target_x = self.pos_x
        self.target_y = self.pos_y

        save_overlay_prefs({"scale": self.user_scale})

        if self.layered is not None:
            try:
                old_renderer = self.layered
                self.root.geometry(f"{self.layer_w}x{self.layer_h}+{int(self.pos_x)}+{int(self.pos_y)}")
                self.root.update_idletasks()
                hwnd = old_renderer.hwnd
                old_renderer.close()
                self.layered = Win32LayeredRenderer(hwnd, self.layer_w, self.layer_h)
                self._init_layered_buffers()
                self._position_windows_hud()
            except Exception as exc:
                sys.stderr.write(f"Scale resize error: {exc}\\n")
        else:
            if not self.use_native_vector:
                self._rebuild_png_sprites()
            self.canvas.configure(width=self.win_w, height=self.win_h)
            self.root.geometry(f"{self.win_w}x{self.win_h}+{int(self.pos_x)}+{int(self.pos_y)}")
        self.position_ask_window()

    def on_wheel(self, ev):
        delta = 1 if getattr(ev, "delta", 0) > 0 else -1
        self.set_scale(self.user_scale + delta * 0.08)

    def _create_windows_hud(self):
        hud = tk.Toplevel(self.root)
        hud.overrideredirect(True)
        hud.configure(bg="#141418", highlightbackground="#3f3f46", highlightthickness=1)
        try:
            hud.attributes("-topmost", True)
        except tk.TclError:
            pass
        lbl = tk.Label(
            hud,
            text="",
            bg="#141418",
            fg="#f4f4f5",
            font=(UI_FONT, 9),
            wraplength=int(round(190 * self.dpi_scale)),
            justify="left",
            padx=8,
            pady=4,
        )
        lbl.pack(fill="x")
        hud.withdraw()
        self.hud_win = hud
        self.hud_label = lbl
        self.hud_prog = None
        self.hud_btn = None

    def _position_windows_hud(self):
        if not self.hud_win or not self.hud_win.winfo_exists():
            return
        self.hud_win.update_idletasks()
        hw = max(int(round(80 * self.dpi_scale)), self.hud_win.winfo_reqwidth())
        hh = max(int(round(22 * self.dpi_scale)), self.hud_win.winfo_reqheight())
        cx_px = self.pos_x + self.layer_w * 0.5
        hx = int(max(8, min(self.sw - hw - 8, cx_px - hw * 0.5)))
        hy = int(self.pos_y + self.layer_h + int(round(4 * self.dpi_scale)))
        if hy + hh > self.sh - 20:
            hy = int(max(8, self.pos_y - hh - int(round(4 * self.dpi_scale))))
        self.hud_win.geometry(f"{hw}x{hh}+{hx}+{hy}")

    def _ensure_cursor_window(self):
        if self.cur_win and self.cur_win.winfo_exists():
            return
        win = tk.Toplevel(self.root)
        win.overrideredirect(True)
        try:
            win.attributes("-topmost", True)
        except tk.TclError:
            pass
        bg = self.cur_bg_key
        if SYSTEM == "Windows":
            try:
                win.configure(bg=bg)
                win.wm_attributes("-transparentcolor", bg)
            except tk.TclError:
                bg = "#141418"
                win.configure(bg=bg)
        elif SYSTEM == "Darwin":
            try:
                win.wm_attributes("-transparent", True)
                bg = "systemTransparent"
                win.configure(bg=bg)
            except tk.TclError:
                bg = "#141418"
                win.configure(bg=bg)
        else:
            bg = "#141418"
            win.configure(bg=bg)
            try:
                win.attributes("-alpha", 0.94)
            except tk.TclError:
                pass
        c = tk.Canvas(win, width=self.cur_w, height=self.cur_h, bg=bg, highlightthickness=0, bd=0)
        c.pack(fill="both", expand=True)
        win.geometry(f"{self.cur_w}x{self.cur_h}+0+0")
        win.update_idletasks()
        # Make Windows cursor window click-through so it never blocks user or Pilot clicks
        if SYSTEM == "Windows":
            try:
                hwnd = ctypes.windll.user32.GetParent(win.winfo_id()) or win.winfo_id()
                GWL_EXSTYLE = -20
                WS_EX_LAYERED = 0x00080000
                WS_EX_TRANSPARENT = 0x00000020
                WS_EX_TOOLWINDOW = 0x00000080
                WS_EX_NOACTIVATE = 0x08000000
                style = ctypes.windll.user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
                ctypes.windll.user32.SetWindowLongW(
                    hwnd,
                    GWL_EXSTYLE,
                    style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                )
            except Exception:
                pass
        win.withdraw()
        self.cur_win = win
        self.cur_canvas = c

    def show_cursor(self, x_norm, y_norm, label="", click=False, ttl=9.0, instant=False):
        try:
            nx = max(0.0, min(1000.0, float(x_norm)))
            ny = max(0.0, min(1000.0, float(y_norm)))
        except (TypeError, ValueError):
            nx, ny = 500.0, 500.0
        tx = (nx / 1000.0) * self.sw
        ty = (ny / 1000.0) * self.sh
        self._ensure_cursor_window()
        if not self.cur_visible:
            # Start gracefully near Mochi himself so his cursor glides out from him!
            self.cur_x = self.pos_x + (self.layer_w if self.layered is not None else self.win_w) * 0.5
            self.cur_y = self.pos_y + (self.layer_h if self.layered is not None else self.win_h) * 0.5
        if instant:
            self.cur_x, self.cur_y = tx, ty
        self.cur_tx = tx
        self.cur_ty = ty
        self.cur_label = str(label or "").strip()[:32]
        self.cur_visible = True
        self.cur_hide_at = time.time() + max(1.0, float(ttl))
        if click:
            self.cur_ripple_at = time.time()
        try:
            self.cur_win.deiconify()
            self.cur_win.lift()
        except Exception:
            pass
        self._render_virtual_cursor(time.time())

    def hide_cursor(self):
        self.cur_visible = False
        self.cur_hide_at = 0.0
        if self.cur_win and self.cur_win.winfo_exists():
            try:
                self.cur_win.withdraw()
            except Exception:
                pass

    def _render_virtual_cursor(self, now: float):
        if not self.cur_visible or not self.cur_win or not self.cur_win.winfo_exists() or not self.cur_canvas:
            return
        if self.cur_hide_at and now >= self.cur_hide_at:
            self.hide_cursor()
            return
        c = self.cur_canvas
        c.delete("all")
        ox, oy = self.cur_tip_ox, self.cur_tip_oy

        # Expanding amber ripple ring when clicking/pointing
        if self.cur_ripple_at:
            age = now - self.cur_ripple_at
            if 0.0 <= age < 0.72:
                prog = age / 0.72
                rad = 5.0 + prog * 19.0
                ring_color = "#fde68a" if prog < 0.35 else ("#fb923c" if prog < 0.7 else "#b45309")
                w = 3 if prog < 0.4 else 2
                c.create_oval(ox - rad, oy - rad, ox + rad, oy + rad, outline=ring_color, width=w)
            elif age >= 0.72:
                self.cur_ripple_at = 0.0

        # Crisp matte orange Saturn arrow pointer with dark rim
        pts = [
            ox, oy,
            ox, oy + 20,
            ox + 5.5, oy + 15.2,
            ox + 9.8, oy + 23.0,
            ox + 13.0, oy + 21.4,
            ox + 8.8, oy + 13.8,
            ox + 15.2, oy + 13.4,
        ]
        c.create_polygon(pts, fill="#fb923c", outline="#111113", width=1.6, joinstyle="round")
        # Tiny Saturn glint dot on the pointer
        c.create_oval(ox + 3, oy + 6, ox + 6, oy + 9, fill="#fef3c7", outline="")

        # Compact caption label pill beside the cursor tip
        if self.cur_label:
            lx = ox + 19
            ly = oy + 17
            text_id = c.create_text(
                lx + 8,
                ly + 11,
                text=self.cur_label,
                fill="#fafafa",
                font=(UI_FONT, 8, "bold"),
                anchor="w",
            )
            bb = c.bbox(text_id)
            if bb:
                pad_x, pad_y = 7, 4
                rect = c.create_rectangle(
                    bb[0] - pad_x,
                    bb[1] - pad_y,
                    bb[2] + pad_x,
                    bb[3] + pad_y,
                    fill="#141418",
                    outline="#fb923c",
                    width=1,
                )
                c.tag_lower(rect, text_id)

        wx = int(round(self.cur_x - ox))
        wy = int(round(self.cur_y - oy))
        self.cur_win.geometry(f"{self.cur_w}x{self.cur_h}+{wx}+{wy}")

    def shutdown(self):
        self.clear_highlights()
        self.hide_cursor()
        if self.cur_win and self.cur_win.winfo_exists():
            try:
                self.cur_win.destroy()
            except Exception:
                pass
        if self.layered is not None:
            self.layered.close()
            self.layered = None
        try:
            self.root.destroy()
        except Exception:
            pass

    def start_ipc(self) -> bool:
        app = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return

            def do_GET(self):
                if self.path == "/health":
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"ok":true}')
                    return
                self.send_response(404)
                self.end_headers()

            def _read_json(self):
                auth = self.headers.get("Authorization", "")
                expected = f"Bearer {app.token}"
                if not hmac.compare_digest(auth, expected):
                    self.send_response(401)
                    self.end_headers()
                    return None
                try:
                    length = min(131072, int(self.headers.get("Content-Length", "0")))
                    raw = self.rfile.read(length)
                    return json.loads(raw.decode("utf-8"))
                except Exception:
                    self.send_response(400)
                    self.end_headers()
                    return None

            def _send_json(self, obj, code=200):
                body = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                if self.path == "/cursor":
                    payload = self._read_json()
                    if payload is None:
                        return
                    if payload.get("hide"):
                        app.root.after(5, app.hide_cursor)
                        self._send_json({"ok": True, "executed": False, "realControl": False, "error": ""})
                        return

                    action = str(payload.get("action") or "move").strip().lower()
                    nx = float(payload.get("x", 500) or 500)
                    ny = float(payload.get("y", 500) or 500)
                    nx = max(0.0, min(1000.0, nx))
                    ny = max(0.0, min(1000.0, ny))
                    label = str(payload.get("label") or "").strip()[:32]
                    do_click_ripple = bool(payload.get("click", action in ("click", "double_click")))
                    ttl = float(payload.get("ttl", 12.0) or 12.0)
                    real = bool(payload.get("real", False))

                    app.root.after(
                        5,
                        lambda a=nx, b=ny, l=label, r=do_click_ripple, t=ttl: app.show_cursor(a, b, l, click=r, ttl=t),
                    )

                    if real and action in ("click", "double_click", "type", "hotkey", "scroll"):
                        # Let Mochi's orange cursor glide briefly so the user sees where it's going first
                        time.sleep(0.28)
                        px = int(round((nx / 1000.0) * app.sw))
                        py = int(round((ny / 1000.0) * app.sh))
                        button = "right" if payload.get("button") == "right" else "left"
                        text = str(payload.get("text") or "")[:4000]
                        submit = bool(payload.get("submit", False))
                        keys = str(payload.get("keys") or "")[:40]
                        dy = int(payload.get("dy") or 0)
                        res = execute_os_action(action, px, py, button=button, text=text, keys=keys, dy=dy, submit=submit)
                        if res.get("executed"):
                            app.root.after(5, lambda: setattr(app, "cur_ripple_at", time.time()))
                        self._send_json({"ok": True, **res})
                        return

                    self._send_json({"ok": True, "executed": False, "realControl": False, "error": ""})
                    return

                if self.path != "/state":
                    self.send_response(404)
                    self.end_headers()
                    return
                payload = self._read_json()
                if payload is None:
                    return

                st = str(payload.get("state", "IDLE")).upper()
                if st in ("IDLE", "THINKING", "BUILDING", "SPEAKING", "LISTENING", "HAPPY"):
                    app.state = st
                    if st == "HAPPY":
                        app.happy_until = time.time() + 2.0
                        app.boop_start = time.time()
                if "message" in payload:
                    msg = str(payload.get("message") or "").strip()[:220]
                    app.message = msg
                    ttl = 0.0 if app.state in ("THINKING", "BUILDING") else (8.0 if msg else 0.0)
                    app.msg_until = time.time() + ttl
                if "scale" in payload:
                    try:
                        sc = clamp_scale(payload.get("scale"))
                        app.root.after(10, lambda v=sc: app.set_scale(v))
                    except Exception:
                        pass
                if "highlights" in payload:
                    safe_hs = sanitize_highlights(payload.get("highlights"))
                    if safe_hs:
                        app.root.after(10, lambda hs=safe_hs: app.show_highlights(hs))
                if isinstance(payload.get("cursor"), dict):
                    cur = payload["cursor"]
                    if cur.get("hide"):
                        app.root.after(10, app.hide_cursor)
                    else:
                        cx = cur.get("x", 500)
                        cy = cur.get("y", 500)
                        clbl = str(cur.get("label") or "")[:32]
                        cclk = bool(cur.get("click", False))
                        cttl = float(cur.get("ttl", 9.0) or 9.0)
                        app.root.after(10, lambda a=cx, b=cy, l=clbl, r=cclk, t=cttl: app.show_cursor(a, b, l, click=r, ttl=t))
                if payload.get("close"):
                    app.root.after(20, app.root.destroy)

                self._send_json({"ok": True})

        try:
            srv = HTTPServer(("127.0.0.1", self.port), Handler)
        except OSError as exc:
            sys.stderr.write(f"IPC bind error: {exc}\\n")
            sys.stderr.flush()
            return False

        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return True

    def position_ask_window(self):
        if not self.ask_win or not self.ask_win.winfo_exists():
            return
        self.ask_win.update_idletasks()
        aw = 246
        ah = max(38, min(210, self.ask_win.winfo_reqheight()))
        mw = self.layer_w if self.layered is not None else self.win_w
        mh = self.layer_h if self.layered is not None else self.win_h
        x = int(max(10, min(self.sw - aw - 10, self.pos_x + (mw - aw) * 0.5)))
        y_below = int(self.pos_y + mh + 2)
        if y_below + ah > self.sh - 28:
            y = int(max(10, self.pos_y - ah - 2))
        else:
            y = y_below
        self.ask_win.geometry(f"{aw}x{ah}+{x}+{y}")

    def open_ask_box(self):
        if self.ask_win and self.ask_win.winfo_exists():
            self._sync_ask_actions()
            self.position_ask_window()
            self.ask_win.deiconify()
            self.ask_win.lift()
            if self.ask_entry:
                self.ask_entry.focus_force()
            return

        win = tk.Toplevel(self.root)
        win.title("")
        if SYSTEM != "Darwin":
            win.overrideredirect(True)
        win.configure(bg="#131318", highlightbackground="#3f3f46", highlightthickness=1)
        win.resizable(False, False)
        try:
            win.attributes("-topmost", True)
        except tk.TclError:
            pass
        win.protocol("WM_DELETE_WINDOW", self.close_ask_box)

        reply_lbl = tk.Label(
            win,
            text="",
            bg="#131318",
            fg="#e4e4e7",
            font=(UI_FONT, 9),
            justify="left",
            anchor="nw",
            wraplength=224,
            padx=9,
            pady=5,
        )
        self.ask_reply_label = reply_lbl
        if self.state == "SPEAKING" and self.message and time.time() < self.msg_until:
            reply_lbl.configure(text=self.message[:260])
            reply_lbl.pack(fill="x")

        action_row = tk.Frame(win, bg="#18181f")
        self.ask_action_row = action_row

        row = tk.Frame(win, bg="#131318")
        row.pack(fill="x", padx=6, pady=5)

        screen_btn = tk.Button(
            row,
            text="◉",
            width=2,
            relief="flat",
            font=(UI_FONT, 9, "bold"),
            cursor="hand2",
            bd=0,
            padx=2,
            pady=1,
        )
        self.ask_screen_btn = screen_btn

        def sync_screen_btn():
            if self.auto_screen:
                screen_btn.configure(bg="#134e4a", fg="#5eead4", activebackground="#0f766e", activeforeground="#ccfbf1")
            else:
                screen_btn.configure(bg="#1f1f26", fg="#71717a", activebackground="#272730", activeforeground="#d4d4d8")

        def toggle_auto_screen():
            self.auto_screen = not self.auto_screen
            sync_screen_btn()

        screen_btn.configure(command=toggle_auto_screen)
        sync_screen_btn()
        screen_btn.pack(side="left", padx=(0, 3))

        pilot_btn = tk.Button(
            row,
            text="▸",
            width=2,
            relief="flat",
            font=(UI_FONT, 9, "bold"),
            cursor="hand2",
            bd=0,
            padx=2,
            pady=1,
        )
        self.ask_pilot_btn = pilot_btn

        def sync_pilot_btn():
            if self.pilot_enabled:
                pilot_btn.configure(bg="#7c2d12", fg="#fed7aa", activebackground="#9a3412", activeforeground="#ffedd5")
            else:
                pilot_btn.configure(bg="#1f1f26", fg="#71717a", activebackground="#272730", activeforeground="#d4d4d8")

        def toggle_pilot_btn():
            self.pilot_enabled = not self.pilot_enabled
            sync_pilot_btn()
            self.set_ask_status("pilot", "Pilot ON — Mochi will click & paste for you." if self.pilot_enabled else "Pilot set to auto-detect.")

        pilot_btn.configure(command=toggle_pilot_btn)
        sync_pilot_btn()
        pilot_btn.pack(side="left", padx=(0, 4))

        entry = tk.Entry(
            row,
            bg="#1e1e26",
            fg="#f4f4f5",
            insertbackground="#fcd34d",
            relief="flat",
            font=(UI_FONT, 9),
        )
        entry.pack(side="left", fill="x", expand=True, ipady=3, padx=(0, 4))
        self.ask_entry = entry

        def on_send(event=None):
            q = entry.get().strip()
            if not q:
                return
            entry.delete(0, "end")
            if q.lower() in ("/stop", "stop pilot"):
                self._stop_pilot()
                return
            if self.pilot_enabled or is_pilot_request(q):
                goal = q[6:].strip() if q.lower().startswith("/pilot ") else q
                self.start_pilot_goal(goal or q)
                return
            want_screen = (not is_action_build_request(q)) and (bool(self.auto_screen) or should_capture_screen(q))
            self.submit_question(q, use_screen=want_screen, auto_triggered=True)

        entry.bind("<Return>", on_send)
        entry.bind("<Escape>", lambda e: self._stop_pilot() if self.pilot_active else self.close_ask_box())

        tk.Button(
            row,
            text="↑",
            command=on_send,
            bg="#fb923c",
            fg="#09090b",
            activebackground="#fcd34d",
            relief="flat",
            font=(UI_FONT, 9, "bold"),
            padx=6,
            pady=1,
            bd=0,
            cursor="hand2",
        ).pack(side="left", padx=(0, 3))

        tk.Button(
            row,
            text="×",
            command=self.close_ask_box,
            bg="#131318",
            fg="#71717a",
            activebackground="#27272a",
            activeforeground="#f4f4f5",
            relief="flat",
            font=(UI_FONT, 10),
            padx=4,
            pady=0,
            bd=0,
            cursor="hand2",
        ).pack(side="right")

        self.ask_win = win
        self.ask_status_label = None
        self.auto_screen_var = None
        self._sync_ask_actions()
        self.position_ask_window()
        win.lift()
        try:
            win.focus_force()
        except tk.TclError:
            pass
        entry.focus_force()

    def close_ask_box(self):
        if self.pilot_active:
            self._stop_pilot()
        if self.ask_win and self.ask_win.winfo_exists():
            self.ask_win.destroy()
        self.ask_win = None
        self.ask_entry = None
        self.ask_reply_label = None
        self.ask_status_label = None
        self.ask_screen_btn = None
        self.ask_pilot_btn = None
        self.ask_action_row = None
        self.auto_screen_var = None

    def _sync_ask_actions(self):
        row = self.ask_action_row
        if not row or not row.winfo_exists():
            return
        for child in list(row.winfo_children()):
            child.destroy()
        anchor_widget = self.ask_entry.master if (self.ask_entry and self.ask_entry.winfo_exists()) else None
        if self.pilot_active and self.pilot_pending_label:
            tk.Label(
                row,
                text=self.pilot_pending_label[:26],
                bg="#18181f",
                fg="#fed7aa",
                font=(UI_FONT, 8, "bold"),
                anchor="w",
            ).pack(side="left", padx=(6, 4), pady=4, fill="x", expand=True)
            tk.Button(
                row,
                text="Do it",
                command=lambda: self._decide_pilot("do"),
                bg="#fb923c",
                fg="#09090b",
                activebackground="#fcd34d",
                relief="flat",
                font=(UI_FONT, 8, "bold"),
                padx=6,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 3), pady=3)
            tk.Button(
                row,
                text="Auto",
                command=lambda: self._decide_pilot("auto"),
                bg="#0f766e",
                fg="#f0fdfa",
                activebackground="#14b8a6",
                relief="flat",
                font=(UI_FONT, 8, "bold"),
                padx=6,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 3), pady=3)
            tk.Button(
                row,
                text="Stop",
                command=self._stop_pilot,
                bg="#27272a",
                fg="#d4d4d8",
                activebackground="#3f3f46",
                relief="flat",
                font=(UI_FONT, 8),
                padx=5,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 5), pady=3)
            if not row.winfo_ismapped():
                row.pack(fill="x", padx=6, pady=(0, 2), before=anchor_widget)
        elif self.pilot_active:
            tk.Label(
                row,
                text="Pilot running (Esc/corner stops)",
                bg="#18181f",
                fg="#fdba74",
                font=(UI_FONT, 8, "bold"),
                anchor="w",
            ).pack(side="left", padx=(6, 4), pady=4, fill="x", expand=True)
            tk.Button(
                row,
                text="Stop",
                command=self._stop_pilot,
                bg="#7f1d1d",
                fg="#fecaca",
                activebackground="#991b1b",
                relief="flat",
                font=(UI_FONT, 8, "bold"),
                padx=7,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 6), pady=3)
            if not row.winfo_ismapped():
                row.pack(fill="x", padx=6, pady=(0, 2), before=anchor_widget)
        elif self.pending_writes:
            count = len(self.pending_writes)
            first_clean = self.pending_writes[0].get("clean", "app")
            folder = first_clean.split("/")[0] if "/" in first_clean else first_clean
            lbl_text = f"Save {count} to Desktop/{folder[:14]}?" if count > 1 else f"Save {folder[:18]} to Desktop?"
            tk.Label(
                row,
                text=lbl_text,
                bg="#18181f",
                fg="#fde68a",
                font=(UI_FONT, 8, "bold"),
                anchor="w",
            ).pack(side="left", padx=(6, 4), pady=4, fill="x", expand=True)
            tk.Button(
                row,
                text="Save",
                command=self._approve_pending_writes,
                bg="#fb923c",
                fg="#09090b",
                activebackground="#fcd34d",
                relief="flat",
                font=(UI_FONT, 8, "bold"),
                padx=7,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 3), pady=3)
            tk.Button(
                row,
                text="Skip",
                command=self._skip_pending_writes,
                bg="#27272a",
                fg="#d4d4d8",
                activebackground="#3f3f46",
                relief="flat",
                font=(UI_FONT, 8),
                padx=6,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 6), pady=3)
            if not row.winfo_ismapped():
                row.pack(fill="x", padx=6, pady=(0, 2), before=anchor_widget)
        elif self.last_saved_open_path and os.path.exists(self.last_saved_open_path):
            folder = self.last_saved_folder or "Desktop"
            tk.Label(
                row,
                text=f"Saved: Desktop/{folder[:16]}",
                bg="#18181f",
                fg="#5eead4",
                font=(UI_FONT, 8, "bold"),
                anchor="w",
            ).pack(side="left", padx=(6, 4), pady=4, fill="x", expand=True)
            tk.Button(
                row,
                text="Open",
                command=self._open_saved_path,
                bg="#0f766e",
                fg="#f0fdfa",
                activebackground="#14b8a6",
                relief="flat",
                font=(UI_FONT, 8, "bold"),
                padx=8,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 3), pady=3)
            tk.Button(
                row,
                text="×",
                command=self._clear_saved_banner,
                bg="#18181f",
                fg="#71717a",
                activebackground="#27272a",
                relief="flat",
                font=(UI_FONT, 8),
                padx=4,
                pady=1,
                bd=0,
                cursor="hand2",
            ).pack(side="left", padx=(0, 4), pady=3)
            if not row.winfo_ismapped():
                row.pack(fill="x", padx=6, pady=(0, 2), before=anchor_widget)
        else:
            if row.winfo_ismapped():
                row.pack_forget()
        self.position_ask_window()

    def _approve_pending_writes(self):
        items = list(self.pending_writes)
        self.pending_writes = []
        if not items:
            self._sync_ask_actions()
            return
        saved = []
        open_target = ""
        first_folder = ""
        errors = []
        for item in items:
            try:
                full, clean = resolve_desktop_path(item["path"])
                os.makedirs(os.path.dirname(full), exist_ok=True)
                with open(full, "w", encoding="utf-8") as fh:
                    fh.write(item["content"])
                saved.append(full)
                if not first_folder:
                    first_folder = clean.split("/")[0] if "/" in clean else clean
                low = full.lower()
                if low.endswith("/index.html") or low.endswith("\\\\index.html"):
                    open_target = full
                elif not open_target and low.endswith(".html"):
                    open_target = full
            except Exception as exc:
                errors.append(str(exc))
        if saved:
            self.trigger_boop()
            self.last_saved_open_path = open_target or os.path.dirname(saved[0])
            self.last_saved_folder = first_folder or os.path.basename(os.path.dirname(saved[0]))
            msg = f"Saved {len(saved)} file{'s' if len(saved) != 1 else ''} to Desktop/{self.last_saved_folder}!"
            if errors:
                msg += f" ({len(errors)} skipped)"
            self.message = msg
            self.msg_until = time.time() + 10.0
            self.set_ask_status("saved", msg)
        else:
            msg = errors[0][:180] if errors else "Couldn't save files."
            self.message = msg
            self.msg_until = time.time() + 8.0
            self.set_ask_status("error", msg)
        self._sync_ask_actions()

    def _skip_pending_writes(self):
        self.pending_writes = []
        self.set_ask_status("ready", "Skipped saving to Desktop.")
        self._sync_ask_actions()

    def _clear_saved_banner(self):
        self.last_saved_open_path = ""
        self.last_saved_folder = ""
        self._sync_ask_actions()

    def _open_saved_path(self):
        if self.last_saved_open_path:
            ok = open_path_in_browser(self.last_saved_open_path)
            if ok:
                self.trigger_boop()

    def clear_highlights(self):
        if self.highlight_timer is not None:
            try:
                self.root.after_cancel(self.highlight_timer)
            except Exception:
                pass
            self.highlight_timer = None
        for entry in list(self.highlight_entries):
            for w in entry.get("wins", []):
                try:
                    if w and w.winfo_exists():
                        w.destroy()
                except Exception:
                    pass
        self.highlight_entries = []
        self.highlight_until = 0.0
        self.highlight_focus_until = 0.0

    def show_highlights(self, raw_items):
        items = sanitize_highlights(raw_items)
        if not items:
            return
        self.clear_highlights()
        now = time.time()
        self.highlight_started_at = now
        self.highlight_until = now + 7.5
        self.highlight_focus_until = now + 5.5

        pad = 12
        for item in items:
            x1 = int(round((item["x1"] / 1000.0) * self.sw))
            y1 = int(round((item["y1"] / 1000.0) * self.sh))
            x2 = int(round((item["x2"] / 1000.0) * self.sw))
            y2 = int(round((item["y2"] / 1000.0) * self.sh))
            if x2 - x1 < 28:
                mid = (x1 + x2) // 2
                x1, x2 = max(0, mid - 14), min(self.sw, mid + 14)
            if y2 - y1 < 28:
                mid = (y1 + y2) // 2
                y1, y2 = max(0, mid - 14), min(self.sh, mid + 14)

            wx = max(0, x1 - pad)
            wy = max(0, y1 - pad)
            ww = max(48, min(self.sw - wx, (x2 - x1) + pad * 2))
            wh = max(48, min(self.sh - wy, (y2 - y1) + pad * 2))
            primary, bright, bg_dark = HL_COLORS.get(item["color"], HL_COLORS["amber"])
            wins = []
            entry = {
                "wx": wx, "wy": wy, "ww": ww, "wh": wh,
                "bx1": x1 - wx, "by1": y1 - wy, "bx2": x2 - wx, "by2": y2 - wy,
                "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                "primary": primary, "bright": bright, "bg_dark": bg_dark,
                "label": item.get("label", ""),
                "wins": wins,
                "mode": "edges",
                "canvas": None,
                "edges": [],
            }

            if SYSTEM in ("Windows", "Darwin"):
                try:
                    ov = tk.Toplevel(self.root)
                    ov.overrideredirect(True)
                    ov.attributes("-topmost", True)
                    key_bg = "#010203"
                    if SYSTEM == "Windows":
                        ov.configure(bg=key_bg)
                        ov.wm_attributes("-transparentcolor", key_bg)
                        c = tk.Canvas(ov, width=ww, height=wh, bg=key_bg, highlightthickness=0, bd=0)
                    else:
                        ov.wm_attributes("-transparent", True)
                        ov.configure(bg="systemTransparent")
                        c = tk.Canvas(ov, width=ww, height=wh, bg="systemTransparent", highlightthickness=0, bd=0)
                    c.pack(fill="both", expand=True)
                    ov.geometry(f"{ww}x{wh}+{wx}+{wy}")
                    c.bind("<Button-1>", lambda e: self.clear_highlights())
                    wins.append(ov)
                    entry["mode"] = "canvas"
                    entry["canvas"] = c
                except tk.TclError:
                    entry["mode"] = "edges"

            if entry["mode"] == "edges":
                thick = 3
                edge_specs = [
                    (x1, y1, max(16, x2 - x1), thick),
                    (x1, max(y1, y2 - thick), max(16, x2 - x1), thick),
                    (x1, y1, thick, max(16, y2 - y1)),
                    (max(x1, x2 - thick), y1, thick, max(16, y2 - y1)),
                ]
                for ex, ey, ew, eh in edge_specs:
                    bar = tk.Toplevel(self.root)
                    bar.overrideredirect(True)
                    try:
                        bar.attributes("-topmost", True)
                    except tk.TclError:
                        pass
                    bar.configure(bg=primary)
                    bar.geometry(f"{ew}x{eh}+{ex}+{ey}")
                    bar.bind("<Button-1>", lambda e: self.clear_highlights())
                    wins.append(bar)
                    entry["edges"].append(bar)

            if entry["label"]:
                pill = tk.Toplevel(self.root)
                pill.overrideredirect(True)
                try:
                    pill.attributes("-topmost", True)
                except tk.TclError:
                    pass
                pill.configure(bg=bg_dark, highlightbackground=primary, highlightthickness=1)
                lbl = tk.Label(
                    pill,
                    text=f"● {entry['label']}",
                    bg=bg_dark,
                    fg=bright,
                    font=(UI_FONT, 8, "bold"),
                    padx=7,
                    pady=2,
                )
                lbl.pack()
                pill.update_idletasks()
                pw = pill.winfo_reqwidth()
                ph = pill.winfo_reqheight()
                px = int(max(6, min(self.sw - pw - 6, x1)))
                py = y1 - ph - 6 if y1 - ph - 6 >= 6 else min(self.sh - ph - 6, y2 + 6)
                pill.geometry(f"{pw}x{ph}+{px}+{py}")
                pill.bind("<Button-1>", lambda e: self.clear_highlights())
                lbl.bind("<Button-1>", lambda e: self.clear_highlights())
                wins.append(pill)

            self.highlight_entries.append(entry)

        # Gently fly Mochi beside the first highlight so it feels like it's pointing it out
        first = items[0]
        fx1 = (first["x1"] / 1000.0) * self.sw
        fy1 = (first["y1"] / 1000.0) * self.sh
        fx2 = (first["x2"] / 1000.0) * self.sw
        fy2 = (first["y2"] / 1000.0) * self.sh
        mw = self.layer_w if self.layered is not None else self.win_w
        mh = self.layer_h if self.layered is not None else self.win_h
        if fx2 + mw + 28 < self.sw:
            self.target_x = float(fx2 + 16)
        elif fx1 - mw - 28 > 8:
            self.target_x = float(fx1 - mw - 16)
        else:
            self.target_x = float(max(12, min(self.sw - mw - 12, (fx1 + fx2 - mw) * 0.5)))
        self.target_y = float(max(24, min(self.sh - mh - 90, (fy1 + fy2 - mh) * 0.5)))
        self.next_drift_at = now + 10.0

        # Also glide Mochi's own orange cursor right to the center of the #1 highlight
        mid_nx = (first["x1"] + first["x2"]) * 0.5
        mid_ny = (first["y1"] + first["y2"]) * 0.5
        self.show_cursor(mid_nx, mid_ny, first.get("label") or "Look here", click=True, ttl=7.5)

        self._animate_highlights()

    def _animate_highlights(self):
        now = time.time()
        if not self.highlight_entries or now >= self.highlight_until:
            self.clear_highlights()
            return
        elapsed = now - self.highlight_started_at
        pop = max(0.0, 1.0 - elapsed / 0.28)
        pop_offset = (pop ** 2) * 10.0
        pulse = 0.5 + 0.5 * math.sin(elapsed * 5.2)

        for entry in self.highlight_entries:
            primary = entry["primary"]
            bright = entry["bright"]
            if entry["mode"] == "canvas":
                c = entry["canvas"]
                if not c or not c.winfo_exists():
                    continue
                c.delete("all")
                x1 = max(2.0, entry["bx1"] - pop_offset)
                y1 = max(2.0, entry["by1"] - pop_offset)
                x2 = min(entry["ww"] - 2.0, entry["bx2"] + pop_offset)
                y2 = min(entry["wh"] - 2.0, entry["by2"] + pop_offset)
                w = max(12.0, x2 - x1)
                h = max(12.0, y2 - y1)
                arm = max(10.0, min(26.0, min(w, h) * 0.28))
                bw = 3.0 + pulse * 1.4
                col = bright if pulse > 0.62 else primary

                # Subtle thin dashed guide frame
                c.create_rectangle(x1, y1, x2, y2, outline=primary, width=1, dash=(6, 6))
                # Four bold animated corner brackets
                c.create_line(x1, y1 + arm, x1, y1, x1 + arm, y1, fill=col, width=bw, capstyle="round", joinstyle="round")
                c.create_line(x2 - arm, y1, x2, y1, x2, y1 + arm, fill=col, width=bw, capstyle="round", joinstyle="round")
                c.create_line(x1, y2 - arm, x1, y2, x1 + arm, y2, fill=col, width=bw, capstyle="round", joinstyle="round")
                c.create_line(x2 - arm, y2, x2, y2, x2, y2 - arm, fill=col, width=bw, capstyle="round", joinstyle="round")

                # Orbiting scan dot traveling around the perimeter
                perim = 2.0 * (w + h)
                d = ((elapsed * 190.0) % perim) if perim > 1.0 else 0.0
                if d < w:
                    dx, dy = x1 + d, y1
                elif d < w + h:
                    dx, dy = x2, y1 + (d - w)
                elif d < 2.0 * w + h:
                    dx, dy = x2 - (d - w - h), y2
                else:
                    dx, dy = x1, y2 - (d - 2.0 * w - h)
                dr = 4.2 + pulse * 1.2
                c.create_oval(dx - dr, dy - dr, dx + dr, dy + dr, fill=bright, outline=primary, width=1.5)
            else:
                col = bright if pulse > 0.55 else primary
                for bar in entry["edges"]:
                    if bar and bar.winfo_exists():
                        bar.configure(bg=col)

        self.highlight_timer = self.root.after(33, self._animate_highlights)

    def set_ask_status(self, status_text: str, reply_text: str = None):
        if self.ask_reply_label and self.ask_reply_label.winfo_exists():
            anchor = self.ask_action_row if (self.ask_action_row and self.ask_action_row.winfo_ismapped()) else (self.ask_entry.master if self.ask_entry else None)
            if reply_text:
                self.ask_reply_label.configure(text=reply_text[:280])
                if not self.ask_reply_label.winfo_ismapped():
                    self.ask_reply_label.pack(fill="x", before=anchor)
            else:
                self.ask_reply_label.configure(text="")
                if self.ask_reply_label.winfo_ismapped():
                    self.ask_reply_label.pack_forget()
            self.position_ask_window()

    def _toggle_pilot_mode(self):
        self.pilot_enabled = not self.pilot_enabled
        if self.ask_pilot_btn and self.ask_pilot_btn.winfo_exists():
            if self.pilot_enabled:
                self.ask_pilot_btn.configure(bg="#7c2d12", fg="#fed7aa", activebackground="#9a3412", activeforeground="#ffedd5")
            else:
                self.ask_pilot_btn.configure(bg="#1f1f26", fg="#71717a", activebackground="#272730", activeforeground="#d4d4d8")
        msg = "Pilot Mode ON — I can click & paste code!" if self.pilot_enabled else "Pilot Mode set to auto-detect."
        self.message = msg
        self.msg_until = time.time() + 5.0
        self.set_ask_status("pilot", msg)

    def _decide_pilot(self, choice: str):
        self.pilot_decision = choice
        if choice == "auto":
            self.pilot_auto = True
        self.pilot_pending_label = ""
        ev = self.pilot_event
        if ev is not None:
            ev.set()

    def _stop_pilot(self):
        self.pilot_stop_requested = True
        self.pilot_decision = "stop"
        self.pilot_pending_label = ""
        ev = self.pilot_event
        if ev is not None:
            ev.set()
        self.hide_cursor()
        self._sync_ask_actions()

    def start_pilot_goal(self, goal: str):
        if self.pilot_active:
            self._stop_pilot()
            time.sleep(0.1)
        if not self.server_url:
            self.set_ask_status("error", "Reconnect via Mochi Code to use Pilot Mode.")
            return
        self.pilot_active = True
        self.pilot_auto = False
        self.pilot_stop_requested = False
        self.pilot_pending_label = ""
        self.state = "THINKING"
        self.message = ""
        self.set_ask_status("pilot", "Looking at your screen…")
        self._sync_ask_actions()

        def worker():
            action_log = []
            try:
                for step in range(15):
                    if self.pilot_stop_requested:
                        break
                    pos = get_os_cursor_pos()
                    if pos is not None and pos[0] <= 3 and pos[1] <= 3:
                        self.root.after(0, lambda: self.set_ask_status("stopped", "Stopped by top-left corner."))
                        break
                    try:
                        b64 = capture_screen_base64()
                    except Exception:
                        self.root.after(0, lambda: self.set_ask_status("error", "Allow Screen Recording so I can see and interact."))
                        break
                    payload = {
                        "goal": goal,
                        "mode": "pilot",
                        "os": SYSTEM,
                        "screenImageBase64": b64,
                        "actionLog": action_log,
                        "screenWidth": int(self.sw),
                        "screenHeight": int(self.sh),
                        "brainMode": "smart",
                    }
                    req = urllib.request.Request(
                        f"{self.server_url}/api/mochi-code/pilot",
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=35) as resp:
                        data = json.loads(resp.read().decode("utf-8"))

                    if self.pilot_stop_requested:
                        break

                    act = str(data.get("action") or "done").lower()
                    nx = float(data.get("x", 500) or 500)
                    ny = float(data.get("y", 500) or 500)
                    button = "right" if data.get("button") == "right" else "left"
                    text = str(data.get("text") or "")[:4000]
                    submit = bool(data.get("submit", False))
                    keys = str(data.get("keys") or "")[:40]
                    dy = int(data.get("dy") or 0)
                    reason = str(data.get("reason") or act)[:36]
                    reply = str(data.get("reply") or "").strip()[:240]

                    self.root.after(
                        0,
                        lambda a=nx, b=ny, l=reason, c=(act in ("click", "double_click", "done")): self.show_cursor(a, b, l, click=c, ttl=16.0),
                    )

                    if act == "done":
                        self.root.after(0, lambda r=reply or "Done!": (self.trigger_boop(), self.set_ask_status("done", r)))
                        self.root.after(2400, self.hide_cursor)
                        break

                    if act == "move":
                        action_log.append(f"moved to ({int(nx)},{int(ny)}): {reason}")
                        time.sleep(0.55)
                        continue

                    if act == "wait":
                        ms = max(250, min(2000, int(data.get("ms") or 600)))
                        time.sleep(ms / 1000.0)
                        action_log.append(f"waited {ms}ms")
                        continue

                    short_label = (
                        f"Paste code" if (act == "type" and ("\\n" in text or len(text) > 28))
                        else f"Type: {text[:16]}" if act == "type"
                        else f"Keys: {keys}" if act == "hotkey"
                        else f"Scroll" if act == "scroll"
                        else reason
                    )

                    if not self.pilot_auto:
                        ev = threading.Event()
                        self.pilot_event = ev
                        self.pilot_decision = ""

                        def show_prompt(lbl=short_label, r=reply):
                            self.pilot_pending_label = lbl
                            self.set_ask_status("confirm", r or lbl)
                            self._sync_ask_actions()

                        self.root.after(0, show_prompt)
                        ev.wait(timeout=180.0)
                        self.pilot_event = None
                        if self.pilot_stop_requested or self.pilot_decision in ("stop", ""):
                            break

                    self.root.after(0, self._sync_ask_actions)
                    time.sleep(0.28)
                    px = int(round((nx / 1000.0) * self.sw))
                    py = int(round((ny / 1000.0) * self.sh))
                    res = execute_os_action(act, px, py, button=button, text=text, keys=keys, dy=dy, submit=submit)
                    if res.get("executed"):
                        self.root.after(0, lambda: setattr(self, "cur_ripple_at", time.time()))
                        extra = " + Enter" if (act == "type" and submit) else ""
                        action_log.append(f"executed {act}{extra} ({reason}) at ({int(nx)},{int(ny)})")
                        self.root.after(0, lambda r=reason: self.set_ask_status("pilot", f"✓ {r}"))
                    else:
                        err = str(res.get("error") or "Real control unavailable here.")
                        self.pilot_auto = False
                        self.root.after(0, lambda e=err: self.set_ask_status("error", e))
                        break
                    time.sleep(0.55)
            except Exception as exc:
                msg = str(exc)[:160] or "Pilot error."
                self.root.after(0, lambda m=msg: self.set_ask_status("error", m))
            finally:
                def finish():
                    self.pilot_active = False
                    self.pilot_pending_label = ""
                    self.pilot_event = None
                    self.state = "IDLE"
                    self._sync_ask_actions()
                self.root.after(0, finish)

        threading.Thread(target=worker, daemon=True).start()

    def submit_question(self, question: str, use_screen: bool = False, auto_triggered: bool = False):
        if self.asking:
            return
        if is_pilot_request(question):
            self.start_pilot_goal(question[6:].strip() if question.lower().startswith("/pilot ") else question)
            return
        if not self.server_url:
            msg = "Reconnect via Mochi Code to ask questions."
            self.message = msg
            self.msg_until = time.time() + 7.0
            self.set_ask_status("no server", msg)
            return

        self.asking = True
        self.state = "THINKING"
        self.message = ""
        self.msg_until = 0.0
        self.set_ask_status("working", None)

        def worker():
            screen_b64 = None
            screen_tip = ""
            try:
                if use_screen:
                    try:
                        screen_b64 = capture_screen_base64()
                    except Exception as cap_exc:
                        if not auto_triggered:
                            raise
                        screen_b64 = None
                        err_msg = str(cap_exc)
                        if is_explicit_screen_ask(question):
                            if "IMAGE_TOO_LARGE" in err_msg:
                                screen_tip = " (Screenshot was too large to send — try again.)"
                            elif "PERMISSION_DENIED" in err_msg or "Screen Recording" in err_msg:
                                screen_tip = " (Allow Screen Recording in settings so I can see your screen.)"
                payload = {
                    "message": question,
                    "cwdName": os.path.basename(os.getcwd()) or "desktop",
                    "projectTree": "",
                    "history": self.history[-8:],
                    "brainMode": "smart",
                    "fromOverlay": True,
                }
                if screen_b64:
                    payload["screenImageBase64"] = screen_b64
                req = urllib.request.Request(
                    f"{self.server_url}/api/mochi-code/turn",
                    data=json.dumps(payload).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=55) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                reply = str(data.get("reply") or "Done!").strip()
                highlights = sanitize_highlights(data.get("highlights"))
                raw_actions = data.get("actions") if isinstance(data.get("actions"), list) else []
                desktop_writes = []
                other_actions = 0
                for act in raw_actions:
                    if not isinstance(act, dict):
                        continue
                    if act.get("type") == "write" and isinstance(act.get("content"), str):
                        clean = normalize_desktop_rel(act.get("path", ""))
                        if clean:
                            desktop_writes.append({
                                "path": act.get("path", ""),
                                "clean": clean,
                                "content": act.get("content", ""),
                                "reason": str(act.get("reason") or ""),
                            })
                        else:
                            other_actions += 1
                    else:
                        other_actions += 1
                if desktop_writes:
                    if reply == "" or len(reply) < 8:
                        reply = f"Ready to save {len(desktop_writes)} file{'s' if len(desktop_writes) != 1 else ''} to your Desktop!"
                elif other_actions > 0:
                    reply = f"{reply} (Run this in the terminal to save files.)"
                elif screen_tip and "screen recording" not in reply.lower():
                    reply = f"{reply}{screen_tip}"
                self.history.append({"role": "user", "content": question})
                self.history.append({"role": "assistant", "content": reply})

                def on_ok():
                    self.asking = False
                    self.state = "SPEAKING"
                    self.message = reply[:180]
                    self.msg_until = time.time() + (12.0 if desktop_writes else 9.0)
                    if highlights:
                        self.show_highlights(highlights)
                    if desktop_writes:
                        self.pending_writes = desktop_writes
                        self.last_saved_open_path = ""
                        self.last_saved_folder = ""
                        self.open_ask_box()
                    self.set_ask_status("ready", reply)
                    self._sync_ask_actions()
                    self.root.after(2200, self._back_to_idle)

                self.root.after(0, on_ok)
            except urllib.error.HTTPError as exc:
                err_text = f"Server error ({exc.code}). Try again."
                self.root.after(0, lambda: self._on_ask_error(err_text))
            except Exception as exc:
                err_text = str(exc) or "Couldn't reach Mochi."
                self.root.after(0, lambda: self._on_ask_error(err_text[:180]))

        threading.Thread(target=worker, daemon=True).start()

    def _on_ask_error(self, err_text: str):
        self.asking = False
        self.state = "IDLE"
        self.message = err_text
        self.msg_until = time.time() + 7.0
        self.set_ask_status("error", err_text)

    def _back_to_idle(self):
        if not self.asking and self.state == "SPEAKING":
            self.state = "IDLE"

    def toggle_drift(self):
        self.drift = not self.drift

    def trigger_boop(self):
        self.happy_until = time.time() + 1.8
        self.boop_start = time.time()

    def on_press(self, ev):
        self.dragging = True
        self.drag_dx = ev.x_root - int(self.pos_x)
        self.drag_dy = ev.y_root - int(self.pos_y)
        self.down_pos = (ev.x_root, ev.y_root)

    def on_drag(self, ev):
        if not self.dragging:
            return
        mw = self.layer_w if self.layered is not None else self.win_w
        mh = self.layer_h if self.layered is not None else self.win_h
        self.pos_x = float(max(-16, min(self.sw - mw + 16, ev.x_root - self.drag_dx)))
        self.pos_y = float(max(-10, min(self.sh - mh + 16, ev.y_root - self.drag_dy)))
        self.target_x = self.pos_x
        self.target_y = self.pos_y
        if self.layered is None:
            self.root.geometry(f"+{int(self.pos_x)}+{int(self.pos_y)}")
        else:
            self._position_windows_hud()
        self.position_ask_window()

    def on_release(self, ev):
        self.dragging = False
        moved = math.hypot(ev.x_root - self.down_pos[0], ev.y_root - self.down_pos[1])
        if moved < 6:
            now = time.time()
            if now - self.last_click < 0.30:
                if self.click_timer is not None:
                    self.root.after_cancel(self.click_timer)
                    self.click_timer = None
                self.trigger_boop()
                self.last_click = 0.0
            else:
                self.last_click = now
                if self.click_timer is not None:
                    self.root.after_cancel(self.click_timer)
                self.click_timer = self.root.after(260, self._handle_single_click)

    def _handle_single_click(self):
        self.click_timer = None
        if self.ask_win and self.ask_win.winfo_exists():
            self.close_ask_box()
        else:
            self.open_ask_box()

    def on_menu(self, ev):
        try:
            self.menu.tk_popup(ev.x_root, ev.y_root)
        finally:
            self.menu.grab_release()

    def draw_bubble_text(self, text):
        if not text:
            return
        cx = self.win_w * 0.5
        t_id = self.canvas.create_text(
            cx,
            self.win_h - 6,
            text=str(text)[:140],
            width=max(120, int(round(self.win_w - 16))),
            fill=BUBBLE_FG,
            font=(UI_FONT, 8),
            anchor="s",
            justify="center",
        )
        bb = self.canvas.bbox(t_id)
        if not bb:
            return
        x1 = max(4, bb[0] - 8)
        y1 = max(4, bb[1] - 4)
        x2 = min(self.win_w - 4, bb[2] + 8)
        y2 = min(self.win_h - 2, bb[3] + 4)
        bg_id = self.canvas.create_polygon(
            rounded_rect_points(x1, y1, x2, y2, 8),
            smooth=True,
            fill=BUBBLE_BG,
            outline=BUBBLE_BORDER,
            width=1,
        )
        self.canvas.tag_lower(bg_id, t_id)

    def draw_mochi_layered(self, now):
        t = now - self.start_time
        s = self.eff_scale
        is_building = self.state == "BUILDING"
        is_working = self.state in ("THINKING", "BUILDING")
        bob_speed = 3.2 if is_building else (2.7 if is_working else 1.85)
        bob_amp = 6.5 * s if is_working else 4.8 * s
        bob_y = int(round(math.sin(t * bob_speed) * bob_amp))
        base_oy = int(round(8 * s)) + bob_y

        frame = bytearray(self.layer_w * self.layer_h * 4)
        rad_t = math.radians(HALO_TILT_DEG)
        ct, st = math.cos(rad_t), math.sin(rad_t)
        orbit_speed = 6.2 if is_building else 4.8
        comet_lags = [0.0, -0.28, -0.54]
        center_x = self.layer_w * 0.5
        center_y = base_oy + self.l_body_h * 0.5

        if is_working:
            angle = t * orbit_speed
            for idx, lag in enumerate(comet_lags):
                a = angle + lag
                if math.sin(a) < 0.0:
                    lx = HALO_RX * s * math.cos(a)
                    ly = HALO_RY * s * math.sin(a)
                    bsw, bsh, bpx = self.l_beads[idx]
                    bx = int(round(center_x + lx * ct - ly * st - bsw * 0.5))
                    by = int(round(center_y + lx * st + ly * ct - bsh * 0.5))
                    blit_premul_bgra(frame, self.layer_w, self.layer_h, bpx, bsw, bsh, bx, by)

        blit_premul_bgra(frame, self.layer_w, self.layer_h, self.l_body_rgba, self.l_body_w, self.l_body_h, 0, base_oy)

        is_happy = now < self.happy_until
        blink_phase = t % 4.8
        is_blink = (not is_happy) and (4.62 < blink_phase < 4.74)
        eye_key = "happy" if is_happy else ("blink" if is_blink else "neutral")
        esw, esh, epx = self.l_eyes[eye_key]
        gx = (4.5 if is_working else 0.0) * s
        gy = (-3.8 if is_working else 0.0) * s
        ex = int(round(center_x + gx - esw * 0.5))
        ey = int(round(center_y - 5.0 * s + gy - esh * 0.5))
        blit_premul_bgra(frame, self.layer_w, self.layer_h, epx, esw, esh, ex, ey)

        if is_working:
            angle = t * orbit_speed
            for idx, lag in enumerate(comet_lags):
                a = angle + lag
                if math.sin(a) >= 0.0:
                    lx = HALO_RX * s * math.cos(a)
                    ly = HALO_RY * s * math.sin(a)
                    bsw, bsh, bpx = self.l_beads[idx]
                    bx = int(round(center_x + lx * ct - ly * st - bsw * 0.5))
                    by = int(round(center_y + lx * st + ly * ct - bsh * 0.5))
                    blit_premul_bgra(frame, self.layer_w, self.layer_h, bpx, bsw, bsh, bx, by)

        self.layered.present(bytes(frame), int(self.pos_x), int(self.pos_y))

        # Only show compact reply bubble when speaking & chat bubble is closed (no thinking bubble!)
        if self.hud_win and self.hud_win.winfo_exists():
            ask_open = bool(self.ask_win and self.ask_win.winfo_exists())
            show_reply = (not is_working) and (not ask_open) and bool(self.message and now < self.msg_until)
            if show_reply:
                self.hud_label.configure(text=self.message[:160], fg="#f4f4f5")
                self.hud_win.deiconify()
                self._position_windows_hud()
            else:
                self.hud_win.withdraw()

    def draw_mochi(self, now):
        if self.layered is not None:
            self.draw_mochi_layered(now)
            return

        self.canvas.delete("all")
        t = now - self.start_time
        u = self.user_scale
        cx = self.win_w * 0.5

        is_building = self.state == "BUILDING"
        is_working = self.state in ("THINKING", "BUILDING")
        bob_speed = 3.2 if is_building else (2.7 if is_working else 1.85)
        bob_amp = (6.0 if is_working else 4.5) * u
        cy = (SPRITE_H * 0.5 + 8.0) * u + math.sin(t * bob_speed) * bob_amp

        core_r = CORE_R * u
        halo_rx = HALO_RX * u
        halo_ry = HALO_RY * u
        halo_stroke = max(2.2, HALO_STROKE * u)
        rim_stroke = max(1.2, RIM_STROKE * u)

        # Boop expanding golden ring
        boop_age = now - self.boop_start
        if self.boop_start > 0 and boop_age < 0.65:
            rp = boop_age / 0.65
            rr = core_r + rp * 26.0 * u
            self.canvas.create_oval(
                cx - rr, cy - rr, cx + rr, cy + rr,
                outline=HALO_HEX, width=max(1, int(3.0 * (1.0 - rp))),
            )

        orbit_speed = 6.2 if is_building else 4.8
        comet_lags = [0.0, -0.28, -0.54]
        rad_t = math.radians(HALO_TILT_DEG)
        ct, st = math.cos(rad_t), math.sin(rad_t)

        if self.use_native_vector:
            back_pts = rotated_ellipse_points(cx, cy, halo_rx, halo_ry, HALO_TILT_DEG, 180, 360, 72)
            self.canvas.create_line(*back_pts, fill=HALO_HEX, width=halo_stroke, capstyle="round", smooth=True)

            if is_working:
                angle = t * orbit_speed
                for lag, r_dot, fill_c in [(0.0, 5.4 * u, HALO_HEX), (-0.28, 3.8 * u, RIM_HEX), (-0.54, 2.5 * u, "#fde68a")]:
                    a = angle + lag
                    if math.sin(a) < 0.0:
                        lx = halo_rx * math.cos(a)
                        ly = halo_ry * math.sin(a)
                        px = cx + lx * ct - ly * st
                        py = cy + lx * st + ly * ct
                        self.canvas.create_oval(px - r_dot, py - r_dot, px + r_dot, py + r_dot, fill=fill_c, outline=RIM_HEX, width=max(0.8, 1.2 * u))

            self.canvas.create_oval(
                cx - core_r, cy - core_r, cx + core_r, cy + core_r,
                fill=CORAL_HEX, outline=RIM_HEX, width=rim_stroke,
            )

            is_happy = now < self.happy_until
            blink_phase = t % 4.8
            is_blink = (not is_happy) and (4.62 < blink_phase < 4.74)
            gx = (4.6 if is_working else 0.0) * u
            gy = (-3.8 if is_working else 0.0) * u
            ey = cy - 5.0 * u + gy
            lx_e = cx - 13.0 * u + gx
            rx_e = cx + 13.0 * u + gx

            if is_happy:
                self.canvas.create_line(lx_e - 7.5 * u, ey + 4.0 * u, lx_e, ey - 8.5 * u, lx_e + 7.5 * u, ey + 4.0 * u, fill=EYE_HEX, width=max(2.0, 5.2 * u), capstyle="round", smooth=True)
                self.canvas.create_line(rx_e - 7.5 * u, ey + 4.0 * u, rx_e, ey - 8.5 * u, rx_e + 7.5 * u, ey + 4.0 * u, fill=EYE_HEX, width=max(2.0, 5.2 * u), capstyle="round", smooth=True)
            elif is_blink:
                self.canvas.create_line(lx_e - 5.2 * u, ey + 0.5 * u, lx_e + 5.2 * u, ey + 0.5 * u, fill=EYE_HEX, width=max(1.5, 3.2 * u), capstyle="round")
                self.canvas.create_line(rx_e - 5.2 * u, ey + 0.5 * u, rx_e + 5.2 * u, ey + 0.5 * u, fill=EYE_HEX, width=max(1.5, 3.2 * u), capstyle="round")
            else:
                self.canvas.create_polygon(rotated_capsule_polygon(lx_e, ey, 10.8 * u, 21.6 * u, 5.0, 10), fill=EYE_HEX, outline="")
                self.canvas.create_polygon(rotated_capsule_polygon(rx_e, ey, 10.8 * u, 21.6 * u, -5.0, 10), fill=EYE_HEX, outline="")

            front_pts = rotated_ellipse_points(cx, cy, halo_rx, halo_ry, HALO_TILT_DEG, 0, 180, 72)
            self.canvas.create_line(*front_pts, fill=HALO_HEX, width=halo_stroke, capstyle="round", smooth=True)

            if is_working:
                angle = t * orbit_speed
                for lag, r_dot, fill_c in [(0.0, 5.4 * u, HALO_HEX), (-0.28, 3.8 * u, RIM_HEX), (-0.54, 2.5 * u, "#fde68a")]:
                    a = angle + lag
                    if math.sin(a) >= 0.0:
                        lx = halo_rx * math.cos(a)
                        ly = halo_ry * math.sin(a)
                        px = cx + lx * ct - ly * st
                        py = cy + lx * st + ly * ct
                        self.canvas.create_oval(px - r_dot, py - r_dot, px + r_dot, py + r_dot, fill=fill_c, outline=RIM_HEX, width=max(0.8, 1.2 * u))
        else:
            if is_working:
                angle = t * orbit_speed
                for idx, lag in enumerate(comet_lags):
                    a = angle + lag
                    if math.sin(a) < 0.0:
                        lx = halo_rx * math.cos(a)
                        ly = halo_ry * math.sin(a)
                        self.canvas.create_image(cx + lx * ct - ly * st, cy + lx * st + ly * ct, image=self.bead_imgs[idx])

            self.canvas.create_image(cx, cy, image=self.body_img)

            is_happy = now < self.happy_until
            blink_phase = t % 4.8
            is_blink = (not is_happy) and (4.62 < blink_phase < 4.74)
            eye_key = "happy" if is_happy else ("blink" if is_blink else "neutral")
            gx = (4.2 if is_working else 0.0) * u
            gy = (-3.4 if is_working else 0.0) * u
            self.canvas.create_image(cx + gx, cy - 5.0 * u + gy, image=self.eye_imgs[eye_key])

            if is_working:
                angle = t * orbit_speed
                for idx, lag in enumerate(comet_lags):
                    a = angle + lag
                    if math.sin(a) >= 0.0:
                        lx = halo_rx * math.cos(a)
                        ly = halo_ry * math.sin(a)
                        self.canvas.create_image(cx + lx * ct - ly * st, cy + lx * st + ly * ct, image=self.bead_imgs[idx])

        # Only show compact reply caption when speaking & chat bubble is closed (never a thinking bubble!)
        ask_open = bool(self.ask_win and self.ask_win.winfo_exists())
        if (not is_working) and (not ask_open) and self.message and now < self.msg_until:
            self.draw_bubble_text(self.message)

    def tick(self):
        now = time.time()
        ask_open = bool(self.ask_win and self.ask_win.winfo_exists())
        focusing_hl = now < self.highlight_focus_until
        win_w = self.layer_w if self.layered is not None else self.win_w
        win_h = self.layer_h if self.layered is not None else self.win_h
        if not self.dragging and (focusing_hl or (self.drift and not ask_open and self.state not in ("THINKING", "BUILDING"))):
            if not focusing_hl and now >= self.next_drift_at:
                self.target_x = float(random.randint(24, max(30, self.sw - win_w - 24)))
                self.target_y = float(random.randint(36, max(44, self.sh - win_h - 80)))
                self.next_drift_at = now + random.uniform(7.0, 13.0)
            lerp = 0.085 if focusing_hl else 0.024
            self.pos_x += (self.target_x - self.pos_x) * lerp
            self.pos_y += (self.target_y - self.pos_y) * lerp
            if self.layered is None:
                self.root.geometry(f"+{int(self.pos_x)}+{int(self.pos_y)}")
            if ask_open:
                self.position_ask_window()

        if self.cur_visible:
            self.cur_x += (self.cur_tx - self.cur_x) * 0.22
            self.cur_y += (self.cur_ty - self.cur_y) * 0.22
            self._render_virtual_cursor(now)

        self.draw_mochi(now)
        self.root.after(33, self.tick)

    def run(self):
        self.root.mainloop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Mochi transparent desktop overlay")
    parser.add_argument("--port", type=int, default=47821)
    parser.add_argument("--token", type=str, default=os.environ.get("MOCHI_IPC_TOKEN", ""))
    parser.add_argument("--server", type=str, default=os.environ.get("MOCHI_SERVER", ""))
    args = parser.parse_args()
    MochiOverlay(args.port, args.token, args.server).run()
`;
}

export function getMochiCodeCliSource(defaultServerUrl: string): string {
  const safeDefaultUrl = JSON.stringify(defaultServerUrl);
  return `#!/usr/bin/env node
/**
 * Mochi Code — interactive terminal coding agent + flying desktop companion.
 * Zero npm dependencies (Node.js 18+). No API keys stored on your computer.
 * Use ↑/↓ arrow keys + Enter to navigate menus and approve edits.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import readline from "node:readline";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SERVER_URL = (process.env.MOCHI_SERVER || ${safeDefaultUrl}).replace(/\\/+$/, "");
const CWD = path.resolve(process.cwd());
const IPC_PORT = Number(process.env.MOCHI_IPC_PORT) || 47821;
const IPC_TOKEN = crypto.randomBytes(16).toString("hex");

const C = {
  reset: "\\x1b[0m",
  bold: "\\x1b[1m",
  dim: "\\x1b[2m",
  amber: "\\x1b[38;5;221m",
  coral: "\\x1b[38;5;209m",
  teal: "\\x1b[38;5;80m",
  green: "\\x1b[38;5;114m",
  rose: "\\x1b[38;5;204m",
};

const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".venv", "__pycache__", ".cache", "target",
]);

const CLI_VERSION = 12;

let brainMode = "smart";
let autoScreen = true;
let history = [];
let overlayProc = null;

function getDesktopDir() {
  return path.resolve(path.join(os.homedir(), "Desktop"));
}

function parseDesktopSubpath(relPath) {
  let clean = String(relPath || "").trim().replace(/\\\\/g, "/");
  while (clean.startsWith("./")) clean = clean.slice(2);
  const low = clean.toLowerCase();
  for (const prefix of ["~/desktop/", "/desktop/", "desktop/"]) {
    if (low.startsWith(prefix)) {
      const rest = clean.slice(prefix.length).replace(/^\\/+/, "");
      if (!rest || rest.includes(":")) return null;
      const parts = rest.split("/").filter((p) => p && p !== ".");
      if (!parts.length || parts.some((p) => p === "..")) return null;
      return parts.join("/");
    }
  }
  return null;
}

function formatDisplayPath(relPath) {
  const desk = parseDesktopSubpath(relPath);
  if (desk) return \`Desktop/\${desk}\`;
  return String(relPath || "").replace(/^\\.\\//, "");
}

function resolveSafePath(relPath) {
  if (typeof relPath !== "string" || !relPath.trim()) {
    throw new Error("Empty file path.");
  }
  const desktopSub = parseDesktopSubpath(relPath);
  if (desktopSub) {
    const deskDir = getDesktopDir();
    const resolved = path.resolve(deskDir, ...desktopSub.split("/"));
    if (resolved !== deskDir && !resolved.startsWith(deskDir + path.sep)) {
      throw new Error(\`Blocked path outside Desktop: \${relPath}\`);
    }
    return resolved;
  }
  let clean = relPath.trim().replace(/\\\\/g, "/");
  while (clean.startsWith("./")) clean = clean.slice(2);
  const cwdName = path.basename(CWD);
  if (cwdName && clean.toLowerCase().startsWith(\`\${cwdName.toLowerCase()}/\`) && !fs.existsSync(path.join(CWD, cwdName))) {
    clean = clean.slice(cwdName.length + 1);
  }
  const resolved = path.resolve(CWD, clean);
  if (resolved !== CWD && !resolved.startsWith(CWD + path.sep)) {
    throw new Error(\`Blocked path outside project folder: \${relPath}\`);
  }
  return resolved;
}

function openPathInBrowser(targetPath) {
  if (!targetPath || !fs.existsSync(targetPath)) return false;
  try {
    if (process.platform === "darwin") {
      execFileSync("open", [targetPath], { stdio: "ignore" });
    } else if (process.platform === "win32") {
      execFileSync("cmd", ["/c", "start", "", targetPath], { stdio: "ignore" });
    } else {
      execFileSync("xdg-open", [targetPath], { stdio: "ignore" });
    }
    return true;
  } catch {
    return false;
  }
}

function listProjectTree(dir = CWD, prefix = "", depth = 0, out = []) {
  if (depth > 3 || out.length >= 120) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= 120) break;
    if (entry.name.startsWith(".") && entry.name !== ".env.example") continue;
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      out.push(\`\${prefix}\${entry.name}/\`);
      listProjectTree(path.join(dir, entry.name), prefix + "  ", depth + 1, out);
    } else {
      out.push(\`\${prefix}\${entry.name}\`);
    }
  }
  return out;
}

function searchInProject(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return "Empty search query.";
  const hits = [];
  function walk(dir, depth) {
    if (depth > 4 || hits.length >= 40) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (hits.length >= 40) break;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !IGNORE_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name), depth + 1);
        }
        continue;
      }
      const full = path.join(dir, entry.name);
      try {
        const stat = fs.statSync(full);
        if (stat.size > 200_000) continue;
        const text = fs.readFileSync(full, "utf8");
        const lines = text.split(/\\r?\\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(q)) {
            hits.push(\`\${path.relative(CWD, full)}:\${i + 1}: \${lines[i].trim().slice(0, 140)}\`);
            if (hits.length >= 40) break;
          }
        }
      } catch { /* skip binary/unreadable */ }
    }
  }
  walk(CWD, 0);
  return hits.length ? hits.join("\\n") : \`No matches for "\${query}".\`;
}

function captureScreenBase64() {
  const stamp = Date.now();
  const tmpJpg = path.join(os.tmpdir(), \`mochi-shot-\${stamp}.jpg\`);
  const tmpPng = path.join(os.tmpdir(), \`mochi-shot-\${stamp}.png\`);
  const plat = process.platform;
  let outFile = tmpJpg;
  try {
    if (plat === "darwin") {
      try {
        execFileSync("screencapture", ["-x", "-t", "jpg", tmpJpg], { stdio: "ignore", timeout: 12000 });
        outFile = tmpJpg;
      } catch {
        execFileSync("screencapture", ["-x", "-t", "png", tmpPng], { stdio: "ignore", timeout: 12000 });
        outFile = tmpPng;
      }
    } else if (plat === "win32") {
      const psScript = [
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;",
        "$b = [System.Windows.Forms.SystemInformation]::VirtualScreen;",
        "$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height);",
        "$g = [System.Drawing.Graphics]::FromImage($bmp);",
        "$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size);",
        "$g.Dispose();",
        "$out = $bmp;",
        "if ($bmp.Width -gt 1600) { $nh = [int][Math]::Round($bmp.Height * (1600.0 / $bmp.Width)); $out = New-Object System.Drawing.Bitmap(1600, $nh); $g2 = [System.Drawing.Graphics]::FromImage($out); $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $g2.DrawImage($bmp, 0, 0, 1600, $nh); $g2.Dispose(); }",
        "$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1;",
        "$ep = New-Object System.Drawing.Imaging.EncoderParameters(1);",
        "$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 78L);",
        "$out.Save($args[0], $enc, $ep);",
        "if ($out -ne $bmp) { $out.Dispose() } $bmp.Dispose();",
      ].join(" ");
      execFileSync("powershell", ["-NoProfile", "-Command", psScript, tmpJpg], { stdio: "ignore", timeout: 15000 });
      outFile = tmpJpg;
    } else {
      const linuxTools = [
        ["scrot", ["-q", "80", tmpJpg], tmpJpg],
        ["scrot", [tmpPng], tmpPng],
        ["gnome-screenshot", ["-f", tmpPng], tmpPng],
        ["import", ["-window", "root", tmpPng], tmpPng],
      ];
      let captured = false;
      for (const [cmd, args, target] of linuxTools) {
        try {
          execFileSync(cmd, args, { stdio: "ignore", timeout: 12000 });
          if (fs.existsSync(target) && fs.statSync(target).size >= 100) {
            outFile = target;
            captured = true;
            break;
          }
        } catch { /* try next */ }
      }
      if (!captured) {
        throw new Error("Install scrot, gnome-screenshot, or imagemagick to capture your screen.");
      }
    }
    const buf = fs.readFileSync(outFile);
    if (buf.length < 100) {
      throw new Error("PERMISSION_DENIED: Screen capture was blocked.");
    }
    return buf.toString("base64");
  } finally {
    for (const f of [tmpJpg, tmpPng]) {
      try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ }
    }
  }
}

async function notifyOverlay(state, message = "", close = false, extra = undefined) {
  try {
    const body = extra ? { state, message, close, ...extra } : { state, message, close };
    await fetch(\`http://127.0.0.1:\${IPC_PORT}/state\`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: \`Bearer \${IPC_TOKEN}\`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    // overlay not running
  }
}

async function postOverlayCursor(payload) {
  try {
    const res = await fetch(\`http://127.0.0.1:\${IPC_PORT}/cursor\`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: \`Bearer \${IPC_TOKEN}\`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

async function callServerPilot(payload) {
  const res = await fetch(\`\${SERVER_URL}/api/mochi-code/pilot\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || \`Server returned HTTP \${res.status}\`);
  }
  return data;
}

async function waitForOverlayHealth(child, timeoutMs = 2800) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode !== null) return false;
    try {
      const res = await fetch(\`http://127.0.0.1:\${IPC_PORT}/health\`);
      if (res.ok) return true;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

function findPythonCandidate() {
  const candidates =
    process.platform === "win32"
      ? [
          ["py", ["-3"]],
          ["python", []],
          ["python3", []],
        ]
      : [
          ["python3", []],
          ["python", []],
        ];
  for (const [cmd, prefix] of candidates) {
    try {
      const ver = execFileSync(cmd, [...prefix, "-c", "import sys; print(sys.version_info[0])"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2500,
      }).trim();
      if (ver === "3") {
        return { cmd, prefix };
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function openBrowserFallback() {
  try {
    if (process.platform === "darwin") {
      execFileSync("open", [SERVER_URL], { stdio: "ignore" });
    } else if (process.platform === "win32") {
      execFileSync("rundll32", ["url.dll,FileProtocolHandler", SERVER_URL], { stdio: "ignore" });
    } else {
      execFileSync("xdg-open", [SERVER_URL], { stdio: "ignore" });
    }
    console.log(\`\${C.teal}Opened Mochi in your browser — click Float Mochi in the top right.\${C.reset}\`);
  } catch {
    console.log(\`\${C.dim}Open \${SERVER_URL} and click Float Mochi.\${C.reset}\`);
  }
}

const OVERLAY_REQUIRED_VERSION = 12;

async function fetchRemoteVersions() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(\`\${SERVER_URL}/api/mochi-code/version\`, { cache: "no-store", signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      cliVersion: Number(data?.cliVersion) || 0,
      overlayVersion: Number(data?.overlayVersion) || 0,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureLatestOverlay(force = false, minVersion = OVERLAY_REQUIRED_VERSION) {
  const scriptPath = path.join(__dirname, "overlay.py");
  if (!force && fs.existsSync(scriptPath)) {
    try {
      const head = fs.readFileSync(scriptPath, "utf8").slice(0, 400);
      const m = head.match(/MOCHI_OVERLAY_VERSION=(\\d+)/);
      if (m && Number(m[1]) >= minVersion) {
        return false;
      }
    } catch {
      // fall through and refresh
    }
  }
  try {
    const res = await fetch(\`\${SERVER_URL}/api/mochi-code/overlay.py\`, { cache: "no-store" });
    if (res.ok) {
      const text = await res.text();
      if (text.includes("MOCHI_OVERLAY_VERSION=")) {
        fs.writeFileSync(scriptPath, text, "utf8");
        console.log(\`\${C.teal}Updated desktop mascot to v\${minVersion}!\${C.reset}\`);
        return true;
      }
    }
  } catch {
    // offline — use existing file if present
  }
  return false;
}

async function ensureLatestBundle(force = false) {
  const versions = force ? { cliVersion: CLI_VERSION, overlayVersion: OVERLAY_REQUIRED_VERSION } : await fetchRemoteVersions();
  const targetOverlay = Math.max(OVERLAY_REQUIRED_VERSION, versions?.overlayVersion || 0);
  const targetCli = versions?.cliVersion || 0;
  let overlayUpdated = false;
  let cliUpdated = false;

  if (force || (targetOverlay > 0 && targetOverlay >= OVERLAY_REQUIRED_VERSION)) {
    overlayUpdated = await ensureLatestOverlay(force, targetOverlay);
  }
  if (force || targetCli > CLI_VERSION) {
    try {
      const res = await fetch(\`\${SERVER_URL}/api/mochi-code/mochi-code.mjs\`, { cache: "no-store" });
      if (res.ok) {
        const text = await res.text();
        if (text.includes("CLI_VERSION") && text.includes("resolveSafePath")) {
          fs.writeFileSync(path.join(__dirname, "mochi-code.mjs"), text, "utf8");
          cliUpdated = true;
          console.log(\`\${C.green}Updated Mochi Code CLI to v\${targetCli || CLI_VERSION}!\${C.reset}\`);
        }
      }
    } catch {
      if (force) console.log(\`\${C.rose}Couldn't update CLI right now.\${C.reset}\`);
    }
  }
  return { overlayUpdated, cliUpdated };
}

async function launchOverlay() {
  if (overlayProc && overlayProc.exitCode === null && !overlayProc.killed) {
    console.log(\`\${C.amber}Mochi is already flying on your desktop!\${C.reset}\`);
    return true;
  }
  const scriptPath = path.join(__dirname, "overlay.py");
  await ensureLatestOverlay(false);
  if (!fs.existsSync(scriptPath)) {
    console.log(\`\${C.rose}overlay.py not found next to mochi-code.mjs.\${C.reset}\`);
    return false;
  }

  const py = findPythonCandidate();
  if (!py) {
    console.log(\`\${C.rose}Python 3 wasn't found on this computer.\${C.reset}\`);
    console.log(\`\${C.dim}Install Python 3 (with tkinter) to fly Mochi natively on your desktop, or use Float Mochi in the browser.\${C.reset}\`);
    openBrowserFallback();
    return false;
  }

  let stderrBuf = "";
  const child = spawn(
    py.cmd,
    [...py.prefix, scriptPath, "--port", String(IPC_PORT), "--token", IPC_TOKEN, "--server", SERVER_URL],
    {
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, PYTHONUNBUFFERED: "1", MOCHI_SERVER: SERVER_URL },
    }
  );
  child.stderr?.on("data", (chunk) => {
    stderrBuf += String(chunk);
  });
  child.on("exit", () => {
    if (overlayProc === child) overlayProc = null;
  });

  process.stdout.write(\`\${C.dim}Launching Mochi on your desktop...\${C.reset}\\r\`);
  const ok = await waitForOverlayHealth(child, 3200);
  process.stdout.write("\\x1b[2K\\r");

  if (!ok) {
    try { child.kill(); } catch { /* ignore */ }
    const detail = stderrBuf.trim();
    console.log(\`\${C.rose}Desktop Mochi couldn't open a window.\${C.reset}\`);
    if (detail) {
      console.log(\`\${C.dim}\${detail}\${C.reset}\`);
    } else if (process.platform === "darwin") {
      console.log(\`\${C.dim}Tip: run "brew install python-tk" or use Float Mochi in the browser.\${C.reset}\`);
    } else if (process.platform === "linux") {
      console.log(\`\${C.dim}Tip: run "sudo apt install python3-tk" (needs a desktop display, not headless SSH).\${C.reset}\`);
    } else {
      console.log(\`\${C.dim}Tip: reinstall Python 3 with "tcl/tk and IDLE" checked, or use Float Mochi in the browser.\${C.reset}\`);
    }
    openBrowserFallback();
    return false;
  }

  overlayProc = child;
  console.log(\`\${C.coral}Mochi is flying on your desktop!\${C.reset} \${C.dim}(Click to ask · Drag to move · Double-click to boop · Right-click for menu)\${C.reset}\`);
  setTimeout(() => void notifyOverlay("HAPPY", "Click me to ask anything!"), 350);
  return true;
}

async function stopOverlay() {
  if (!overlayProc) {
    console.log(\`\${C.dim}Desktop Mochi isn't running.\${C.reset}\`);
    return;
  }
  await notifyOverlay("IDLE", "", true);
  try { overlayProc.kill(); } catch { /* ignore */ }
  overlayProc = null;
  console.log(\`\${C.dim}Closed desktop Mochi.\${C.reset}\`);
}

function askText(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (ans) => {
      rl.close();
      resolve(ans);
    });
  });
}

/**
 * Arrow-key interactive selector (↑ / ↓ to move, Enter to pick, Esc to cancel).
 * Falls back cleanly to a numbered prompt when stdin is not a TTY.
 */
async function selectWithArrows(title, options, initialIndex = 0) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(\`\\n\${title}\`);
    options.forEach((opt, i) => console.log(\`  \${i + 1}. \${opt.label}\`));
    const raw = (await askText("Choose number (blank to cancel): ")).trim();
    const num = Number(raw);
    if (num >= 1 && num <= options.length) return options[num - 1].value;
    return null;
  }

  return new Promise((resolve) => {
    let idx = Math.max(0, Math.min(options.length - 1, initialIndex));
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) {
        process.stdout.write(\`\\x1b[\${renderedLines}A\`);
      }
      const lines = [
        \`\${C.bold}\${title}\${C.reset} \${C.dim}(↑/↓ arrows, Enter to pick, Esc to cancel)\${C.reset}\`,
        ...options.map((opt, i) => {
          const active = i === idx;
          const marker = active ? \`\${C.amber}❯\${C.reset}\` : " ";
          const label = active ? \`\${C.bold}\${C.amber}\${opt.label}\${C.reset}\` : opt.label;
          const hint = opt.hint ? \` \${C.dim}\${opt.hint}\${C.reset}\` : "";
          return \`  \${marker} \${label}\${hint}\`;
        }),
      ];
      for (const line of lines) {
        process.stdout.write(\`\\x1b[2K\${line}\\n\`);
      }
      renderedLines = lines.length;
    };

    const cleanup = () => {
      process.stdin.removeListener("keypress", onKey);
      try { process.stdin.setRawMode(false); } catch { /* ignore */ }
      process.stdin.pause();
    };

    const finish = (value) => {
      cleanup();
      resolve(value);
    };

    const onKey = (_str, key) => {
      if (!key) return;
      if (key.ctrl && key.name === "c") {
        process.stdout.write("\\n");
        finish("__EXIT__");
        return;
      }
      if (key.name === "up" || key.name === "k") {
        idx = (idx - 1 + options.length) % options.length;
        render();
      } else if (key.name === "down" || key.name === "j") {
        idx = (idx + 1) % options.length;
        render();
      } else if (key.name === "return" || key.name === "enter") {
        finish(options[idx].value);
      } else if (key.name === "escape") {
        finish(null);
      } else if (key.name === "y" && options.some((o) => o.value === "yes")) {
        finish("yes");
      } else if (key.name === "n" && options.some((o) => o.value === "no")) {
        finish("no");
      }
    };

    readline.emitKeypressEvents(process.stdin);
    process.stdin.resume();
    try { process.stdin.setRawMode(true); } catch { /* ignore */ }
    process.stdout.write("\\n");
    render();
    process.stdin.on("keypress", onKey);
  });
}

function openScreenPermissionSettings() {
  try {
    if (process.platform === "darwin") {
      execFileSync("open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"], {
        stdio: "ignore",
      });
      console.log(\`\${C.teal}Opened Screen Recording Settings.\${C.reset} \${C.dim}Turn on the switch next to your Terminal app, then try again.\${C.reset}\`);
    } else if (process.platform === "win32") {
      execFileSync("rundll32", ["url.dll,FileProtocolHandler", "ms-settings:privacy"], {
        stdio: "ignore",
      });
      console.log(\`\${C.teal}Opened Windows Privacy Settings.\${C.reset} \${C.dim}Allow screen capture if prompted, then try again.\${C.reset}\`);
    } else {
      console.log(\`\${C.dim}Allow screen sharing in your desktop privacy prompt when asked.\${C.reset}\`);
    }
  } catch {
    console.log(\`\${C.dim}Open your device's Privacy & Security → Screen Recording settings and enable Terminal.\${C.reset}\`);
  }
}

async function ensureScreenPermission(forceCheck = false) {
  const markerPath = path.join(__dirname, ".screen-permission-ok");
  if (!forceCheck && fs.existsSync(markerPath)) return true;

  // Always try capturing silently first — never nag when permission is already granted!
  try {
    const sample = captureScreenBase64();
    if (sample && sample.length > 100) {
      try { fs.writeFileSync(markerPath, "ok\\n", "utf8"); } catch { /* ignore */ }
      if (forceCheck) {
        console.log(\`\${C.green}Screen permission works! Mochi can see your screen.\${C.reset}\`);
      }
      return true;
    }
  } catch (err) {
    console.log(\`\${C.rose}Your device hasn't allowed screen reading yet.\${C.reset}\`);
    const msg = err instanceof Error ? err.message : "";
    if (msg && process.platform === "linux") {
      console.log(\`\${C.dim}\${msg}\${C.reset}\`);
    }
  }

  while (true) {
    const pick = await selectWithArrows("Screen permission needed", [
      { label: "Open device settings for me", value: "settings", hint: "turns on screen access" },
      { label: "I allowed it — try again", value: "retry" },
      { label: "Skip for now", value: "skip" },
    ]);
    if (pick === "settings") {
      openScreenPermissionSettings();
      continue;
    }
    if (pick === "retry") {
      try {
        const sample = captureScreenBase64();
        if (sample && sample.length > 100) {
          try { fs.writeFileSync(markerPath, "ok\\n", "utf8"); } catch { /* ignore */ }
          console.log(\`\${C.green}Got it! Mochi can see your screen now.\${C.reset}\`);
          return true;
        }
      } catch {
        console.log(\`\${C.rose}Still blocked.\${C.reset} \${C.dim}Make sure your Terminal app is switched ON, then restart Terminal if your computer asks.\${C.reset}\`);
      }
      continue;
    }
    return false;
  }
}

async function confirmWithArrows(title) {
  const choice = await selectWithArrows(title, [
    { label: "Yes, allow Mochi", value: "yes", hint: "(y)" },
    { label: "No, skip this", value: "no", hint: "(n)" },
  ]);
  return choice === "yes";
}

function previewDiff(oldText, newText) {
  const oldLines = oldText.split(/\\r?\\n/);
  const newLines = newText.split(/\\r?\\n/);
  const added = Math.max(0, newLines.length - oldLines.length);
  const removed = Math.max(0, oldLines.length - newLines.length);
  console.log(\`\${C.dim}  lines: \${oldLines.length} -> \${newLines.length} (+\${added} / -\${removed})\${C.reset}\`);
  const sample = newLines.slice(0, 18);
  for (const line of sample) {
    console.log(\`  \${C.green}+ \${line.slice(0, 140)}\${C.reset}\`);
  }
  if (newLines.length > 18) {
    console.log(\`  \${C.dim}... (\${newLines.length - 18} more lines)\${C.reset}\`);
  }
}

async function callServerTurn(payload) {
  const res = await fetch(\`\${SERVER_URL}/api/mochi-code/turn\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || \`Server returned HTTP \${res.status}\`);
  }
  return data;
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function startSpinner(initialLabel) {
  let label = initialLabel;
  let frame = 0;
  let stopped = false;
  const startedAt = Date.now();
  const isTTY = Boolean(process.stdout.isTTY);

  const render = () => {
    if (stopped) return;
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    const sym = SPINNER_FRAMES[frame % SPINNER_FRAMES.length];
    frame += 1;
    process.stdout.write(
      \`\\x1b[2K\\r\${C.amber}\${sym}\${C.reset} \${C.bold}\${label}\${C.reset}\${C.dim}…  (\${elapsed}s)\${C.reset}\`
    );
  };

  let timer = null;
  if (isTTY) {
    render();
    timer = setInterval(render, 90);
  } else {
    console.log(\`\${C.amber}●\${C.reset} \${label}…\`);
  }

  return {
    update(nextLabel) {
      label = nextLabel;
      if (isTTY) {
        render();
      } else {
        console.log(\`\${C.amber}●\${C.reset} \${label}…\`);
      }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      if (isTTY) {
        process.stdout.write("\\x1b[2K\\r");
      }
    },
  };
}

const SCREEN_QUERY_RE = /\\b(screen|see|look|watch|page|tab|window|wallpaper|monitor|browser|website|which\\s+one|pick|compare|cheaper|price|rating|review|popup|read\\s+this|explain\\s+this|what\\s+is\\s+this|what'?s\\s+on|what'?s\\s+this|this\\s+error|on\\s+this|wildberries|ozon|chess|screenshot|photo|image|picture|chart|graph)\\b|экран|видишь|посмотри|глянь|выбрать|какой|какая|лучше|дешевле|здесь|тут|что\\s+тут|что\\s+это|страниц|окн/i;
const EXPLICIT_SCREEN_RE = /\\b(on\\s+my\\s+screen|see\\s+my\\s+screen|look\\s+at\\s+my\\s+screen|read\\s+my\\s+screen|my\\s+screen|what\\s+do\\s+you\\s+see|what'?s\\s+on\\s+screen)\\b|на\\s+экране|видишь\\s+экран|посмотри\\s+на\\s+экран/i;
const PROMISE_ONLY_RE = /\\b(creating|building|writing|generating)\\s+(your|the|a|an|this|files|app|project|page|timer|game|site)\\b|\\blet'?s\\s+(build|create|make)\\s+(it|that|this|your|a|an)\\b|\\bi'?ll\\s+(build|create|make|write)\\s+(it|that|this|your|a|an|the)\\b|\\bi'?m\\s+(creating|building|writing|making)\\s+(it|that|this|your|a|an|the)\\b/i;

function isActionRequest(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  const explicitCommandStart =
    /^(build|create|make|generate|scaffold|write|fix|refactor|implement|clone|save|put|edit|update|continue|построй|создай|сделай|исправь|напиши|почини)\\b/i.test(s) ||
    /^(can|could|would)\\s+you\\s+(please\\s+)?(build|create|make|generate|put|save|write|fix)\\b/i.test(s);
  if (explicitCommandStart) return true;
  if (/\\?\\s*$/.test(s)) return false;
  if (/^(why|what|how|who|when|where|which|is|are|was|were|do|does|did|can|could|would|should|hi|hey|hello|yo|sup|thanks|thank\\s+you|ok|okay|cool|nice|huh|hm|hmm|почему|зачем|как|что|кто|где|когда|какой|какая|привет|эй|хей|спасибо)\\b/i.test(s)) {
    return false;
  }
  return /\\b(put|save)\\s+.+\\s+(on|to|in)\\s+(my\\s+)?desktop\\b/i.test(s);
}

function shouldCaptureScreen(text) {
  const s = String(text || "");
  if (isActionRequest(s) && !EXPLICIT_SCREEN_RE.test(s)) return false;
  return SCREEN_QUERY_RE.test(s);
}

function isExplicitScreenAsk(text) {
  return EXPLICIT_SCREEN_RE.test(String(text || ""));
}

async function maybeAutoCaptureScreen(text) {
  if (!autoScreen || !shouldCaptureScreen(text)) return undefined;
  const markerPath = path.join(__dirname, ".screen-permission-ok");
  const hasMarker = fs.existsSync(markerPath);
  try {
    console.log(\`\${C.dim}  ▸ Looking at your screen…\${C.reset}\`);
    const b64 = captureScreenBase64();
    if (b64 && b64.length > 100) {
      if (!hasMarker) {
        try { fs.writeFileSync(markerPath, "ok\\n", "utf8"); } catch { /* ignore */ }
      }
      return b64;
    }
  } catch {
    if (isExplicitScreenAsk(text)) {
      const allowed = await ensureScreenPermission(false);
      if (allowed) {
        try {
          const retryB64 = captureScreenBase64();
          if (retryB64 && retryB64.length > 100) return retryB64;
        } catch { /* fall through */ }
      }
    }
  }
  return undefined;
}

async function runAgentTurn(userText, screenBase64 = undefined) {
  let prompt = userText;
  let stepScreen = screenBase64;
  const userWantsBuild = isActionRequest(userText);
  let stepLabel = screenBase64
    ? "Reading your screen"
    : userWantsBuild
      ? "Working on it"
      : "Thinking";
  let nudgedOnce = false;
  let createdHtmlPath = "";
  const wantsDesktop = /desktop|рабочий стол|рабочем столе/i.test(userText);
  await notifyOverlay(userWantsBuild ? "BUILDING" : "THINKING", stepLabel);

  for (let step = 0; step < 8; step++) {
    const tree = listProjectTree().join("\\n");
    const isBuildStep = step > 0 || userWantsBuild;
    if (step > 0 && !stepLabel) stepLabel = "Building next step";
    await notifyOverlay(isBuildStep ? "BUILDING" : "THINKING", stepLabel);
    const spinner = startSpinner(stepLabel);
    let data;
    try {
      data = await callServerTurn({
        message: prompt,
        cwdName: path.basename(CWD),
        projectTree: tree,
        history: history.slice(-10),
        brainMode,
        screenImageBase64: stepScreen,
      });
    } catch (err) {
      spinner.stop();
      const msg = err instanceof Error ? err.message : String(err);
      console.log(\`\${C.rose}Error:\${C.reset} \${msg}\`);
      await notifyOverlay("IDLE", "Oops, couldn't reach server.");
      return;
    }
    stepScreen = undefined;
    spinner.stop();

    const actions = Array.isArray(data.actions) ? data.actions : [];
    const highlights = Array.isArray(data.highlights) ? data.highlights : [];
    const replyText = typeof data.reply === "string" ? data.reply.trim() : "";

    // Safety guard: only nudge if the user genuinely asked to build/edit AND Mochi gave an empty promise
    if (
      !nudgedOnce &&
      step === 0 &&
      !actions.length &&
      userWantsBuild &&
      (PROMISE_ONLY_RE.test(replyText) || !replyText)
    ) {
      nudgedOnce = true;
      console.log(\`\${C.amber}  ▸ Starting steps…\${C.reset}\`);
      const deskHint = wantsDesktop ? " Prefix every file path with desktop/<folder-name>/ (for example desktop/my-app/index.html)." : "";
      prompt = \`User request: "\${userText}"\\nYour last reply ("\${replyText.slice(0, 160)}") did NOT include any actions yet. Start working RIGHT NOW: emit concrete read/search actions (to inspect existing files) or complete write actions (to create new files) and set done: false.\${deskHint}\`;
      stepLabel = "Starting work";
      continue;
    }

    if (replyText || highlights.length) {
      if (replyText) {
        console.log(\`\\n\${C.coral}Mochi:\${C.reset} \${replyText}\`);
        history.push({ role: "user", content: userText });
        history.push({ role: "assistant", content: replyText });
      }
      await notifyOverlay(
        "SPEAKING",
        replyText.slice(0, 150),
        false,
        highlights.length ? { highlights } : undefined
      );
    }

    if (!actions.length) {
      if (createdHtmlPath && fs.existsSync(createdHtmlPath)) {
        const openNow = await confirmWithArrows(\`Open \${path.basename(createdHtmlPath)} in your browser?\`);
        if (openNow) {
          openPathInBrowser(createdHtmlPath);
          console.log(\`  \${C.teal}Opened \${createdHtmlPath}\${C.reset}\`);
        }
      }
      setTimeout(() => void notifyOverlay("IDLE"), 1800);
      return;
    }

    const toolNotes = [];
    const writeActions = actions.filter((a) => a && a.type === "write" && a.path && typeof a.content === "string");
    const nonWriteActions = actions.filter((a) => !(a && a.type === "write" && a.path && typeof a.content === "string"));

    let writeStrategy = "ask";
    if (writeActions.length >= 2) {
      console.log(\`\\n\${C.amber}Mochi is ready to save \${writeActions.length} files:\${C.reset}\`);
      for (const wa of writeActions) {
        console.log(\`  \${C.dim}• \${formatDisplayPath(wa.path)}\${C.reset}\`);
      }
      const pick = await selectWithArrows(
        \`Save all \${writeActions.length} files?\`,
        [
          { label: \`Save all \${writeActions.length} files\`, value: "all", hint: "fastest" },
          { label: "Review each file", value: "each", hint: "preview diff one by one" },
          { label: "Cancel", value: "cancel" },
        ],
        0
      );
      writeStrategy = pick === "__EXIT__" ? "cancel" : pick;
    }

    const saveOneWrite = async (action, autoApprove) => {
      const displayPath = formatDisplayPath(action.path);
      const shortName = path.basename(action.path);
      await notifyOverlay("BUILDING", \`Ready to save \${shortName}\`);
      const full = resolveSafePath(action.path);
      let ok = autoApprove;
      if (!ok) {
        const prev = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "";
        const what = action.reason || \`Save changes to \${displayPath}\`;
        console.log(\`\\n\${C.amber}Mochi wants to save a file:\${C.reset} \${C.bold}\${what}\${C.reset}\`);
        console.log(\`  \${C.dim}File: \${displayPath}\${C.reset}\`);
        previewDiff(prev, action.content);
        ok = await confirmWithArrows(\`Allow Mochi to save \${displayPath}?\`);
      }
      if (ok) {
        const writeSpin = startSpinner(\`Saving \${shortName}\`);
        await notifyOverlay("BUILDING", \`Saving \${shortName}\`);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, action.content, "utf8");
        writeSpin.stop();
        console.log(\`  \${C.green}✓ Saved \${displayPath}\${C.reset}\`);
        if (full.toLowerCase().endsWith("/index.html") || full.toLowerCase().endsWith("\\\\index.html")) {
          createdHtmlPath = full;
        } else if (!createdHtmlPath && full.toLowerCase().endsWith(".html")) {
          createdHtmlPath = full;
        }
        toolNotes.push(\`WROTE \${displayPath} (approved by user).\`);
        stepLabel = \`Finishing after \${shortName}\`;
      } else {
        console.log(\`  \${C.dim}Skipped \${displayPath}.\${C.reset}\`);
        toolNotes.push(\`SKIPPED write to \${displayPath} (declined by user).\`);
        stepLabel = "Adjusting plan";
      }
    };

    for (const action of nonWriteActions) {
      try {
        if (action.type === "read" && action.path) {
          const shortName = path.basename(action.path);
          console.log(\`\${C.teal}  ▸ Reading \${action.path}…\${C.reset}\`);
          await notifyOverlay("THINKING", \`Reading \${shortName}\`);
          const full = resolveSafePath(action.path);
          const content = fs.readFileSync(full, "utf8").slice(0, 16000);
          console.log(\`\${C.teal}  ✓ Read \${action.path}\${C.reset}\`);
          toolNotes.push(\`FILE \${action.path}:\\n\${content}\`);
          stepLabel = \`Thinking about \${shortName}\`;
        } else if (action.type === "search" && action.query) {
          const shortQuery = String(action.query).slice(0, 26);
          console.log(\`\${C.teal}  ▸ Searching "\${action.query}"…\${C.reset}\`);
          await notifyOverlay("THINKING", \`Searching "\${shortQuery}"\`);
          const hits = searchInProject(action.query);
          console.log(\`\${C.teal}  ✓ Searched "\${action.query}"\${C.reset}\`);
          toolNotes.push(\`SEARCH "\${action.query}":\\n\${hits}\`);
          stepLabel = \`Checking matches for "\${shortQuery}"\`;
        } else if (action.type === "run" && action.command) {
          await notifyOverlay("BUILDING", "Waiting to run helper");
          const what = action.reason || "Run a helper step in your project folder";
          console.log(\`\\n\${C.amber}Mochi wants to run an action:\${C.reset} \${C.bold}\${what}\${C.reset}\`);
          console.log(\`  \${C.dim}Command: \${action.command}\${C.reset}\`);
          const ok = await confirmWithArrows("Allow Mochi to run this?");
          if (ok) {
            const runSpin = startSpinner("Running helper");
            await notifyOverlay("BUILDING", "Running helper");
            const parts = String(action.command).trim().split(/\\s+/);
            let out;
            try {
              out = execFileSync(parts[0], parts.slice(1), { cwd: CWD, encoding: "utf8", timeout: 25_000, maxBuffer: 512_000 });
            } finally {
              runSpin.stop();
            }
            const trimmed = String(out || "").slice(0, 4000);
            console.log(trimmed || \`  \${C.dim}(done, no output)\${C.reset}\`);
            toolNotes.push(\`CMD "\${action.command}" OUTPUT:\\n\${trimmed}\`);
            stepLabel = "Checking command result";
          } else {
            console.log(\`  \${C.dim}Skipped.\${C.reset}\`);
            toolNotes.push(\`SKIPPED command "\${action.command}".\`);
            stepLabel = "Adjusting plan";
          }
        } else {
          console.log(\`  \${C.dim}Skipped incomplete action (\${action.type}).\${C.reset}\`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.log(\`  \${C.rose}Action failed:\${C.reset} \${msg}\`);
        toolNotes.push(\`ERROR (\${action.type}): \${msg}\`);
        stepLabel = "Handling error";
      }
    }

    if (writeStrategy === "cancel") {
      console.log(\`  \${C.dim}Cancelled saving files.\${C.reset}\`);
      toolNotes.push("SKIPPED all writes (cancelled by user).");
      stepLabel = "Adjusting plan";
    } else {
      for (const wa of writeActions) {
        try {
          await saveOneWrite(wa, writeStrategy === "all");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.log(\`  \${C.rose}Action failed:\${C.reset} \${msg}\`);
          toolNotes.push(\`ERROR (write): \${msg}\`);
          stepLabel = "Handling error";
        }
      }
    }

    if (!toolNotes.length) {
      console.log(\`\${C.amber}  No file changes were made.\${C.reset}\`);
      return;
    }
    prompt = \`Tool results for "\${userText}":\\n\\n\${toolNotes.join("\\n\\n")}\\n\\nContinue with the next concrete actions if anything remains, or wrap up with a concise reply and done: true.\`;
    if (step === 7) {
      console.log(\`\${C.dim}  (Reached 8 steps — type "continue" if you want Mochi to keep going.)\${C.reset}\`);
    }
  }
}

function printBanner() {
  console.log(\`
\${C.coral}  ╭──────────────────────────────╮\${C.reset}
\${C.coral}  │\${C.reset}  \${C.amber}◠\${C.reset} \${C.bold}Mochi Code\${C.reset}  \${C.dim}desktop + cli\${C.reset}  \${C.coral}│\${C.reset}
\${C.coral}  ╰──────────────────────────────╯\${C.reset}
  \${C.dim}Folder:\${C.reset} \${CWD}
  \${C.dim}Server:\${C.reset} \${SERVER_URL}
  \${C.dim}Mode:\${C.reset}   \${brainMode}  \${C.dim}(type / for arrow-key menu)\${C.reset}
\`);
}

async function openModeMenu() {
  const picked = await selectWithArrows(
    "Choose reasoning mode",
    [
      { label: "fast", value: "fast", hint: "quickest replies" },
      { label: "smart", value: "smart", hint: "balanced default" },
      { label: "max", value: "max", hint: "deepest thinking" },
    ],
    ["fast", "smart", "max"].indexOf(brainMode)
  );
  if (picked === "fast" || picked === "smart" || picked === "max") {
    brainMode = picked;
    console.log(\`\${C.teal}Mode set to \${brainMode}\${C.reset}\`);
  }
}

async function saveOverlayScale(val) {
  const num = Math.max(0.45, Math.min(1.4, Math.round(Number(val) * 100) / 100));
  const prefsPath = path.join(__dirname, "overlay-prefs.json");
  try { fs.writeFileSync(prefsPath, JSON.stringify({ scale: num }), "utf8"); } catch { /* ignore */ }
  await notifyOverlay("IDLE", "", false, { scale: num });
  console.log(\`\${C.teal}Desktop Mochi size set to \${Math.round(num * 100)}%\${C.reset}\`);
}

async function openScaleMenu() {
  const picked = await selectWithArrows(
    "Choose desktop Mochi size",
    [
      { label: "Tiny (55%)", value: "0.55" },
      { label: "Small (70%)", value: "0.70", hint: "default" },
      { label: "Medium (85%)", value: "0.85" },
      { label: "Large (100%)", value: "1.00" },
      { label: "XL (125%)", value: "1.25" },
    ],
    1
  );
  if (picked && picked !== "__EXIT__") {
    await saveOverlayScale(Number(picked));
  }
}

async function ensureOverlayRunning() {
  if (overlayProc && overlayProc.exitCode === null && !overlayProc.killed) return true;
  return await launchOverlay();
}

async function runCursorGuide(goal) {
  const hasOverlay = await ensureOverlayRunning();
  if (!hasOverlay) {
    console.log(\`\${C.rose}Open desktop Mochi first to see Mochi's orange cursor.\${C.reset}\`);
    return;
  }
  const allowed = await ensureScreenPermission(false);
  if (!allowed) return;

  const task = String(goal || "").trim() || "Point at the most useful button or item on my screen right now.";
  const actionLog = [];
  console.log(\`\${C.amber}Own Cursor mode\${C.reset} \${C.dim}— Mochi uses his own orange cursor and never hijacks your mouse.\${C.reset}\`);

  for (let step = 0; step < 6; step++) {
    const spinner = startSpinner("Looking with Mochi's cursor");
    let stepData;
    try {
      const b64 = captureScreenBase64();
      stepData = await callServerPilot({
        goal: task,
        mode: "cursor",
        screenImageBase64: b64,
        actionLog,
        brainMode,
      });
    } catch (err) {
      spinner.stop();
      console.log(\`\${C.rose}Cursor guide failed:\${C.reset} \${err instanceof Error ? err.message : String(err)}\`);
      return;
    }
    spinner.stop();

    const label = stepData.reason || (stepData.action === "done" ? "All set" : "Look here");
    await postOverlayCursor({
      action: "move",
      x: stepData.x,
      y: stepData.y,
      label,
      click: true,
      ttl: 12,
      real: false,
    });
    if (stepData.reply) {
      console.log(\`\\n\${C.coral}Mochi:\${C.reset} \${stepData.reply}\`);
    } else {
      console.log(\`\\n\${C.amber}→ \${label}\${C.reset} \${C.dim}(\${stepData.x}, \${stepData.y})\${C.reset}\`);
    }
    actionLog.push(\`pointed at (\${stepData.x},\${stepData.y}): \${label}\`);

    if (stepData.action === "done") break;
    const next = await selectWithArrows("Next step?", [
      { label: "Point to next spot", value: "next", hint: "takes a fresh screenshot" },
      { label: "Done / hide cursor", value: "done" },
    ]);
    if (next !== "next") {
      await postOverlayCursor({ hide: true });
      break;
    }
  }
}

function isPilotRequest(text) {
  const s = String(text || "").trim().toLowerCase();
  if (!s) return false;
  if (/^\\/(pilot|control|click|type)\\b/.test(s)) return true;
  if (/(save|put|create|build)\\s+.*desktop/.test(s) && !/(editor|page|browser|window|box|vs\\s?code|codepen|here|into\\s)/.test(s)) {
    return false;
  }
  if (s.endsWith("?") && !/(click|type|write it|write the code|press|scroll|open\\s)/.test(s)) return false;
  return /(write the code|write code (here|in|on|into)|write it (here|in)|put the code|paste the code|paste it|type the code|type code|type this|type it|type here|type in |fill this|fill the |click |double[- ]click|right[- ]click|press |scroll |control my pc|take control|use your mouse|do it for me|run it|hit run|open chrome|open youtube|open notepad|open vs ?code|open browser|open calculator|go to |search for |enter the code|select all|submit it|fix it here|fix it on|edit this page|write in this|write on this|нажми|кликни|введи|вставь|напечатай|прокрути|открой |напиши код здесь|напиши код в |напиши код на |напиши код тут|управляй|сделай сам)/.test(s);
}

async function runPilotMode(goal) {
  const hasOverlay = await ensureOverlayRunning();
  if (!hasOverlay) {
    console.log(\`\${C.rose}Open desktop Mochi first so you can see Mochi's orange cursor before actions run.\${C.reset}\`);
    return;
  }
  const allowed = await ensureScreenPermission(false);
  if (!allowed) return;

  const task = String(goal || "").trim();
  if (!task) {
    console.log(\`\${C.amber}Usage:\${C.reset} /pilot open calculator and compute 12 * 8\`);
    return;
  }

  console.log(\`\\n\${C.amber}Pilot Mode\${C.reset} \${C.dim}— Mochi shows his orange cursor first and restores your mouse after each click.\${C.reset}\`);
  console.log(\`\${C.dim}Safety: flick your real mouse to the top-left corner or press Esc / Ctrl+C to stop immediately.\${C.reset}\`);

  const osName = process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "Darwin" : "Linux";
  const actionLog = [];
  let autoApprove = false;

  for (let step = 0; step < 15; step++) {
    const spinner = startSpinner(\`Pilot step \${step + 1}\`);
    let stepData;
    try {
      const b64 = captureScreenBase64();
      stepData = await callServerPilot({
        goal: task,
        mode: "pilot",
        os: osName,
        screenImageBase64: b64,
        actionLog,
        brainMode,
      });
    } catch (err) {
      spinner.stop();
      console.log(\`\${C.rose}Pilot failed:\${C.reset} \${err instanceof Error ? err.message : String(err)}\`);
      await postOverlayCursor({ hide: true });
      return;
    }
    spinner.stop();

    const act = stepData.action || "done";
    const label = stepData.reason || act;

    await postOverlayCursor({
      action: "move",
      x: stepData.x,
      y: stepData.y,
      label,
      click: act === "click" || act === "double_click" || act === "done",
      ttl: 15,
      real: false,
    });

    if (act === "done") {
      await notifyOverlay("HAPPY", stepData.reply || "Done!");
      console.log(\`\\n\${C.green}Mochi:\${C.reset} \${stepData.reply || "All done!"}\`);
      setTimeout(() => void postOverlayCursor({ hide: true }), 2600);
      return;
    }

    if (act === "move") {
      console.log(\`\${C.amber}  ▸ Pointing:\${C.reset} \${label}\${stepData.reply ? \` — \${stepData.reply}\` : ""}\`);
      actionLog.push(\`moved cursor to (\${stepData.x},\${stepData.y}): \${label}\`);
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }

    if (act === "wait") {
      const waitMs = Math.max(250, Math.min(2500, Number(stepData.ms) || 600));
      console.log(\`\${C.dim}  ▸ Waiting \${waitMs}ms: \${label}\${C.reset}\`);
      actionLog.push(\`waited \${waitMs}ms\`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    const previewText = stepData.text && stepData.text.length > 72
      ? \`\${stepData.text.replace(/\\n/g, " ↵ ").slice(0, 72)}… (\${stepData.text.length} chars)\`
      : String(stepData.text || "").replace(/\\n/g, " ↵ ");
    const detail =
      act === "type"
        ? \`Paste/type "\${previewText}"\`
        : act === "hotkey"
          ? \`Press \${stepData.keys}\`
          : act === "scroll"
            ? \`Scroll \${stepData.dy >= 0 ? "down" : "up"} at (\${stepData.x}, \${stepData.y})\`
            : \`\${act === "double_click" ? "Double-click" : "Click"} (\${stepData.button || "left"}) — \${label}\`;

    console.log(\`\\n\${C.coral}Step \${step + 1}:\${C.reset} \${detail}\${stepData.reply ? \`\\n\${C.dim}  \${stepData.reply}\${C.reset}\` : ""}\`);

    let modeChoice = autoApprove ? "yes" : null;
    if (!autoApprove) {
      modeChoice = await selectWithArrows("Run this action?", [
        { label: "Full Auto (run all remaining steps)", value: "auto", hint: "Esc/corner stops" },
        { label: "Do this step", value: "yes", hint: "(y)" },
        { label: "Skip this step", value: "skip" },
        { label: "Stop Pilot Mode", value: "stop" },
      ]);
    }
    if (modeChoice === "auto") {
      autoApprove = true;
      modeChoice = "yes";
    }
    if (modeChoice === "stop" || modeChoice === null || modeChoice === "__EXIT__") {
      console.log(\`\${C.dim}Pilot Mode stopped.\${C.reset}\`);
      await postOverlayCursor({ hide: true });
      return;
    }
    if (modeChoice === "skip") {
      actionLog.push(\`skipped: \${detail}\`);
      continue;
    }

    const res = await postOverlayCursor({
      action: act,
      x: stepData.x,
      y: stepData.y,
      button: stepData.button || "left",
      text: stepData.text || "",
      submit: Boolean(stepData.submit),
      keys: stepData.keys || "",
      dy: Number(stepData.dy) || 0,
      label,
      click: act === "click" || act === "double_click",
      ttl: 12,
      real: true,
    });

    if (res && res.error && String(res.error).toLowerCase().includes("kill switch")) {
      console.log(\`\${C.rose}Stopped by top-left corner kill switch.\${C.reset}\`);
      await postOverlayCursor({ hide: true });
      return;
    }
    if (!res || !res.executed) {
      console.log(\`\${C.amber}  Note:\${C.reset} \${(res && res.error) || "Real click unavailable here — keeping Mochi's own cursor visible."}\`);
      autoApprove = false;
      actionLog.push(\`pointed (no OS click): \${detail}\`);
    } else {
      console.log(\`\${C.green}  ✓ Done\${C.reset}\`);
      actionLog.push(\`executed: \${detail}\`);
    }
    await new Promise((r) => setTimeout(r, 600));
  }

  console.log(\`\${C.dim}Reached 15-step limit — stopping Pilot Mode safely.\${C.reset}\`);
  await postOverlayCursor({ hide: true });
}

async function openActionMenu() {
  const isFlying = Boolean(overlayProc && overlayProc.exitCode === null && !overlayProc.killed);
  const choice = await selectWithArrows("What should Mochi do?", [
    {
      label: isFlying ? "Stop desktop Mochi" : "Fly Mochi on desktop",
      value: isFlying ? "stop" : "fly",
      hint: isFlying ? "close floating mascot" : "spawn floating mascot",
    },
    { label: "Move Mochi's own cursor", value: "cursor", hint: "points without hijacking mouse" },
    { label: "Pilot my PC (opt-in)", value: "pilot", hint: "real clicks with confirmation" },
    { label: "Build an app", value: "build", hint: "create on Desktop or here" },
    { label: "Resize desktop Mochi", value: "scale", hint: "55% to 125%" },
    { label: "Read my screen", value: "screen", hint: "capture & highlight screen" },
    { label: \`Auto screen (now: \${autoScreen ? "on" : "off"})\`, value: "autoscreen", hint: "see screen on questions" },
    { label: "Check screen permission", value: "permissions", hint: "opens device popup / settings" },
    { label: "Type a message / edit code", value: "chat", hint: "stay in terminal chat" },
    { label: "List project files", value: "tree", hint: "show folder tree" },
    { label: \`Switch mode (now: \${brainMode})\`, value: "mode", hint: "fast / smart / max" },
    { label: "Clear memory", value: "clear", hint: "reset conversation" },
    { label: "Quit", value: "exit" },
  ]);

  if (choice === "__EXIT__" || choice === "exit") return "exit";
  if (choice === "fly") await launchOverlay();
  else if (choice === "stop") await stopOverlay();
  else if (choice === "cursor") {
    const q = (await askText(\`\${C.amber}What should Mochi point at? (blank for auto):\${C.reset} \`)).trim();
    await runCursorGuide(q);
  } else if (choice === "pilot") {
    const g = (await askText(\`\${C.amber}What should Mochi do on your PC?:\${C.reset} \`)).trim();
    if (g) await runPilotMode(g);
  } else if (choice === "build") {
    const idea = (await askText(\`\${C.amber}What should Mochi build?\${C.reset} \`)).trim();
    if (idea) {
      await runAgentTurn(\`Build a complete working standalone HTML/CSS/JS app for: \${idea}. Save all files cleanly.\`);
    }
  } else if (choice === "scale") await openScaleMenu();
  else if (choice === "autoscreen") {
    autoScreen = !autoScreen;
    console.log(\`\${C.teal}Auto screen is now \${autoScreen ? "ON" : "OFF"}\${C.reset}\`);
  } else if (choice === "permissions") await ensureScreenPermission(true);
  else if (choice === "tree") console.log(listProjectTree().join("\\n"));
  else if (choice === "mode") await openModeMenu();
  else if (choice === "clear") {
    history = [];
    console.log(\`\${C.dim}Memory cleared.\${C.reset}\`);
  } else if (choice === "screen") {
    const allowed = await ensureScreenPermission(false);
    if (!allowed) return "continue";
    const q = (await askText(\`\${C.amber}Ask about your screen (blank for auto):\${C.reset} \`)).trim()
      || "What do you see on my screen? Give me your best pick or quick tip.";
    try {
      console.log(\`\${C.dim}Capturing screen...\${C.reset}\`);
      const b64 = captureScreenBase64();
      await runAgentTurn(q, b64);
    } catch (err) {
      console.log(\`\${C.rose}Screen capture failed:\${C.reset} \${err instanceof Error ? err.message : String(err)}\`);
    }
  }
  return "continue";
}

async function main() {
  const args = process.argv.slice(2);
  const first = args[0] || "";

  process.on("SIGINT", async () => {
    await stopOverlay();
    process.exit(0);
  });

  if (first === "update") {
    await ensureLatestBundle(true);
    return;
  }

  // Auto-update overlay.py and mochi-code.mjs when server has a newer version
  const upd = await ensureLatestBundle(false);
  if (upd.cliUpdated) {
    console.log(\`\${C.dim}Re-run your command once to use the newest Mochi Code CLI.\${C.reset}\`);
  }

  if (first === "fly") {
    const ok = await launchOverlay();
    if (!ok) process.exit(1);
    console.log(\`\${C.dim}Click Mochi on your desktop to ask questions OR type below (press / for menu).\${C.reset}\`);
  }

  if (first === "scale") {
    const rawScale = Number(args[1]);
    if (Number.isFinite(rawScale)) {
      await saveOverlayScale(rawScale > 2 ? rawScale / 100 : rawScale);
    } else {
      await openScaleMenu();
    }
    return;
  }

  if (first === "permissions") {
    await ensureScreenPermission(true);
    return;
  }

  if (first === "build") {
    const idea = args.slice(1).join(" ").trim();
    if (!idea) {
      console.log(\`\${C.amber}Usage:\${C.reset} mochi build "a cozy pomodoro timer on my desktop"\`);
      return;
    }
    printBanner();
    await runAgentTurn(\`Build a complete working standalone HTML/CSS/JS app for: \${idea}. Save all files cleanly.\`);
    return;
  }

  if (first === "screen") {
    const allowed = await ensureScreenPermission(false);
    if (!allowed) return;
    const q = args.slice(1).join(" ").trim() || "What do you see on my screen? Give me your best pick or quick tip.";
    try {
      const b64 = captureScreenBase64();
      await runAgentTurn(q, b64);
    } catch (err) {
      console.log(\`\${C.rose}Screen capture failed:\${C.reset} \${err instanceof Error ? err.message : String(err)}\`);
    }
    return;
  }

  if (first === "cursor") {
    const goal = args.slice(1).join(" ").trim();
    await runCursorGuide(goal);
    return;
  }

  if (first === "pilot") {
    const goal = args.slice(1).join(" ").trim();
    await runPilotMode(goal);
    return;
  }

  printBanner();

  if (first === "menu") {
    const res = await openActionMenu();
    if (res === "exit") {
      await stopOverlay();
      return;
    }
  } else if (first && first !== "chat" && first !== "fly") {
    const cliText = args.join(" ");
    const autoB64 = await maybeAutoCaptureScreen(cliText);
    await runAgentTurn(cliText, autoB64);
  } else if (process.stdin.isTTY && first !== "fly") {
    const res = await openActionMenu();
    if (res === "exit") {
      await stopOverlay();
      return;
    }
  }

  while (true) {
    const raw = (await askText(\`\\n\${C.amber}mochi >\${C.reset} \`)).trim();
    if (!raw || raw === "/" || raw === "/menu" || raw === "/help") {
      const res = await openActionMenu();
      if (res === "exit") break;
      continue;
    }
    if (raw === "/exit" || raw === "/quit") break;
    if (raw === "/fly") {
      await launchOverlay();
      continue;
    }
    if (raw === "/stop") {
      await stopOverlay();
      continue;
    }
    if (raw === "/scale") {
      await openScaleMenu();
      continue;
    }
    if (raw.startsWith("/scale ")) {
      const n = Number(raw.slice(7).trim().replace("%", ""));
      if (Number.isFinite(n)) {
        await saveOverlayScale(n > 2 ? n / 100 : n);
      } else {
        await openScaleMenu();
      }
      continue;
    }
    if (raw === "/autoscreen") {
      autoScreen = !autoScreen;
      console.log(\`\${C.teal}Auto screen is now \${autoScreen ? "ON" : "OFF"}\${C.reset}\`);
      continue;
    }
    if (raw === "/permissions" || raw === "/permission") {
      await ensureScreenPermission(true);
      continue;
    }
    if (raw === "/tree") {
      console.log(listProjectTree().join("\\n"));
      continue;
    }
    if (raw === "/clear") {
      history = [];
      console.log(\`\${C.dim}Memory cleared.\${C.reset}\`);
      continue;
    }
    if (raw === "/mode") {
      await openModeMenu();
      continue;
    }
    if (raw.startsWith("/mode ")) {
      const m = raw.slice(6).trim().toLowerCase();
      if (m === "fast" || m === "smart" || m === "max") {
        brainMode = m;
        console.log(\`\${C.teal}Mode set to \${m}\${C.reset}\`);
      } else {
        await openModeMenu();
      }
      continue;
    }
    if (raw.startsWith("/read ")) {
      try {
        const p = raw.slice(6).trim();
        const full = resolveSafePath(p);
        console.log(fs.readFileSync(full, "utf8").slice(0, 8000));
      } catch (err) {
        console.log(\`\${C.rose}\${err instanceof Error ? err.message : String(err)}\${C.reset}\`);
      }
      continue;
    }
    if (raw === "/screen" || raw.startsWith("/screen ")) {
      const allowed = await ensureScreenPermission(false);
      if (!allowed) continue;
      const q = raw.slice(7).trim() || "What do you see on my screen? Give me your best pick or quick tip.";
      try {
        console.log(\`\${C.dim}Capturing screen...\${C.reset}\`);
        const b64 = captureScreenBase64();
        await runAgentTurn(q, b64);
      } catch (err) {
        console.log(\`\${C.rose}Screen capture failed:\${C.reset} \${err instanceof Error ? err.message : String(err)}\`);
      }
      continue;
    }
    if (raw === "/cursor off" || raw === "/cursor hide") {
      await postOverlayCursor({ hide: true });
      console.log(\`\${C.dim}Hid Mochi's cursor.\${C.reset}\`);
      continue;
    }
    if (raw === "/cursor" || raw.startsWith("/cursor ")) {
      await runCursorGuide(raw.slice(7).trim());
      continue;
    }
    if (raw === "/pilot" || raw.startsWith("/pilot ")) {
      await runPilotMode(raw.slice(6).trim());
      continue;
    }
    if (isPilotRequest(raw)) {
      await runPilotMode(raw);
      continue;
    }

    const autoB64 = await maybeAutoCaptureScreen(raw);
    await runAgentTurn(raw, autoB64);
  }

  await stopOverlay();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
`;
}

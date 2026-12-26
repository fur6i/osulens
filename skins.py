"""Private references to artwork and samples chosen with the native folder picker."""
import json
import os
from pathlib import Path
import re
import struct

from media import LIMITS, TYPES, sibling

SPRITES = """hitcircle hitcircleoverlay approachcircle cursor cursormiddle cursortrail
sliderstartcircle sliderstartcircleoverlay sliderendcircle sliderendcircleoverlay
sliderfollowcircle sliderb reversearrow spinner-approachcircle spinner-circle
spinner-middle spinner-middle2 spinner-top spinner-bottom spinner-glow followpoint""".split()
SWITCHES = ("cursorcentre", "cursorexpand", "cursorrotate", "cursortrailrotate",
            "hitcircleoverlayabovenumber", "sliderballflip", "layeredhitsounds")
MAX_PNG = 4 * 1024**2


def local_file(root, relative):
    parts = relative.replace("\\", "/").split("/")
    if len(parts) > 5 or any(not part or part.endswith((".", " ")) or os.path.isreserved(part)
                             or re.search(r'[<>:"|?*\x00-\x1f]', part) for part in parts):
        return None
    path = root
    for part in parts:
        path /= part
        if path.is_symlink() or path.is_junction():
            return None
    if path.is_file() and path.resolve().is_relative_to(root):
        return path


def settings(root):
    values = {}
    ini = local_file(root, "skin.ini")
    if ini:
        with ini.open("rb") as stream:
            raw = stream.read(256 * 1024 + 1)
        if len(raw) > 256 * 1024:
            raise ValueError("Skin settings exceed 256 KiB.")
        try:
            content = raw.decode("utf-8-sig")
        except UnicodeError:
            content = raw.decode("cp1252", errors="replace")
        enabled = True
        for line in content.splitlines():
            line = line.partition("//")[0].strip()
            if line.startswith("["):
                enabled = line.lower() in ("[general]", "[colours]", "[fonts]")
            elif enabled and ":" in line:
                key, value = line.split(":", 1)
                values[key.strip().lower()] = value.strip()[:160]
    info = {key: values.get(key) != "0" for key in SWITCHES}
    info["sliderballtint"] = values.get("sliderballtint") == "1"
    overlap = values.get("hitcircleoverlap", "")
    info["overlap"] = int(overlap) if re.fullmatch(r"-?\d{1,3}", overlap) else -2
    info["colors"] = []
    for key in [f"combo{i}" for i in range(1, 9)] + ["sliderborder", "slidertrackoverride", "sliderball"]:
        rgb = values.get(key, "").split(",")
        if len(rgb) == 3 and all(p.strip().isdecimal() and int(p) <= 255 for p in rgb):
            color = "#" + "".join(f"{int(p):02x}" for p in rgb)
            if key.startswith("combo"):
                info["colors"].append(color)
            else:
                info[key] = color
    return values.get("name") or root.name, values.get("hitcircleprefix", "default"), info


def png_pixels(header):
    if len(header) < 24 or header[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
        return 0
    w, h = struct.unpack(">II", header[16:24])
    return w * h if max(w, h) <= 2048 else 0


def register(db, folder):
    if str(folder).startswith("\\\\"):
        raise ValueError("Select a local skin folder.")
    root = folder.resolve(strict=True)
    if not root.is_dir() or str(root).startswith("\\\\"):
        raise ValueError("Select a local skin folder.")
    name, prefix, info = settings(root)
    images, sounds, files = {}, [], {}
    pixels = total = 0
    sprites = {key: key for key in SPRITES}
    sprites.update({f"digit{i}": f"{prefix}-{i}" for i in range(10)})
    sprites.update({f"sliderb{i}": f"sliderb{i}" for i in range(60)})
    for key, stem in sprites.items():
        for suffix, scale in (("@2x.png", 2), (".png", 1)):
            path = local_file(root, stem + suffix)
            if not path or path.stat().st_size > MAX_PNG:
                continue
            with path.open("rb") as stream:
                size = png_pixels(stream.read(24))
            if not size:
                continue
            pixels += size
            total += path.stat().st_size
            if pixels > 24_000_000 or total > 32 * 1024**2:
                raise ValueError("The skin artwork exceeds the viewer's memory limit.")
            images[key] = scale
            files[key] = [str(path.relative_to(root)), size]
            break
    if not images:
        raise ValueError("Choose the skin folder containing cursor.png, hitcircle.png or other playfield PNGs.")
    for bank in ("soft", "normal", "drum"):
        for sound in ("normal", "whistle", "finish", "clap"):
            key = bank + "-hit" + sound
            for ext in TYPES:
                path = sibling(root, key + ext, LIMITS["hit"])
                if path:
                    files[key] = [path.name, 0]
                    sounds.append(key)
                    break
    info.update(images=images, sounds=sounds)
    with db:
        return db.execute("""
            INSERT INTO skins(folder,name,info,files) VALUES (?,?,?,?)
            ON CONFLICT(folder) DO UPDATE SET name=excluded.name,info=excluded.info,files=excluded.files
            RETURNING id
        """, (str(root), name, json.dumps(info), json.dumps(files))).fetchone()[0]


def list_skins(db):
    return [dict(id=i, name=n) for i, n in db.execute("SELECT id,name FROM skins ORDER BY name,id")]


def manifest(db, skin_id):
    row = db.execute("SELECT info FROM skins WHERE id=?", (skin_id,)).fetchone()
    return json.loads(row[0]) if row else None


def asset(db, skin_id, key):
    row = db.execute("SELECT folder,files FROM skins WHERE id=?", (skin_id,)).fetchone()
    if not row or not (entry := json.loads(row[1]).get(key)):
        return None
    root = Path(row[0])
    if not root.is_absolute() or root.resolve() != root:
        return None
    name, pixels = entry
    limit = MAX_PNG if pixels else LIMITS["hit"]
    path = local_file(root, name) if pixels else sibling(root, name, limit)
    if path:
        with path.open("rb") as stream:
            data = stream.read(limit + 1)
        if len(data) <= limit and (not pixels or png_pixels(data) == pixels):
            return data, "image/png" if pixels else TYPES[path.suffix.lower()]

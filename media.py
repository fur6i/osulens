"""Only a locally selected, checksum-matched map can grant access to companion audio."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat

from formats import MAX_FILE, parse_map

LIMITS = {"song": 48 * 1024**2, "hit": 1024**2}
TYPES = {".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav"}


def sibling(folder, name, limit):
    if (not name or len(name) > 250 or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            or os.path.isreserved(name) or Path(name).suffix.lower() not in TYPES):
        return None
    path = folder / name
    try:
        info = path.lstat()
        if (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT or info.st_nlink != 1
                or not stat.S_ISREG(info.st_mode) or path.resolve().parent != folder.resolve()):
            return None
        if not 44 < path.stat().st_size <= limit:
            return None
        with path.open("rb") as stream:
            if not os.path.samestat(info, os.fstat(stream.fileno())):
                return None
            header = stream.read(12)
        if (header.startswith((b"OggS", b"ID3")) or header[:4] == b"RIFF" and header[8:] == b"WAVE"
                or header[0] == 255 and header[1] & 224 == 224):
            return path
    except (OSError, IndexError):
        return None


def sample_sets(data):
    """Read v14 sample banks and circle/slider-head additions, ignoring custom paths."""
    banks = ("normal", "normal", "soft", "drum")
    bank, index = 1, 0
    points = []
    section = ""
    for line in data.decode("utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith("//"):
            continue
        if line.startswith("["):
            section = line
            if line == "[HitObjects]":
                points.sort(key=lambda point: point[0], reverse=True)
        elif section == "[TimingPoints]":
            values = line.split(",")
            if len(values) >= 5:
                points.append((float(values[0]), int(values[3]), int(values[4])))
        elif section == "[HitObjects]":
            values = line.split(",", 10)
            while points and points[-1][0] <= int(values[2]):
                _, bank, index = points.pop()
            flags = int(values[3])
            sound = int(values[4])
            pos = 10 if flags & 2 else 6 if flags & 8 else 5
            sample = values[pos].split(":") if len(values) > pos else []
            if flags & 2:
                if len(values) > 8 and values[8]:
                    sound = int(values[8].split("|")[0])
                if len(values) > 9 and values[9]:
                    sample[:2] = values[9].split("|")[0].split(":")
            normal, extra, custom = (int(value or 0) for value in (sample + ["0"] * 3)[:3])
            normal = normal or bank
            extra = extra or normal
            if normal not in range(4) or extra not in range(4):
                raise ValueError("Invalid hitsound bank.")
            layers = [banks[normal] + "-hitnormal"]
            for bit, name in ((2, "whistle"), (4, "finish"), (8, "clap")):
                if sound & bit:
                    layers.append(banks[extra] + "-hit" + name)
            yield layers, custom or index


def add_banks(data, scene):
    # Keep logical banks independent of the files present when music was linked.
    try:
        scene["banks"] = [names for names, index in sample_sets(data)]
    except (ValueError, IndexError):
        pass  # Nonstandard sample declarations don't prevent a visual import.


def link_samples(data, folder, primary, scene):
    # Store only resolved files. The browser requests numeric indices into this list.
    skin = primary.parent != folder
    paths = [str(primary)]
    cache = {}
    scene["voices"] = []
    scene["source"] = "Skin" if skin else "Beatmap"
    for names, index in sample_sets(data):
        voices = []
        suffix = str(index) if not skin and 2 <= index <= 99 else ""
        for name in names:
            if (name, suffix) not in cache:
                chosen = None
                for ext in (".wav", ".ogg", ".mp3"):
                    chosen = sibling(primary.parent, name + suffix + ext, LIMITS["hit"])
                    if chosen:
                        break
                if chosen and str(chosen) not in paths and len(paths) < 32:
                    paths.append(str(chosen))
                cache[name, suffix] = paths.index(str(chosen)) if str(chosen) in paths else None
            sample_id = cache[name, suffix]
            if sample_id is not None:
                voices.append(sample_id)
            elif name.endswith("normal"):
                voices.append(0)
        scene["voices"].append(voices)
    scene["sampleCount"] = len(paths)
    return json.dumps(paths)


def named_song(folder, data):
    general = False
    for line in data.decode("utf-8-sig").splitlines():
        line = line.strip()
        if line.startswith("["):
            general = line == "[General]"
        elif general and line.startswith("AudioFilename:"):
            return sibling(folder, line.partition(":")[2].strip().strip('"'), LIMITS["song"])
    return None


def link_map(db, play_id, path, fallback=None):
    if path.suffix.lower() != ".osu" or not path.is_file() or path.is_symlink():
        raise ValueError("Select the original .osu difficulty file.")
    with path.open("rb") as stream:
        data = stream.read(MAX_FILE + 1)
    digest = hashlib.md5(data, usedforsecurity=False).hexdigest()
    if not db.execute("SELECT 1 FROM plays JOIN maps ON map_hash=hash WHERE id=? AND hash=?",
                      (play_id, digest)).fetchone():
        raise ValueError("Different beatmap revision. Select the matching .osu difficulty.")
    scene = parse_map(data)["scene"]
    add_banks(data, scene)
    folder = path.resolve().parent
    song = named_song(folder, data)
    if not song:
        raise ValueError("No compatible MP3, OGG or WAV found beside that beatmap.")
    hit = None
    for bank in ("soft", "normal", "drum"):
        for ext in (".wav", ".ogg", ".mp3"):
            hit = sibling(folder, bank + "-hitnormal" + ext, LIMITS["hit"])
            if hit:
                break
        if hit:
            break
    if not hit and not fallback:
        fallback = audio_path(db, play_id, "hit")
    if not hit and fallback:
        hit = sibling(fallback.parent, fallback.name, LIMITS["hit"])
    samples = link_samples(data, folder, hit, scene) if hit else None
    with db:
        db.execute("INSERT OR REPLACE INTO scenes VALUES (?,?,?,?)",
                   (digest, json.dumps(scene), str(song), samples))


def audio_path(db, play_id, kind, sample_id=0):
    if kind not in LIMITS:
        return None
    row = db.execute("SELECT song, hit FROM scenes JOIN plays ON map_hash=hash WHERE id=?",
                     (play_id,)).fetchone()
    if row and (saved := row[0 if kind == "song" else 1]):
        if kind == "hit":
            paths = json.loads(saved) if saved.startswith("[") else [saved]
            if not 0 <= sample_id < len(paths):
                return None
            saved = paths[sample_id]
        path = Path(saved)
        if path.is_absolute() and path.parent.resolve() == path.parent:
            return sibling(path.parent, path.name, LIMITS[kind])
    return None


def choose_map(skin=False, songs=False, install=False):
    # Keep path selection local. The HTTP client never supplies filesystem paths.
    import tkinter as tk
    from tkinter.filedialog import askdirectory, askopenfilename
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        if install:
            return askdirectory(parent=root, title="osu!lens — choose the folder containing Data and Songs", mustexist=True)
        if songs:
            return askdirectory(parent=root, title="osu!lens — select your osu! Songs folder", mustexist=True)
        if skin:
            return askdirectory(parent=root, title="osu!lens — choose one osu! skin folder", mustexist=True)
        return askopenfilename(parent=root, title="osu!lens — select the matching .osu file to link local audio",
                               filetypes=[("Beatmap", "*.osu")])
    finally:
        root.destroy()

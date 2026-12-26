"""Read the subset of stable files used by osu!lens. No asset paths are followed."""
from datetime import datetime, timedelta, timezone
from io import BytesIO
import lzma
import re
import struct

from scene import build_scene, number

MAX_FILE = 8 * 1024**2
MAX_TEXT = 16 * 1024**2
MAX_TIME = 24 * 3600 * 1000
MODS = {1: "NF", 2: "EZ", 8: "HD", 16: "HR", 32: "SD", 64: "DT", 256: "HT",
        512: "NC", 1024: "FL", 4096: "SO", 16384: "PF"}


def read_string(stream, limit):
    marker = stream.read(1)
    if marker == b"\0":
        return ""
    if marker != b"\x0b":
        raise ValueError("Invalid replay text field.")
    size = 0
    for shift in range(0, 35, 7):
        byte, = struct.unpack("B", stream.read(1))
        size |= (byte & 127) << shift
        if byte < 128:
            if size > limit:
                break
            return stream.read(size).decode("utf-8")
    raise ValueError("Invalid replay string length.")


def read_frames(block):
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_ALONE, memlimit=64 * 1024**2)
    raw = decoder.decompress(block, max_length=MAX_TEXT + 1)
    if len(raw) > MAX_TEXT or not decoder.eof or decoder.unused_data or raw.count(b",") > 400_000:
        raise ValueError("Incomplete or oversized replay data.")
    frames = []
    time = 0
    rows = raw.removesuffix(b",").split(b",")
    for i, row in enumerate(rows):
        if len(row) > 160:
            raise ValueError("Invalid frame length.")
        delta, x, y, keys = row.split(b"|")
        delta, x, y, keys = int(delta), float(x), float(y), int(keys)
        if i == len(rows) - 1 and (delta, x, y) == (-12345, 0, 0):
            break  # RNG seed
        time += delta
        if not (abs(time) <= MAX_TIME and abs(x) <= 8192 and abs(y) <= 8192 and 0 <= keys <= 31):
            raise ValueError("Invalid cursor or key data.")
        if (keys >> 2) & 3 & ~keys:
            raise ValueError("Unsupported key mask. Stable keyboard frames require paired mouse bits.")
        # Stable's skip markers contribute to the clock even though they are not cursor samples.
        if i < 2 and (x, y) == (256, -500):
            continue
        if frames and time < frames[-1][0]:
            raise ValueError("Unsupported backward jump in replay time.")
        frames.append((time, x, y, keys))
    if not frames:
        raise ValueError("No cursor frames found.")
    return frames


def health_samples(raw):
    """A missing or damaged optional life graph should not hide a valid replay."""
    if not raw or raw.count(",") > 50000:
        return []
    samples = []
    try:
        for item in raw.removesuffix(",").split(","):
            time, life = item.split("|")
            t, v = int(time), float(life)
            if abs(t) > MAX_TIME or not 0 <= v <= 1 or (samples and t < samples[-1][0]):
                return []
            samples.append((t, v))
    except ValueError:
        return []
    return samples


def parse_replay(data, *, include_health=False):
    if not 0 < len(data) <= MAX_FILE:
        raise ValueError("Empty replay or file over 8 MiB.")
    stream = BytesIO(data)

    def read(fmt):
        return struct.unpack("<" + fmt, stream.read(struct.calcsize("<" + fmt)))

    try:
        mode, version = read("BI")
        if mode != 0:
            raise ValueError("Only osu!standard replays are supported.")
        if version >= 30000000:
            raise ValueError("Lazer replays are not supported. Use an osu!stable export.")
        if version < 20140721:
            raise ValueError("Unsupported legacy replay version.")
        try:
            datetime.strptime(str(version), "%Y%m%d")
        except ValueError as exc:
            raise ValueError("Invalid stable version date.") from exc
        checksum = read_string(stream, 32).lower()
        player = read_string(stream, 256)
        fingerprint = read_string(stream, 32)
        if not re.fullmatch("[a-f0-9]{32}", checksum) or not player.strip():
            raise ValueError("Missing beatmap checksum or player.")
        if fingerprint and not re.fullmatch("[A-Fa-f0-9]{32}", fingerprint):
            raise ValueError("Malformed replay identifier.")
        great, ok, meh, _, _, miss, score, combo, perfect, mods = read("6HIHBI")
        if (mods & ~sum(MODS) or mods & 2 and mods & 16 or mods & 64 and mods & 256
                or mods & 512 and not mods & 64 or mods & 1 and mods & (32 | 16384)):
            raise ValueError(f"Unsupported or conflicting mod combination ({mods}).")
        if perfect > 1 or not great + ok + meh + miss:
            raise ValueError("Missing or invalid score data.")
        life = read_string(stream, 1024**2)
        ticks, size = read("qI")
        if ticks <= 0 or not size or len(data) - stream.tell() != size + 8:
            raise ValueError("Missing replay data, truncated file or unsupported extension.")
        played = datetime(1, 1, 1, tzinfo=timezone.utc) + timedelta(microseconds=ticks // 10)
        frames = read_frames(stream.read(size))
    except (struct.error, UnicodeError, OverflowError, lzma.LZMAError) as exc:
        raise ValueError("Damaged or incomplete stable replay.") from exc

    labels = [name for bit, name in MODS.items() if mods & bit and not (bit == 64 and mods & 512)]
    meta = dict(hash=checksum, player=player, played=played.isoformat(), version=version,
                counts=[great, ok, meh, miss], score=score, combo=combo, mods=" ".join(labels) or "NM")
    if include_health:
        meta["health"] = health_samples(life)
    return meta, frames


def parse_map(data):
    if not 0 < len(data) <= MAX_FILE:
        raise ValueError("Empty beatmap or file over 8 MiB.")
    lines = BytesIO(data)
    if lines.readline().removeprefix(b"\xef\xbb\xbf").strip() != b"osu file format v14":
        raise ValueError("Select an osu!stable v14 beatmap.")
    fields = {}
    objects = []
    combos = []
    colour, position = -1, 0
    timing, visual_params = [], {}
    section = ""
    for line in lines:
        line = line.decode("utf-8").strip()
        if not line or line.startswith("//"):
            continue
        if line.startswith("["):
            section = line
        elif section in ("[General]", "[Metadata]", "[Difficulty]"):
            key, _, value = line.partition(":")
            if key in ("Mode", "Artist", "Title", "Version", "Creator", "OverallDifficulty", "CircleSize",
                       "StackLeniency", "ApproachRate", "SliderMultiplier", "HPDrainRate"):
                fields[key] = value.strip()
        elif section == "[TimingPoints]":
            time, beat, *_ = line.split(",", 2)
            value = number(beat, -1e6, 1e6)
            if value == 0 or len(timing) >= 100_000:
                raise ValueError("Invalid timing points.")
            timing.append((number(time, -MAX_TIME, MAX_TIME), value))
        elif section == "[HitObjects]":
            x, y, time, flags, sound, *params = line.split(",", 7)
            x, y, time, flags = int(x), int(y), int(time), int(flags)
            kind = flags & 11
            if (not 0 <= flags < 128 or kind not in (1, 2, 8) or not 0 <= int(sound) <= 255
                    or abs(time) > MAX_TIME or abs(x) > 8192 or abs(y) > 8192
                    or (objects and time < objects[-1][0]) or len(objects) >= 100_000):
                raise ValueError("Invalid or unsupported hit objects.")
            if kind == 2 and (len(params) < 3 or "|" not in params[0] or int(params[1]) < 1
                              or not 0 <= float(params[2].split(",")[0]) <= 1e6):
                raise ValueError("Malformed slider.")
            if kind == 8 and (not params or int(params[0]) < time):
                raise ValueError("Malformed spinner.")
            if kind == 2:
                visual_params[len(objects)] = (params[0], params[1], params[2].split(",")[0])
            elif kind == 8:
                visual_params[len(objects)] = (params[0],)
            if kind == 8:
                position = 0
            elif flags & 4 or position == 0:
                colour += 1 + (flags >> 4 if flags & 4 else 0)
                position = 1
            else:
                position += 1
            combos.append([colour, position])
            objects.append((time, x, y, kind))
    if fields.get("Mode", "0") != "0":
        raise ValueError("Choose an osu!standard beatmap.")
    if not objects or any(not 0 < len(fields.get(k, "")) <= 512 for k in ("Artist", "Title", "Version", "Creator")):
        raise ValueError("Missing objects or invalid beatmap metadata.")
    od, cs = float(fields.get("OverallDifficulty", -1)), float(fields.get("CircleSize", -1))
    if not (0 <= od <= 10 and 0 <= cs <= 10):
        raise ValueError("Invalid difficulty settings.")
    return dict(title=fields["Title"], artist=fields["Artist"], difficulty=fields["Version"],
                creator=fields["Creator"], od=od, cs=cs, objects=objects,
                ar=number(fields.get("ApproachRate", od), 0, 10),
                hp=number(fields.get("HPDrainRate", 5), 0, 10),
                leniency=number(fields.get("StackLeniency", .7), 0, 1),
                scene=dict(combos=combos, **build_scene(fields, objects, timing, visual_params)))

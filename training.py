"""Build a local catalogue of circle patterns. Never store source paths or music."""
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
from math import hypot
from statistics import median

from diagnostics import spacing_band
from formats import MAX_FILE, parse_map
from scene import adjust_difficulty, preempt_ms


def describe(data):
    beatmap = parse_map(data)
    scene = beatmap.pop("scene")
    objects = beatmap.pop("objects")
    radius = 54.4 - 4.48 * beatmap["cs"]
    stacks = scene["stacks"]
    groups = defaultdict(lambda: defaultdict(list))
    for i in range(1, len(objects)):
        start, x0, y0, before = objects[i - 1]
        time, x, y, kind = objects[i]
        gap = time - start
        if before != 1 or kind != 1 or stacks[i-1] or stacks[i] or time < 0 or not 1 <= gap <= 500:
            continue
        distance = hypot(x - x0, y - y0) / (radius * 2)
        key = spacing_band(distance), gap // 10 * 10
        groups[key][time // 10000 * 10000].append((gap, distance))

    patterns = []
    for (spacing, gap), sections in groups.items():
        usable = [(t, rows) for t, rows in sections.items() if len(rows) >= 8]
        if not usable:
            continue
        rows = [pair for _, window in usable for pair in window]
        start, peak = max(usable, key=lambda section: len(section[1]))
        patterns.append(dict(spacing=spacing, gap=gap, windows=len(usable), pairs=len(rows),
                             interval=median(g for g, _ in rows), distance=round(median(d for _, d in rows), 4),
                             density=median(len(window) for _, window in usable), start=start, peak=len(peak)))
    return dict(**beatmap, patterns=patterns, preempt=scene["preempt"], end=int(max(scene["ends"])))


def files_in(root):
    # Stable installs place difficulties directly inside a song directory.
    if str(root).startswith("\\\\") or root.is_symlink() or root.is_junction() or not root.is_dir():
        raise ValueError("Choose a local Songs folder.")
    root = root.resolve(strict=True)
    if str(root).startswith("\\\\"):
        raise ValueError("Choose a local Songs folder.")
    folders = [root]
    for child in root.iterdir():
        if not child.is_symlink() and not child.is_junction() and child.is_dir():
            folders.append(child)
    for folder in folders:
        for path in folder.glob("*.osu"):
            if not path.is_symlink() and path.is_file() and path.resolve().parent == folder:
                yield path


def catalog_status(db):
    row = db.execute("SELECT status FROM song_scan WHERE id=1").fetchone()
    return json.loads(row[0]) if row else None


def scan(db, root, progress=None):
    """Build the replacement before changing the current catalogue."""
    indexed = {}
    files = skipped = duplicates = 0
    for path in files_in(root):
        files += 1
        if progress and files % 50 == 0:
            progress(files, len(indexed))
        try:
            if not 0 < path.stat().st_size <= MAX_FILE:
                raise ValueError()
            with path.open("rb") as stream:
                raw = stream.read(MAX_FILE + 1)
            key = hashlib.md5(raw, usedforsecurity=False).hexdigest()
            if key in indexed:
                duplicates += 1
                continue
            cached = db.execute("SELECT summary FROM song_index WHERE hash=?", (key,)).fetchone()
            indexed[key] = cached[0] if cached else json.dumps(describe(raw), allow_nan=False)
        except (ValueError, ArithmeticError, IndexError, OSError):
            skipped += 1
    if not indexed:
        raise ValueError("No compatible osu!standard v14 difficulties found. The previous index is unchanged.")
    status = dict(files=files, indexed=len(indexed), skipped=skipped, duplicates=duplicates,
                  updated=datetime.now(timezone.utc).isoformat())
    with db:
        db.execute("DELETE FROM song_index")
        db.executemany("INSERT INTO song_index VALUES (?,?)", indexed.items())
        db.execute("INSERT OR REPLACE INTO song_scan VALUES (1,?)", (json.dumps(status),))
    return status


def song_key(item):
    return item["artist"].strip().casefold(), item["title"].strip().casefold()


def match_cost(plan, item, pattern, offset):
    """Distance from the source pattern. Each limit is also a hard cutoff."""
    target = plan["target"]
    # Pace changes by one 10 ms band. Other dimensions should stay similar.
    differences = [
        abs(pattern["interval"] - target["interval"] - offset) / 10,
        abs(pattern["distance"] - target["distance"]) / max(.15, .4 * target["distance"]),
        abs(pattern["density"] - target["density"]) / (.6 * target["density"]),
        abs(item["cs"] - plan["source"]["cs"]),
        abs(item["od"] - plan["source"]["od"]) / 1.5,
        abs(item["preempt"] - plan["preempt"]) / 180,
    ]
    if max(differences) <= 1:
        return sum(differences)


def recommend(db, maps, played, mods="NM"):
    excluded = played.union(song_key(p["map"]) for p in maps)
    excluded_titles = {title for _, title in excluded}
    plans = {}
    lookup = defaultdict(list)
    for play in maps:
        for focus in play["practice"]:
            key = play["id"], focus["spacing"], focus["gap"]
            if key not in plans:
                plan = dict(id=play["id"], source=dict(play["map"], hash=play.get("hash"), end=play.get("end")),
                            preempt=play["preempt"],
                            target={k: focus[k] for k in ("spacing","gap","interval","density","distance")},
                            metrics=[], evidence=[], options={})
                plans[key] = plan
                for pace, offset in (("same",0), ("slower",10), ("faster",-10)):
                    plan["options"][pace] = []
                    lookup[focus["spacing"], focus["gap"] + offset].append((plan,pace,offset))
            plan = plans[key]
            plan["metrics"].append(focus["metric"])
            plan["evidence"].append(dict(metric=focus["metric"], flagged=focus["flagged"],
                                         windows=focus["windows"], typical=focus["typical"],
                                         **focus["examples"][0]))
    if not plans:
        return []

    for digest, summary in db.execute("SELECT hash,summary FROM song_index"):
        item = json.loads(summary)
        if song_key(item)[1] in excluded_titles:
            continue
        if "HR" in mods or "EZ" in mods:
            # Only summary medians exist in the index. Reclassify those medians
            # in the new diameter without claiming to have re-indexed raw pairs.
            radius = 54.4 - 4.48 * item["cs"]
            adjust_difficulty(item, item["preempt"], mods)
            item["preempt"] = preempt_ms(item["ar"])
            for pattern in item["patterns"]:
                pattern["distance"] *= radius / (54.4 - 4.48 * item["cs"])
                pattern["spacing"] = spacing_band(pattern["distance"])
        for pattern in item.pop("patterns"):
            if pattern["windows"] < 2:
                continue
            for plan, pace, offset in lookup.get((pattern["spacing"], pattern["gap"]), ()):
                cost = match_cost(plan, item, pattern, offset)
                if cost is not None:
                    candidate = dict(**item, **pattern, hash=digest)
                    plan["options"][pace].append((cost, -pattern["windows"], digest, candidate))

    for plan in plans.values():
        for pace, options in plan["options"].items():
            chosen = {}
            for _, _, _, item in sorted(options):
                chosen.setdefault(song_key(item), item)
                if len(chosen) == 5:
                    break
            plan["options"][pace] = list(chosen.values())
    # Profile supplies one play per exact difficulty. Count each measure independently.
    support = Counter((p["target"]["spacing"], p["target"]["gap"], metric)
                      for p in plans.values() for metric in p["metrics"])
    for p in plans.values():
        target = p["target"]
        p["support"] = {m: support[target["spacing"], target["gap"], m] for m in p["metrics"]}
    return sorted(plans.values(), key=lambda p: (
        not any(p["options"].values()), -max(p["support"].values()), -len(p["metrics"])))

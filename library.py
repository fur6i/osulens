"""SQLite history. Only imported replay bytes and selected beatmap fields survive."""
import hashlib
import json
import sqlite3

from analysis import accuracy, analyse
from judgements import estimate
from scene import apply_mods, mod_rate
from performance import calculate, scoring_data, preview
from card import map_skills, recap
from diagnostics import breakdown, compare_pairs
from coaching import distribution, practice
from formats import parse_map, parse_replay
from media import add_banks
from training import catalog_status, recommend, song_key

PROFILE_LIMIT = 60


def connect(path):
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS maps (
            hash TEXT PRIMARY KEY, summary TEXT NOT NULL, objects TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS plays (
            id INTEGER PRIMARY KEY, digest TEXT UNIQUE, map_hash TEXT NOT NULL,
            meta TEXT NOT NULL, replay BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS by_map ON plays(map_hash);
        CREATE TABLE IF NOT EXISTS play_aliases (
            id INTEGER PRIMARY KEY, original INTEGER NOT NULL
        );
        CREATE VIEW IF NOT EXISTS unique_plays AS
            SELECT * FROM plays WHERE id NOT IN (SELECT id FROM play_aliases);
        CREATE TABLE IF NOT EXISTS scenes (
            hash TEXT PRIMARY KEY, geometry TEXT NOT NULL, song TEXT, hit TEXT
        );
        CREATE TABLE IF NOT EXISTS scoring_maps (
            hash TEXT PRIMARY KEY, fields BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS performance (
            play_id INTEGER PRIMARY KEY, result TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS skins (
            id INTEGER PRIMARY KEY, folder TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
            info TEXT NOT NULL, files TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS song_index (
            hash TEXT PRIMARY KEY, summary TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS song_scan (
            id INTEGER PRIMARY KEY CHECK(id=1), status TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS daily_sessions (
            player TEXT NOT NULL, mods TEXT NOT NULL, day TEXT NOT NULL,
            minutes INTEGER NOT NULL, blocks TEXT NOT NULL,
            PRIMARY KEY(player,mods,day)
        );
    """)
    # Older imports may include an exported score and its local copy. Preserve both blobs.
    with db:
        candidates = db.execute("""
            SELECT p.id,p.map_hash,p.meta FROM unique_plays p
            JOIN (SELECT meta FROM unique_plays GROUP BY meta HAVING count(*) > 1) USING(meta)
            ORDER BY p.id
        """).fetchall()
        for ident, checksum, meta in candidates:
            data, = db.execute("SELECT replay FROM plays WHERE id=?", (ident,)).fetchone()
            original = _same_attempt(db, checksum, meta, parse_replay(data)[1], ident)
            if original:
                db.execute("INSERT INTO play_aliases VALUES (?,?)", (ident, original))
    return db


def _same_attempt(db, checksum, meta, frames, before=None):
    rows = db.execute("""SELECT id,replay FROM unique_plays
                         WHERE map_hash=? AND meta=? AND (? IS NULL OR id < ?) ORDER BY id""",
                      (checksum, meta, before, before))
    return next((ident for ident, raw in rows if parse_replay(raw)[1] == frames), None)


def _performance(db, checksum, refresh_player=None):
    source = db.execute("""SELECT fields, json_extract(summary,'$.total') FROM scoring_maps
                           JOIN maps USING(hash) WHERE hash=?""", (checksum,)).fetchone()
    kept = 0
    if source:
        rows = db.execute("""SELECT id,meta,result FROM unique_plays LEFT JOIN performance ON id=play_id
                             WHERE map_hash=? AND ((? IS NULL AND play_id IS NULL)
                             OR json_extract(meta,'$.player')=?)""", (checksum,refresh_player,refresh_player)).fetchall()
        for ident, raw, previous in rows:
            meta = json.loads(raw)
            passed = sum(meta["counts"])
            options = {}
            if passed < source[1]:
                replay, next_time = db.execute("""SELECT replay,json_extract(objects,?)
                         FROM plays JOIN maps ON map_hash=hash WHERE id=?""",
                         (f"$[{passed}][0]",ident)).fetchone()
                options = dict(next_time=next_time,last_time=parse_replay(replay)[1][-1][0])
            result = calculate(*source, meta, **options)
            if previous and "reason" in result and "reason" not in json.loads(previous):
                kept += 1
                continue
            db.execute("INSERT OR REPLACE INTO performance VALUES (?,?)", (ident, json.dumps(result,allow_nan=False)))
    return kept


def refresh_performance(db, checksum, player):
    with db:
        return _performance(db, checksum, player)


def ingest(db, kind, data, *, player=None):
    if kind == "osr":
        digest = hashlib.sha256(data).hexdigest()
        existing = db.execute("""SELECT coalesce(original,id),meta FROM plays
                                 LEFT JOIN play_aliases USING(id) WHERE digest=?""", (digest,)).fetchone()
        if existing:
            if player and json.loads(existing[1])["player"] != player:
                return dict(status="other")
            return dict(status="duplicate", id=existing[0])
        meta, frames = parse_replay(data)
        if player and meta["player"] != player:
            return dict(status="other")
        meta["accuracy"] = accuracy(meta["counts"])
        summary = json.dumps(meta)
        original = _same_attempt(db, meta["hash"], summary, frames)
        if original:
            return dict(status="duplicate", id=original)
        with db:
            row = db.execute("INSERT INTO plays(digest,map_hash,meta,replay) VALUES (?,?,?,?)",
                             (digest, meta["hash"], summary, data))
            _performance(db, meta["hash"])
        return dict(status="saved", id=row.lastrowid)

    if kind not in ("osu", "find"):
        raise ValueError("Choose .osr or .osu files.")
    # MD5 is the legacy file identifier, never an authenticity check.
    checksum = hashlib.md5(data, usedforsecurity=False).hexdigest()
    needed = db.execute("SELECT 1 FROM plays WHERE map_hash=? LIMIT 1", (checksum,)).fetchone()
    if kind == "find" and not needed:
        return dict(status="skipped")
    previous = db.execute("SELECT geometry FROM scenes WHERE hash=?", (checksum,)).fetchone()
    if previous:
        scene = json.loads(previous[0])
        if "combos" in scene and db.execute("SELECT 1 FROM scoring_maps WHERE hash=?", (checksum,)).fetchone():
            with db:
                db.execute("DELETE FROM performance WHERE play_id IN (SELECT id FROM plays WHERE map_hash=?) AND json_extract(result,'$.reason') IS NOT NULL", (checksum,))
                _performance(db, checksum)
            return dict(status="duplicate")
        # Older reports keep their original audio links and analysis inputs.
        parsed = parse_map(data)
        if "combos" not in scene:
            scene["combos"] = parsed["scene"]["combos"]
            add_banks(data, scene)
        with db:
            db.execute("UPDATE scenes SET geometry=? WHERE hash=?", (json.dumps(scene), checksum))
            db.execute("""UPDATE maps SET summary=json_set(summary,'$.ar',?,'$.hp',?,'$.leniency',?)
                          WHERE hash=?""", (parsed["ar"], parsed["hp"], parsed["leniency"], checksum))
            db.execute("INSERT OR REPLACE INTO scoring_maps VALUES (?,?)", (checksum, scoring_data(data)))
            _performance(db, checksum)
        return dict(status="matched" if needed else "saved")
    beatmap = parse_map(data)
    scene = beatmap.pop("scene")
    add_banks(data, scene)
    objects = beatmap.pop("objects")
    beatmap["total"] = len(objects)
    beatmap["start"] = objects[0][0]
    with db:
        db.execute("INSERT OR IGNORE INTO maps VALUES (?,?,?)",
                   (checksum, json.dumps(beatmap), json.dumps(objects)))
        db.execute("INSERT INTO scenes(hash,geometry) VALUES (?,?)", (checksum, json.dumps(scene)))
        db.execute("INSERT OR REPLACE INTO scoring_maps VALUES (?,?)", (checksum, scoring_data(data)))
        _performance(db, checksum)
    return dict(status="matched" if needed else "saved")


def list_plays(db):
    rows = db.execute("""
        SELECT id, meta, summary, json_extract(result,'$.pp'), json_extract(result,'$.partial_pp'),
               result IS NULL FROM unique_plays LEFT JOIN maps ON map_hash=hash
        LEFT JOIN performance ON play_id=id
        ORDER BY json_extract(meta, '$.played') DESC, id DESC
    """)
    return [dict(id=i, **json.loads(meta), map=json.loads(info) if info else None,
                 pp=pp, partial_pp=partial, needsMap=bool(missing))
            for i, meta, info, pp, partial, missing in rows]


def _read_play(db, play_id):
    row = db.execute("""
        SELECT replay, summary, objects, geometry, song IS NOT NULL, hit IS NOT NULL
        FROM plays LEFT JOIN maps ON map_hash=maps.hash
        LEFT JOIN scenes ON map_hash=scenes.hash WHERE id=?
    """, (play_id,)).fetchone()
    if not row:
        return None
    data, summary, objects, scene, song, hit = row
    meta, frames = parse_replay(data, include_health=True)
    info = json.loads(summary) if summary else None
    geometry = json.loads(objects) if objects else []
    scene = json.loads(scene) if scene else None
    results = None
    warning = ""
    if info:
        try:
            apply_mods(info, geometry, scene, meta["mods"])
        except ValueError as exc:
            return dict(id=play_id, **meta, accuracy=accuracy(meta["counts"]), map=None, scene=None,
                        rate=mod_rate(meta["mods"]), song=False, hit=False, frames=frames,
                        objects=[], analysis=None, warning=str(exc))
        if sum(meta["counts"]) > info["total"]:
            warning = "More judgements than map objects. Timing analysis withheld."
        else:
            try:
                results = analyse(frames, dict(**info, objects=geometry, stacks=(scene or {}).get("stacks")))
            except ValueError as exc:
                warning = str(exc)
    return dict(id=play_id, **meta, accuracy=accuracy(meta["counts"]), map=info,
                scene=scene, song=bool(song), hit=bool(hit), rate=mod_rate(meta["mods"]),
                frames=frames, objects=geometry, analysis=results, warning=warning)


def _attempts(db, play):
    rows = db.execute("SELECT id,meta FROM unique_plays WHERE map_hash=? AND id!=?", (play["hash"], play["id"]))
    options = []
    for i, raw in rows:
        meta = json.loads(raw)
        if meta["player"] == play["player"] and meta["mods"] == play["mods"]:
            options.append(dict(id=i, played=meta["played"], accuracy=meta["accuracy"],
                                partial=sum(meta["counts"]) < play["map"]["total"]))
    return sorted(options, key=lambda row: row["played"], reverse=True)


def report(db, play_id):
    play = _read_play(db, play_id)
    if play:
        row = db.execute("SELECT result FROM performance WHERE play_id=?", (play_id,)).fetchone()
        play["performance"] = json.loads(row[0]) if row else None
    if play and play["analysis"]:
        result = play["analysis"]
        result["judgements"] = estimate(play["frames"], play["objects"], play["map"]["cs"],
                                        play["map"]["od"], (play["scene"] or {}).get("stacks"),
                                        play["counts"], result["samples"])
        result["patterns"] = breakdown(result.pop("pairs"))
        play["attempts"] = _attempts(db, play)
    if play and play["map"]:
        source = db.execute("SELECT fields FROM scoring_maps WHERE hash=?", (play["hash"],)).fetchone()
        if source:
            events = play["analysis"]["judgements"]["events"] if play["analysis"] else []
            play["ppPreview"] = preview(source[0], play["map"]["total"], play, play["performance"],
                                        (play["scene"] or {}).get("ends"), events, play["frames"][-1][0])
    return play


def _pairs(db, play_id):
    play = _read_play(db, play_id)
    return (play["analysis"] or {}).get("pairs", [])


def compare(db, play_id, other_id):
    first = _read_play(db, play_id)
    if not first or not first["analysis"] or not any(a["id"] == other_id for a in _attempts(db, first)):
        raise ValueError("Choose another attempt by this player on the same revision and mods.")
    return compare_pairs(first["analysis"]["pairs"], _pairs(db, other_id))


def profile(db, play_id):
    plays = list_plays(db)
    target = next((p for p in plays if p["id"] == play_id), None)
    if not target:
        return None
    latest = {}
    partial = complete = missing = invalid = 0
    for play in plays:
        if play["player"] != target["player"] or play["mods"] != target["mods"]:
            continue
        if not play["map"]:
            missing += 1
        elif sum(play["counts"]) < play["map"]["total"]:
            partial += 1
        elif sum(play["counts"]) == play["map"]["total"]:
            complete += 1
            latest.setdefault(play["hash"], play)
        else:
            invalid += 1

    # Bound replay decodes and give each difficulty at most one attempt.
    maps, pairs = [], []
    for play in list(latest.values())[:PROFILE_LIMIT]:
        saved = _read_play(db, play["id"])
        rows = (saved["analysis"] or {}).get("pairs", [])
        maps.append(dict(id=play["id"], map=saved["map"] or play["map"], played=play["played"],
                         hash=play["hash"], end=int(max((saved["scene"] or {}).get("ends") or [0])),
                         preempt=(saved["scene"] or {}).get("preempt"),
                         distribution=distribution(rows), practice=practice(rows),
                         patterns=breakdown(rows, examples=False)))
        pairs.extend(rows)
    return dict(player=target["player"], mods=target["mods"], partial=partial, maps=maps,
                complete=complete, unique=len(latest), limit=PROFILE_LIMIT, missing=missing, invalid=invalid,
                distribution=distribution(pairs), patterns=breakdown(pairs, examples=False))


def player_card(db, play_id, same_mods=False):
    plays = list_plays(db)
    target = next((p for p in plays if p["id"] == play_id), None)
    if target is None:
        return None
    mods = target["mods"] if same_mods else None
    seen, maps = set(), []
    for p in plays:
        if (p["player"] != target["player"] or (mods and p["mods"] != mods)
                or not p["map"] or sum(p["counts"]) != p["map"]["total"] or p["hash"] in seen):
            continue
        seen.add(p["hash"])
        play = _read_play(db,p["id"])
        if not play["analysis"]:
            continue
        row = db.execute("SELECT json_extract(result,'$.stars') FROM performance WHERE play_id=?",
                         (p["id"],)).fetchone()
        stars = row[0] if row else None
        maps.append(dict(id=p["id"], rated=bool(stars), **map_skills(play, stars)))
        if len(maps) == PROFILE_LIMIT:
            break
    return dict(player=target["player"], mods=mods, maps=maps, skills=recap(maps), limit=PROFILE_LIMIT)


def training_plan(db, play_id):
    data = profile(db, play_id)
    if not data:
        return None
    played = {song_key(p["map"]) for p in list_plays(db) if p["map"] and p["player"] == data["player"]}
    return dict(catalog=catalog_status(db), plans=recommend(db, data["maps"], played, data["mods"]),
                maps=sum(bool(m["patterns"]["all"]) for m in data["maps"]))

"""One post-session import. No watcher, process inspection, game writes or network."""
import hashlib
import os
from pathlib import Path
import stat

from formats import MAX_FILE
from library import ingest, refresh_performance
from media import named_song

# The HTTP API cannot set or override a filesystem path.
INSTALL = Path(r"C:\osu!")


def linked(info):
    return stat.S_ISLNK(info.st_mode) or (
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def safe_folder(folder):
    if not folder.is_absolute() or str(folder).startswith("\\\\") or ".." in folder.parts:
        return False
    for part in (*reversed(folder.parents), folder):
        info = part.lstat()
        if linked(info) or not stat.S_ISDIR(info.st_mode):
            return False
    return True


def read_source(path):
    if path.suffix.lower() not in (".osr", ".osu") or os.path.isreserved(path.name):
        raise ValueError("Unsupported file.")
    if not safe_folder(path.parent):
        raise ValueError("Unsafe source directory.")
    expected = path.lstat()
    if (linked(expected) or not stat.S_ISREG(expected.st_mode) or expected.st_nlink != 1
            or not 0 < expected.st_size <= MAX_FILE):
        raise ValueError("Unsafe source file.")
    with path.open("rb") as stream:
        current = os.fstat(stream.fileno())
        if not os.path.samestat(expected, current) or current.st_nlink != 1:
            raise ValueError("File replaced.")
        data = stream.read(MAX_FILE + 1)
        after = os.fstat(stream.fileno())
    if len(data) != expected.st_size or after.st_mtime_ns != expected.st_mtime_ns:
        raise ValueError("File changed during import.")
    return data


def import_archive(db, root, player, progress=lambda status: None, cancelled=lambda: False, *, refresh=False):
    if not player.strip():
        raise ValueError("Choose a player.")
    replays = root / "Data" / "r"
    songs = root / "Songs"
    if not safe_folder(replays) or not safe_folder(songs):
        raise ValueError("Both source folders must be local and unlinked.")
    state = dict(stage="replays", checked=0, saved=0, duplicates=0, other=0, invalid=0,
                 unsupported=0, scanned=0, matched=0, skippedMaps=0, stopped=False)
    progress(state.copy())
    for path in replays.iterdir():
        if cancelled():
            state["stopped"] = True
            break
        if path.suffix.lower() != ".osr":
            continue
        state["checked"] += 1
        try:
            result = ingest(db, "osr", read_source(path), player=player)
            key = result["status"]
            state["duplicates" if key == "duplicate" else key] += 1
        except ValueError as exc:
            state["unsupported" if str(exc).startswith(("Unsupported", "Only osu!", "Lazer")) else "invalid"] += 1
        except OSError:
            state["invalid"] += 1
        if state["checked"] % 10 == 0:
            progress(state.copy())

    return match_songs(db, songs, player, state, progress, cancelled, refresh=refresh)


def match_songs(db, songs, player, state, progress=lambda status: None, cancelled=lambda: False,
                audio_only=False, scores_only=False, refresh=False):
    if not safe_folder(songs):
        raise ValueError("Choose a local Songs folder.")
    state.update(linked=0, matched=0, scanned=0, skippedMaps=0, rechecked=0, kept=0)
    needed = {} if audio_only else dict(db.execute("""
        SELECT map_hash, count(*) FROM unique_plays LEFT JOIN maps ON map_hash=hash
        WHERE hash IS NULL AND json_extract(meta, '$.player')=? GROUP BY map_hash
    """, (player,)))
    audio = set() if scores_only else {row[0] for row in db.execute("""
        SELECT DISTINCT map_hash FROM unique_plays JOIN scenes ON map_hash=hash
        WHERE song IS NULL AND json_extract(meta, '$.player')=?
    """, (player,))}
    upgrades = set() if audio_only else {row[0] for row in db.execute("""
        SELECT DISTINCT map_hash FROM unique_plays JOIN maps ON map_hash=maps.hash
        LEFT JOIN scoring_maps ON scoring_maps.hash=map_hash
        WHERE scoring_maps.hash IS NULL AND json_extract(meta, '$.player')=?
    """, (player,))}
    existing = {row[0] for row in db.execute("""
        SELECT DISTINCT map_hash FROM unique_plays JOIN scoring_maps ON hash=map_hash
        WHERE json_extract(meta,'$.player')=?
    """, (player,))} if refresh else set()
    pending = audio.union(needed, upgrades, existing)
    if pending and not state["stopped"]:
        state.update(stage="maps", needed=len(pending))
        progress(state.copy())
        with os.scandir(songs) as entries:
            folders = [Path(entry.path) for entry in entries if entry.is_dir(follow_symlinks=False)]
        for folder in [songs, *folders]:
            if not pending or cancelled():
                break
            try:
                if not safe_folder(folder):
                    continue
                for path in folder.iterdir():
                    if not pending or cancelled():
                        break
                    if path.suffix.lower() != ".osu":
                        continue
                    state["scanned"] += 1
                    if state["scanned"] % 50 == 0:
                        progress(state.copy())
                    try:
                        data = read_source(path)
                        key = hashlib.md5(data, usedforsecurity=False).hexdigest()
                        if key not in pending:
                            continue
                        is_new = key in needed
                        if is_new or key in upgrades:
                            if ingest(db, "find", data)["status"] not in ("matched","duplicate"):
                                continue
                            needed.pop(key, None)
                            state["matched"] += 1
                        elif key in existing:
                            state["kept"] += refresh_performance(db,key,player)
                            state["rechecked"] += 1
                        song = named_song(folder, data) if not scores_only and (is_new or key in audio) else None
                        if song:
                            with db:
                                state["linked"] += db.execute(
                                    "UPDATE scenes SET song=? WHERE hash=? AND song IS NULL",
                                    (str(song), key)).rowcount
                        pending.remove(key)
                    except (ValueError, ArithmeticError, IndexError, OSError):
                        state["skippedMaps"] += 1
            except OSError:
                state["skippedMaps"] += 1
    ready,partial,total = db.execute("""SELECT count(json_extract(result,'$.pp')),
                  count(json_extract(result,'$.partial_pp')),count(*) FROM unique_plays
                  LEFT JOIN performance ON id=play_id WHERE json_extract(meta,'$.player')=?""",(player,)).fetchone()
    state.update(stopped=state["stopped"] or cancelled(), missing=sum(needed.values()),
                 awaitingScores=len(upgrades.intersection(pending)), stage="done",
                 unverified=len(existing.intersection(pending)),ppReady=ready,partial=partial,total=total)
    return state

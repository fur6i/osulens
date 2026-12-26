"""Start osu!lens on the loopback interface. Run with python app.py."""
import argparse
from contextlib import closing
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
import threading
import webbrowser

from formats import MAX_FILE
from archive import INSTALL, import_archive, match_songs
from library import compare, connect, ingest, list_plays, player_card, profile, report, training_plan
from media import LIMITS, TYPES, audio_path, choose_map, link_map
from training import scan
from routine import daily
import skins

ROOT = Path(__file__).resolve().parent
ASSETS = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
          "/daily.js": ("daily.js", "text/javascript"),
          "/daily.css": ("daily.css", "text/css"),
          "/app.js": ("app.js", "text/javascript"), "/charts.js": ("charts.js", "text/javascript"),
          "/playback.js": ("playback.js", "text/javascript"),
          "/judgements.js": ("judgements.js", "text/javascript"),
          "/lens.js": ("lens.js", "text/javascript"),
          "/card.js": ("card.js", "text/javascript"),
          "/art.js": ("art.js", "text/javascript"),
          "/card.css": ("card.css", "text/css"),
          "/sound.js": ("sound.js", "text/javascript"),
          "/skin.js": ("skin.js", "text/javascript"),
          "/field.js": ("field.js", "text/javascript"),
          "/diagnostics.js": ("diagnostics.js", "text/javascript"),
          "/profile.js": ("profile.js", "text/javascript"),
          "/training.js": ("training.js", "text/javascript"),
          "/mark.svg": ("mark.svg", "image/svg+xml")}


def scan_songs(server, folder):
    def progress(files, indexed):
        server.scan_status = dict(running=True, files=files, indexed=indexed)

    outcome = dict(running=False, error="Scan interrupted. Choose the folder again.")
    try:
        with closing(sqlite3.connect(server.database)) as db:
            result = scan(db, folder, progress)
        outcome = dict(running=False, result=result)
    except ValueError as exc:
        outcome = dict(running=False, error=str(exc))
    except (OSError, sqlite3.Error):
        outcome = dict(running=False, error="Cannot read this folder or update local storage.")
    finally:
        server.scan_status = outcome


def scan_archive(server, player, root, scores_only=False, refresh=False):
    def progress(status):
        server.archive_status = dict(running=True, **status)

    outcome = dict(error="Import interrupted. Saved plays are safe to rescan.")
    try:
        with closing(sqlite3.connect(server.database, timeout=15)) as db:
            if scores_only:
                outcome = match_songs(db, root / "Songs", player, dict(stopped=False,scoresOnly=True),
                                      progress, server.archive_stop.is_set, scores_only=True, refresh=refresh)
            else:
                outcome = import_archive(db, root, player, progress, server.archive_stop.is_set, refresh=refresh)
    except (OSError, ValueError):
        outcome = dict(error="Cannot read the local Data/r and Songs folders. Check folder access.")
    except sqlite3.Error:
        outcome = dict(error="Cannot save history. Check free space and retry.")
    finally:
        server.archive_status = dict(running=False, **outcome)


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass  # Keep replay history out of console logs.

    def small_json(self):
        size = self.headers.get("Content-Length", "")
        if not re.fullmatch("[0-9]{1,4}", size) or not 1 <= int(size) <= 1024:
            raise ValueError("Invalid request size.")
        data = json.loads(self.rfile.read(int(size)))
        if not isinstance(data, dict):
            raise ValueError("Expected an object.")
        return data

    def reply(self, status, value, mime="application/json"):
        body = value if isinstance(value, bytes) else json.dumps(value, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime if mime.startswith(("audio/", "image/")) else mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if status == 200 and self.path == "/api/plays":
            # Only installations explicitly retiring old browser data opt in.
            marker = self.server.database.parent / "retired-storage.txt"
            if marker.is_file() and not marker.is_symlink():
                with marker.open("rb") as source:
                    prefix = source.read(40).strip()
                if prefix != b"osulens" and re.fullmatch(rb"[a-z]{3,24}", prefix):
                    self.send_header("X-OsuLens-Retired-Storage", prefix.decode("ascii"))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Host") != host:
            return self.reply(403, "Use the local app address.")
        if self.command == "GET" and self.path in ASSETS:
            name, mime = ASSETS[self.path]
            return self.reply(200, (ROOT / "web" / name).read_bytes(), mime)
        if not self.path.startswith("/api/"):
            return self.reply(404, "Page not found.")
        # Cross-site forms cannot send this header. No CORS permissions are granted.
        origin = self.headers.get("Origin")
        needs_origin = origin is not None or self.command == "POST"
        if self.headers.get("X-OsuLens") != "1" or (needs_origin and origin != "http://" + host):
            return self.reply(403, "Open osu!lens directly.")
        if self.command == "GET" and self.path == "/api/training/scan":
            return self.reply(200, self.server.scan_status)
        if self.command == "GET" and self.path == "/api/archive":
            return self.reply(200, self.server.archive_status)
        if session := re.fullmatch(r"/api/daily/([0-9]{1,12})/(15|30|45)", self.path):
            today = date.today()
            body = {}
            if self.command == "POST":
                body = self.small_json()
                if body.get("day") != today.isoformat() or body.get("action") not in ("start","check"):
                    return self.reply(400, "Refresh today's plan before continuing.")
            with self.server.lock, closing(sqlite3.connect(self.server.database)) as db:
                result = daily(db, int(session[1]), int(session[2]), today, action=body.get("action"),
                               index=body.get("index"), done=body.get("done"))
            return self.reply(200,result) if result else self.reply(404,"Replay not found.")
        if self.command == "POST":
            if self.path == "/api/card/export" and hasattr(self, "export_card"):
                return self.export_card()
            if self.path == "/api/archive/stop":
                self.server.archive_stop.set()
                return self.reply(200, True)
            if archive := re.fullmatch(r"/api/archive/(player|[0-9]{1,12})", self.path):
                root = INSTALL
                scores_only = False
                refresh = False
                if archive[1] == "player":
                    body = self.small_json()
                    scores_only = body.get("scoresOnly") is True
                    refresh = body.get("refresh") is True
                    player = body.get("player")
                    if (body.get("closed") is not True or not isinstance(player,str)
                            or not re.fullmatch(r"[a-zA-Z0-9 _\[\]-]{1,32}", player) or not player.strip()):
                        return self.reply(400, "Enter a player name and confirm osu! is closed.")
                    if body.get("choose") is True:
                        if not self.server.picker.acquire(blocking=False):
                            return self.reply(409,"Close the other folder picker first.")
                        try:
                            chosen = choose_map(install=True)
                        finally:
                            self.server.picker.release()
                        if not chosen:
                            return self.reply(200,False)
                        root = Path(chosen)
                elif self.headers.get("Content-Length") != "6" or self.rfile.read(6) != b"closed":
                    return self.reply(400, "Confirm that osu! is closed.")
                with self.server.lock:
                    if self.server.archive_status["running"]:
                        return self.reply(409, "An archive import is already running.")
                    if archive[1] != "player":
                        with closing(sqlite3.connect(self.server.database)) as db:
                            row = db.execute("SELECT meta FROM plays WHERE id=?", (int(archive[1]),)).fetchone()
                        if not row:
                            return self.reply(404, "Choose an imported player.")
                        player = json.loads(row[0])["player"]
                    self.server.archive_stop.clear()
                    self.server.archive_status = dict(running=True, stage="starting")
                    threading.Thread(target=scan_archive, args=(self.server, player, root, scores_only, refresh), daemon=True).start()
                    return self.reply(200, True)
            match = re.fullmatch(r"/api/plays/([0-9]{1,12})/link", self.path)
            if match or self.path in ("/api/skins", "/api/training/scan"):
                if self.headers.get("Content-Length", "0") != "0":
                    return self.reply(400, "Use the local file picker.")
                if not self.server.picker.acquire(blocking=False):
                    return self.reply(409, "A file picker is already open.")
                try:
                    if self.path == "/api/training/scan":
                        if self.server.scan_status["running"]:
                            return self.reply(409, "A scan is already running.")
                        selected = choose_map(songs=True)
                        if selected:
                            self.server.scan_status = dict(running=True, files=0, indexed=0)
                            threading.Thread(target=scan_songs, args=(self.server, Path(selected)), daemon=True).start()
                        return self.reply(200, bool(selected))
                    selected = choose_map() if match else choose_map(skin=True)
                    if selected:
                        with self.server.lock, closing(sqlite3.connect(self.server.database)) as db:
                            if not match:
                                return self.reply(200, skins.register(db, Path(selected)))
                            link_map(db, int(match[1]), Path(selected))
                    return self.reply(200, bool(selected))
                finally:
                    self.server.picker.release()
            if self.path not in ("/api/osr", "/api/osu", "/api/find"):
                return self.reply(404, "Unknown import type.")
            if self.server.archive_status["running"]:
                return self.reply(409, "Wait for local history to finish importing.")
            size = self.headers.get("Content-Length", "")
            if not re.fullmatch("[0-9]{1,8}", size) or not 0 < int(size) <= MAX_FILE:
                return self.reply(413, "Choose a non-empty file up to 8 MiB.")
            data = self.rfile.read(int(size))
            if len(data) != int(size):
                return self.reply(400, "Incomplete import.")

        if match := re.fullmatch(r"/api/plays/([0-9]{1,12})/(song|hit(?:/([0-9]{1,2}))?)", self.path):
            kind = match[2].split("/")[0]
            with closing(sqlite3.connect(self.server.database)) as db:
                path = audio_path(db, int(match[1]), kind, int(match[3] or 0))
            if path:
                with path.open("rb") as stream:
                    body = stream.read(LIMITS[kind] + 1)
                if len(body) <= LIMITS[kind]:
                    return self.reply(200, body, TYPES[path.suffix.lower()])
            return self.reply(404, "Audio unavailable. Relink the original difficulty.")

        if match := re.fullmatch(r"/api/skins/([0-9]{1,12})/([a-z0-9-]{1,32})", self.path):
            with closing(sqlite3.connect(self.server.database)) as db:
                media = skins.asset(db, int(match[1]), match[2])
            if media:
                return self.reply(200, *media)
            return self.reply(404, "Skin asset unavailable.")
        with self.server.lock, closing(sqlite3.connect(self.server.database)) as db:
            if self.command == "POST":
                result = ingest(db, self.path[5:], data)
            elif self.path == "/api/skins":
                result = skins.list_skins(db)
            elif match := re.fullmatch(r"/api/skins/([0-9]{1,12})", self.path):
                result = skins.manifest(db, int(match[1]))
            elif self.path == "/api/plays":
                result = list_plays(db)
            elif match := re.fullmatch(r"/api/card/([0-9]{1,12})(/mods)?", self.path):
                result = player_card(db, int(match[1]), bool(match[2]))
                if result:
                    result["desktop"] = hasattr(self, "export_card")
            elif match := re.fullmatch(r"/api/profile/([0-9]{1,12})", self.path):
                result = profile(db, int(match[1]))
            elif match := re.fullmatch(r"/api/training/([0-9]{1,12})", self.path):
                result = training_plan(db, int(match[1]))
            elif match := re.fullmatch(r"/api/plays/([0-9]{1,12})/compare/([0-9]{1,12})", self.path):
                result = compare(db, int(match[1]), int(match[2]))
            elif match := re.fullmatch(r"/api/plays/([0-9]{1,12})", self.path):
                result = report(db, int(match[1]))
            else:
                result = None
            if result is None:
                return self.reply(404, "Replay not found.")
            self.reply(200, result)

    def do_GET(self):
        try:
            self.handle_request()
        except ValueError as exc:
            message = str(exc)
            if isinstance(exc, UnicodeError) or message.startswith(("invalid literal", "could not convert", "not enough", "too many", "Exceeds")):
                message = "Invalid text or numbers in this file."
            self.reply(400, message)
        except (ConnectionError, TimeoutError):
            return
        except (sqlite3.Error, OSError):
            self.reply(500, "Local storage unavailable. Check file access and disk space.")

    do_POST = do_GET


def make_server(path, port=0, *, handler=Handler):
    path.parent.mkdir(parents=True, exist_ok=True)
    connect(path).close()
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    server.database = path
    server.lock = threading.Lock()
    server.picker = threading.Lock()
    server.scan_status = dict(running=False)
    server.archive_status = dict(running=False)
    server.archive_stop = threading.Event()
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=8765)
    options = parser.parse_args()
    with make_server(ROOT / "local" / "history.sqlite3", options.port) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"osu!lens is running at {url}  |  Ctrl+C to stop", flush=True)
        if not options.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

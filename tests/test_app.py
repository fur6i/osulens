from http.client import HTTPConnection
import json
from unittest.mock import patch
from pathlib import Path
import tempfile
import threading
import unittest

from app import make_server
from tests.test_formats import replay


class AppTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        server = make_server(Path(folder.name) / "test.db")
        self.data = Path(folder.name)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(server.shutdown)
        self.host = "127.0.0.1:" + str(server.server_port)
        self.headers = {"Origin": "http://" + self.host, "X-OsuLens": "1"}

    def request(self, path, headers, body=None):
        client = HTTPConnection(self.host, timeout=3)
        client.request("POST" if body is not None else "GET", path, body, headers)
        response = client.getresponse()
        self.retired = response.getheader("X-OsuLens-Retired-Storage")
        self.payload = response.read()
        client.close()
        return response.status

    def test_browser_cleanup_requires_local_opt_in_and_authorized_request(self):
        self.assertEqual(self.request("/api/plays", self.headers), 200)
        self.assertIsNone(self.retired)
        marker = self.data / "retired-storage.txt"
        marker.write_text("former\n", encoding="ascii")
        self.assertEqual(self.request("/api/plays", {}), 403)
        self.assertIsNone(self.retired)
        self.assertEqual(self.request("/api/plays", self.headers), 200)
        self.assertEqual(self.retired, "former")
        for unsafe in ("osulens", "one\ntwo", "a" * 100):
            marker.write_text(unsafe, encoding="ascii")
            self.request("/api/plays", self.headers)
            self.assertIsNone(self.retired)

    def test_loopback_access(self):
        self.assertEqual(self.request("/api/plays", {}), 403)
        self.assertEqual(self.request("/api/plays", self.headers), 200)
        self.assertEqual(self.request("/../app.py", {}), 404)
        for key in ["Host", "Origin"]:
            self.assertEqual(self.request("/api/osr", {**self.headers, key: "external.invalid"}, replay()), 403)
        self.assertEqual(self.request("/api/osr", self.headers, b"garbage"), 400)
        self.assertEqual(self.request("/api/osr", self.headers, replay()), 200)
        self.assertEqual(self.request("/api/plays/1", self.headers), 200)
        self.assertEqual(self.request("/api/plays/2", self.headers), 404)
        self.assertEqual(self.request("/api/osr", {**self.headers, "Content-Length":"9000000"}, b""), 413)

    def test_audio_routes_are_private_and_reject_paths(self):
        self.assertEqual(self.request("/api/plays/1/song", {}), 403)
        self.assertEqual(self.request("/api/plays/1/song", self.headers), 404)
        self.assertEqual(self.request("/api/plays/1/../../song.mp3", self.headers), 404)
        with patch("app.choose_map", return_value="") as choose:
            self.assertEqual(self.request("/api/plays/1/link", self.headers, b"C:/song.mp3"), 400)
            choose.assert_not_called()
            self.assertEqual(self.request("/api/plays/1/link", self.headers, b""), 200)
            choose.assert_called_once()

    def test_native_skin_picker_only(self):
        self.assertEqual(self.request("/api/skins", {}), 403)
        self.assertEqual(self.request("/api/skins/1/cursor", {}), 403)
        self.assertEqual(self.request("/api/skins/1/../cursor.png", self.headers), 404)
        with patch("app.choose_map", return_value="") as choose:
            self.assertEqual(self.request("/api/skins", self.headers, b"C:/skins"), 400)
            choose.assert_not_called()
            self.assertEqual(self.request("/api/skins", self.headers, b""), 200)
            choose.assert_called_once_with(skin=True)
        with tempfile.TemporaryDirectory() as tmp:
            with patch("app.choose_map", return_value=tmp):
                self.assertEqual(self.request("/api/skins", self.headers, b""), 400)
                (Path(tmp) / "cursor.png").write_bytes(
                    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01" + bytes(32))
                self.assertEqual(self.request("/api/skins", self.headers, b""), 200)
                self.assertEqual(self.request("/api/skins/1", self.headers), 200)
                self.assertEqual(self.request("/api/skins/1/cursor", self.headers), 200)
                self.assertEqual(self.request("/api/skins/1/skin", self.headers), 404)

    def test_diagnostic_routes(self):
        from tests.test_formats import MAP
        self.assertEqual(self.request("/api/card/1", {}), 403)
        self.assertEqual(self.request("/api/card/1", self.headers), 404)
        self.assertEqual(self.request("/api/profile/1", {}), 403)
        self.assertEqual(self.request("/api/profile/1", self.headers), 404)
        self.assertEqual(self.request("/api/osr", self.headers, replay()), 200)
        self.assertEqual(self.request("/api/osr", self.headers, replay(version=20240102)), 200)
        self.assertEqual(self.request("/api/osu", self.headers, MAP), 200)
        self.assertEqual(self.request("/api/profile/1", self.headers), 200)
        self.assertEqual(self.request("/api/card/1", self.headers), 200)
        self.assertEqual(json.loads(self.payload)["skills"]["aim"]["value"], None)
        self.assertEqual(self.request("/api/plays/1/compare/2", {}), 403)
        self.assertEqual(self.request("/api/plays/1/compare/2", self.headers), 200)
        self.assertEqual(self.request("/api/plays/1/compare/1", self.headers), 400)

    def test_training_is_private_and_never_accepts_paths(self):
        self.assertEqual(self.request("/api/training/1", {}), 403)
        self.assertEqual(self.request("/api/training/scan", {}), 403)
        self.assertEqual(self.request("/api/training/scan", self.headers), 200)
        with patch("app.choose_map", return_value="") as choose:
            self.assertEqual(self.request("/api/training/scan", self.headers, b"C:/Songs"), 400)
            choose.assert_not_called()
            self.assertEqual(self.request("/api/training/scan", self.headers, b""), 200)
            choose.assert_called_once_with(songs=True)
        self.assertEqual(self.request("/api/osr", self.headers, replay()), 200)
        self.assertEqual(self.request("/api/training/1", self.headers), 200)
        self.assertEqual(json.loads(self.payload), dict(catalog=None, maps=0, plans=[]))

    def test_scan_worker_and_failed_replacement(self):
        from app import scan_songs
        from tests.test_formats import MAP
        with tempfile.TemporaryDirectory() as tmp:
            song = Path(tmp) / "sample.osu"
            song.write_bytes(MAP)
            for valid in (True, False):
                done = threading.Event()
                def worker(server, folder):
                    try:
                        scan_songs(server, folder)
                    finally:
                        done.set()
                with patch("app.choose_map", return_value=tmp), patch("app.scan_songs", worker):
                    self.assertEqual(self.request("/api/training/scan", self.headers, b""), 200)
                    self.assertTrue(done.wait(3))
                self.assertEqual(self.request("/api/training/scan", self.headers), 200)
                state = json.loads(self.payload)
                self.assertFalse(state["running"])
                if valid:
                    self.assertEqual(state["result"]["indexed"], 1)
                    song.write_bytes(b"invalid")
                else:
                    self.assertIn("unchanged", state["error"])
            self.assertEqual(self.request("/api/osr", self.headers, replay()), 200)
            self.assertEqual(self.request("/api/training/1", self.headers), 200)
            self.assertEqual(json.loads(self.payload)["catalog"]["indexed"], 1)

    def test_archive_requires_confirmation_and_fixed_source(self):
        from tests.test_formats import MAP
        self.assertEqual(self.request("/api/osr", self.headers, replay()), 200)
        route = "/api/archive/1"
        with tempfile.TemporaryDirectory() as tmp, patch("app.INSTALL", Path(tmp)):
            self.assertEqual(self.request(route, {}, b"closed"), 403)
            self.assertEqual(self.request(route, self.headers, b""), 400)
            self.assertEqual(self.request(route, self.headers, b"C:/Songs"), 400)
            self.assertEqual(self.request("/api/archive/99", self.headers, b"closed"), 404)
            self.assertEqual(self.request("/api/archive", {}), 403)
            source = Path(tmp) / "Data" / "r"
            maps = Path(tmp) / "Songs" / "folder"
            source.mkdir(parents=True)
            maps.mkdir(parents=True)
            (maps / "song.osu").write_bytes(MAP)
            (source / "song.osr").write_bytes(replay(mods=8))
            self.assertEqual(self.request(route, self.headers, b"closed"), 200)
            for _ in range(100):
                self.assertEqual(self.request("/api/archive", self.headers), 200)
                state = json.loads(self.payload)
                if not state["running"]:
                    break
                threading.Event().wait(.02)
            self.assertEqual((state["stage"],state["saved"],state["matched"]),("done",1,1))
            self.assertNotIn(tmp, str(state))

    def test_existing_pp_refresh_only_needs_songs_and_confirmation(self):
        from tests.test_formats import MAP
        route = "/api/archive/player"
        with tempfile.TemporaryDirectory() as tmp, patch("app.INSTALL", Path(tmp)):
            self.assertEqual(self.request(route,self.headers,b'{"player":"ABC","scoresOnly":true}'),400)
            self.request("/api/osr",self.headers,replay())
            self.request("/api/osu",self.headers,MAP)
            maps = Path(tmp) / "Songs" / "folder"
            maps.mkdir(parents=True)
            (maps/"song.osu").write_bytes(MAP)
            with patch("app.import_archive",side_effect=AssertionError("unexpected archive access")):
                self.assertEqual(self.request(route,self.headers,b'{"closed":true,"player":"ABC","scoresOnly":true}'),200)
                for _ in range(100):
                    self.request("/api/archive", self.headers)
                    state = json.loads(self.payload)
                    if not state["running"]:
                        break
                    threading.Event().wait(.02)
                self.assertEqual((state["stage"],state["scanned"],state["scoresOnly"]),("done",0,True))
                from performance import available
                refresh = dict(player="ABC", scoresOnly=True, refresh=True)
                self.assertEqual(self.request(route,self.headers,json.dumps(refresh).encode()),400)
                refresh["closed"] = True
                self.assertEqual(self.request(route,self.headers,json.dumps(refresh).encode()),200)
                for _ in range(150):
                    self.request("/api/archive", self.headers)
                    state = json.loads(self.payload)
                    if not state["running"]:
                        break
                    threading.Event().wait(.02)
                self.assertEqual((state["stage"],state["scanned"],state["rechecked"]),("done",1,1))
                self.assertEqual(state["ppReady"],int(available()))

    def test_routine_api_and_new_player_sync(self):
        self.assertEqual(self.request("/api/daily/1/30",{}),403)
        self.assertEqual(self.request("/api/daily/1/30",self.headers),404)
        route = "/api/archive/player"
        with tempfile.TemporaryDirectory() as tmp, patch("app.INSTALL", Path(tmp)):
            self.assertEqual(self.request(route,self.headers,b'{"player":"ABC"}'),400)
            self.assertEqual(self.request(route,self.headers,b'{"closed":true,"player":"../ABC"}'),400)
            source = Path(tmp) / "Data" / "r"
            maps = Path(tmp) / "Songs" / "folder"
            source.mkdir(parents=True)
            maps.mkdir(parents=True)
            from tests.test_formats import MAP
            (maps/"song.osu").write_bytes(MAP)
            (source/"one.osr").write_bytes(replay())
            (source/"two.osr").write_bytes(replay().replace(b"ABC",b"XYZ"))
            self.assertEqual(self.request(route,self.headers,b'{"closed":true,"player":"ABC","refresh":true}'),200)
            for _ in range(150):
                self.request("/api/archive", self.headers)
                state = json.loads(self.payload)
                if not state["running"]:
                    break
                threading.Event().wait(.02)
            self.assertEqual((state["saved"], state["other"]),(1,1))
            self.assertEqual(self.request("/api/daily/1/30",self.headers),200)
            day = json.loads(self.payload)["day"]
            self.assertEqual(self.request("/api/daily/1/30",self.headers,b'{"day":"1900-01-01","action":"start"}'),400)
            self.assertEqual(self.request("/api/daily/1/30",self.headers,json.dumps(dict(day=day,action="start")).encode()),200)
            self.assertTrue(json.loads(self.payload)["started"])

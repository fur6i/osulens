import json
from pathlib import Path
import tempfile
import unittest

from library import connect, ingest, report
from tests.test_formats import MAP, replay
from tests.test_scene import scene
import skins


class SkinTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = connect(self.root / "test.db")
        self.addCleanup(self.db.close)
        self.folder = self.root / "test skin"
        self.folder.mkdir()
        self.png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01" + bytes(32)

    def test_combos_and_spinners(self):
        view = scene("0,0,500,5,0\n0,0,1000,2,0,L|100:0,1,100\n0,0,1400,37,0\n0,0,1600,8,0,1900\n0,0,2000,1,0")
        self.assertEqual(view["combos"], [[0, 1], [0, 2], [3, 1], [3, 0], [4, 1]])

    def test_existing_scene_upgrades_without_changing_the_play_or_links(self):
        ingest(self.db, "osr", replay())
        ingest(self.db, "osu", MAP)
        original = report(self.db, 1)
        scene_data = dict(original["scene"], voices=[[0], [0], [0]], source="Skin")
        del scene_data["combos"], scene_data["banks"]
        self.db.execute("UPDATE scenes SET geometry=?,song=?,hit=?",
                        (json.dumps(scene_data), "song.ogg", "hit.wav"))
        ingest(self.db, "osu", MAP)
        result = report(self.db, 1)
        self.assertEqual(result["analysis"], original["analysis"])
        self.assertEqual(result["scene"]["combos"], [[0, 1], [0, 2], [0, 0]])
        self.assertEqual(result["scene"]["banks"][0], ["normal-hitnormal"])
        self.assertEqual(result["scene"]["voices"], scene_data["voices"])
        self.assertEqual(self.db.execute("SELECT song,hit FROM scenes").fetchone(), ("song.ogg", "hit.wav"))

    def test_skin_metadata_and_restricted_assets(self):
        (self.folder / "skin.ini").write_text(
            "[General]\nName: Local testing\nCursorRotate: 0\n[Colours]\nCombo1:12, 125,255 // green\n"
            "Combo2: 300,12,22\n[Fonts]\nHitCirclePrefix: Font\\circle\nHitCircleOverlap: 5")
        (self.folder / "Font").mkdir()
        (self.folder / "Font" / "circle-1@2x.png").write_bytes(self.png)
        (self.folder / "cursor.png").write_bytes(self.png)
        (self.folder / "private.png").write_bytes(self.png)
        (self.folder / "hitcircle.png").write_bytes(b"not an image")
        (self.folder / "normal-hitnormal.wav").write_bytes(b"RIFF1234WAVE" + bytes(50))
        chosen = skins.register(self.db, self.folder)
        self.assertEqual(chosen, skins.register(self.db, self.folder))
        self.assertEqual(skins.list_skins(self.db), [{"id": chosen, "name": "Local testing"}])
        info = skins.manifest(self.db, chosen)
        self.assertNotIn(str(self.root), json.dumps(info))
        self.assertEqual(info["colors"], ["#0c7dff"])
        self.assertFalse(info["cursorrotate"])
        self.assertEqual(info["overlap"], 5)
        self.assertEqual(info["images"], {"digit1": 2, "cursor": 1})
        self.assertEqual(info["sounds"], ["normal-hitnormal"])
        self.assertEqual(skins.asset(self.db, chosen, "digit1")[0], self.png)
        self.assertIsNone(skins.asset(self.db, chosen, "private"))
        self.assertIsNone(skins.asset(self.db, chosen, "../cursor"))
        (self.folder / "cursor.png").write_bytes(b"changed")
        self.assertIsNone(skins.asset(self.db, chosen, "cursor"))

    def test_invalid_folders_and_unsafe_prefix(self):
        with self.assertRaises(ValueError):
            skins.register(self.db, self.folder)
        (self.root / "outside-0.png").write_bytes(self.png)
        (self.folder / "skin.ini").write_text("[Fonts]\nHitCirclePrefix: ../outside\n")
        (self.folder / "cursor.png").write_bytes(self.png)
        (self.folder / "hitcircle.png").write_bytes(self.png[:16] + b"\x7f" * 8 + bytes(33))
        chosen = skins.register(self.db, self.folder)
        self.assertEqual(skins.manifest(self.db, chosen)["images"], {"cursor": 1})
        self.assertIsNone(skins.manifest(self.db, 432))

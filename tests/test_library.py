from contextlib import closing
from pathlib import Path
import tempfile
import unittest

from library import connect, ingest, list_plays, player_card, report
from tests.test_formats import MAP, replay


class LibraryTests(unittest.TestCase):
    def test_card_only_uses_latest_complete_difficulty_for_selected_player_and_scope(self):
        with closing(connect(":memory:")) as db:
            ingest(db, "osu", MAP)
            ingest(db, "osr", replay())
            ingest(db, "osr", replay(mods=8))
            ingest(db, "osr", replay().replace(b"ABC", b"XYZ", 1))
            other = MAP + b"250,250,4500,1,0\n"
            ingest(db, "osu", other)
            ingest(db, "osr", replay(beatmap=other))
            self.assertEqual([m["id"] for m in player_card(db,1)["maps"]], [2])
            self.assertEqual([m["id"] for m in player_card(db,1,True)["maps"]], [1])
            self.assertEqual([m["id"] for m in player_card(db,3)["maps"]], [3])

    def test_effective_difficulty_changes_only_selected_play(self):
        with closing(connect(":memory:")) as db:
            data = MAP.replace(b"CircleSize:4", b"CircleSize:4\nApproachRate:8\nHPDrainRate:6")
            ingest(db, "osu", data)
            for mods in (16|64, 2|256, 0):
                ingest(db, "osr", replay(mods=mods, beatmap=data))
            hard, easy, base = [report(db, i) for i in [1,2,3]]
            self.assertEqual(hard["map"]["ar"],10)
            self.assertAlmostEqual(hard["map"]["cs"],5.2)
            self.assertEqual(hard["map"]["od"],10)
            self.assertEqual(hard["scene"]["preempt"],450)
            self.assertEqual(hard["objects"][0][2],264)
            self.assertEqual(hard["scene"]["sliders"]["1"]["path"][0][1],304)
            self.assertEqual(hard["rate"],1.5)
            self.assertEqual(easy["rate"],.75)
            self.assertEqual(easy["map"]["cs"],2)
            self.assertEqual(easy["map"]["hp"],3)
            self.assertEqual(easy["scene"]["preempt"],1320)
            self.assertEqual(base["objects"][0][2],120)
            self.assertEqual(base["scene"]["preempt"],750)
            self.assertEqual(base["map"]["ar"],8)
            self.assertEqual(base["rate"],1)

    def test_persistent_and_exact(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "plays.db"
            with closing(connect(path)) as db:
                result = ingest(db, "osr", replay())
                self.assertEqual(result["status"], "saved")
                self.assertEqual(ingest(db, "osr", replay())["status"], "duplicate")
                ingest(db, "osu", MAP.replace(b"Test", b"test"))
                self.assertIsNone(list_plays(db)[0]["map"])
                self.assertIsNone(report(db, result["id"])["analysis"])
                self.assertEqual(report(db, result["id"])["objects"], [])
                self.assertEqual(ingest(db, "find", MAP)["status"], "matched")
            with closing(connect(path)) as db:
                self.assertEqual(len(list_plays(db)), 1)
                play = report(db, result["id"])
                self.assertEqual(play["map"]["difficulty"], "Hard")
                self.assertEqual(play["analysis"]["mean"], 1)
                self.assertEqual(play["objects"], [[1000, 100, 120, 1], [1500, 220, 80, 2], [2000, 256, 192, 8]])
                self.assertNotIn("objects", list_plays(db)[0])
                self.assertEqual(len(play["frames"]), 2)

    def test_directory_only_saves_needed_maps(self):
        with closing(connect(":memory:")) as db:
            self.assertEqual(ingest(db, "find", MAP)["status"], "skipped")
            ingest(db, "osr", replay())
            self.assertIsNone(list_plays(db)[0]["map"])
            ingest(db, "osu", MAP)
            self.assertEqual(ingest(db, "osu", MAP)["status"], "duplicate")
            self.assertEqual(ingest(db, "osr", replay(mods=8))["status"], "saved")
            self.assertEqual(len(list_plays(db)), 2)
            self.assertIsNone(report(db, 100))

    def test_invalid_input_never_saved(self):
        with closing(connect(":memory:")) as db:
            for kind in ("osu", "osr", "../x"):
                with self.assertRaises(ValueError):
                    ingest(db, kind, b"bad")
            self.assertEqual(list_plays(db), [])

    def test_judgement_count_mismatch(self):
        short = MAP.split(b"256,192")[0]
        with closing(connect(":memory:")) as db:
            ingest(db, "osu", short)
            saved = ingest(db, "osr", replay(beatmap=short))
            play = report(db, saved["id"])
            self.assertIsNone(play["analysis"])
            self.assertIn("judgements", play["warning"])

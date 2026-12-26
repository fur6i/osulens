from contextlib import closing
from pathlib import Path
import tempfile
import unittest

from library import connect, ingest, report
from media import link_map, audio_path, sibling
from tests.test_formats import MAP, replay


class MediaTests(unittest.TestCase):
    def test_skin_layers_saved_without_exposing_the_folder(self):
        data = MAP.replace(b"Mode:0", b"Mode:0\nAudioFilename: test.mp3").replace(
            b"1000,5,0", b"1000,5,8,2:2:0:0:")
        with tempfile.TemporaryDirectory() as tmp, closing(connect(":memory:")) as db:
            root = Path(tmp)
            path = root / "map.osu"
            path.write_bytes(data)
            (root / "test.mp3").write_bytes(b"ID3" + bytes(64))
            skin = root / "skin"
            skin.mkdir()
            for name in ("soft-hitnormal.wav", "soft-hitclap.wav"):
                (skin / name).write_bytes(b"RIFF" + bytes(4) + b"WAVE" + bytes(44))
            ingest(db, "osr", replay(beatmap=data))
            ingest(db, "osu", data)
            link_map(db, 1, path, skin / "soft-hitnormal.wav")
            link_map(db, 1, path)
            play = report(db, 1)
            self.assertEqual(play["scene"]["source"], "Skin")
            self.assertEqual(play["scene"]["voices"][0], [0, 1])
            self.assertEqual(audio_path(db, 1, "hit", 1), skin / "soft-hitclap.wav")
            self.assertIsNone(audio_path(db, 1, "hit", 2))
            self.assertNotIn(str(root), str(play))

    def test_exact_link_and_private_paths(self):
        data = MAP.replace(b"Mode:0", b"Mode:0\nAudioFilename: test.mp3")
        with tempfile.TemporaryDirectory() as tmp, closing(connect(":memory:")) as db:
            root = Path(tmp)
            path = root / "map.osu"
            path.write_bytes(data)
            song = root / "test.mp3"
            song.write_bytes(b"ID3" + bytes(64))
            hit = root / "soft-hitnormal.wav"
            hit.write_bytes(b"RIFF" + bytes(4) + b"WAVE" + bytes(44))
            ingest(db, "osr", replay(beatmap=data))
            ingest(db, "osu", data)
            self.assertIsNone(audio_path(db, 1, "song"))
            link_map(db, 1, path)
            self.assertEqual(audio_path(db, 1, "song"), song)
            self.assertEqual(audio_path(db, 1, "hit"), hit)
            self.assertIsNone(audio_path(db, 1, "other"))
            play = report(db, 1)
            self.assertEqual(play["scene"]["ends"][2], 3000)
            self.assertNotIn(str(root), str(play))
            path.write_bytes(data + b"\n")
            with self.assertRaises(ValueError):
                link_map(db, 1, path)
            song.unlink()
            self.assertIsNone(audio_path(db, 1, "song"))

    def test_no_traversal_or_wrong_media(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "wrong.mp3").write_bytes(b"not audio")
            for name in (r"..\song.mp3", "../test.ogg", r"C:\song.mp3", "x:music.wav",
                         "file.mp3.exe", "wrong.mp3", "NUL.mp3", "//server/test.mp3"):
                with self.subTest(name=name):
                    self.assertIsNone(sibling(root, name, 1024))

    def test_old_map_upgrade_on_reimport(self):
        with closing(connect(":memory:")) as db:
            ingest(db, "osr", replay())
            ingest(db, "osu", MAP)
            db.execute("DELETE FROM scenes")
            self.assertIsNone(report(db, 1)["scene"])
            ingest(db, "osu", MAP)
            self.assertIsNotNone(report(db, 1)["scene"])

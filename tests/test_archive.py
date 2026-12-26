from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from archive import import_archive, read_source, match_songs
from library import connect, ingest, list_plays, report
from tests.test_formats import MAP, replay


class ArchiveTests(unittest.TestCase):
    def test_confirmed_refresh_rechecks_scores_and_finds_unmatched_without_audio(self):
        first = MAP.replace(b"Mode:0",b"Mode:0\nAudioFilename: track.mp3")
        for data in (first,MAP):
            ingest(self.db,"osr",replay(beatmap=data))
        ingest(self.db,"osu",MAP)
        ingest(self.db,"osr",replay().replace(b"ABC",b"XYZ"))
        (self.songs/"found.osu").write_bytes(first)
        (self.songs/"cached.osu").write_bytes(MAP)
        with patch("archive.named_song",side_effect=AssertionError("no audio")), \
                patch("library.calculate",return_value=dict(pp=12)) as calc:
            result = match_songs(self.db,self.root/"Songs","ABC",dict(stopped=False),
                                 scores_only=True,refresh=True)
            self.assertEqual(calc.call_count,2)
        self.assertEqual((result["scanned"],result["ppReady"],result["missing"]),(2,2,0))
        self.assertEqual(report(self.db,1)["performance"]["pp"],12)
        self.assertEqual(report(self.db,2)["performance"]["pp"],12)
        self.assertNotEqual(report(self.db,3)["performance"].get("pp"),12)

    def test_failed_refresh_does_not_replace_valid_pp(self):
        ingest(self.db,"osr",replay())
        with patch("library.calculate",return_value=dict(pp=12)):
            ingest(self.db,"osu",MAP)
        (self.songs/"existing.osu").write_bytes(MAP)
        with patch("library.calculate",return_value=dict(reason="calculator unavailable")):
            result = match_songs(self.db,self.root/"Songs","ABC",dict(stopped=False),
                                 scores_only=True,refresh=True)
        self.assertEqual(result["kept"],1)
        self.assertEqual(report(self.db,1)["performance"]["pp"],12)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.replays = self.root / "Data" / "r"
        self.songs = self.root / "Songs" / "folder"
        self.replays.mkdir(parents=True)
        self.songs.mkdir(parents=True)
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)

    def test_only_selected_player_and_exact_revision(self):
        (self.replays / "one.osr").write_bytes(replay())
        (self.replays / "same.OSR").write_bytes(replay())
        (self.replays / "other.osr").write_bytes(replay().replace(b"ABC",b"XYZ"))
        (self.replays / "damaged.osr").write_bytes(b"bad")
        (self.replays / "mods.osr").write_bytes(replay(mods=128))
        (self.replays / "ignore.txt").write_bytes(replay(mods=8))
        (self.songs / "wrong.osu").write_bytes(MAP + b"\n")
        before = {p:p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        result = import_archive(self.db, self.root, "ABC")
        self.assertEqual((result["saved"], result["duplicates"], result["other"]), (1,1,1))
        self.assertEqual((result["invalid"], result["unsupported"], result["missing"]), (1,1,1))
        self.assertIsNone(list_plays(self.db)[0]["map"])
        self.assertEqual(before, {p:p.read_bytes() for p in self.root.rglob("*") if p.is_file()})
        (self.songs / "right.osu").write_bytes(MAP)
        again = import_archive(self.db, self.root, "ABC")
        self.assertEqual((again["saved"], again["duplicates"], again["missing"]), (0,2,0))
        play = report(self.db, 1)
        self.assertEqual(play["map"]["title"],"Test")
        self.assertFalse(play["song"] or play["hit"])
        self.assertEqual(len(list_plays(self.db)),1)

    def test_reject_hardlinks_and_invalid_extensions(self):
        source = self.root / "file.txt"
        source.write_bytes(replay())
        link = self.replays / "linked.osr"
        link.hardlink_to(source)
        with self.assertRaises(ValueError):
            read_source(link)
        self.assertEqual(import_archive(self.db, self.root, "ABC")["saved"],0)
        link.unlink()
        with self.assertRaises(ValueError):
            read_source(source)

    def test_auto_audio_exact_only_and_backfill(self):
        data = MAP.replace(b"Mode:0", b"Mode:0\nAudioFilename: track.mp3")
        (self.replays / "play.osr").write_bytes(replay(beatmap=data))
        ingest(self.db, "osr", replay(beatmap=data))
        ingest(self.db, "osu", data)
        path = self.songs / "song.osu"
        path.write_bytes(data+b"\n")
        audio = self.songs / "track.mp3"
        audio.write_bytes(b"ID3"+bytes(64))
        import_archive(self.db, self.root, "ABC")
        self.assertFalse(report(self.db,1)["song"])
        path.write_bytes(data)
        status = import_archive(self.db, self.root, "ABC")
        self.assertEqual(status["linked"],1)
        self.assertTrue(report(self.db,1)["song"])
        self.assertNotIn(str(audio), str(report(self.db,1)))
        self.assertEqual(import_archive(self.db,self.root,"ABC")["linked"],0)

    def test_scoring_backfill_even_when_music_is_already_linked(self):
        ingest(self.db,"osr",replay())
        ingest(self.db,"osu",MAP)
        self.db.execute("DELETE FROM performance")
        self.db.execute("DELETE FROM scoring_maps")
        self.db.execute("UPDATE scenes SET song='linked.mp3'")
        (self.songs / "wrong.osu").write_bytes(MAP + b"\n")
        import_archive(self.db,self.root,"ABC")
        self.assertIsNone(report(self.db,1)["performance"])
        (self.songs / "right.osu").write_bytes(MAP)
        with patch("library.calculate",return_value=dict(pp=22)):
            import_archive(self.db,self.root,"ABC")
        play = report(self.db,1)
        self.assertTrue(play["song"])
        self.assertEqual(play["performance"]["pp"],22)
        self.assertEqual(import_archive(self.db,self.root,"ABC")["scanned"],0)

    def test_auto_audio_does_not_follow_links_or_traversal(self):
        audio = self.root / "other.mp3"
        audio.write_bytes(b"ID3"+bytes(64))
        (self.songs / "alias.mp3").hardlink_to(audio)
        for i,name in enumerate((b"alias.mp3",b"../../other.mp3")):
            data = MAP.replace(b"Mode:0", b"Mode:0\nAudioFilename: "+name)
            (self.replays / f"{i}.osr").write_bytes(replay(beatmap=data))
            (self.songs / f"{i}.osu").write_bytes(data)
        status = import_archive(self.db,self.root,"ABC")
        self.assertEqual((status["matched"], status["linked"]),(2,0))

    def test_export_with_different_identifier_is_one_play_but_different_frames_are_kept(self):
        source = replay()
        alias = source.replace(b"0" * 32, b"a" * 32)
        self.assertNotEqual(source, alias)
        ingest(self.db, "osr", source)
        self.assertEqual(ingest(self.db, "osr", alias), dict(status="duplicate", id=1))
        other = replay(b"100|123|122|0,900|102|119|5,")
        self.assertEqual(ingest(self.db, "osr", other)["status"], "saved")
        self.assertEqual(len(list_plays(self.db)),2)

    def test_old_duplicate_remains_stored_and_is_excluded_from_comparisons(self):
        path = self.root / "library.db"
        with connect(path) as db:
            ingest(db, "osr", replay())
            ingest(db, "osu", MAP)
            db.execute("INSERT INTO plays(digest,map_hash,meta,replay) SELECT 'old',map_hash,meta,? FROM plays WHERE id=1",
                       (replay().replace(b"0" * 32,b"a" * 32),))
        db.close()
        db = connect(path)
        self.addCleanup(db.close)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM plays").fetchone()[0],2)
        self.assertEqual([p["id"] for p in list_plays(db)],[1])
        self.assertFalse(report(db,1)["attempts"])

    def test_stopped_scan_is_resumable(self):
        (self.replays / "first.osr").write_bytes(replay())
        (self.songs / "map.osu").write_bytes(MAP)
        result = import_archive(self.db, self.root,"ABC",cancelled=lambda: True)
        self.assertTrue(result["stopped"])
        self.assertFalse(list_plays(self.db))
        self.assertEqual(import_archive(self.db,self.root,"ABC")["matched"],1)

    def test_import_never_opens_unrelated_files_or_requests_a_write_handle(self):
        source = self.replays / "sample.osr"
        chart = self.songs / "map.osu"
        source.write_bytes(replay())
        chart.write_bytes(MAP)
        (self.songs / "other.txt").write_bytes(b"ignore")
        (self.replays / "other.dat").write_bytes(b"ignore")
        (self.replays / "extra").mkdir()
        (self.replays / "extra" / "nested.osr").write_bytes(replay(mods=8))
        original = Path.open
        opened = []
        def guarded_open(path, mode):
            self.assertIn(path, [source,chart])
            self.assertEqual(mode, "rb")
            opened.append(path)
            return original(path, mode)
        with patch.object(Path, "open", guarded_open):
            result = import_archive(self.db, self.root, "ABC")
        self.assertEqual(opened,[source,chart])
        self.assertEqual((result["saved"],result["matched"]), (1,1))

    def test_stopping_at_map_stage_keeps_play_and_can_complete_later(self):
        (self.replays / "sample.osr").write_bytes(replay())
        (self.songs / "map.osu").write_bytes(MAP)
        states = []
        result = import_archive(self.db, self.root, "ABC", states.append,
                                lambda: states[-1]["stage"] == "maps")
        self.assertTrue(result["stopped"])
        self.assertEqual((result["saved"],result["scanned"],result["missing"]),(1,0,1))
        retry = import_archive(self.db, self.root, "ABC")
        self.assertEqual((retry["duplicates"],retry["matched"],retry["missing"]),(1,1,0))

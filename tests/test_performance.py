from contextlib import closing
import unittest
from unittest.mock import patch

from library import connect, ingest, list_plays, report
from performance import calculate, scoring_data, available
from tests.test_formats import MAP, replay


class PerformanceTests(unittest.TestCase):
    def test_playback_keeps_located_hits_and_accounts_for_unlocated_results(self):
        from performance import replay_inputs
        times, grades = replay_inputs([2,1,1,1], [100,200,300,400,500],
                                      [(90,0,100,-10),(430,3,0,None)], 480)
        self.assertEqual(times,[90,200,300,430,480])
        self.assertEqual(list(grades).count(0),2)
        self.assertEqual(sorted(grades),[0,0,1,2,3])
        self.assertEqual((grades[0], grades[3]),(1,3))
        with self.assertRaises(ValueError):
            replay_inputs([1,0,0,0],[100],[(120,0,0,None)],200)

    @unittest.skipUnless(available(), "Optional local PP wheel required")
    def test_gradual_pp_matches_stable_prefix_and_maps_are_independent(self):
        from performance import preview
        meta = dict(mods="HD DT",counts=[1,1,0,1],score=400,combo=2)
        result = calculate(MAP,3,meta)
        replay_pp = preview(MAP,3,meta,result,[1000,1900,3000],[(990,0,300,-10)],3100)
        points = replay_pp["timeline"]
        self.assertEqual([t for t,_ in points],[990,1900,3000])
        prefix = calculate(MAP,3,dict(meta,counts=[1,0,0,0],combo=1,score=300),next_time=1500,last_time=1000)
        self.assertAlmostEqual(points[0][1],prefix["partial_pp"],places=5)
        self.assertNotEqual(points[0][1],points[-1][1])
        self.assertEqual(points[-1][1],result["pp"])
        self.assertEqual(replay_pp["located"],1)
        self.assertGreater(replay_pp["fc"][-1][1],result["pp"])
        self.assertEqual(replay_pp["fc"][-1][0],100)
        chart = preview(MAP,3,meta,dict(reason="Mismatch"),[],[],3000)
        self.assertEqual(chart["fc"],replay_pp["fc"])
        self.assertFalse(chart["timeline"])
        nm = preview(MAP,3,dict(meta,mods="NM"),None,[],[],3000)
        self.assertNotEqual(nm["fc"][-1],chart["fc"][-1])

    @unittest.skipUnless(available(), "Optional local PP wheel required")
    def test_prefix_stays_out_of_full_score_ranking(self):
        import struct
        prefix = replay().replace(struct.pack("<6HIHBI",1,1,0,0,0,1,400,2,0,0),
                                  struct.pack("<6HIHBI",1,0,0,0,0,0,300,1,0,0))
        with closing(connect(":memory:")) as db:
            ingest(db,"osr",prefix)
            ingest(db,"osu",MAP)
            play = list_plays(db)[0]
            self.assertIsNone(play["pp"])
            self.assertGreaterEqual(play["partial_pp"],0)
            info = report(db,1)["ppPreview"]
            self.assertEqual(info["timeline"][-1][1],play["partial_pp"])
            self.assertEqual(len(info["timeline"]),1)
            self.assertEqual(info["max_combo"],4)

    def test_strip_unrelated_sections_and_filenames(self):
        raw = MAP.replace(b"Mode:0", b"Mode:0\nAudioFilename: private.mp3").replace(
            b"[HitObjects]", b"[Events]\n0,0,\"private.png\"\n[TimingPoints]\n0,500,4,0,0,100,1,0\n[HitObjects]")
        raw = raw.replace(b"1000,5,0", b"1000,5,0,0:0:0:0:private.wav")
        data = scoring_data(raw)
        self.assertIn(b"0,500", data)
        self.assertNotIn(b"private", data)
        self.assertNotIn(b"Title:", data)

    def test_no_pp_for_partial_or_mismatched_map(self):
        with patch("performance.subprocess.run") as run:
            for n in (2,4):
                result = calculate(MAP, n, dict(counts=[1,1,0,1]))
                self.assertIn("reason", result)
            run.assert_not_called()

    def test_upgrade_preserves_metadata_and_handles_both_import_orders(self):
        for order in ["osr", "osu"]:
            with closing(connect(":memory:")) as db, patch("library.calculate",return_value=dict(pp=12.3)) as calc:
                for kind in (order, "osu" if order=="osr" else "osr"):
                    ingest(db,kind,MAP if kind=="osu" else replay())
                self.assertEqual(report(db,1)["performance"]["pp"],12.3)
                self.assertEqual(list_plays(db)[0]["pp"],12.3)
                self.assertEqual(ingest(db,"osu",MAP)["status"],"duplicate")
                self.assertEqual(calc.call_count,1)
                db.execute("DELETE FROM performance")
                db.execute("DELETE FROM scoring_maps")
                self.assertEqual(ingest(db,"osu",MAP)["status"],"matched")
                self.assertEqual(calc.call_count,2)

    @unittest.skipUnless(available(), "Optional local PP wheel required")
    def test_failed_calculator_is_explicit_and_never_uses_an_external_path(self):
        import subprocess
        meta = dict(mods="NC",counts=[1,1,0,1],score=400,combo=2)
        with patch("performance.subprocess.run", side_effect=subprocess.TimeoutExpired("calc",5)) as run:
            self.assertIn("reason",calculate(MAP,3,meta))
            self.assertEqual(run.call_args.kwargs["input"],MAP)
            self.assertEqual(run.call_args.args[0][5],"576")

    @unittest.skipUnless(available(), "Optional local PP wheel required")
    def test_prefix_is_separate_and_rejects_replays_continuing_through_tail(self):
        partial = dict(mods="NM",counts=[1,0,0,0],score=300,combo=1)
        p = calculate(MAP,3,partial,next_time=1500,last_time=1100)
        self.assertNotIn("pp",p)
        self.assertGreaterEqual(p["partial_pp"],0)
        self.assertEqual(p["passed"],1)
        other = calculate(MAP,3,partial,next_time=1500,last_time=4000)
        self.assertNotIn("partial_pp",other)
        self.assertIn("beyond",other["reason"])

    @unittest.skipUnless(available(), "Optional local PP wheel required")
    def test_stable_calculation_uses_combo_counts_and_mods(self):
        meta = dict(mods="NM",counts=[1,1,0,1],score=400,combo=2)
        normal = calculate(scoring_data(MAP), 3, meta)
        fast = calculate(scoring_data(MAP), 3, dict(meta,mods="HD DT"))
        self.assertEqual(normal["max_combo"],4)
        self.assertGreater(normal["pp"],0)
        self.assertGreater(fast["stars"],normal["stars"])
        self.assertIn("reason",calculate(MAP,3,dict(meta,combo=7)))

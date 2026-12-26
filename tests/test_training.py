import json
from pathlib import Path
import tempfile
import unittest

from library import connect
from tests.test_formats import MAP
from training import describe, scan, catalog_status, recommend


def difficulty(gap=87, step=42, windows=3, edges=10):
    rows = [f"{100+step*(i%2)},{120+min(step,10)*i},{w*10000+200+i*gap},1,0"
            for w in range(windows) for i in range(edges+1)]
    return MAP.split(b"[HitObjects]")[0] + b"[HitObjects]\n" + "\n".join(rows).encode()


class TrainingTests(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_features_use_full_map_clock_and_real_circle_diameter(self):
        item = describe(difficulty())
        self.assertEqual(len(item["patterns"]), 1)
        p = item["patterns"][0]
        self.assertEqual((p["spacing"],p["gap"],p["pairs"],p["windows"]),("close",80,30,3))
        self.assertAlmostEqual(p["distance"], (42**2+10**2)**.5/(2*36.48), places=3)
        self.assertEqual(p["interval"],87)
        self.assertEqual(p["density"],10)
        self.assertEqual(p["start"],0)
        self.assertEqual(describe(difficulty(step=220,gap=127))["patterns"][0]["spacing"], "wide")
        self.assertEqual(describe(difficulty(edges=7))["patterns"], [])
        self.assertEqual(describe(difficulty(step=0))["patterns"], [])
        self.assertEqual(describe(MAP)["patterns"], [])

    def test_index_skips_bad_files_and_deduplicates_without_importing(self):
        folder = self.root / "beatmap"
        folder.mkdir()
        (folder / "test.osu").write_bytes(difficulty())
        (folder / "duplicate.osu").write_bytes(difficulty())
        (folder / "audio.mp3").write_bytes(b"ignore")
        (folder / "unsupported.osu").write_bytes(difficulty().replace(b"Mode:0",b"Mode:3"))
        (self.root / "broken.osu").write_bytes(b"broken")
        state = scan(self.db,self.root)
        self.assertEqual([state[k] for k in ("files","indexed","duplicates","skipped")],[4,1,1,2])
        self.assertEqual(catalog_status(self.db), state)
        self.assertNotIn(str(self.root),json.dumps(state))
        for table in ("plays","maps","scenes"):
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0],0)
        (folder / "test.osu").unlink()
        (folder / "duplicate.osu").unlink()
        with self.assertRaises(ValueError):
            scan(self.db,self.root)
        self.assertEqual(catalog_status(self.db),state)

    def test_hard_rock_rescales_catalog_spacing_and_difficulty(self):
        source = describe(difficulty(step=68))
        (self.root / "other.osu").write_bytes(difficulty(step=68).replace(b"Test",b"Other"))
        scan(self.db,self.root)
        focus = dict(metric="aim", spacing="mid", gap=80, distance=1.1, density=10, interval=87,
                     flagged=2, windows=3, typical=32, examples=[dict(start=10000,value=48,count=12)])
        play = dict(id=1,map=dict(source,cs=5.2,od=10,ar=10),preempt=450,practice=[focus])
        self.assertFalse(recommend(self.db,[play],set())[0]["options"]["same"])
        result = recommend(self.db,[play],set(),mods="HD HR")[0]["options"]["same"][0]
        self.assertEqual((result["spacing"],result["cs"],result["preempt"]),("mid",5.2,450))

    def test_only_similar_patterns_ranked_and_songs_deduplicated(self):
        source = describe(difficulty())
        focus = dict(metric="aim", spacing="close", gap=80, distance=.6, density=10, interval=87,
                     flagged=2, windows=5, typical=32, examples=[dict(start=10000,value=48,count=12)])
        play = dict(id=1, map=source, preempt=source["preempt"],
                    practice=[focus,dict(focus,metric="gap")])
        for i,(name,step,gap,windows) in enumerate([
            ("Test",42,87,3),("One",42,87,3),("One",43,87,3),("Wrong",220,87,3),
            ("Sparse",42,87,1),("Slow",42,97,3),("Fast",42,77,3),("Extreme",42,53,3)
        ]):
            raw = difficulty(step=step,gap=gap,windows=windows).replace(b"Test",name.encode())
            (self.root / f"{i}.osu").write_bytes(raw)
        scan(self.db,self.root)
        plan, = recommend(self.db, [play], set())
        self.assertEqual(plan["metrics"], ["aim","gap"])
        self.assertEqual(plan["evidence"][0], dict(metric="aim", flagged=2, windows=5,
                                                  start=10000, typical=32, value=48, count=12))
        self.assertEqual([x["title"] for x in plan["options"]["same"]],["One"])
        self.assertEqual(plan["options"]["slower"][0]["title"],"Slow")
        self.assertEqual(plan["options"]["faster"][0]["title"],"Fast")
        self.assertEqual(recommend(self.db,[],set()),[])
        self.assertFalse(recommend(self.db,[play],{("a","one")})[0]["options"]["same"])
        self.assertNotIn(str(self.root),json.dumps(plan))
        repeat = dict(play, id=2, practice=[focus])
        single = dict(play, id=3, practice=[dict(focus, gap=120, interval=125)])
        ranked = recommend(self.db, [single, play, repeat], set())
        self.assertEqual(ranked[0]["id"],1)
        self.assertEqual(ranked[0]["support"],{"aim":2,"gap":1})
        self.assertEqual(ranked[-1]["support"],{"aim":1})

    def test_rescan_reuses_current_files_and_removes_missing_difficulties(self):
        from unittest.mock import patch
        first = self.root / "first.osu"
        first.write_bytes(difficulty())
        (self.root / "second.osu").write_bytes(difficulty(gap=90))
        self.assertEqual(scan(self.db, self.root)["indexed"], 2)
        first.unlink()
        with patch("training.describe", side_effect=AssertionError("expected cached summary")):
            self.assertEqual(scan(self.db, self.root)["indexed"], 1)
        summary, = self.db.execute("SELECT summary FROM song_index").fetchall()
        self.assertEqual(json.loads(summary[0])["patterns"][0]["interval"], 90)

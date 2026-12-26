import unittest
from contextlib import closing

from analysis import analyse
from diagnostics import breakdown, compare_pairs
from library import compare, connect, ingest, profile, report
from tests.test_formats import MAP, replay


def pairs(frames, targets, stacks=None):
    objects = [(t, x, 100, kind) for t, x, kind in targets]
    data = [(t, x, 100, mask) for t, x, mask in frames]
    if stacks is None:
        stacks = [0] * len(objects)
    return analyse(data, dict(objects=objects, od=10, cs=5, stacks=stacks))["pairs"]


class DiagnosticTests(unittest.TestCase):
    def setUp(self):
        self.targets = [(100, 100, 1), (200, 150, 1), (360, 278, 1)]
        self.frames = [(90, 100, 5), (210, 166, 15), (240, 166, 0), (360, 270, 10)]

    def test_radius_normalization_intervals_and_held_key(self):
        result = pairs(self.frames, self.targets)
        self.assertEqual(len(result), 2)
        stats = breakdown(result)
        total = stats["all"]
        self.assertEqual(total["count"], 2)
        self.assertAlmostEqual(total["aim"], 37.5)
        self.assertEqual(total["bias"], 5)
        self.assertEqual(total["interval"], 15)
        self.assertEqual((total["switches"], total["keyboard"]), (1, 2))
        self.assertEqual(total["examples"]["aim"]["at"], 210)
        self.assertEqual(total["examples"]["interval"]["delta"], 20)
        self.assertEqual(stats["spacing"]["close"]["count"], 1)
        self.assertEqual(stats["spacing"]["wide"]["count"], 1)
        self.assertEqual(stats["cadence"]["fast"]["count"], 1)
        self.assertEqual(stats["cadence"]["medium"]["count"], 1)
        self.assertEqual(stats["key"]["K2"]["count"], 2)

    def test_no_bridging_mistaps_sliders_gaps_or_stacks(self):
        frames = [self.frames[0], (135, 0, 0), (140, 400, 5), *self.frames[1:]]
        self.assertEqual([p.index for p in pairs(frames, self.targets)], [2])
        self.assertFalse(pairs(self.frames, self.targets, [0, 1, 0]))
        self.assertFalse(pairs(self.frames, [self.targets[0], (200, 150, 2), self.targets[2]]))
        self.assertFalse(pairs([(100,100,5),(601,150,10)], [(100,100,1),(601,150,1)]))
        self.assertFalse(pairs([(100,100,5),(360,270,10)], self.targets))
        self.assertFalse(pairs([(100,100,15),(200,150,0),(360,270,10)], self.targets))
        self.assertFalse(pairs([(100,100,15),(150,100,0),(200,150,10)], self.targets))

    def test_mouse_and_empty_data(self):
        result = pairs([(100,100,1),(200,150,2)], self.targets)
        self.assertEqual(breakdown(result)["key"]["M2"]["keyboard"], 0)
        self.assertIsNone(breakdown([])["all"])
        self.assertEqual(compare_pairs(result, []), [None, None])

    def test_compare_identical_pair_indices_only(self):
        a = pairs(self.frames, self.targets)
        b = pairs([(200,150,5),(355,278,10)], self.targets)
        left, right = compare_pairs(a, b)
        self.assertEqual((left["count"],right["count"]), (1,1))
        self.assertEqual((left["interval"],right["interval"]), (10,5))
        self.assertAlmostEqual(left["aim"], 25)
        self.assertEqual(right["aim"], 0)

    def test_history_includes_more_than_twelve_difficulties_with_latest_attempt_only(self):
        from library import list_plays
        import json
        with closing(connect(":memory:")) as db:
            for i in range(14):
                chart = MAP.replace(b"Hard", f"Map{i}".encode())
                ingest(db,"osu",chart)
                ident = ingest(db,"osr",replay(beatmap=chart))["id"]
                if i == 0:
                    old = json.loads(db.execute("SELECT meta FROM plays WHERE id=?", (ident,)).fetchone()[0])
                    old["played"] = "2026-01-01T00:00:00+00:00"
                    db.execute("UPDATE plays SET meta=? WHERE id=?", (json.dumps(old),ident))
            ingest(db,"osr",replay(beatmap=chart,version=20240102))
            data = profile(db,1)
            self.assertEqual(len(data["maps"]),14)
            self.assertEqual(data["maps"][0]["id"],1)
            self.assertEqual(list_plays(db)[0]["id"],1)
            self.assertEqual(data["complete"],15)
            self.assertEqual(data["unique"],14)

    def test_profile_and_comparison_scope(self):
        beatmap = MAP.split(b"[HitObjects]")[0] + b"[HitObjects]\n100,100,100,1,0\n150,100,200,1,0\n278,100,360,1,0\n"
        with closing(connect(":memory:")) as db:
            def save(time=100, mods=0, data=beatmap, player=b"ABC"):
                raw = replay(f"{time}|100|100|5,{200-time}|150|100|10,160|278|100|5,".encode(),
                             beatmap=data, mods=mods).replace(b"ABC",player)
                ingest(db, "osu", data)
                return ingest(db, "osr", raw)["id"]
            a, b = save(), save(97)
            other = save(mods=8), save(player=b"XYZ"), save(data=beatmap.replace(b"Hard",b"Easy"))
            play = report(db,a)
            self.assertNotIn("pairs", play["analysis"])
            self.assertEqual([p["id"] for p in play["attempts"]], [b])
            self.assertEqual(compare(db,a,b)[1]["interval"], 1.5)
            for i in [a, *other, 999]:
                with self.assertRaises(ValueError):
                    compare(db,a,i)
            data = profile(db,a)
            self.assertEqual({row["id"] for row in data["maps"]}, {b,other[-1]})
            self.assertEqual(data["patterns"]["all"]["count"],4)
            self.assertEqual(data["maps"][0]["patterns"]["spacing"]["close"]["count"], 1)
            self.assertNotIn("examples", data["maps"][0]["patterns"]["all"])
            self.assertEqual(data["patterns"]["cadence"]["fast"]["count"], 2)
            db.execute("UPDATE plays SET meta=json_set(meta,'$.counts[0]',0) WHERE id=?", (b,))
            self.assertEqual({row["id"] for row in profile(db,a)["maps"]}, {a,other[-1]})
            self.assertIsNone(profile(db,999))

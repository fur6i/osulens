from contextlib import closing
import unittest

from diagnostics import Transition
from coaching import distribution, practice
from library import connect, profile
from tests.test_diagnostics import pairs


def sections(levels, metric="aim", n=8):
    rows = []
    for section, value in enumerate(levels):
        for i in range(n):
            rows.append(Transition(len(rows), section * 10000 + 100 * i, 2, 102,
                                   value if metric == "aim" else 25, 0,
                                   -value if metric == "gap" else 0, "K1", True, 0, 0))
    return rows


class ProfileTests(unittest.TestCase):
    def test_positions_timing_and_intervals(self):
        rows = pairs([(90,100,5),(210,166,15),(240,166,0),(360,270,10)],
                     [(100,100,1),(200,150,1),(360,278,1)])
        self.assertAlmostEqual(rows[0].dx, .5)
        self.assertAlmostEqual(rows[1].dx, -.25)
        self.assertEqual(rows[0].dy, 0)
        data = distribution(rows)
        self.assertEqual(data["late"], 1)
        self.assertEqual(data["early"], 0)
        self.assertEqual(data["exact"], 1)
        self.assertEqual(data["p90Timing"], 10)
        self.assertEqual(data["p90Gap"], 20)
        self.assertEqual(data["medianGap"], 15)
        self.assertEqual(data["shorter"], 1)
        self.assertEqual(data["longer"], 1)
        self.assertEqual(sum(data["timing"]), 2)
        self.assertEqual(sum(n for x,y,n in data["spots"]), 2)

    def test_tails_and_sparse_samples(self):
        self.assertIsNone(distribution([]))
        row = sections([20])[0]
        d = distribution([row._replace(bias=-99),row._replace(bias=120)])
        self.assertEqual((d["timing"][0],d["timing"][-1]),(1,1))
        self.assertEqual(d["p90Timing"],120)
        self.assertEqual(practice([]), [])
        self.assertFalse(practice(sections([20,20,20,55])))
        self.assertFalse(practice(sections([20,20,20,55,50], n=7)))
        self.assertFalse(practice(sections([20,20,20,29,29])))

    def test_repeated_outlying_sections_only(self):
        a, = practice(sections([20,25,25,35,48]))
        self.assertEqual((a["typical"],a["metric"],a["windows"],a["flagged"]), (25,"aim",5,2))
        self.assertEqual([s["start"] for s in a["examples"]],[40000,30000])
        self.assertEqual(a["examples"][0]["count"],8)
        b, = practice(sections([4,5,5,8,11], "gap"))
        self.assertEqual(b["metric"], "gap")
        self.assertEqual(b["examples"][0]["value"], 11)
        self.assertEqual((b["gap"],b["spacing"]), (100,"wide"))

    def test_independent_pattern_groups_and_map_clock(self):
        rows = sections([20,20,20,50,45])
        self.assertFalse(practice([r._replace(gap=120) if r.at >= 30000 else r for r in rows]))
        self.assertFalse(practice([r._replace(spacing=.9) if r.at >= 30000 else r for r in rows]))
        a, = practice([r._replace(bias=-10, at=r.at-10) for r in rows])
        self.assertEqual(a["examples"][0]["start"],30000)
        with closing(connect(":memory:")) as db:
            self.assertIsNone(profile(db,1))

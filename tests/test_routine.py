from datetime import date
import unittest
from unittest.mock import patch

from diagnostics import Transition
from library import connect, ingest
from routine import make_blocks, changes, daily, session_results
from tests.test_formats import MAP, replay


def plan(i, metric):
    def item(j):
        return dict(hash=str(j), title=str(j), difficulty="Extra", artist="A", end=120000,
                    interval=90, start=30000, peak=20)
    return dict(id=i, target=dict(spacing="close" if metric=="gap" else "wide",gap=80),
                source=item(i), support={metric:2}, metrics=[metric],
                evidence=[dict(metric=metric,start=10000,flagged=2,windows=8)],
                options=dict(slower=[item(i+10)],same=[item(i+20),item(i+30)]))


class RoutineTests(unittest.TestCase):
    def test_drill_review_compares_latest_with_prior_day_and_falls_back_to_first_run(self):
        def score(i,stamp,key="a"):
            return dict(id=i,played=f"2026-01-0{stamp}T12:00:0{i}",hash=key,accuracy=90+i,
                        pp=100+i,counts=[10,1,1,6-i],map=dict(title=key))
        sessions = {"a":[score(5,3),score(4,2),score(3,2),score(2,1),score(1,1)]}
        blocks = [dict(map=dict(hash="a"),done=False,rounds=2),
                  dict(map=dict(hash="b"),done=True,rounds=1)]
        results = session_results(blocks,sessions,"2026-01-02")
        self.assertEqual(results[0]["played"],2)
        self.assertTrue(results[0]["done"])
        self.assertIsNone(results[1]["result"])
        current = results[0]["result"]
        self.assertEqual((current["latest"]["id"],current["previous"]["id"]),(4,2))
        self.assertEqual(current["latest"]["misses"],2)
        self.assertFalse(current["same_day"])
        first = session_results(blocks,sessions,"2026-01-01")[0]["result"]
        self.assertTrue(first["same_day"])
        self.assertEqual(first["previous"]["id"],1)
        self.assertNotIn("result",blocks[0])

    def test_planned_time_uses_mod_clock_without_retiming_replay_offsets(self):
        slow = make_blocks([], [dict(title="one",end=120000)], 15, date.today(),rate=.75)
        fast = make_blocks([], [dict(title="one",end=120000)], 15, date.today(),rate=1.5)
        self.assertEqual(slow[0]["minutes"],12)
        self.assertEqual(fast[0]["minutes"],6)
        self.assertEqual(fast[0]["map"]["end"],120000)
        self.assertEqual(fast[0]["runMs"],80000)

    def test_budget_distinct_songs_and_retest(self):
        plans = [plan(1,"gap"),plan(2,"aim")]
        for budget in (15,30,45):
            blocks = make_blocks(plans, [], budget, date(2026,1,1))
            self.assertEqual(len(blocks),4)
            self.assertEqual(len({b['map']['hash'] for b in blocks}),4)
            self.assertEqual([b["kind"] for b in blocks],["warm","focus","focus","test"])
            self.assertLessEqual(sum(b["minutes"] for b in blocks),budget)
            self.assertEqual({b["metric"] for b in blocks},{"aim","gap"})
            for b in blocks:
                self.assertGreaterEqual(b["minutes"]*60000, b["rounds"]*b["map"]["end"])
        self.assertEqual(make_blocks([], [], 30,date.today()),[])

    def test_comparisons_require_common_pairs_and_equal_weight(self):
        def song(i, h, total=3):
            return dict(id=i,hash=h,map=dict(title=h,total=total),counts=[3,0,0,0],
                        played=f"2026-01-0{i}T12:00:00+00:00", accuracy=92+i, pp=100+i)
        def pairs(_, i):
            return [Transition(j,100,.5,80,40-i,0,10-i,"K1",True,0,0)
                    for j in range(10 if i!=1 else 18)]
        with patch("routine._pairs",pairs):
            rows = changes(None,[song(5,'a',4),song(4,'b'),song(3,'a'),song(2,'b'),song(1,'a')])
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[1]["count"],10)
        self.assertEqual(rows[1]["aim"],-2)
        self.assertEqual(rows[1]["gap"],-2)
        self.assertEqual(rows[1]["accuracy"],2)
        self.assertEqual(rows[1]["patterns"]["close:80"]["count"],10)
        self.assertEqual(rows[1]["patterns"]["close:80"]["gap"],[9,7])
        self.assertEqual([x["accuracy"] for x in rows[1]["attempts"]],[93,95])
        self.assertEqual([x["pp"] for x in rows[1]["attempts"]],[101,103])

    def test_select_retest_on_regression_in_exact_pattern(self):
        first, second = plan(1,"aim"), plan(2,"gap")
        movement = [dict(id=2,patterns={"close:80":dict(count=25,gap=[6,10],aim=[35,31])})]
        blocks = make_blocks([first,second],[],30,date(2026,1,1),movement)
        self.assertEqual(blocks[-1]["source"],2)
        self.assertEqual(blocks[-1]["repeat"]["gap"],[6,10])

    def test_real_completions_must_match_local_day_and_mods(self):
        db = connect(":memory:")
        self.addCleanup(db.close)
        ingest(db,"osr",replay())
        ingest(db,"osr",replay(mods=8))
        ingest(db,"osu",MAP)
        from datetime import datetime
        from library import list_plays
        p = list_plays(db)[0]
        today = datetime.fromisoformat(p["played"]).astimezone().date()
        block = plan(1,"gap")
        block["source"]["hash"] = p["hash"]
        with patch("routine.training_plan", return_value={"plans":[block]}):
            result = daily(db,1,30,today,action="start")
            self.assertEqual(result["blocks"][-1]["played"],1)
            self.assertEqual(result["blocks"][-1]["result"]["latest"]["id"],1)
            self.assertIsNone(result["blocks"][-1]["result"]["previous"])
            from datetime import timedelta
            later = daily(db,1,30,today+timedelta(days=3))
            self.assertEqual(later["history"][0]["reviews"][0]["result"]["latest"]["id"],1)
            self.assertEqual(daily(db,1,30,date(2025,2,2))["blocks"][-1]["played"],0)

    def test_saved_session_uses_local_day_player_and_mods(self):
        db = connect(":memory:")
        self.addCleanup(db.close)
        for data in (replay(), replay(mods=8),replay().replace(b"ABC",b"XYZ")):
            ingest(db,"osr",data)
        ingest(db,"osu",MAP)
        today = date(2026,1,1)
        with patch("routine.training_plan", return_value={"plans":[plan(1,"aim")]}):
            first = daily(db,1,30,today,action="start")
            self.assertTrue(first["started"])
            saved = daily(db,1,30,today,action="check",index=0,done=True)
            self.assertTrue(saved["blocks"][0]["done"])
            self.assertEqual(daily(db,1,45,today)["minutes"],30)
            self.assertEqual(daily(db,1,30,date(2026,1,2))["history"][0]["done"],1)
            self.assertEqual(daily(db,1,30,date(2026,1,2))["history"][0]["reviews"],[])
            for i in [2,3]:
                self.assertFalse(daily(db,i,30,today)["started"])
            with self.assertRaises(ValueError):
                daily(db,1,30,today,action="check",index=-1,done=True)
            with self.assertRaises(ValueError):
                daily(db,1,99,today)

import unittest

from card import map_skills, recap
from diagnostics import Transition


def example(length, gap=75, rate=1, distance=35):
    objects = [[i*gap, (i%2)*distance, 0, 1] for i in range(length)]
    pairs = [Transition(i, i*gap, distance/73, gap, 25, 0, 0, "K1", True, .25, 0)
             for i in range(1, length)]
    return dict(id=1, map=dict(cs=4, od=8), rate=rate, accuracy=98,
                objects=objects, analysis=dict(pairs=pairs))


class CardTests(unittest.TestCase):
    def test_speed_link_uses_first_recorded_press_instead_of_map_time(self):
        play = example(16)
        pairs = play["analysis"]["pairs"]
        pairs[0] = pairs[0]._replace(at=85,bias=10,delta=8)
        self.assertEqual(map_skills(play,None)["streams"]["at"], 2)

    def test_sustained_speed_uses_mod_clock_not_burst_or_jumps(self):
        play = example(16, 100, 1.5)
        self.assertEqual(map_skills(play, None)["streams"], dict(value=225, notes=16, at=0))
        self.assertNotIn("bursts", map_skills(play, None))
        self.assertEqual(map_skills(example(6), None)["bursts"]["value"], 200)
        self.assertEqual(map_skills(example(4), 7), {})
        self.assertEqual(map_skills(example(16, distance=200), 7), {})

    def test_missing_or_poor_taps_do_not_split_a_stream_into_bursts(self):
        play = example(24)
        play["analysis"]["pairs"].pop(10)
        self.assertEqual(map_skills(play, None), {})
        play = example(16)
        pairs = play["analysis"]["pairs"]
        pairs[5] = pairs[5]._replace(bias=90)
        self.assertEqual(map_skills(play, None), {})
        play = example(16)
        play["objects"][8][3] = 2
        self.assertNotIn("streams", map_skills(play, None))

    def test_aim_requires_jump_success_and_a_real_star_rating(self):
        play = example(51, 160, distance=180)
        self.assertEqual(map_skills(play, 7.24)["aim"]["value"], 7.24)
        self.assertNotIn("aim", map_skills(play, None))
        self.assertNotIn("tech", map_skills(play, 7.24))
        play["accuracy"] = 91
        self.assertNotIn("aim", map_skills(play, 7.24))

    def test_tech_requires_timing_changes_and_turns(self):
        play = example(51, 160, distance=120)
        for i, o in enumerate(play["objects"]):
            o[0] += 40*(i%2)
        for i, pair in enumerate(play["analysis"]["pairs"]):
            play["analysis"]["pairs"][i] = pair._replace(gap=200 if i%2 == 0 else 120)
        self.assertEqual(map_skills(play, 6.4)["tech"]["value"], 6.4)
        for i, o in enumerate(play["objects"]):
            o[1] = i*5
        self.assertNotIn("tech", map_skills(play, 6.4))

    def test_recap_separates_typical_high_stars_and_peak_bpm(self):
        values = [dict(id=i, aim=dict(value=v), bursts=dict(value=170+i)) for i,v in enumerate([8,7.1,7,6])]
        stats = recap(values)
        self.assertEqual(stats["aim"]["value"], 7.1)
        self.assertEqual(stats["bursts"]["value"], 173)
        self.assertIsNone(stats["streams"]["value"])
        self.assertEqual(stats["aim"]["ids"], [0,1,2])

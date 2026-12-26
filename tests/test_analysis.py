import unittest

from analysis import analyse, accuracy, presses


class AnalysisTests(unittest.TestCase):
    def test_header_accuracy(self):
        self.assertAlmostEqual(accuracy([1, 1, 1, 1]), 37.5)

    def test_physical_press_edges(self):
        frames = [(i, 1, 1, keys) for i, keys in enumerate([0, 5, 5, 15, 10, 0, 16, 1, 3])]
        self.assertEqual(list(presses(frames)), [(i, 1, 1) for i in [1, 3, 7, 8]])

    def test_measures(self):
        objects = [(100, 4, 3, 1), (500, 0, 0, 1), (900, 0, 0, 2), (1300, 0, 0, 8)]
        frames = [(90, 0, 0, 5), (95, 0, 0, 0), (510, 0, 0, 1), (900, 0, 0, 3)]
        result = analyse(frames, dict(objects=objects, cs=4, od=9))
        self.assertEqual(result["samples"], [(100, -10, 5), (500, 10, 0)])
        self.assertEqual(result["circles"], 2)
        self.assertEqual(result["ur"], 100)
        self.assertEqual(result["mean"], 0)
        self.assertEqual(result["distance"], 2.5)

    def test_ambiguity_and_outside_window(self):
        for objects, frames in [
            ([(100, 0, 0, 1), (150, 0, 0, 2)], [(110, 0, 0, 1)]),
            ([(100, 0, 0, 1)], [(90, 0, 0, 1), (115, 0, 0, 3)]),
            ([(100, 0, 0, 1)], [(100, 37, 0, 5)]),
            ([(100, 0, 0, 1)], [(210, 0, 0, 5)]),
        ]:
            result = analyse(frames, dict(objects=objects, cs=4, od=9))
            self.assertEqual(result["samples"], [])
            self.assertIsNone(result["mean"])

    def test_small_sample(self):
        m = dict(objects=[(100, 0, 0, 1)], cs=4, od=9)
        result = analyse([(209, 36, 0, 1)], m)
        self.assertEqual(result["mean"], 109)
        self.assertIsNone(result["ur"])

    def test_overlapping_stream_needs_complete_ordered_pairs(self):
        m = dict(objects=[(100, 0, 0, 1), (180, 0, 0, 1)], cs=4, od=9)
        frames = [(97, 0, 0, 5), (184, 0, 0, 15)]
        self.assertEqual(analyse(frames, m)["samples"], [(100, -3, 0), (180, 4, 0)])
        self.assertEqual(analyse(frames[:1], m)["samples"], [])
        self.assertEqual(analyse(frames + [(185, 0, 0, 0), (190, 0, 0, 5)], m)["samples"], [])

    def test_crossed_presses_excluded(self):
        m = dict(objects=[(100, 0, 0, 1), (180, 100, 0, 1), (500, 20, 0, 1)], cs=4, od=9)
        frames = [(115, 100, 0, 5), (125, 0, 0, 15), (300, 0, 0, 0), (502, 20, 0, 5)]
        self.assertEqual(analyse(frames, m)["samples"], [(500, 2, 0)])

    def test_possible_notelock_chains_until_window_expires(self):
        # OD10 gives a 99.5 ms outer window. The first tap is off target.
        m = dict(objects=[(100, 0, 0, 1), (217, 100, 0, 1), (334, 200, 0, 1),
                          (451, 300, 0, 1)], cs=4, od=10)
        frames = [(76, 41, 0, 5), (193, 100, 0, 10), (310, 200, 0, 5), (434, 300, 0, 10)]
        result = analyse(frames, m)
        self.assertEqual(result["samples"], [(451, -17, 0)])
        self.assertEqual(result["possible_lock"], 2)

    def test_preceding_matched_circle_does_not_lock(self):
        m = dict(objects=[(100, 0, 0, 1), (217, 100, 0, 1)], cs=4, od=10)
        self.assertEqual(analyse([(80, 0, 0, 5), (190, 100, 0, 10)], m)["mean"], -23.5)

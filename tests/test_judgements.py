import unittest

from judgements import estimate


def review(objects, taps, counts, end=2000, stacks=None):
    frames = [(t, 0, 0, 0) for t in range(0, end + 1, 25)]
    for t, x, y in taps:
        frames.extend([(t, x, y, 5), (t + 1, x, y, 0)])
    return estimate(sorted(frames), objects, 4, 9, stacks, counts)


class JudgementTests(unittest.TestCase):
    def test_positions_keep_exact_key_edges_and_stacked_offsets_even_at_same_time(self):
        frames = [(190, 0, 0, 0), (200, 110, 90, 5), (200, 190, 100, 15)]
        objects = [(200, 100, 100, 1), (205, 200, 100, 2)]
        data = estimate(frames, objects, 4, 9, [1, 0], [2, 0, 0, 0])
        first, second = data["positions"]
        self.assertEqual((first[:2], first[4]), ((200, 0), "K1"))
        self.assertAlmostEqual(first[2], 10 / 36.48 + .1)
        self.assertAlmostEqual(first[3], -10 / 36.48 + .1)
        self.assertEqual((second[:2], second[4]), ((200, 1), "K2"))
        self.assertAlmostEqual(second[2], -10 / 36.48)

    def test_positions_exclude_unmatched_spinner_and_unplayed_notes(self):
        objects = [(200, 0, 0, 1), (500, 0, 0, 8), (900, 0, 0, 1)]
        taps = [(200, 50, 0), (500, 0, 0), (900, 0, 0)]
        self.assertEqual(review(objects, taps, [1, 0, 0, 1])["positions"], [])

    def test_press_before_the_start_of_the_viewer_is_not_a_seek_target(self):
        events = estimate([(-10, 0, 0, 5), (500, 0, 0, 0)], [(0, 0, 0, 1)],
                          4, 9, None, [1, 0, 0, 0])["events"]
        self.assertEqual(events, [])

    def test_earlier_circle_blocks_following_press_until_timeout(self):
        objects = [(200, 0, 0, 1), (300, 100, 0, 1)]
        taps = [(290, 100, 0), (331, 100, 0)]
        result = review(objects, taps, [0, 1, 0, 1])
        self.assertEqual(result["events"], [(310, 0, 0, None), (331, 1, 100, 31)])

    def test_signed_window_boundaries_and_timeout(self):
        objects = [(200 + 300*i, 0, 0, 1) for i in range(6)]
        errors = [-25, 26, -67, 68, 109, 110]
        data = review(objects, [(o[0]+e, 0, 0) for o, e in zip(objects, errors)], [1, 2, 2, 1])
        self.assertEqual(data["windows"], [25.5, 67.5, 109.5])
        self.assertEqual(data["events"], [
            (175, 0, 300, -25), (526, 1, 100, 26), (733, 2, 100, -67),
            (1168, 3, 50, 68), (1509, 4, 50, 109), (1810, 5, 0, None)])

    def test_partial_play_omits_tail_and_non_circle_scores(self):
        objects = [(200, 0, 0, 2), (400, 0, 0, 8), (600, 0, 0, 1), (800, 0, 0, 1)]
        self.assertEqual(review(objects, [(200, 0, 0)], [1, 0, 0, 2])["events"],
                         [(710, 2, 0, None)])

    def test_open_window_or_missing_frames_cannot_establish_a_miss(self):
        obj = [(200, 0, 0, 1)]
        self.assertFalse(review(obj, [], [0, 0, 0, 1], 300)["events"])
        self.assertFalse(estimate([(0, 0, 0, 0), (500, 0, 0, 0)], obj, 4, 9, None,
                                  [0, 0, 0, 1])["events"])

    def test_stack_shift_and_slider_presses(self):
        objects = [(200, 0, 0, 2), (300, 0, 0, 1), (600, 100, 100, 1)]
        data = review(objects, [(210, 0, 0), (600, 61, 96)], [2, 0, 0, 1], stacks=[0, 0, 1])
        self.assertEqual(data["events"], [(410, 1, 0, None), (600, 2, 300, 0)])

    def test_conflicting_locations_never_exceed_header_or_promote_to_another_grade(self):
        objects = [(200, 0, 0, 1), (600, 0, 0, 1)]
        data = review(objects, [(230, 0, 0), (630, 0, 0)], [1, 1, 0, 0])
        self.assertEqual(data["events"], [])
        self.assertFalse(review(objects, [], [2, 0, 0, 0])["events"])
        data = review(objects, [(226, 0, 0), (630, 0, 0)], [1, 1, 0, 0])
        self.assertEqual(data["events"], [(630, 1, 100, 30)])

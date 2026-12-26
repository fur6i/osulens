import unittest

from formats import parse_map
from tests.test_formats import MAP


def scene(rows, timing="0,500,4,2,1,80,1,0", ar=9):
    header = MAP.split(b"[HitObjects]")[0].decode()
    data = f"{header}SliderMultiplier:1.5\nApproachRate:{ar}\n[TimingPoints]\n{timing}\n[HitObjects]\n{rows}"
    return parse_map(data.encode())["scene"]


class SceneTests(unittest.TestCase):
    def test_long_split_slider_keeps_degree_and_path_limits(self):
        segments = "".join(f"|{i}:0|{i}:0" for i in range(1,578))
        view = scene(f"0,0,100,2,0,B{segments},1,577")
        self.assertEqual(view["sliders"][0]["path"][-1], [577,0,577])
        for spec in ("B" + segments*2, "B" + "".join(f"|{i}:0" for i in range(1,400))):
            with self.assertRaises(ValueError):
                scene(f"0,0,100,2,0,{spec},1,500")

    def test_inherited_velocity_resets_and_repeats(self):
        points = "0,500,4,1,0,60,1,0\n900,-50,4,1,0,70,0,0\n2000,300,4,1,0,70,1,0"
        view = scene("0,0,1000,2,0,L|100:0,2,150\n0,0,2100,2,0,L|200:0,1,150\n256,192,3200,8,2,4500", points)
        self.assertEqual(view["preempt"], 600)
        self.assertEqual(view["ends"], [1500, 2400, 4500])
        self.assertEqual(view["sliders"][0]["spans"], 2)
        for slider in view["sliders"].values():
            self.assertEqual(slider["path"][-1], [150, 0, 150])

    def test_positive_stack_and_slider_tail_stack(self):
        view = scene("100,100,100,1,0\n100,100,300,1,0\n100,100,500,1,0\n100,100,1000,1,0")
        self.assertEqual(view["stacks"], [2, 1, 0, 0])
        tail = scene("0,0,100,2,0,L|150:0,1,150\n150,0,700,1,0\n150,0,850,1,0")
        self.assertEqual(tail["stacks"], [0, -1, -2])

    def test_stack_uses_final_repeat_position_and_skips_spinners(self):
        view = scene("0,0,100,2,0,L|150:0,2,150\n0,0,1150,1,0\n0,0,1200,8,0,1600")
        self.assertEqual(view["stacks"], [0, -1, 0])

    def test_circular_bezier_catmull_and_split_segments(self):
        for curve in ["P|50:0|100:50", "B|50:-50|100:50", "C|50:0|100:50"]:
            path = scene(f"0,50,100,2,0,{curve},1,120")["sliders"][0]["path"]
            self.assertLess(min(p[1] for p in path), 2)
            self.assertAlmostEqual(path[-1][2], 120)
            self.assertTrue(all(a[2] < b[2] for a, b in zip(path, path[1:])))
        path = scene("0,0,100,2,0,B|10:0|10:0|10:20,1,25")["sliders"][0]["path"]
        self.assertEqual(path[-1], [10, 15, 25])

    def test_invalid_visual_data(self):
        for row in ["10,10,100,2,0,P|nan:0,1,10", "0,0,10,2,0,B|10:0,999999,10",
                    "0,0,100,8,0,999999999", "0,0,100,2,0,B|0:0,1,100"]:
            with self.assertRaises(ValueError):
                scene(row)
        with self.assertRaises(ValueError):
            scene("0,0,10,2,0,L|100:0,1,10", "0,nan,4,1,0,70,1,0")

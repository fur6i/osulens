import hashlib
import lzma
import struct
import unittest
from unittest.mock import patch

from formats import parse_map, parse_replay

# Tiny constructed inputs exercise the format only. Never loaded by the app.
MAP = b"""osu file format v14
[General]
Mode:0
[Metadata]
Title:Test
Artist:A
Version:Hard
Creator:C
[Difficulty]
OverallDifficulty:9
CircleSize:4
[HitObjects]
100,120,1000,5,0
220,80,1500,2,0,L|320:80,1,100
256,192,2000,8,0,3000
"""
FRAMES = b"0|256|-500|0,900|256|-500|0,-100|0|0|0,201|100|120|5,-12345|0|0|123,"


def replay(frames=FRAMES, mods=0, version=20240101, mode=0, beatmap=MAP):
    checksum = hashlib.md5(beatmap).hexdigest().encode()
    header = struct.pack("<BI", mode, version) + b"\x0b\x20" + checksum
    header += b"\x0b\x03ABC\x0b\x20" + b"0" * 32
    header += struct.pack("<6HIHBI", 1, 1, 0, 0, 0, 1, 400, 2, 0, mods)
    block = lzma.compress(frames, format=lzma.FORMAT_ALONE)
    return header + b"\0" + struct.pack("<qI", 638396640000000000, len(block)) + block + bytes(8)


class FormatTests(unittest.TestCase):
    def test_replay(self):
        meta, frames = parse_replay(replay(mods=8))
        self.assertEqual(frames, [(800, 0, 0, 0), (1001, 100, 120, 5)])
        self.assertEqual(meta["player"], "ABC")
        self.assertEqual(meta["counts"], [1, 1, 0, 1])
        self.assertEqual(meta["mods"], "HD")
        self.assertEqual(meta["played"], "2024-01-01T00:00:00+00:00")
        self.assertEqual(meta["hash"], hashlib.md5(MAP).hexdigest())

    def test_map(self):
        m = parse_map(b"\xef\xbb\xbf" + MAP)
        self.assertEqual(m["objects"], [(1000, 100, 120, 1), (1500, 220, 80, 2), (2000, 256, 192, 8)])
        self.assertEqual(m["od"], 9)

    def test_invalid_maps(self):
        for data in [b"", MAP[:90], MAP.replace(b"Mode:0", b"Mode:3"),
                     MAP.replace(b"v14", b"v128"), MAP.replace(b":9", b":nan"),
                     MAP.replace(b"1000", b"3000"), MAP.replace(b",5,", b",3,")]:
            with self.subTest(data=data), self.assertRaises(ValueError):
                parse_map(data)

    def test_unsupported(self):
        for kwargs in [dict(mode=1), dict(version=30000001), dict(mods=128), dict(mods=64|256),
                       dict(mods=2|16), dict(mods=512), dict(mods=1|32)]:
            with self.assertRaises(ValueError):
                parse_replay(replay(**kwargs))

    def test_speed_and_difficulty_mods_use_map_time(self):
        for mask, label in [(8|16|64, "HD HR DT"), (512|64, "NC"), (2|256, "EZ HT")]:
            meta, frames = parse_replay(replay(mods=mask))
            self.assertEqual(meta["mods"], label)
            self.assertEqual(frames[-1][0], 1001)

    def test_health_is_optional_and_bounded(self):
        from formats import health_samples
        self.assertEqual(health_samples("10|1,100|0.75,"), [(10,1),(100,.75)])
        for invalid in ("", "10|NaN", "10|0.1,9|1", "1|1.1,", "bad", "1|1,"*50001):
            self.assertEqual(health_samples(invalid), [])

    def test_corruption(self):
        data = replay()
        for bad in [data[:5], data[:-1], data + b"x", data[:5] + b"\x0b" + b"\xff"*8,
                    replay(b"0|nan|0|0,"), replay(b"1|3|5|0,-2|3|2|1,"),
                    data[:-30] + bytes(30), replay(b""), replay(b"42")]:
            with self.subTest(size=len(bad)), self.assertRaises(ValueError):
                parse_replay(bad)

    def test_expansion_limit(self):
        with patch("formats.MAX_TEXT", 25), self.assertRaises(ValueError):
            parse_replay(replay())

    def test_bad_frame_values_and_replay_version(self):
        for frames in [b"0|0|0|4,", b"0|3|5|8,", b"0|0|0|32,", b"0|1|1|0,-12345|0|0|0,1|0|0|0,"]:
            with self.assertRaises(ValueError):
                parse_replay(replay(frames))
        with self.assertRaises(ValueError):
            parse_replay(replay(version=20249999))

"""Measurements, independent of file I/O, storage and UI."""
from bisect import bisect_left, bisect_right
from math import floor, hypot
from statistics import fmean, pstdev

from diagnostics import transitions


def accuracy(counts):
    great, ok, meh, miss = counts
    return 100 * (6 * great + 2 * ok + meh) / (6 * sum(counts))


def input_edges(frames):
    previous = 0
    for time, x, y, keys in frames:
        # Stable encodes K1/K2 with their corresponding M1/M2 bits set.
        current = keys & 3
        edge = current & ~previous
        if edge:
            button = None  # Two simultaneous presses have no unique input.
            if edge in (1, 2):
                button = ("K" if keys & (edge << 2) else "M") + str(edge)
            yield time, x, y, button
        previous = current


def presses(frames):
    for time, x, y, _ in input_edges(frames):
        yield time, x, y


def ordered_pairs(group, objects):
    """Resolve overlapping candidates only if the entire group fits in order."""
    indices = sorted({i for _, _, _, ids, _, _ in group for i in ids})
    if len(indices) != len(group):
        return []
    samples = []
    for i, (time, x, y, ids, edge, button) in zip(indices, group):
        if i not in ids:
            return []
        target, cx, cy, kind = objects[i]
        if kind == 1:
            samples.append((i, time - target, hypot(cx - x, cy - y), edge, button, x - cx, y - cy))
    return samples


def analyse(frames, beatmap):
    """Slider heads participate in matching but are excluded from circle stats."""
    objects = beatmap["objects"]
    times = [obj[0] for obj in objects]
    radius = 54.4 - 4.48 * beatmap["cs"]
    window = floor(200 - 10 * beatmap["od"]) - 0.5
    candidates = []
    for edge, (time, x, y, button) in enumerate(input_edges(frames)):
        start = bisect_left(times, time - window)
        stop = bisect_right(times, time + window)
        if stop - start > 32:
            raise ValueError("Too many simultaneous objects for reliable matching.")
        ids = []
        for i in range(start, stop):
            target, cx, cy, kind = objects[i]
            distance = hypot(cx - x, cy - y)
            if kind != 8 and distance <= radius:
                ids.append(i)
        if ids:
            candidates.append((time, x, y, ids, edge, button))

    # Split only when all later presses target strictly later objects.
    # This keeps reversed taps together even when their positions are far apart.
    earliest = [len(objects)] * (len(candidates) + 1)
    for i in reversed(range(len(candidates))):
        earliest[i] = min(candidates[i][3][0], earliest[i + 1])
    pairs = []
    start = 0
    end = -1
    for i, (_, _, _, ids, _, _) in enumerate(candidates):
        end = max(end, ids[-1])
        if end < earliest[i + 1]:
            pairs.extend(ordered_pairs(candidates[start:i + 1], objects))
            start = i + 1

    # A previous unresolved circle can block an otherwise plausible early tap.
    # Withhold the estimate until the preceding window closes. Never infer a miss.
    accepted = []
    last_matched = None
    for pair in pairs:
        i, error = pair[:2]
        if (i > 0 and objects[i - 1][3] == 1 and last_matched != i - 1
                and times[i] + error <= times[i - 1] + window):
            continue
        accepted.append(pair)
        last_matched = i
    samples = [(times[i], error, distance) for i, error, distance, *_ in accepted]
    errors = [sample[1] for sample in samples]
    return dict(samples=samples, circles=sum(obj[3] == 1 for obj in objects),
                pairs=transitions(accepted, objects, radius, beatmap.get("stacks")),
                possible_lock=len(pairs) - len(samples),
                mean=fmean(errors) if errors else None,
                ur=10 * pstdev(errors) if len(errors) >= 2 else None,
                distance=fmean(sample[2] for sample in samples) if samples else None)

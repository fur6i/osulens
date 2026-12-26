"""Post-play circle estimates for the viewer only. Never used for coaching."""
from bisect import bisect_left, bisect_right
from math import floor, hypot

from analysis import input_edges


def estimate(frames, objects, cs, od, stacks, counts, samples=()):
    windows = [floor(base - slope * od) - .5 for base, slope in ((80, 6), (140, 8), (200, 10))]
    outer = windows[-1]
    radius = 54.4 - 4.48 * cs
    # Limit partial recordings to the judged prefix. Never fill in missing grades.
    times = [o[0] for o in objects[:sum(counts)]]
    hits = {}
    positions = []
    blocked = set()
    for at, x, y, button in input_edges(frames):
        start = bisect_left(times, at - outer)
        stop = bisect_right(times, at + outer)
        if stop - start > 32:
            continue  # The main analysis rejects such maps before this pass.
        for i in range(start, stop):
            target, cx, cy, kind = objects[i]
            if kind == 8 or i in hits:
                continue
            shift = -stacks[i] * radius / 10 if stacks else 0
            if hypot(x - cx - shift, y - cy - shift) <= radius:
                hits[i] = at
                # Preserve the actual edge even when another frame shares its time.
                # The association can be useful without a confident grade.
                if at >= 0:
                    positions.append((at, i, (x - cx - shift) / radius,
                                      (y - cy - shift) / radius, button))
                break  # Slider heads also consume presses.
            if kind == 1:
                # An unresolved earlier circle may prevent this press reaching a later one.
                blocked.update(range(i + 1, stop))
                break

    frame_times = [f[0] for f in frames]
    # Require continuous cursor recording throughout a potential miss window.
    gaps = [b for a, b in zip(frame_times, frame_times[1:]) if b - a > 100]
    candidates = {300: [], 100: [], 50: [], 0: []}
    for i, target in enumerate(times):
        if objects[i][3] != 1:
            continue
        if i in hits:
            at = hits[i]
            error = at - target
            grade = 300 if abs(error) <= windows[0] else 100 if abs(error) <= windows[1] else 50
        else:
            at = target + int(outer + .5)
            if frame_times[0] > target - outer or at > frame_times[-1]:
                continue
            gap = bisect_left(gaps, target - outer)
            if gap < len(gaps) and gaps[gap] <= frame_times[bisect_left(frame_times, at)]:
                continue
            grade, error = 0, None
        if at >= 0:
            candidates[grade].append((at, i, grade, error))

    events = []
    for group, total in zip(candidates.values(), counts):
        if len(group) > total:
            group = [e for e in group if e[1] not in blocked]
        if len(group) > total and group[0][2]:
            # If the header conflicts, first drop taps one integer tick from
            # changing grade, then require agreement with the stricter matcher.
            group = [e for e in group if all(abs(abs(e[3]) - w) > 1 for w in windows)]
            if len(group) > total:
                reliable = {(time, error) for time, error, _ in samples}
                group = [e for e in group if (times[e[1]], e[3]) in reliable]
        # Withhold conflicting locations instead of selecting arbitrary winners.
        if len(group) <= total:
            events.extend(group)
    return dict(windows=windows, events=sorted(events), positions=positions)

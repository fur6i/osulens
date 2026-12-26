"""Descriptive measurements on consecutive, matched circle presses."""
from math import hypot
from statistics import fmean
from typing import NamedTuple


class Transition(NamedTuple):
    index: int  # Second map object. Pair identity is stable across attempts.
    at: int
    spacing: float
    gap: int
    aim: float
    bias: int
    delta: int
    key: str
    switched: bool | None
    dx: float  # signed displacement in radii, positive right and down
    dy: float


def spacing_band(spacing):
    return "close" if spacing < 1 else "mid" if spacing < 2 else "wide"


def transitions(matches, objects, radius, stacks):
    result = []
    for previous, current in zip(matches, matches[1:]):
        j, prev_error, _, prev_edge, prev_key, _, _ = previous
        i, error, distance, edge, key, dx, dy = current
        if i != j + 1 or edge != prev_edge + 1 or not key or not prev_key:
            continue
        if stacks is None or stacks[i] or stacks[j]:
            continue  # Unadjusted centres are reliable only for unshifted objects.
        time, x, y, _ = objects[i]
        start, px, py, _ = objects[j]
        gap = time - start
        if not 0 < gap <= 500 or time + error <= start + prev_error:
            continue
        spacing = hypot(x - px, y - py) / (2 * radius)
        keyboard = key.startswith("K") and prev_key.startswith("K")
        result.append(Transition(i, time + error, spacing, gap, 100 * distance / radius,
                                 error, error - prev_error, key, key != prev_key if keyboard else None,
                                 dx / radius, dy / radius))
    return result


def summarize(rows, examples=False):
    if not rows:
        return None
    stats = dict(count=len(rows), aim=fmean(p.aim for p in rows),
                 bias=fmean(p.bias for p in rows), interval=fmean(abs(p.delta) for p in rows),
                 switches=sum(p.switched is True for p in rows),
                 keyboard=sum(p.switched is not None for p in rows))
    if examples:
        stats["examples"] = dict(aim=max(rows, key=lambda p: p.aim)._asdict(),
                                 interval=max(rows, key=lambda p: abs(p.delta))._asdict())
    return stats


def breakdown(rows, examples=True):
    groups = {"spacing": {}, "cadence": {}, "key": {}}
    for p in rows:
        spacing = spacing_band(p.spacing)
        cadence = "fast" if p.gap <= 100 else "medium" if p.gap <= 160 else "slow"
        for axis, key in (("spacing", spacing), ("cadence", cadence), ("key", p.key)):
            groups[axis].setdefault(key, []).append(p)
    result = {"all": summarize(rows, examples)}
    for axis, bins in groups.items():
        result[axis] = {key: summarize(group, examples) for key, group in bins.items()}
    return result


def compare_pairs(first, second):
    shared = {p.index for p in first}.intersection(p.index for p in second)
    return [summarize([p for p in rows if p.index in shared]) for rows in (first, second)]

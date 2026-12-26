"""Offline stable score estimates. The native calculator runs in a timed child."""
import json
from io import BytesIO
from pathlib import Path
import subprocess
import sys

ENGINE = "rosu-pp-py 4.0.2"
WHEELS = Path(__file__).resolve().parent / "local" / "pp"


def available():
    return (WHEELS / "rosu_pp_py-4.0.2.dist-info").is_dir()


def scoring_data(data):
    """Retain scoring fields only, after validating and matching the original bytes."""
    section = b""
    kept = []
    for line in BytesIO(data.removeprefix(b"\xef\xbb\xbf")):
        line = line.strip()
        if not line or line.startswith(b"//"):
            continue
        if line.startswith(b"["):
            section = line
            if section in (b"[General]", b"[Difficulty]", b"[TimingPoints]", b"[HitObjects]"):
                kept.append(line)
        elif line.startswith(b"osu file format") and not section:
            kept.append(line)
        elif section == b"[General]" and line.partition(b":")[0].strip() in (b"Mode",b"StackLeniency"):
            kept.append(line)
        elif section in (b"[Difficulty]", b"[TimingPoints]"):
            kept.append(line)
        elif section == b"[HitObjects]":
            fields = line.split(b",", 8)
            kind = int(fields[3]) & 11
            if kind == 8:
                fields[5] = fields[5].split(b":")[0]
            kept.append(b",".join(fields[:{1:5,2:8,8:6}[kind]]))
    return b"\n".join(kept)


def calculate(data, total, meta, *, next_time=None, last_time=None):
    passed = sum(meta["counts"])
    if passed > total or (passed < total and (next_time is None or last_time is None)):
        return dict(reason="A complete score matching the object count is required.")
    if passed < total and last_time > next_time + 1000:
        return dict(reason="Replay continues beyond the judged section. Object counts disagree, so PP is unavailable.")
    return _run(data, total, meta)


def replay_inputs(counts, ends, events, duration):
    """Reconstruct cumulative counts for PP only. Never publish inferred hit locations."""
    n = sum(counts)
    if not 0 < n <= len(ends) <= 100_000:
        raise ValueError("Missing object timings.")
    times = list(ends[:n])
    grades = bytearray([255]) * n
    remaining = list(counts)
    for at, index, grade, _ in events:
        kind = (300, 100, 50, 0).index(grade)
        if not 0 <= index < n or grades[index] != 255 or remaining[kind] <= 0:
            raise ValueError("Inconsistent judgement estimates.")
        times[index], grades[index] = at, kind
        remaining[kind] -= 1

    # Spread the residual grades over unresolved objects in proportion to their
    # header totals. Use running deficits so each prefix contains whole counts.
    unresolved = sum(remaining)
    balance = [0] * 4
    previous = 0
    for i, grade in enumerate(grades):
        if grade == 255:
            for kind in range(4):
                balance[kind] += remaining[kind]
            kind = max(range(4), key=balance.__getitem__)
            balance[kind] -= unresolved
            grades[i] = kind
        # A map prefix is complete only after all its objects have resolved.
        previous = times[i] = min(duration, max(previous, round(times[i])))
    return times, grades


def preview(data, total, meta, result, ends, events, duration):
    """Map FC scenarios remain available even if a replay cannot be scored."""
    final = (result or {}).get("pp")
    if final is None:
        final = (result or {}).get("partial_pp")
    times, grades = [], b""
    if final is not None and ends:
        try:
            times, grades = replay_inputs(meta["counts"], ends, events, duration)
        except ValueError:
            pass
    values = _run(data, total, meta, grades)
    points = values.pop("points", [])
    if points and len(points) == len(times):
        # Only the final recorded score carries the actual legacy score and peak combo.
        points[-1] = final
        values["timeline"] = list(zip(times, points))
        values["located"] = len(events)
    else:
        values["timeline"] = []
    return values


def _run(data, total, meta, grades=None):
    if not available():
        return dict(reason="Local PP calculator is unavailable.")
    from formats import MODS
    labels = meta["mods"].split()
    mask = sum(bit for bit,name in MODS.items() if name in labels)
    if "NC" in labels:
        mask |= 64
    if "PF" in labels:
        mask |= 32
    args = [total, mask, *meta["counts"], meta["score"], meta["combo"]]
    if grades is not None:
        args.append(len(grades))
        data = bytes(grades) + data
    try:
        job = subprocess.run([sys.executable, "-I", "-B", str(Path(__file__).resolve()), *map(str,args)],
                             input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                             timeout=5, check=True, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        return json.loads(job.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return dict(reason="The local PP calculation failed or timed out.")


def _preview(rosu, chart, mods, grades, combo):
    options = dict(mods=mods, lazer=False)
    difficulty = rosu.Difficulty(**options)
    full = difficulty.calculate(chart)
    fc = [(acc, rosu.Performance(**options, combo=full.max_combo, misses=0,
                                 accuracy=acc).calculate(full).pp) for acc in (95, 97, 98, 99, 100)]
    points = []
    if grades:
        counts = [0, 0, 0, 0]
        previous = current = peak = 0
        for grade, diff in zip(grades, difficulty.gradual_difficulty(chart)):
            counts[grade] += 1
            # Tick counts come from the map. A stable replay has no tick ledger.
            current = 0 if grade == 3 else current + diff.max_combo - previous
            previous = diff.max_combo
            peak = min(combo, max(peak, current))
            attrs = rosu.Performance(**options, combo=peak, n300=counts[0], n100=counts[1],
                                     n50=counts[2], misses=counts[3]).calculate(diff)
            points.append(round(attrs.pp, 6))
    return dict(fc=fc, stars=full.stars, max_combo=full.max_combo, points=points)


def _worker(raw, total, mods, great, ok, meh, misses, score, combo, preview_length=-1):
    sys.path.insert(0, str(WHEELS))
    import rosu_pp_py as rosu
    grades = b""
    if preview_length >= 0:
        grades, raw = raw[:preview_length], raw[preview_length:]
    chart = rosu.Beatmap(bytes=raw)
    if chart.mode != rosu.GameMode.Osu or chart.n_objects != total or chart.is_suspicious():
        return dict(reason="Unsupported map or inconsistent object count.")
    if preview_length >= 0:
        return _preview(rosu, chart, mods, grades, combo)
    passed = great + ok + meh + misses
    options = dict(mods=mods, lazer=False)
    if passed < total:
        options["passed_objects"] = passed
    diff = rosu.Difficulty(**options).calculate(chart)
    if combo > diff.max_combo:
        return dict(reason="Recorded combo exceeds the calculated maximum.")
    attrs = rosu.Performance(**options, n300=great, n100=ok, n50=meh,
                             misses=misses, legacy_total_score=score, combo=combo).calculate(diff)
    state = attrs.state
    if (state.n300, state.n100, state.n50, state.misses, state.max_combo) != (great, ok, meh, misses, combo):
        return dict(reason="Calculator could not preserve the recorded score.")
    if passed < total:
        return dict(engine=ENGINE, partial_pp=attrs.pp, passed=passed)
    return dict(engine=ENGINE, pp=attrs.pp, stars=diff.stars, max_combo=diff.max_combo,
                aim=attrs.pp_aim, speed=attrs.pp_speed, accuracy=attrs.pp_accuracy,
                flashlight=attrs.pp_flashlight)


if __name__ == "__main__":
    print(json.dumps(_worker(sys.stdin.buffer.read(8 * 1024**2 + 100_000), *map(int, sys.argv[1:])), allow_nan=False))

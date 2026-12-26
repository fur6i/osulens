"""Bounded visual geometry for stable v14 maps. Coordinates stay in playfield units."""
import cmath
import math


def number(value, low, high):
    value = float(value)
    if not low <= value <= high:
        raise ValueError("Invalid beatmap geometry or timing.")
    return value


# Complex numbers represent (x, y) points so interpolation works on both axes at once.
def bezier(points):
    degree = len(points) - 1
    if degree <= 1:
        yield points[-1]
        return
    if degree > 64:
        raise ValueError("Unsupported Bézier degree.")
    weights = [p * math.comb(degree, j) for j, p in enumerate(points)]
    steps = max(24, degree * 4)
    for i in range(1, steps + 1):
        t = i / steps
        yield sum(w * t**j * (1 - t)**(degree - j) for j, w in enumerate(weights))


def curve(kind, points):
    if kind == "L":
        yield from points[1:]
        return
    if kind == "P" and len(points) == 3:
        a, b, c = points
        u, v = b - a, c - a
        cross = (u.conjugate() * v).imag
        if abs(cross) > 1e-6:
            center = a + 1j * (abs(v)**2 * u - abs(u)**2 * v) / (2 * cross)
            angle = cmath.phase((c - center) / (a - center))
            if angle * cross < 0:
                angle += math.copysign(math.tau, cross)
            steps = max(8, min(256, math.ceil(abs(angle) * math.sqrt(abs(a - center)))))
            for i in range(1, steps + 1):
                yield center + (a - center) * cmath.exp(1j * angle * i / steps)
            return
    if kind == "C":
        extended = [points[0], *points, 2 * points[-1] - points[-2]]
        for i in range(len(points) - 1):
            a, b, c, d = extended[i:i + 4]
            yield from bezier([b, b + (c - a) / 6, c - (d - b) / 6, c])
        return
    if kind not in ("B", "P"):
        raise ValueError("Unsupported slider curve.")
    start = 0
    for i in range(1, len(points)):
        if points[i] == points[i - 1]:
            yield from bezier(points[start:i])
            start = i
    yield from bezier(points[start:])


def slider_path(head, spec, length):
    # Split Béziers may contain hundreds of short segments. The degree cap
    # still applies to every segment, and the scene retains its point budget.
    limit = 2048 if spec.startswith("B|") else 256
    if not 1 <= spec.count("|") <= limit:
        raise ValueError("Invalid slider control point count.")
    kind, *coords = spec.split("|")
    points = [head]
    for pair in coords:
        x, y = pair.split(":")
        points.append(complex(number(x, -8192, 8192), number(y, -8192, 8192)))
    path = [[head.real, head.imag, 0]]
    traveled = 0
    previous = head
    for point in curve(kind, points):
        distance = abs(point - previous)
        if distance < 1e-7:
            continue
        direction = (point - previous) / distance
        if traveled + distance >= length:
            point = previous + direction * (length - traveled)
            path.append([round(point.real, 3), round(point.imag, 3), length])
            return path
        traveled += distance
        path.append([round(point.real, 3), round(point.imag, 3), traveled])
        previous = point
    if len(path) == 1:
        raise ValueError("Slider has no measurable path.")
    point = previous + direction * (length - traveled)
    path[-1] = [round(point.real, 3), round(point.imag, 3), length]
    return path


def stacking(objects, ends, sliders, threshold):
    heads = [complex(x, y) for _, x, y, _ in objects]
    tails = heads.copy()
    for i, slider in sliders.items():
        if slider["spans"] % 2:
            tails[i] = complex(*slider["path"][-1][:2])
    stacks = [0] * len(objects)
    budget = 2_000_000
    for i in reversed(range(len(objects))):
        kind = objects[i][3]
        if kind == 8 or stacks[i]:
            continue
        current = i
        for j in reversed(range(i)):
            budget -= 1
            if budget < 0:
                raise ValueError("Excessive stacking density.")
            if objects[j][3] == 8:
                continue
            reference = int(ends[j]) if kind == 1 else objects[j][0]
            if objects[current][0] - reference > threshold:
                break
            # A stack under a slider tail grows down and right instead.
            if kind == 1 and j in sliders and abs(tails[j] - heads[current]) < 3:
                delta = stacks[current] - stacks[j] + 1
                budget -= i - j
                for k in range(j + 1, i + 1):
                    if objects[k][3] != 8 and abs(tails[j] - heads[k]) < 3:
                        stacks[k] -= delta
                break
            anchor = heads[j] if kind == 1 else tails[j]
            if abs(anchor - heads[current]) < 3:
                stacks[j] = stacks[current] + 1
                current = j
    return stacks


def mod_rate(mods):
    return 1.5 if "DT" in mods or "NC" in mods else .75 if "HT" in mods else 1


def preempt_ms(ar):
    return int(1200 - (ar - 5) * (150 if ar > 5 else 120))


def adjust_difficulty(info, ms, mods):
    if "ar" not in info and ms is not None:
        info["ar"] = round(5 + (1200 - ms) / (150 if ms < 1200 else 120), 2)
    if "HR" not in mods and "EZ" not in mods:
        return
    for key in ("ar", "cs", "od", "hp"):
        if key in info:
            multiplier = .5 if "EZ" in mods else 1.3 if key == "cs" else 1.4
            info[key] = min(10, round(info[key] * multiplier, 6))


def apply_mods(info, objects, scene, mods):
    """Modify only a freshly decoded view. Replay frames already use map time."""
    adjust_difficulty(info, (scene or {}).get("preempt"), mods)
    if "HR" not in mods and "EZ" not in mods:
        return
    if "HR" in mods:
        for obj in objects:
            obj[2] = 384 - obj[2]
        for slider in (scene or {}).get("sliders", {}).values():
            for point in slider["path"]:
                point[1] = 384 - point[1]
    if scene:
        scene["preempt"] = preempt_ms(info["ar"])
        threshold = scene["preempt"] * info.get("leniency", .7)
        sliders = {int(i): s for i, s in scene["sliders"].items()}
        scene["stacks"] = stacking(objects, scene["ends"], sliders, threshold)


def build_scene(fields, objects, timing, params):
    ar = number(fields.get("ApproachRate", fields["OverallDifficulty"]), 0, 10)
    preempt = preempt_ms(ar)
    threshold = preempt * number(fields.get("StackLeniency", .7), 0, 1)
    multiplier = number(fields.get("SliderMultiplier", 1.4), .1, 20)
    timing.sort(key=lambda point: point[0])
    beat, speed, index = 1000, 1, 0
    sliders, ends = {}, []
    budget = 300_000
    for i, (start, x, y, kind) in enumerate(objects):
        while index < len(timing) and timing[index][0] <= start:
            _, value = timing[index]
            index += 1
            if value > 0:
                beat, speed = value, 1
            else:
                speed = max(.1, min(10, -100 / value))
        end = start
        if kind == 2:
            spec, repeats, raw_length = params[i]
            length = number(raw_length, .001, 100000)
            spans = int(repeats)
            if not 1 <= spans <= 1000:
                raise ValueError("Invalid slider repeat count.")
            path = slider_path(complex(x, y), spec, length)
            budget -= len(path)
            if budget < 0:
                raise ValueError("Too many slider points to display.")
            end += length * spans * beat / (100 * multiplier * speed)
            sliders[i] = dict(path=path, spans=spans)
        elif kind == 8:
            end = int(params[i][0])
        if not start <= end <= 86_400_000:
            raise ValueError("Invalid hit object duration.")
        ends.append(end)
    return dict(preempt=preempt, ends=ends, sliders=sliders,
                stacks=stacking(objects, ends, sliders, threshold))

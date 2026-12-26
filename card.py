"""Descriptive player card estimates from full, matched replay reports."""
from math import hypot
from statistics import median


def _runs(objects, diameter, rate):
    """Partition by the map first, so a dropped tap cannot create a burst."""
    start = None
    for i in range(1, len(objects)):
        t,x,y,k = objects[i]
        prev,px,py,pk = objects[i-1]
        gap = t-prev
        eligible = (k == pk == 1 and 37.5 <= gap/rate <= 125 and
                    hypot(x-px,y-py) <= diameter*1.5)
        if start is not None and (not eligible or abs(gap-base) > 3):
            yield start, i
            start = None
        if start is None and eligible:
            start, base = i-1, gap
    if start is not None:
        yield start, len(objects)


def _speed(objects, diameter, rate, hits):
    best = {}
    for start, stop in _runs(objects, diameter, rate):
        length = stop-start
        if length < 5:
            continue
        name = "streams" if length >= 16 else "bursts"
        required = 16 if name == "streams" else length
        first = start
        for i in range(start+1,stop):
            hit = hits.get(i)
            if not hit or abs(hit.delta) > hit.gap*.40 or hit.at-hit.gap-hit.delta < 0:
                first = i
                continue
            if i-first+1 < required:
                continue
            duration = objects[i][0] - objects[first][0]
            # Sixteenth-note equivalent, with speed mods applied once.
            bpm = round(15000*rate*(i-first)/duration)
            current = best.get(name)
            notes = i-first+1
            if not current or (bpm,notes) > (current["value"],current["notes"]):
                head = hits[first+1]
                best[name] = dict(value=bpm, notes=notes, at=head.at-head.gap-head.delta)
    return best


def map_skills(play, stars):
    if not play["analysis"]:
        return {}
    obj, rate = play["objects"], play["rate"]
    diameter = 2*(54.4-4.48*play["map"]["cs"])
    window = int(140-8*play["map"]["od"])-.5
    hits = {p.index:p for p in play["analysis"]["pairs"]
            if p.at >= 0 and max(abs(p.bias), abs(p.bias-p.delta)) <= window}
    result = _speed(obj, diameter, rate, hits)
    if not stars or play["accuracy"] < 95:
        return result
    jumps, turns = [], []
    pairs = 0
    for i in range(1,len(obj)):
        t,x,y,k = obj[i]
        pt,px,py,pk = obj[i-1]
        gap = (t-pt)/rate
        if k != 1 or pk != 1 or not 0 < gap <= 500:
            continue
        pairs += 1
        dx,dy = x-px,y-py
        spacing = hypot(dx,dy)/diameter
        if spacing >= 2 and gap <= 300:
            jumps.append(i)
        if i < 2 or spacing < .75 or gap > 300:
            continue
        t0,x0,y0,k0 = obj[i-2]
        before = (pt-t0)/rate
        if (k0 == 1 and 0 < before <= 300 and max(before,gap) >= 1.3*min(before,gap)
                and hypot(px-x0,py-y0) >= .75*diameter and (px-x0)*dx+(py-y0)*dy <= 0):
            turns.append(i)
    for key, group, minimum, share in (("aim",jumps,30,.25), ("tech",turns,8,.05)):
        if len(group) < max(minimum,pairs*share):
            continue
        matched = [i for i in group if i in hits and (key=="aim" or i-1 in hits)]
        if len(matched) >= .8*len(group):
            result[key] = dict(value=stars, matched=len(matched), total=len(group),
                               at=hits[matched[0]].at)
    return result


def recap(maps):
    skills = {}
    for key in ("aim","streams","bursts","tech"):
        ranked = sorted((m for m in maps if key in m), key=lambda m: m[key]["value"], reverse=True)
        top = ranked[:3]
        values = [m[key]["value"] for m in top]
        value = None
        if values:
            value = max(values) if key in ("streams","bursts") else median(values)
        skills[key] = dict(value=value, ids=[m["id"] for m in top], count=len(ranked))
    return skills

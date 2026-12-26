"""Profile distributions and reproducible review suggestions from saved plays."""
from collections import Counter, defaultdict
from math import ceil
from statistics import median

from diagnostics import spacing_band


def distribution(rows):
    if not rows:
        return None
    # Fixed bins keep the browser payload bounded even for long replays.
    spots = Counter()
    timing = [0] * 19  # 5 ms bins centred at -40 ... 40, plus two overflow bins
    for p in rows:
        spots[round(p.dx * 30), round(p.dy * 30)] += 1
        timing[max(0, min(18, (p.bias + 2) // 5 + 9))] += 1
    gaps = sorted(abs(p.delta) for p in rows)
    rank = ceil(0.9 * len(rows)) - 1
    return dict(
        spots=[[x, y, n] for (x, y), n in spots.items()], timing=timing,
        inner=sum(p.aim <= 50 for p in rows), outer=sum(p.aim >= 75 for p in rows),
        early=sum(p.bias < 0 for p in rows), exact=sum(p.bias == 0 for p in rows),
        late=sum(p.bias > 0 for p in rows), p90Timing=sorted(abs(p.bias) for p in rows)[rank],
        shorter=sum(p.delta < 0 for p in rows), longer=sum(p.delta > 0 for p in rows),
        medianGap=median(gaps), p90Gap=gaps[rank], within10=sum(g <= 10 for g in gaps),
    )


def practice(rows):
    """Compare like sections within one play. Flag repeated deviations for review only."""
    groups = defaultdict(lambda: defaultdict(list))
    for p in rows:
        target = p.at - p.bias
        if target >= 0:
            group = spacing_band(p.spacing), p.gap // 10 * 10
            groups[group][target // 10000 * 10000].append(p)

    suggestions = []
    for (spacing, gap), windows in groups.items():
        usable = [(start, pairs) for start, pairs in windows.items() if len(pairs) >= 8]
        if len(usable) < 4:
            continue
        distance = median(p.spacing for _, pairs in usable for p in pairs)
        interval = median(p.gap for _, pairs in usable for p in pairs)
        density = median(len(pairs) for _, pairs in usable)
        for metric, threshold in (("aim", 10), ("gap", 3)):
            sections = []
            for start, pairs in usable:
                value = median(p.aim if metric == "aim" else abs(p.delta) for p in pairs)
                sections.append(dict(start=start, value=value, count=len(pairs)))
            typical = median(s["value"] for s in sections)
            flagged = [s for s in sections if s["value"] - typical >= threshold]
            if len(flagged) < 2:
                continue
            flagged.sort(key=lambda s: s["value"], reverse=True)
            suggestions.append(dict(metric=metric, spacing=spacing, gap=gap, typical=typical,
                                    distance=distance, interval=interval, density=density,
                                    threshold=threshold, windows=len(usable), flagged=len(flagged),
                                    examples=flagged[:2]))
    return suggestions

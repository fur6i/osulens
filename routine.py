"""Post-play planning and measurements. No file discovery or game access."""
from collections import defaultdict
from datetime import datetime
import json
from math import ceil
from statistics import median

from diagnostics import compare_pairs, spacing_band
from library import _pairs, list_plays, training_plan, PROFILE_LIMIT
from scene import mod_rate


def complete(p):
    return p["map"] and sum(p["counts"]) == p["map"]["total"]


def changes(db, plays):
    """Newest and earliest complete play per revision in one player/mod scope."""
    groups = defaultdict(list)
    for p in plays:
        if complete(p):
            groups[p["hash"]].append(p)
    result = []
    for attempts in list(groups.values())[:PROFILE_LIMIT]:
        first, last = attempts[-1], attempts[0]
        if first["played"] == last["played"]:
            continue
        old, new = _pairs(db, first["id"]), _pairs(db, last["id"])
        before, after = compare_pairs(old,new)
        if not before or before["count"] < 8:
            continue
        bands = defaultdict(lambda: [[],[]])
        for side, pairs in enumerate((old,new)):
            for p in pairs:
                bands[f"{spacing_band(p.spacing)}:{p.gap//10*10}"][side].append(p)
        patterns = {}
        for key,(a,b) in bands.items():
            left,right = compare_pairs(a,b)
            if left and left["count"] >= 8:
                patterns[key] = dict(count=left["count"],aim=[left["aim"],right["aim"]],
                                     gap=[left["interval"],right["interval"]])
        result.append(dict(id=last["id"], first=first["played"], last=last["played"],
                           patterns=patterns, attempts=[{k:p.get(k) for k in ("id","played","accuracy","pp")}
                                                        for p in reversed(attempts)],
                           map=last["map"], count=before["count"],
                           aim=after["aim"]-before["aim"], gap=after["interval"]-before["interval"],
                           accuracy=last["accuracy"]-first["accuracy"]))
    return result


def make_blocks(plans, fallback, minutes, day, movement=(), rate=1):
    """One slower start, two different patterns and a replayable reference map."""
    distinct = {}
    for plan in plans:
        target = plan["target"]
        key = target["spacing"], target["gap"]
        distinct.setdefault(key, plan)
    primary = list(distinct.values())[:2]
    repeats = {r["id"]:r["patterns"] for r in movement}

    def previous(plan):
        target = plan["target"]
        return repeats.get(plan["id"],{}).get(f"{target['spacing']}:{target['gap']}")

    def regression(plan):
        repeat = previous(plan)
        if not repeat:
            return 0
        # Scale by the existing practice review thresholds so ms and radius are comparable.
        return max((repeat[m][1]-repeat[m][0])/(3 if m=="gap" else 10) for m in plan["metrics"])
    used, blocks = set(), []
    remaining = minutes
    rotation = day.toordinal()

    def add(kind, plan, options, budget, pace):
        nonlocal remaining
        if not options:
            return
        offset = 0 if kind == "test" else rotation % min(3,len(options))
        for item in options[offset:]+options[:offset]:
            if item["title"].casefold() in used or not item.get("end"):
                continue
            # Reserve ten seconds per run for selection/restarts. Round each block up.
            run = item["end"] / rate + 10000
            rounds = min(4, int(min(remaining,budget)*60000 // run))
            if rounds < 1:
                continue
            duration = ceil(run*rounds/60000)
            repeat = previous(plan) if plan else None
            def priority(e):
                m = e["metric"]
                if kind == "test" and repeat:
                    return (repeat[m][1]-repeat[m][0])/(3 if m=="gap" else 10)
                return plan["support"][m]
            evidence = max(plan["evidence"], key=priority) if plan else {}
            metric = evidence.get("metric")
            blocks.append(dict(kind=kind, minutes=duration, rounds=rounds, map=item, pace=pace,
                               runMs=round(item["end"] / rate),
                               repeat=repeat, band=plan["target"]["gap"] if plan else None,
                               metric=metric, evidence=evidence, source=plan["id"] if plan else None,
                               spacing=plan["target"]["spacing"] if plan else None,
                               support=plan["support"][metric] if plan else 0, done=False))
            used.add(item["title"].casefold())
            remaining -= duration
            return

    if primary:
        for lead in primary:
            add("warm",lead,lead["options"]["slower"],max(3,minutes//5),"slower")
            if blocks:
                break
        for plan in primary:
            add("focus",plan,plan["options"]["same"],round(minutes*.30),"same")
        retests = [p for p in plans if regression(p)>0]
        retests.sort(key=regression, reverse=True)
        for plan in retests + primary[rotation%len(primary):]+primary[:rotation%len(primary)]:
            if len(blocks) and blocks[-1]["kind"] == "test":
                break
            add("test",plan,[plan["source"]],remaining,"reference")
    if not any(b["kind"] == "test" for b in blocks):
        add("test",None,fallback,remaining,"reference")
    return blocks


def session_results(blocks, sessions, stamp):
    """Use complete attempts in this player/mod scope, ordered newest first."""
    def summary(play):
        return dict(id=play["id"], accuracy=play["accuracy"], pp=play.get("pp"),
                    misses=play["counts"][3])

    reviewed = []
    for block in blocks:
        runs = []
        prior = None
        for play in sessions.get(block["map"]["hash"], ()):
            day = datetime.fromisoformat(play["played"]).astimezone().date().isoformat()
            if day == stamp:
                runs.append(play)
            elif day < stamp:
                prior = play
                break
        result = None
        if runs:
            baseline = prior or (runs[-1] if runs[-1]["played"] != runs[0]["played"] else None)
            result = dict(latest=summary(runs[0]),previous=summary(baseline) if baseline else None,
                          same_day=prior is None and baseline is not None)
        reviewed.append(dict(block, played=len(runs), result=result,
                             done=block["done"] or len(runs) >= block["rounds"]))
    return reviewed


def daily(db, play_id, minutes, day, *, action=None, index=None, done=None):
    if minutes not in (15,30,45) or action not in (None,"start","check"):
        raise ValueError("Choose a supported session.")
    plays = list_plays(db)
    anchor = next((p for p in plays if p["id"] == play_id), None)
    if not anchor:
        return None
    scope = anchor["player"], anchor["mods"]
    plays = [p for p in plays if (p["player"],p["mods"]) == scope]
    sessions = defaultdict(list)
    for p in plays:
        if complete(p):
            sessions[p["hash"]].append(p)
    today = day.isoformat()
    key = (*scope,today)
    saved = db.execute("SELECT minutes,blocks FROM daily_sessions WHERE player=? AND mods=? AND day=?", key).fetchone()
    movement = changes(db,plays)
    if saved:
        minutes, raw = saved
        blocks = json.loads(raw)
    else:
        plans = training_plan(db,play_id)["plans"]
        fallback = []
        for p in plays:
            if complete(p) and len(fallback)<12:
                row = db.execute("SELECT geometry FROM scenes WHERE hash=?",(p["hash"],)).fetchone()
                if row:
                    fallback.append(dict(p["map"], hash=p["hash"],end=max(json.loads(row[0])["ends"])))
        blocks = make_blocks(plans,fallback,minutes,day,movement,mod_rate(scope[1]))
    if action:
        if not blocks:
            raise ValueError("No matching drills yet.")
        if action == "check":
            if not saved or type(index) is not int or not 0 <= index < len(blocks) or type(done) is not bool:
                raise ValueError("Start this routine and choose a valid drill.")
            blocks[index]["done"] = done
        with db:
            db.execute("INSERT OR REPLACE INTO daily_sessions VALUES (?,?,?,?,?)",(*key,minutes,json.dumps(blocks)))
    history = []
    for stamp, raw in db.execute("""SELECT day,blocks FROM daily_sessions
            WHERE player=? AND mods=? AND day<? ORDER BY day DESC LIMIT 14""",key):
        past = session_results(json.loads(raw),sessions,stamp)
        history.append(dict(day=stamp,done=sum(b["done"] for b in past),total=len(past),
                            reviews=[dict(map=b["map"],result=b["result"]) for b in past if b["result"]],
                            minutes=sum(b["minutes"] for b in past if b["done"])))
    trend = {k:median(r[k] for r in movement) for k in ("aim","gap","accuracy")} if movement else None
    return dict(day=today, minutes=minutes, started=bool(saved or action),
                blocks=session_results(blocks,sessions,today), history=history, changes=movement, trend=trend)

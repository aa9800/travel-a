# Usage: python3 -I select.py <videosDir>
import json, subprocess, sys, hashlib, urllib.request, os
V = sys.argv[1]
EXCLUDE = {"dH9dGpSD8kQ", "0nTO4zSEpOs"}
LANG = {"서울 여행 브이로그": "ko", "부산 여행 브이로그": "ko", "Seoul travel vlog": "en", "Busan travel vlog": "en", "Tokyo travel vlog": "en"}
def pick_key(m):
    if not m: return None
    keys = sorted(m.keys(), key=lambda k: 0 if k == "ko" else 1 if k.startswith("ko") else 2)  # stable like JS sort
    for k in keys:
        if any(e.get("url") for e in m[k] or []): return k
    return None
rows = [l.rstrip("\n").split("\t") for l in open(os.path.join(V, "search.tsv"), encoding="utf-8")]
chosen, channels, log = [], set(), []
for q in LANG:
    got = 0
    for (qq, rank, vid, dur, ch) in [r for r in rows if r[0] == q]:
        if got == 2: break
        why = None
        if vid in EXCLUDE: why = "excluded"
        elif not dur or dur == "None" or not (300 <= float(dur) <= 2400): why = f"duration {dur}"
        elif ch in channels: why = "channel already chosen"
        if why: log.append([q, rank, vid, why]); continue
        info = json.loads(subprocess.run(["yt-dlp", "-J", "--skip-download", "--", vid], capture_output=True, text=True).stdout or "{}")
        lang = LANG[q]
        subs, auto = info.get("subtitles") or {}, info.get("automatic_captions") or {}
        has = any(k == lang or k.startswith(lang + "-") for k in subs) or any(k == lang or k == lang + "-orig" for k in auto)
        if not has: log.append([q, rank, vid, "no caption in query language"]); continue
        src, key = ("subtitles", pick_key(subs)) if pick_key(subs) else ("automatic_captions", pick_key(auto))
        entries = (subs if src == "subtitles" else auto)[key]
        j3 = next((e for e in entries if e.get("ext") == "json3"), None)
        if not j3: log.append([q, rank, vid, f"no json3 in {src}/{key}"]); continue
        flag = "--write-subs" if src == "subtitles" else "--write-auto-subs"
        r = subprocess.run(["yt-dlp", "--skip-download", flag, "--sub-langs", key, "--sub-format", "json3", "--sleep-subtitles", "3", "-o", os.path.join(V, "%(id)s.%(ext)s"), "--", vid], capture_output=True, text=True)
        f = os.path.join(V, f"{vid}.{key}.json3")
        if not os.path.exists(f): log.append([q, rank, vid, "download failed: " + r.stderr.strip()[-200:]]); continue
        os.replace(f, os.path.join(V, f"{vid}.json3")); data = open(os.path.join(V, f"{vid}.json3"), "rb").read()
        keep = {k: info.get(k) for k in ("id", "title", "channel", "channel_id", "duration", "chapters", "language")}
        keep.update({"query": q, "rank": int(rank), "track": f"{src}/{key}", "sha256": hashlib.sha256(data).hexdigest()})
        json.dump(keep, open(os.path.join(V, f"{vid}.info.json"), "w", encoding="utf-8"), ensure_ascii=False)
        channels.add(ch); chosen.append(keep); got += 1; log.append([q, rank, vid, "chosen " + keep["track"]])
json.dump({"chosen": chosen, "log": log}, open(os.path.join(V, "selection.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
for c in chosen: print(c["query"], c["rank"], c["id"], c["track"], c["title"][:50], sep=" | ")

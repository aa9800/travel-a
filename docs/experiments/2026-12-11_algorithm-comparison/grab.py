import json, sys
p, out = sys.argv[1], sys.argv[2]
best = None
def walk(x):
    global best
    if isinstance(x, str):
        s = x.strip()
        if s.startswith("{") and '"name"' in s and '"quote"' in s:
            try:
                o = json.loads(s[s.index("{"):s.rindex("}") + 1])
                if isinstance(o, dict) and len(o) >= 10: best = o
            except Exception: pass
    elif isinstance(x, dict):
        for v in x.values(): walk(v)
    elif isinstance(x, list):
        for v in x: walk(v)
for line in open(p, encoding="utf-8"):
    try: walk(json.loads(line))
    except Exception: pass
json.dump(best, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print({k: len(v) for k, v in best.items()})

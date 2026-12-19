#!/usr/bin/env python3
"""Our own stage figures (Elly, 19 Dec 2026): km, up, down and time for every stage in
data/trails.json, measured on the trail's line in data/trail_geo.json — OpenStreetMap's
route (ODbL) with EU-DEM heights every 100 m.

  km     along the line, leaving out rides (a trail's "rides" in trail_geo.json: taxi,
         lift or ferry stretches, each a straight segment of the line from "from" to "to")
  up/dn  sum of climbs and descents between the 100 m height samples, counting a change
         only once it reaches 5 m (so DEM noise doesn't add up), rounded to 10 m
  time   DIN 33466, the hiking-time formula the Alpenverein uses: 4 km/h on the flat,
         300 m/h up, 500 m/h down; the larger of flat and height time plus half the
         smaller. Then times a terrain factor where the trail's "terrain" in trail_geo.json
         says what the stage walks on (km per OpenStreetMap sac_scale class, from
         scripts/trail_lines.py): the km-weighted mean of the factors in
         data/time_model.json (scripts/fit_time_model.py), so a scree day takes longer than
         a forest track of the same length and climb. Rounded to 5 minutes

A stage keeps its published figures while its "numbers" is "pending" (no line yet, or a
line that leaves the published route). A stage with a "time_source" keeps that time:
alpenvereinaktiv.com's, where it is more than 20% away from the formula (Elly: stay
close to the Alpenverein's times).

Run from the repo:  python3 scripts/stage_numbers.py        (rewrites data/trails.json)
                    python3 scripts/stage_numbers.py --dry  (prints, writes nothing)
"""
import json, math, sys
from collections import OrderedDict

def decode(s):
    pts, i, la, lo = [], 0, 0, 0
    while i < len(s):
        for k in (0, 1):
            sh = r = 0
            while True:
                b = ord(s[i]) - 63; i += 1; r |= (b & 0x1f) << sh; sh += 5
                if b < 0x20: break
            v = ~(r >> 1) if r & 1 else r >> 1
            if k == 0: la += v
            else: lo += v
        pts.append((la / 1e5, lo / 1e5))
    return pts

def metres(a, b):
    r = math.pi / 180
    s = math.sin((b[0] - a[0]) * r / 2) ** 2 + math.cos(a[0] * r) * math.cos(b[0] * r) * math.sin((b[1] - a[1]) * r / 2) ** 2
    return 2 * 6371008.8 * math.asin(math.sqrt(s))

def height_at(hs, step, m):
    i = m / step; a = int(i)
    if a + 1 >= len(hs): return hs[-1]
    return hs[a] + (hs[a + 1] - hs[a]) * (i - a)

def up_down(hs, step, a, b, hyst=5):
    xs = [a] + [k * step for k in range(int(a // step) + 1, int(b // step) + 1) if k * step < b] + [b]
    ys = [height_at(hs, step, x) for x in xs]
    up = dn = 0; ref = ys[0]
    for y in ys[1:]:
        if y - ref >= hyst: up += y - ref; ref = y
        elif ref - y >= hyst: dn += ref - y; ref = y
    return up, dn

def din33466(km, up, down):
    flat = km / 4; height = up / 300 + down / 500
    return (max(flat, height) + min(flat, height) / 2) * 60

def stage_figures(t, g, huts):
    pts = decode(g['line']); cum = [0]
    for p, q in zip(pts, pts[1:]): cum.append(cum[-1] + metres(p, q))
    def coord(id):
        if id.startswith('village:'): v = t['villages'][id[8:]]; return (v['lat'], v['lng'])
        return (huts[id]['lat'], huts[id]['lng'])
    at = []
    for id in t['huts']:
        c = coord(id); at.append(cum[min(range(len(pts)), key=lambda i: metres(pts[i], c))])
    bounds = [0] + at + [cum[-1]]
    # a ride is the straight segment of the line from its "from" point to its "to" point
    rides = [(cum[i], cum[i + 1]) for i in range(len(pts) - 1)
             if any(metres(pts[i], r['from']) < 30 and metres(pts[i + 1], r['to']) < 30 for r in g.get('rides', []))]
    out = []
    for i in range(len(t['stages'])):
        a, b = bounds[i], bounds[i + 1]
        pieces, s = [], a
        for ra, rb in rides:
            if rb <= a or ra >= b: continue
            if ra > s: pieces.append((s, ra))
            s = max(s, rb)
        if s < b: pieces.append((s, b))
        km = sum(y - x for x, y in pieces) / 1000
        up = dn = 0
        for x, y in pieces:
            u, d = up_down(g['heights'], g['heights_step_m'], x, y); up += u; dn += d
        out.append((km, up, dn))
    return out

def terrain_factor(model, terrain):
    """The km-weighted mean of the model's factors over a stage's terrain classes (1 without either)."""
    if not model or not terrain: return 1.0
    f = model['factors']; km = sum(terrain.values())
    if km <= 0: return 1.0
    return sum(x * f.get(c, 1.0) for c, x in terrain.items()) / km

def main():
    dry = '--dry' in sys.argv
    try: model = json.load(open('data/time_model.json'))
    except FileNotFoundError: model = None
    T = json.load(open('data/trails.json'), object_pairs_hook=OrderedDict)
    G = json.load(open('data/trail_geo.json'))
    huts = {h['id']: h for h in json.load(open('public/huts.json'))}
    for t in T['trails']:
        terr = G[t['slug']].get('terrain') or []
        for i, (st, (km, up, dn)) in enumerate(zip(t['stages'], stage_figures(t, G[t['slug']], huts))):
            if st.get('numbers') == 'pending': continue
            mins = 5 * round(din33466(km, up, dn) * terrain_factor(model, terr[i] if i < len(terr) else None) / 5)
            new = {'km': round(km, 1), 'up': int(10 * round(up / 10)), 'down': int(10 * round(dn / 10))}
            if not st.get('time_source'): new['time'] = f"{mins // 60}:{mins % 60:02d}"
            if dry: print(t['slug'], {k: st.get(k) for k in new}, '->', new)
            st.update(new)
    if not dry: open('data/trails.json', 'w').write(json.dumps(T, ensure_ascii=False, indent=1) + '\n')

if __name__ == '__main__':
    main()

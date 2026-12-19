#!/usr/bin/env python3
"""Draw and measure trail lines from OpenStreetMap, for data/trail_geo.json (Elly, 19 Dec 2026).

Two jobs, both run by the "Trail lines" GitHub Action (they need the internet, so they don't run
in a sandbox without it):

  route    Draw a trail's line stage by stage: each stage is routed on OpenStreetMap's paths and
           roads from its start, through every waypoint in its "via" list (the places the guide's
           description names, in order), to its end. Then EU-DEM heights every 100 m and the
           terrain along it. Use it for a new trail, or for a stage marked "reroute": true.
  terrain  Keep the existing line and only record the terrain along it (OpenStreetMap's sac_scale
           on the paths it follows), for the time formula in scripts/stage_numbers.py.

A stage's waypoints, in data/trails.json:
  "via": ["Hirschwang", "Kaiserbrunn"]                  names, found on OpenStreetMap near the stage
  "via": [{"name": "Neualm", "at": [47.33, 13.81]}]     or pinned where a name is ambiguous
  "via": [{"ride": "Hallstatt ferry", "from": [..], "to": [..]}]   a taxi, lift or ferry: a straight
                                                        line that the figures leave out
A trail's first start and last end, when they are places and not huts: "from_at" / "to_at" [lat, lng]
on the first / last stage.

Every waypoint found is written back to the trail's entry in trail_geo.json ("waypoints"), so a
person can check on the map what the route was sent through, and a rerun gives the same line.

  vias     For a trail whose line we already checked, write each stage's "via" from the line itself:
           the named huts, saddles, peaks, lakes and villages it passes within 40 m, in order, about one a
           kilometre, pinned where they are (and its rides), plus "from_at" / "to_at". A stage that has
           a "via" keeps it. Then "route" can redraw any stage later.
  check    Route every stage through its "via" and print its km next to the line's, writing nothing:
           the test that the waypoints are enough to draw the line again.

Usage:  python3 scripts/trail_lines.py route  <slug> [<slug> ...]
        python3 scripts/trail_lines.py vias+check all redo   (jobs joined with +; redo writes the waypoints again)
        python3 scripts/trail_lines.py terrain|vias|check <slug> [...]   (or "all")
"""
import heapq, json, math, os, sys, time, urllib.parse, urllib.request
from collections import OrderedDict

sys.path.insert(0, os.path.dirname(__file__))
from stage_numbers import decode, metres  # noqa: E402

OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']
HEIGHTS = 'https://api.opentopodata.org/v1/eudem25m'
HIGHWAYS = ('path|footway|track|steps|bridleway|residential|unclassified|tertiary|service|living_street|'
            'secondary|primary|pedestrian|cycleway')
SAC = {'hiking': 'T1', 'mountain_hiking': 'T2', 'demanding_mountain_hiking': 'T3', 'alpine_hiking': 'T4',
       'demanding_alpine_hiking': 'T5', 'difficult_alpine_hiking': 'T5'}
ROADS = {'track', 'residential', 'unclassified', 'tertiary', 'service', 'living_street', 'secondary', 'primary',
         'pedestrian', 'cycleway'}
UA = {'User-Agent': 'hutfinder.at trail lines (github.com/ellypeachi/hutfinder)'}


# ---------- small geometry helpers ----------
def encode(pts):
    out, pla, plo = [], 0, 0
    def one(v):
        v = ~(v << 1) if v < 0 else v << 1; s = ''
        while v >= 0x20: s += chr((0x20 | (v & 0x1f)) + 63); v >>= 5
        return s + chr(v + 63)
    for la, lo in pts:
        a, b = round(la * 1e5), round(lo * 1e5); out.append(one(a - pla) + one(b - plo)); pla, plo = a, b
    return ''.join(out)

def simplify(pts, tol=8.0):
    """Douglas-Peucker in metres; keeps every point that bends the line more than tol."""
    if len(pts) < 3: return pts
    lat0 = math.radians(pts[0][0]); R = 6371008.8
    xy = [(math.radians(p[1]) * R * math.cos(lat0), math.radians(p[0]) * R) for p in pts]
    keep = [False] * len(pts); keep[0] = keep[-1] = True; st = [(0, len(pts) - 1)]
    while st:
        a, b = st.pop(); (x1, y1), (x2, y2) = xy[a], xy[b]; dx, dy = x2 - x1, y2 - y1; L = dx * dx + dy * dy
        md, mi = 0, -1
        for i in range(a + 1, b):
            x, y = xy[i]; t = ((x - x1) * dx + (y - y1) * dy) / L if L else 0; t = max(0, min(1, t))
            d = math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))
            if d > md: md, mi = d, i
        if md > tol: keep[mi] = True; st += [(a, mi), (mi, b)]
    return [p for p, k in zip(pts, keep) if k]

def despur(pts):
    """Drop out-and-back spurs: where the path comes back to a point it already passed."""
    out, seen = [], {}
    for p in pts:
        k = (round(p[0], 6), round(p[1], 6))
        if k in seen:
            j = seen[k]
            for q in out[j + 1:]: seen.pop((round(q[0], 6), round(q[1], 6)), None)
            del out[j + 1:]
        else:
            seen[k] = len(out); out.append(p)
    return out

def box(pts, pad):
    la = [p[0] for p in pts]; lo = [p[1] for p in pts]
    return (min(la) - pad, min(lo) - pad * 1.5, max(la) + pad, max(lo) + pad * 1.5)


# ---------- network ----------
def overpass(q):
    last = None
    for i in range(6):
        ep = OVERPASS[i % len(OVERPASS)]
        try:
            req = urllib.request.Request(ep, data=urllib.parse.urlencode({'data': q}).encode(), headers=UA)
            with urllib.request.urlopen(req, timeout=130) as r:
                body = r.read()
            try: j = json.loads(body)
            except ValueError: last = '%s: %s' % (ep.split('/')[2], body[:160]); time.sleep(5 * (i + 1)); continue
            if not (j.get('remark') and ('error' in j['remark'].lower() or 'timed out' in j['remark'].lower())):
                print('   overpass ok from %s in try %d' % (ep.split('/')[2], i + 1), flush=True)
                return j
            last = j['remark']
        except Exception as e:  # busy servers answer 429/504; try the next one
            last = '%s: %s' % (ep.split('/')[2], e)
        print('   overpass try %d failed: %s' % (i + 1, last), flush=True)
        time.sleep(3 * (i + 1))
    raise RuntimeError('Overpass busy: %s' % last)

def heights(points):
    out = []
    for i in range(0, len(points), 100):
        loc = '|'.join('%.5f,%.5f' % tuple(p) for p in points[i:i + 100])
        for tries in range(5):
            try:
                req = urllib.request.Request(HEIGHTS + '?locations=' + loc, headers=UA)
                with urllib.request.urlopen(req, timeout=60) as r:
                    out += [round(x['elevation']) for x in json.load(r)['results']]
                break
            except Exception:
                time.sleep(3 * (tries + 1))
        else:
            raise RuntimeError('heights failed at %d' % i)
        time.sleep(1.1)  # the public opentopodata limit is 1 call a second
    return out

# With OSM_HIGHWAYS / OSM_NAMES set to .osm.pbf files (the Action makes them from Geofabrik's Austria
# extract with osmium), everything is read from them on this machine; Overpass is only the fallback.
# Public Overpass servers are often overloaded, so the extract is what makes this run reliably at scale.
_cache = {}
def _osmium(pbf, b):
    import subprocess, tempfile
    key = (pbf, b)
    if key in _cache: return _cache[key]
    with tempfile.TemporaryDirectory() as d:
        cut = os.path.join(d, 'cut.osm.pbf'); out = os.path.join(d, 'out.geojsonseq')
        subprocess.run(['osmium', 'extract', '-b', '%.5f,%.5f,%.5f,%.5f' % (b[1], b[0], b[3], b[2]), pbf, '-o', cut, '-s', 'smart', '--overwrite'], check=True)
        subprocess.run(['osmium', 'export', cut, '-f', 'geojsonseq', '-x', 'print_record_separator=false', '--add-unique-id=type_id', '-o', out, '--overwrite'], check=True)
        feats = [json.loads(l) for l in open(out) if l.strip()]
    _cache[key] = feats
    return feats

def _lines_of(geom):
    t, c = geom['type'], geom['coordinates']
    if t == 'LineString': return [c]
    if t == 'MultiLineString': return c
    if t == 'Polygon': return [c[0]]
    if t == 'MultiPolygon': return [p[0] for p in c]
    return []

def ways_in(b, only_graded=False):
    if os.environ.get('OSM_HIGHWAYS'):
        out = []
        for f in _osmium(os.environ['OSM_HIGHWAYS'], tuple(round(x, 4) for x in b)):
            tags = f.get('properties') or {}
            if not str(f.get('id', 'w')).startswith('w') or 'highway' not in tags: continue
            if only_graded and 'sac_scale' not in tags: continue
            for ln in _lines_of(f['geometry']): out.append((tags, [(p[1], p[0]) for p in ln]))
        return out
    if only_graded:
        j = overpass('[out:json][timeout:120];way["highway"]["sac_scale"](%s);out geom tags;' % ','.join('%.4f' % x for x in b))
        return [(e['tags'], [(p['lat'], p['lon']) for p in e['geometry']]) for e in j['elements']]
    return ways_in_overpass(b)

def ways_in_overpass(b):
    j = overpass('[out:json][timeout:170];way["highway"~"^(%s)$"](%s);out geom tags;' % (HIGHWAYS, ','.join('%.4f' % x for x in b)))
    return [(e['tags'], [(p['lat'], p['lon']) for p in e['geometry']]) for e in j['elements']]

def ways_along(pts, metres_off=30):
    """Every highway within metres_off of the polyline pts, in one Overpass query (around a line)."""
    coords = ','.join('%.5f,%.5f' % p for p in pts)
    j = overpass('[out:json][timeout:170];way["highway"~"^(%s)$"](around:%d,%s);out geom tags;' % (HIGHWAYS, metres_off, coords))
    return [(e['tags'], [(p['lat'], p['lon']) for p in e['geometry']]) for e in j['elements']]

def find_place(name, b, near):
    """The OSM node, or hut/building/lake/peak way, called name (a regular expression), nearest to near."""
    if os.environ.get('OSM_NAMES'):
        import re
        rx = re.compile(name, re.I); found = []
        for f in _osmium(os.environ['OSM_NAMES'], tuple(round(x, 4) for x in b)):
            tags = f.get('properties') or {}; nm = tags.get('name')
            if not nm or not rx.search(nm): continue
            fid = str(f.get('id', ''))
            if fid.startswith('w') and not ({'tourism', 'building', 'natural'} & set(tags)): continue
            if fid.startswith('r'): continue
            g = f['geometry']
            if g['type'] == 'Point': lat, lon = g['coordinates'][1], g['coordinates'][0]
            else:
                pts = [p for ln in _lines_of(g) for p in ln]
                if not pts: continue
                lat = sum(p[1] for p in pts) / len(pts); lon = sum(p[0] for p in pts) / len(pts)
            found.append((nm, lat, lon, fid))
        return min(found, key=lambda e: metres(near, (e[1], e[2]))) if found else None
    bb = ','.join('%.4f' % x for x in b); n = name.replace('"', '\\"')
    q = ('[out:json][timeout:60];(node["name"~"%s",i](%s);way["name"~"%s",i]["tourism"](%s);'
         'way["name"~"%s",i]["building"](%s);way["name"~"%s",i]["natural"](%s););out center 40;') % ((n, bb) * 4)
    els = [(e['tags'].get('name'), e.get('lat', e.get('center', {}).get('lat')), e.get('lon', e.get('center', {}).get('lon')), e['type'] + str(e['id']))
           for e in overpass(q)['elements']]
    els = [e for e in els if e[1] is not None]
    if not els: return None
    return min(els, key=lambda e: metres(near, (e[1], e[2])))


# ---------- routing ----------
class Graph:
    def __init__(self, ways):
        self.idx, self.pts, self.adj, self.tag = {}, [], [], {}
        for tags, g in ways:
            cls = SAC.get(tags.get('sac_scale')) or ('road' if tags.get('highway') in ROADS else 'path')
            prev = None
            for p in g:
                k = (round(p[0], 7), round(p[1], 7)); i = self.idx.get(k)
                if i is None: i = self.idx[k] = len(self.pts); self.pts.append(p); self.adj.append([])
                if prev is not None and prev != i:
                    d = metres(self.pts[prev], p); self.adj[prev].append((i, d)); self.adj[i].append((prev, d))
                    self.tag[(prev, i)] = self.tag[(i, prev)] = cls
                prev = i
        # the largest connected piece: waypoints snap only to it, so a stray path stub can't strand a route
        comp = [-1] * len(self.pts); sizes = []
        for s in range(len(self.pts)):
            if comp[s] >= 0: continue
            c = len(sizes); comp[s] = c; st = [s]; n = 0
            while st:
                u = st.pop(); n += 1
                for v, _ in self.adj[u]:
                    if comp[v] < 0: comp[v] = c; st.append(v)
            sizes.append(n)
        big = sizes.index(max(sizes)) if sizes else -1
        self.main = [i for i in range(len(self.pts)) if comp[i] == big]

    def snap(self, p):
        i = min(self.main, key=lambda i: (self.pts[i][0] - p[0]) ** 2 + ((self.pts[i][1] - p[1]) * 0.68) ** 2)
        return i, metres(self.pts[i], p)

    def path(self, s, t):
        dist = {s: 0}; prev = {}; h = [(0, s)]; done = set()
        while h:
            d, u = heapq.heappop(h)
            if u in done: continue
            done.add(u)
            if u == t: break
            for v, w in self.adj[u]:
                nd = d + w
                if nd < dist.get(v, 1e18): dist[v] = nd; prev[v] = u; heapq.heappush(h, (nd, v))
        if t not in dist: return None
        out = [t]
        while out[-1] != s: out.append(prev[out[-1]])
        return out[::-1]


def stage_ends(t, huts, line_pts):
    """[(start, end)] for each stage: hut and village coordinates; a place at either end of the trail
    from the stage's from_at / to_at, else the current line's first / last point."""
    def at(id):
        if id.startswith('village:'): v = t['villages'][id[8:]]; return (v['lat'], v['lng'])
        return (huts[id]['lat'], huts[id]['lng'])
    st = t['stages']; out = []
    for i, s in enumerate(st):
        a = at(t['huts'][i - 1]) if i > 0 else tuple(s.get('from_at') or line_pts[0])
        b = at(t['huts'][i]) if i < len(t['huts']) else tuple(s.get('to_at') or line_pts[-1])
        out.append((a, b))
    return out


def route_trail(t, g_old, huts):
    old_pts = decode(g_old['line']) if g_old else None
    ends = stage_ends(t, huts, old_pts)
    full, rides, waypoints, terrain, notes = [], [], [], [], []
    for si, (s, (a, b)) in enumerate(zip(t['stages'], ends)):
        if g_old and not s.get('reroute') and not s.get('via') and 'route_all' not in sys.argv:
            raise SystemExit('%s stage %d has no "via": add the places its guide names, or run terrain' % (t['slug'], si + 1))
        sb = box([a, b], 0.05); pts_wp = [a]; wp = []; stage_rides = []
        for v in s.get('via', []):
            if isinstance(v, dict) and v.get('ride'):
                pts_wp.append(tuple(v['from'])); stage_rides.append((len(pts_wp) - 1, tuple(v['to']), v['ride']))
                pts_wp.append(tuple(v['to'])); wp.append({'ride': v['ride'], 'from': v['from'], 'to': v['to']}); continue
            if isinstance(v, dict) and v.get('at'):
                pts_wp.append(tuple(v['at'])); wp.append({'name': v.get('name'), 'at': v['at'], 'pinned': True}); continue
            name = v if isinstance(v, str) else v['name']
            f = find_place(name, sb, pts_wp[-1])
            if not f: notes.append('stage %d: no "%s" on OpenStreetMap near the stage, left out' % (si + 1, name)); continue
            pts_wp.append((f[1], f[2])); wp.append({'name': f[0], 'asked': name, 'at': [round(f[1], 5), round(f[2], 5)], 'osm': f[3]})
        pts_wp.append(b)
        G = Graph(ways_in(box(pts_wp, 0.03)))
        ride_after = {k: (to, nm) for k, to, nm in stage_rides}
        path, km_by = [], {}
        for k in range(1, len(pts_wp)):
            if (k - 1) in ride_after:  # a ride: straight from its "from" to its "to"
                path.append(pts_wp[k]); rides.append(OrderedDict([('from', list(pts_wp[k - 1])), ('to', list(pts_wp[k])), ('what', ride_after[k - 1][1])]))
                continue
            (i, di), (j, dj) = G.snap(pts_wp[k - 1]), G.snap(pts_wp[k])
            if di > 300 or dj > 300: notes.append('stage %d: a waypoint is %d m from the nearest path' % (si + 1, max(di, dj)))
            p = G.path(i, j)
            if p is None: raise SystemExit('%s stage %d: no path between waypoints %d and %d' % (t['slug'], si + 1, k - 1, k))
            for u, v in zip(p, p[1:]):
                c = G.tag[(u, v)]; km_by[c] = km_by.get(c, 0) + metres(G.pts[u], G.pts[v]) / 1000
            path += [G.pts[x] for x in (p if not path else p[1:])]
        path = despur(path)
        full += path if not full else path[1:]
        waypoints.append(wp); terrain.append({c: round(x, 2) for c, x in sorted(km_by.items())})
    return full, rides, waypoints, terrain, notes


def terrain_along(t, g, huts):
    """km of each terrain class per stage: the line every 25 m matched to the nearest OSM path with a
    sac_scale grade within 25 m (T1-T5), else "other" (roads, tracks, paths without a grade). Only graded
    paths are fetched, one small query a stage, which busy Overpass servers answer quickly."""
    pts = decode(g['line'])
    cum = [0]
    for p, q in zip(pts, pts[1:]): cum.append(cum[-1] + metres(p, q))
    # the stage bounds, as scripts/stage_numbers.py sets them
    def at(id):
        if id.startswith('village:'): v = t['villages'][id[8:]]; return (v['lat'], v['lng'])
        return (huts[id]['lat'], huts[id]['lng'])
    bounds = [0] + [cum[min(range(len(pts)), key=lambda i: metres(pts[i], at(id)))] for id in t['huts']] + [cum[-1]]
    out = []
    for si in range(len(t['stages'])):
        a, b = bounds[si], bounds[si + 1]
        if b - a < 50: out.append({}); continue
        samples = []; m = a; j = 0
        while m < b:
            while j < len(cum) - 2 and cum[j + 1] < m: j += 1
            f = (m - cum[j]) / (cum[j + 1] - cum[j]) if cum[j + 1] > cum[j] else 0
            samples.append((pts[j][0] + f * (pts[j + 1][0] - pts[j][0]), pts[j][1] + f * (pts[j + 1][1] - pts[j][1])))
            m += 25
        segs = []  # (lat1, lon1, lat2, lon2, cls) of the graded paths near the stage
        for tags, gg in ways_in(box(samples, 0.005), only_graded=True):
            cls = SAC.get(tags.get('sac_scale'), 'path')
            segs += [(p[0], p[1], q[0], q[1], cls) for p, q in zip(gg, gg[1:])]
        grid = {}
        for sg in segs:
            for gx in range(int(min(sg[0], sg[2]) * 500), int(max(sg[0], sg[2]) * 500) + 1):
                for gy in range(int(min(sg[1], sg[3]) * 340), int(max(sg[1], sg[3]) * 340) + 1):
                    grid.setdefault((gx, gy), []).append(sg)
        km = {}
        for p in samples:
            best, bd = 'other', 25.0  # no graded path within 25 m: a road, track or path without a grade
            for gx in (int(p[0] * 500) - 1, int(p[0] * 500), int(p[0] * 500) + 1):
                for gy in (int(p[1] * 340) - 1, int(p[1] * 340), int(p[1] * 340) + 1):
                    for sg in grid.get((gx, gy), []):
                        d = seg_dist(p, sg)
                        if d < bd: bd, best = d, sg[4]
            km[best] = km.get(best, 0) + 0.025
        out.append({c: round(x, 2) for c, x in sorted(km.items())})
    return out

def seg_dist(p, sg):
    lat0 = math.radians(p[0]); kx = 111320 * math.cos(lat0); ky = 110540
    x, y = 0, 0; x1, y1 = (sg[1] - p[1]) * kx, (sg[0] - p[0]) * ky; x2, y2 = (sg[3] - p[1]) * kx, (sg[2] - p[0]) * ky
    dx, dy = x2 - x1, y2 - y1; L = dx * dx + dy * dy
    t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / L)) if L else 0
    return math.hypot(x1 + t * dx - x, y1 + t * dy - y)


KEEP = {'saddle', 'peak', 'alpine_hut', 'wilderness_hut', 'water', 'village', 'hamlet', 'locality', 'isolated_dwelling',
        'viewpoint', 'spring', 'chapel', 'shelter', 'station', 'cave_entrance', 'waterfall'}  # no guest houses: a guide names places
RANK = {'saddle': 0, 'peak': 0, 'alpine_hut': 1, 'wilderness_hut': 1, 'water': 2, 'village': 2, 'hamlet': 2, 'station': 2}

def line_bounds(t, pts, huts):
    cum = [0]
    for p, q in zip(pts, pts[1:]): cum.append(cum[-1] + metres(p, q))
    def at(id):
        if id.startswith('village:'): v = t['villages'][id[8:]]; return (v['lat'], v['lng'])
        return (huts[id]['lat'], huts[id]['lng'])
    return cum, [0] + [cum[min(range(len(pts)), key=lambda i: metres(pts[i], at(id)))] for id in t['huts']] + [cum[-1]]

def vias_from_line(t, g, huts):
    """Each stage's waypoints as the named places its checked line passes (see "vias" above)."""
    pts = decode(g['line']); cum, bounds = line_bounds(t, pts, huts)
    rides = g.get('rides', [])
    out = []
    for si in range(len(t['stages'])):
        a, b = bounds[si], bounds[si + 1]
        idx = [i for i in range(len(pts)) if a <= cum[i] <= b]
        seg = [pts[i] for i in idx]
        if len(seg) < 2: out.append([]); continue
        cand = []
        for f in _osmium(os.environ['OSM_NAMES'], tuple(round(x, 4) for x in box(seg, 0.003))) if os.environ.get('OSM_NAMES') else []:
            tags = f.get('properties') or {}; nm = tags.get('name')
            kind = tags.get('natural') or tags.get('tourism') or tags.get('place') or tags.get('railway') or tags.get('aerialway') or tags.get('amenity') or tags.get('building')
            if not nm or kind not in KEEP: continue
            gm = f['geometry']
            if gm['type'] != 'Point':
                ps = [q for ln in _lines_of(gm) for q in ln]
                if not ps: continue
                lat, lon = sum(q[1] for q in ps) / len(ps), sum(q[0] for q in ps) / len(ps)
                if kind == 'water':  # a lake: the point of its shore nearest the line, not its middle
                    lat, lon = min(((q[1], q[0]) for q in ps), key=lambda q: min(metres(q, x) for x in seg[::3]))
            else: lat, lon = gm['coordinates'][1], gm['coordinates'][0]
            j = min(range(len(idx)), key=lambda k: metres(pts[idx[k]], (lat, lon)))
            d = metres(pts[idx[j]], (lat, lon))
            if d <= 40 and a + 150 < cum[idx[j]] < b - 150: cand.append((cum[idx[j]], RANK.get(kind, 3), nm, round(lat, 5), round(lon, 5)))
        cand.sort()
        wp, last = [], a
        for m, r, nm, lat, lon in cand:  # about one a kilometre, the more telling kind first within 300 m
            if wp and m - last < 300:
                if r < wp[-1][1]: wp[-1] = (m, r, nm, lat, lon); last = m
                continue
            if m - last >= 1000 or not wp: wp.append((m, r, nm, lat, lon)); last = m
        via = [{'name': nm, 'at': [lat, lon]} for m, r, nm, lat, lon in wp]
        for rd in rides:  # rides inside the stage go in at their place
            i = min(range(len(pts)), key=lambda k: metres(pts[k], tuple(rd['from'])))
            if a <= cum[i] < b or (si == len(t['stages']) - 1 and cum[i] == b):  # a ride at a night's place starts the next day
                pos = sum(1 for m, *_ in wp if m < cum[i])
                via.insert(pos, {'ride': rd['what'], 'from': rd['from'], 'to': rd['to']})
        out.append(via)
    return out, pts[0], pts[-1]

def check_trail(t, g, huts):
    """Route each stage through its via and report its km next to the checked line's."""
    pts = decode(g['line']); cum, bounds = line_bounds(t, pts, huts)
    tt = json.loads(json.dumps(t)); tt['stages'] = [dict(s, reroute=True) for s in tt['stages']]
    full, rides, wps, terr, notes = route_trail(tt, g, huts)
    rd = [(cum[i], cum[i + 1]) for i in range(len(pts) - 1)
          if any(metres(pts[i], r['from']) < 30 and metres(pts[i + 1], r['to']) < 30 for r in g.get('rides', []))]
    lines = []
    for si, s in enumerate(t['stages']):
        a, b = bounds[si], bounds[si + 1]
        old = (b - a - sum(max(0, min(y, b) - max(x, a)) for x, y in rd)) / 1000; new = sum(terr[si].values())
        lines.append('  stage %d: line %.1f km, redrawn %.1f km (%+.0f%%)%s' % (si + 1, old, new, (new - old) / old * 100 if old else 0,
                     '  <-- check' if old and abs(new - old) / old > 0.1 else ''))
    return lines + ['  ' + n for n in notes]

# ---------- trail_geo.json, kept in its own layout (heights on one line each) ----------
def load_geo():
    return json.load(open('data/trail_geo.json'), object_pairs_hook=OrderedDict)

def save_geo(geo):
    tok = {}
    for k, v in geo.items():
        if k != '_note' and isinstance(v, dict): tok[k] = v['heights']; v['heights'] = '@@H_' + k + '@@'
    o = json.dumps(geo, ensure_ascii=False, indent=1)
    for k, v in tok.items():
        o = o.replace('"@@H_' + k + '@@"', json.dumps(v, separators=(', ', ': '))); geo[k]['heights'] = v
    open('data/trail_geo.json', 'w').write(o + '\n')


def main():
    jobs, slugs = sys.argv[1].split('+'), [a for a in sys.argv[2:] if not a.startswith('route_') and a != 'redo']
    T = json.load(open('data/trails.json'), object_pairs_hook=OrderedDict)
    huts = {h['id']: h for h in json.load(open('public/huts.json'))}
    geo = load_geo(); today = time.strftime('%Y-%m-%d')
    trails = [t for t in T['trails'] if slugs == ['all'] or t['slug'] in slugs]
    report = []
    for job, t in [(j, t) for j in jobs for t in trails]:
        g = geo.get(t['slug'])
        print('…', t['slug'], flush=True)
        if job == 'terrain':
            try:
                g['terrain'] = terrain_along(t, g, huts); g['terrain_checked'] = today
                report.append('%s: terrain for %d stages' % (t['slug'], len(g['terrain'])))
            except Exception as e:  # one busy server shouldn't lose the other trails
                report.append('%s: FAILED %s' % (t['slug'], e))
            save_geo(geo)
        elif job == 'vias':
            vias, start, end = vias_from_line(t, g, huts); n = 0
            for st, v in zip(t['stages'], vias):
                if not st.get('via') or 'redo' in sys.argv: st['via'] = v; n += 1
            if not t['stages'][0].get('from_at') and not t['stages'][0].get('from_hut'): t['stages'][0]['from_at'] = [round(start[0], 5), round(start[1], 5)]
            if not t['stages'][-1].get('to_at'): t['stages'][-1]['to_at'] = [round(end[0], 5), round(end[1], 5)]
            report.append('%s: waypoints for %d stages (%s)' % (t['slug'], n, ', '.join(str(len(v)) for v in vias)))
        elif job == 'check':
            try: report.append('%s:\n%s' % (t['slug'], '\n'.join(check_trail(t, g, huts))))
            except SystemExit as e: report.append('%s: FAILED %s' % (t['slug'], e))
        elif job == 'route':
            full, rides, wps, terr, notes = route_trail(t, g, huts)
            line_pts = simplify([(round(p[0], 5), round(p[1], 5)) for p in full])
            cum = [0]
            for p, q in zip(line_pts, line_pts[1:]): cum.append(cum[-1] + metres(p, q))
            samp, j, m = [], 0, 0
            while m <= cum[-1]:
                while j < len(cum) - 2 and cum[j + 1] < m: j += 1
                f = (m - cum[j]) / (cum[j + 1] - cum[j]) if cum[j + 1] > cum[j] else 0
                samp.append((line_pts[j][0] + f * (line_pts[j + 1][0] - line_pts[j][0]), line_pts[j][1] + f * (line_pts[j + 1][1] - line_pts[j][1])))
                m += 100
            new = OrderedDict([('line', encode(line_pts)), ('heights', heights(samp)), ('heights_step_m', 100),
                               ('line_source', OrderedDict([('name', 'OpenStreetMap'), ('url', 'https://www.openstreetmap.org/copyright'),
                                                            ('via', 'Routed on OpenStreetMap paths through each stage\'s waypoints by scripts/trail_lines.py'), ('date', today)])),
                               ('heights_source', OrderedDict([('name', 'EU-DEM v1.1'), ('url', 'https://www.opentopodata.org/datasets/eudem/'), ('step_m', 100)]))])
            if rides: new['rides'] = rides
            new['waypoints'] = wps; new['terrain'] = terr; new['terrain_checked'] = today
            geo[t['slug']] = new
            report.append('%s: %.1f km line, %d stages%s' % (t['slug'], cum[-1] / 1000, len(t['stages']), ''.join('\n  ' + n for n in notes)))
    if {'route', 'terrain'} & set(jobs): save_geo(geo)
    if 'vias' in jobs:
        open('data/trails.json', 'w').write(json.dumps(T, ensure_ascii=False, indent=1) + '\n')
    print('\n'.join(report))

if __name__ == '__main__':
    main()

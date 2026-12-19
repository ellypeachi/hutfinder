#!/usr/bin/env python3
"""Tune the terrain factors in data/time_model.json so our stage times come close to a set of
reference times (Elly, 19 Dec 2026: alpenvereinaktiv.com's, the Alpenverein's own).

The reference times are NOT kept in this repository: it is public, and copying another site's
figures in is what we stopped doing (CLAUDE.md, "Stage figures are our own"). Keep them in a file
outside it and pass its path:

  python3 scripts/fit_time_model.py ~/refs.json          prints the fit, writes data/time_model.json
  python3 scripts/fit_time_model.py ~/refs.json --dry    prints only

refs.json: [{"slug": "berliner-hoehenweg", "stage": 7, "minutes": 600, "url": "https://..."}, ...]
(stage counted from 1, in our direction).

What it fits: one factor per terrain group, multiplying DIN 33466 —
  easy  = other (roads, tracks, paths without a grade) and T1      T2      T3      alpine = T4 and up
The factors are pulled gently towards 1 (no change) so a group with few stages can't swing far.
Only the factors and how many stages they were tuned on go into the repo.
"""
import json, math, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from stage_numbers import stage_figures, din33466  # noqa: E402

GROUPS = {'other': 'easy', 'road': 'easy', 'path': 'easy', 'T1': 'easy', 'unmatched': 'easy', 'T2': 'T2', 'T3': 'T3', 'T4': 'alpine', 'T5': 'alpine'}
NAMES = ['easy', 'T2', 'T3', 'alpine']

def main():
    refs = json.load(open(sys.argv[1])); dry = '--dry' in sys.argv
    T = {t['slug']: t for t in json.load(open('data/trails.json'))['trails']}
    G = json.load(open('data/trail_geo.json'))
    huts = {h['id']: h for h in json.load(open('public/huts.json'))}
    figs = {}
    rows = []
    for r in refs:
        s = r['slug']
        if s not in figs: figs[s] = stage_figures(T[s], G[s], huts)
        km, up, dn = figs[s][r['stage'] - 1]
        terr = (G[s].get('terrain') or [])[r['stage'] - 1] if G[s].get('terrain') else None
        if not terr: print('no terrain yet for', s, r['stage']); continue
        tot = sum(terr.values()) or 1
        share = {n: 0.0 for n in NAMES}
        for c, x in terr.items(): share[GROUPS.get(c, 'easy')] += x / tot
        rows.append((s, r['stage'], din33466(km, up, dn), r['minutes'], share))
    # least squares on log(time), with a pull of weight lam towards factor 1
    f = {n: 1.0 for n in NAMES}; lam = 2.0
    for _ in range(4000):
        grad = {n: lam * math.log(f[n]) for n in NAMES}
        for s, st, din, ref, sh in rows:
            m = sum(sh[n] * f[n] for n in NAMES); e = math.log(din * m / ref)
            for n in NAMES: grad[n] += 2 * e * sh[n] * f[n] / m
        for n in NAMES: f[n] = max(0.5, min(2.0, math.exp(math.log(f[n]) - 0.01 * grad[n])))
    def err(fac):
        out = []
        for s, st, din, ref, sh in rows:
            m = sum(sh[n] * fac[n] for n in NAMES); out.append((din * m - ref) / ref * 100)
        return out
    before, after = err({n: 1.0 for n in NAMES}), err(f)
    print('factors:', {n: round(f[n], 2) for n in NAMES})
    for (s, st, din, ref, sh), b, a in zip(rows, before, after):
        print('%-42s %d  ref %3d min  DIN %+4.0f%%  tuned %+4.0f%%' % (s, st, ref, b, a))
    within = lambda e: sum(abs(x) <= 20 for x in e)
    print('within 20%%: %d -> %d of %d; mean |error| %.0f%% -> %.0f%%' % (within(before), within(after), len(rows),
          sum(map(abs, before)) / len(rows), sum(map(abs, after)) / len(rows)))
    if not dry:
        model = {'factors': {c: round(f[g], 3) for c, g in GROUPS.items()},
                 '_note': ['Terrain factors on DIN 33466 for scripts/stage_numbers.py, by OpenStreetMap sac_scale class (road, path without a grade and T1 share one).',
                           'Tuned by scripts/fit_time_model.py on %d stage times from alpenvereinaktiv.com; those times are not kept here.' % len(rows)]}
        open('data/time_model.json', 'w').write(json.dumps(model, indent=1) + '\n')

if __name__ == '__main__':
    main()

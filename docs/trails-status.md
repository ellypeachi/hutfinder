# Trails: where we left off (taken down 21 Dec 2026)

Elly took Plan a hike and every trail page off the site on 21 Dec 2026: "many things we need to resolve
before putting them live again". Nothing was deleted. This file is the record of what was built, what
went live and when, what was decided, and what is still open.

## What's off the site, and how to bring it back

- **Plan a hike stays** in the menu. Its page (`/<lang>/hikes/`, now in all five languages) says only "Coming
  soon: plan your hut-to-hut hike :)" in Elly's font Hutfinder Hand (Elly, 21 Dec).
- **`SHOW_TRAILS = false`** in `src/features.js` takes down:
  - Plan a hike's trail list and filters, and the 26 trail pages (`/en/hikes/<slug>/`, 52 pages)
  - Plan a trip (`/en/plan/`), its booking page (`/en/plan/book/`) and `plan.json`
  - the trail cards and "Plan a custom trail" box on hut pages
  - the trails in sitemap.xml
  These addresses now return 404.
- **`SHOW_GRADES = false`** in `scripts/build_hut_pages.mjs` (since 21 Dec, before the takedown): stage
  ratings (blue, red, black) and rope / glacier notes stay hidden even when the trails come back.
- **To bring the trails back:**
  1. Set `SHOW_TRAILS = true`.
  2. Restore the imprint's "Hiking routes and safety" section (English and German), its purpose sentence
     ("Its trail pages help you plan a hut-to-hut hike…") and the Contents line's link to `#safety`, all
     from commit b46400d (`imprint/index.html`). The text is also in the project doc
     `claude/safety-liability-draft.md`. Each trail page's summer note links to `#safety` / `#sicherheit`.
  3. Rebuild, check, and resubmit the sitemap in Search Console.

## Code and data (all kept)

- `data/trails.json`: 26 trails, 142 stages. Per stage:
  - `via` waypoints, plus our own km, heights and times
  - `grade` / `grade_source` (object or list; the hardest part wins)
  - `alpine` / `alpine_source` / `alpine_note`
  - `notices` (closures, from official sources only), and sources
- `data/trail_geo.json`: each trail's line (OSM) and heights (EU-DEM, every `heights_step_m`).
- `data/hut_links.json`: walks between nearby huts for Plan a trip, graded by OSM `sac_scale`.
- `.github/workflows/trail-lines.yml` with `.github/trail-lines-run.json`: draws a trail's line through
  its `via` waypoints, measures the stages and commits to the branch.
- Client: `src/trailpage.js`, `planpage.js`, `planmap.js`, `hikespage.js`, `bookpage.js`, `profile.js`;
  `src/hutpage.js` loads them by page.
- Design canvas "Hut Treks Concepts" (claude.ai artifact e7612a47-2260-4f2b-a71a-37366011067b): A1 Plan a
  hike, A2 trail page, B1 hut page, B3 Plan a trip, C/C2 booking.
- Project docs: `claude/hut-treks-concepts.md`, `claude/feature-requests-spec.md`,
  `claude/safety-liability-draft.md`, `claude/trails-status-dec-2026.md` (this file).

## What went live, and when

| Date | Live on main |
| --- | --- |
| 15–16 Dec | 26 trail pages, most "not yet indexed", with village nights where the guides use them; Plan a custom trail; huts OSM tags as hotels or restaurants added (Rudolfshütte, Wallackhaus, Hochkarschutzhaus, Steinerhaus) |
| 18 Dec | Plan a trip (B3) at `/en/plan/`, with walks to huts near the trails; booking page (C/C2); hut pages: popular trails or Plan a custom trail (B1); the menu on every page; rope and glacier notes; Dachstein detour notice |
| 19 Dec | Our own figures: km and heights on the OSM line with EU-DEM; terrain-aware DIN 33466 times tuned on 23 alpenvereinaktiv stage times; trail lines pipeline; Austria's own ratings in place of the T-scale |
| 20 Dec | Stage plans and ratings from official sources, with no stage rated by Bergwelten any more. Kept black: Gosaukamm 2 (gosautal.net, alpenvereinaktiv) and Karnischer 1, 2, 4, 6 (nassfeld.at). Also: summer-only calendars and banner; Free beds this weekend off in winter; Plan a hike main-season note; English trail names on pills; winter rooms not counted as free beds; main season from mid-May; summer nights kept past the 120-night window, with each hut's `until` |
| 21 Dec | Ratings and rope/glacier notes off (`SHOW_GRADES`); a summer note under each trail's figures; imprint "Hiking routes and safety". Then the takedown (`SHOW_TRAILS`), with that imprint section removed again; Plan a hike became "Coming soon" in five languages, in Elly's font |

Still live and not trail-specific:
- calendars that only offer 1 May to 30 October
- the off-season banner
- Free beds this weekend off in winter
- winter rooms not counted as free beds
- summer nights past the window ("Availability not published yet" past a hut's `until`)

## Open before the trails go live again

1. **Difficulty.** Show ratings again or not (liability). The model is kept (below), and `SHOW_GRADES`
   brings it back.
2. **Hazard boxes** per stage: highest point, cables, early-summer snow, variants to avoid, "ask the
   hut about conditions". There's a mockup on Wiener Höhenweg 4 (20 Dec). It waits for the same decision.
3. **Summer note and the imprint safety section:** restore them (see above).
4. **Wiener Höhenweg:**
   - The path 713 notice (stage 5) is written but not added.
   - alpenvereinaktiv marks stages 2 and 5 and the overview "closed (path closure)" without saying what.
   - The Glorer Hütte says it has been closed since 27 Sep 2026 (goods cableway defect). Check in spring.
5. **Highest point:** for a named point, the official height or our measured one? Hornscharte: 2,958 m
   official, 2,937 m on our line (the DEM flattens narrow notches). Proposed: the official height for a
   named point.
6. **Vorarlberg's 4th trail (Lechquellenrunde):** paused by Elly on 20 Dec. Notes below.
7. **Launch steps never done:** region pages linking their trails, and indexing (most trails had
   `indexed: false`).
8. **Liability:** before Hüttenfinder earns money (ads, affiliate links), have a lawyer read the
   imprint.
9. **"Not online" nights** (added 21 Dec, after the trails came down): availability.json now keeps
   serviced nights with no beds online in `offline`, not in `days`. Plan a hike, Plan a trip and the
   booking page (src/hikespage.js, planpage.js, bookpage.js, trailpage.js) still read only `days` and
   `knownUntil`, so they'd treat those nights as closed. Use `notOnline` / `unknownWhy` from src/avail.js
   there before bringing them back.

## How ratings and hazards were done (kept for a rebuild)

- **Colour per stage:** Austria's own scale, blue (leicht), red (mittel), black (schwer).
  - Sources, in this order: the valley's tourist office, the regional tourist board, alpenvereinaktiv
    whole-round tours, Alpenverein brochures and flyers.
  - Bergwelten's T-scale only where none of them rates the stage (T1 blue, T2–T3 red, T4+ black).
    Elly wants Bergwelten quoted as little as possible.
  - Each colour has a `grade_source`: name, url, what it says, date checked. It may be a list, and the
    stage takes its hardest part.
  - Name each source by its own domain: the sources line keeps the last URL per name.
- **Rope / glacier:** `alpine` (`['rope']`, `['glacier']`) with `alpine_source` and an optional
  `alpine_note` ("Rope-secured sections over the Hornscharte; the other way crosses the Gößnitzkees
  glacier").
- **Routed walks** (Plan a trip, hut_links): OSM `sac_scale`.
- **Hazard boxes** (planned): a fixed list, each line from an official source:
  - the highest point
  - steel cables (where)
  - early-summer snow over cables, with crampons, ice axe and helmet
  - a variant to avoid
  - "Ask the <start hut> about conditions before you set out" on stages with cables, a glacier or a high
    point

  Shown all year: the sources give no end date for the snow.
- **Ratings apply in good summer conditions:** dry, snow-free paths and clear visibility (alpenverein.de;
  Alpenverein München & Oberland). Hence summer-only and the summer note.

## Wiener Höhenweg (research 20–21 Dec)

**Stage 4, Adolf-Noßberger-Hütte to Elberfelder Hütte over the Hornscharte.** Sources: alpenvereinaktiv
stage 4 (tour 12155731, DAV Panorama editorial team) and the multi-day overview (tour 12155254):
- The Hornscharte, 2,958 m, is the trail's highest point and its "Schlüsselstelle" (crux).
- Steel cables on the last climb into the Hornscharte and on the way down the other side, over boulders.
- "Vor allem im Frühsommer sind die Stahlseile an der Hornscharte mitunter noch lange unter dem Schnee
  begraben": in early summer the cables can stay under snow for a long time.
- Depending on conditions, crampons and an ice axe can help, and a helmet against rockfall.
- "Unbedingt an der Adolf-Nossberger-Hütte nach den aktuellen Verhältnissen erkundigen": be sure to ask at
  the hut about current conditions.
- The Hornkees is passed above its ice, over boulders and scree.
- The Klammerscharte variant is steeper, crosses the Gößnitzkees glacier and has rockfall. The guide
  takes the Hornscharte as the less problematic way.
- Rating on alpenvereinaktiv: mittel (red). Elly's "T3+/T4" isn't from an official source.
- Komoot (highlight 2981511) and hikr.org (post 164814) are user posts: we use them to know what to look
  for, never as sources.

**Mockup texts** (20 Dec, not built):
- EN: "Highest point: Hornscharte, 2,958 m" · "Steel cables on the climb to the Hornscharte and on the way
  down" · "In early summer the cables are often still under snow: you may need crampons and an ice axe,
  and a helmet against rockfall" · "Stay on the Hornscharte route: the way over the Klammerscharte crosses
  the Gößnitzkees glacier and has rockfall" · "Ask the Adolf-Noßberger-Hütte about conditions before you
  set out."
- DE: "Höchster Punkt: Hornscharte, 2.958 m" · "Stahlseile im Aufstieg zur Hornscharte und im Abstieg
  danach" · "Im Frühsommer liegen die Seile oft noch unter Schnee: Steigeisen und Pickel können nötig sein,
  ein Helm schützt vor Steinschlag" · "Bleib auf der Route über die Hornscharte: Der Weg über die
  Klammerscharte quert das Gößnitzkees und ist steinschlaggefährdet" · "Frag vor dem Aufbruch bei der
  Adolf-Noßberger-Hütte nach den Verhältnissen."

**Stage 5, path 713 (notice, not added).** The Glorer Hütte's own website (glorer-huette.at), confirmed by
the Nationalpark Hohe Tauern blog (hohetauern.at, "Wiener Höhenweg Weg 713 Wegsperrung mit Umleitung"):
the old path from the Peischlachtörl along the west side of the Kasteneck is permanently closed after
rockfall and landslides; go over the Eselsteig or straight over the Kasteneck. Our line already goes over
the Kasteneck.
- EN: "Path 713 between the Peischlachtörl and the Glorer Hütte (stage 5) is permanently rerouted after
  rockfall and landslides: take the Eselsteig or go over the Kasteneck, as our line does."
- DE: "Der Weg 713 zwischen Peischlachtörl und Glorer Hütte (Etappe 5) ist wegen Stein- und Hangrutschungen
  dauerhaft umgeleitet: Geh über den Eselsteig oder über das Kasteneck, wie unsere Linie."

## Lechquellenrunde (Vorarlberg's 4th trail, paused 20 Dec)

Stages from the DAV brochure (alpenverein.de, "Lechquellenrunde-Broschuere", 6 Etappen):
1. Landsteg bus stop (between Schoppernau and Schröcken; 47.265392, 10.0669897) – Schandelstobel –
   Schadonapass – Biberacher Hütte (n925572227, HRS 222). About 800 m up, 2¼ h.
2. Biberacher – foot of the Rothorn – Litehütte – Untere/Obere Alpschellaalpe – Gamsbodenwanne – Göppinger
   Hütte (w151571078, HRS 183). 880 m up, 480 m down, 5 h.
3. Göppinger – Steinmayerweg – Östlicher Johanneskopf (2,400 m) – Johanneswanne – Oberes Johannesjoch –
   Schönbühel – Klesenzajoch – Formarinalpe – Formarinsee – Freiburger Hütte (w121901087, HRS 97).
   200 m up, 500 m down, 5½ h. The brochure calls it a "schwierigen Bergweg", with "gesicherte
   Felsabsätze" on the descent to the Formarinalpe.
4. Freiburger – south of the Formaletsch – Steinernes Meer – Gehrengrat (2,439 m) – Dalaaser Schütz –
   Spullersee (north dam) – Ravensburger Hütte (w175730186, not online). 730 m up, 720 m down, 5 h.
5. Ravensburger – Stierlochjoch – Madlochjoch (2,437 m) – Zürser See – Zürs – Trittalpe – Pazieltal –
   Krabachjoch – Stuttgarter Hütte (w297173189, HRS 192). 1,080 m up, 720 m down, 5½ h.
6. Stuttgarter – Rauhekopfscharte (2,415 m) – Monzabonjoch – Rüfikopf top station (47.201932,
   10.166716), then the Rüfikopfbahn down to Lech. About 2½ h.

Ratings found (official):
- Whole round: "mittelschwer" in the DAV Ravensburger and Stuttgarter hut flyers.
- Stage 3: "difficult" on lechzuers.com ("Over the Steinmayerweg to the Göppingen hut").
- Stage 4: "schwer" on lechzuers.com ("via Gehrengrat to the hut Ravensburger").
- Stage 6: "mittel" on lechzuers.com ("Stuttgarter Hütte").
- Stage 2: the walsertal.at tour is rated hard, but it goes via the Braunarlspitze, not our way.
- Not found yet: stages 1 and 5, and an English name.

## Other decisions from the chats (20–21 Dec)

- **Summer only:**
  - `src/season.js`: SUMMER is 1 May to 30 October; MAIN is 15 May to 30 September. Elly: most huts are
    open from mid-May.
  - Hüttenfinder doesn't cater to winter mountaineering, and winter rooms aren't promoted.
- **Plan a hike wording** (Elly): never "the other 2 huts"; "check availability with the hut directly".
- **Official sources before Bergwelten,** always (Elly, 20 Dec).
- **Map border tiles (21 Dec):** labels just over the border showed as white ghosts.
  - Elly chose "push but sharp": sharp tiles everywhere, with labels that run over the border kept whole,
    with their outline. Live since 21 Dec (src/tileMask.js on a worker); the retina fix of 21 Nov stays.
  - The plain fix (standard tiles at the border, softer) is on branch `map-border-tiles`, not used.

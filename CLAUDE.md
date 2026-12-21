# Hüttenfinder — working notes for Claude Code

Hüttenfinder (www.hutfinder.at) lets people find Austrian alpine huts by live bed
availability, then book directly. 1,524 huts. The point of difference is
booking-first: filter by free beds, region and room type, then go straight to
the booking page. Other sites don't offer that.

## Run it

- `npm run dev`: local dev server. Add `-- --host` to open it on a phone on the same wifi.
- `npm run build`: production build into `dist/`.
- `npm run lint`: there are pre-existing findings. Don't add new ones.
- Hut and region pages: `npm run build && node scripts/build_hut_pages.mjs && npx vite preview`,
  then open `/de/hut/<slug>/` or `/en/tyrol/`. They don't exist under `npm run dev`.

Stack: React 19, Vite 8, react-leaflet 5, plain CSS. Map tiles come from
basemap.at inside Austria and OpenStreetMap outside it.

## Where things are

| Path | What |
|---|---|
| `src/App.jsx` | Almost all the UI: filters, list, hut modal, layout. Styles are mostly inline. |
| `src/i18n.js` + `src/strings/<code>.js` | Every visible string, one file per language. `src/I18nProvider.jsx` holds the choice, `src/LanguageMenu.jsx` is the control in the header. |
| `src/MapPanel.jsx` | The Leaflet map. Pins are canvas `CircleMarker`s (`preferCanvas`). |
| `src/DateRange.jsx` | The shared check-in/check-out calendar. |
| `src/tokens.css` | Design tokens, base styles, and the accessibility helper classes. |
| `src/map.css` | Leaflet chrome in the house palette. Must load **after** Leaflet's CSS. |
| `public/huts.json` | The hut dataset. |
| `public/hut_texts.json` | The huts' own descriptions per language, written by `scripts/build_hut_texts.py`. Loaded when the first pop-up opens, not with the list. |
| `data/note_translations.json` | Our translations of those descriptions into every site language the hut didn't write itself (nl and cs for most, en, de and fr where missing; Elly, 20 Dec: an English page shows English), each with `src_sha`: the fingerprint of the text it was made from. Hut pages, pop-ups and list pages show ours labelled as ours. |
| `data/hut_note_translations.json` + `scripts/untranslated_notes.py` | Our translations of the huts' booking-form notes ("Note from the hut"), keyed by the SHA-256 of the hut's own text. `fetch_availability.py` adds them to `availability.json` on every run and lists them in `note_ours`, so the heading says "our translation". A note the hut changes shows in its own words until `untranslated_notes.py` lists it and it is translated again. |
| `public/availability.json` | Written by a bot (`scripts/fetch_availability.py`). Never edit by hand. Packed (format 2, Elly 21 Dec: 138 KB → about 40 KB gzipped): each hut's `days` is a list from the file's `from`, one entry a night, 0 when closed; every reader passes the file through `unpack()` (src/avail.js; check_closures.py has `unpacked()`) right after loading it, which also takes the older shape. Besides the free beds it holds each hut's `note`: its message in hut-reservation.org's booking form for its next open night, shown as "Note from the hut" (`noteOf()` in `src/avail.js`). Past its 120 days it keeps the summer nights (1 May to 30 October) hut-reservation.org already shows, and `until`, the last of them (`knownUntil()` in `src/avail.js`). A hut with nothing free in its 120 days gets `later` / `later_beds`: its first free night after them, when hut-reservation.org already shows one, so the pages say "Available from 12.06.2027" (de "Frei ab 12.06.2027") in place of "No open dates in the next months" (`laterOf()` in `src/avail.js`). Such a hut's nights around that date go in `public/availability_later.json` (also bot-written, never by hand; read only by the hut pages' build, never by the app), and its hut page shows the calendar from then, under "Available from 29.04.2027" (Elly, 19 Dec). A hut the booking form calls "not open to reservations" gets no free nights, and nights inside a hand-checked closure are dropped: `closed` ranges in `data/overrides.json`, a season's `closed` gap, or a hut-level `closed_days` (weekdays it takes no overnight guests, e.g. Julius-Seitner-Hütte's Tuesdays and Wednesdays). |
| `src/avail.js` | How a night's free beds are read, shared by the app, the hut pages and `src/regionpage.js`: `[dorm, shared, private, winter room]`. Winter-room nights are nights a hut takes online bookings without a host (hut-reservation.org: "unserviced"); `fetch_availability.py` keeps them in `wr` / `wrcap`. On the hut's own page they count as free beds, never as a room type; the lists leave them out (see Summer hiking only). A hut set to `winter_room_online: false` in `data/overrides.json` (checked by hand: what's sold isn't a place to sleep, e.g. Freschenhaus's emergency shelter) gets none. |
| `src/seasons.js` | A hut's opening season as words, for the card line, the pop-up and the hut page. The seasons themselves are hand-checked in `data/overrides.json` (`seasons`: summer/winter, from, to, and where the hut says so `nights_from`/`nights_to`, `closed_days`, `closed`). |
| `public/photos.json` + `public/photos/` | Hut photos from Wikimedia Commons, served from our own server. `scripts/fetch_photos.py` picks them, then `scripts/download_photos.py` saves them as WebP and adds the `card`/`full` fields. Always run both, in that order: after `fetch_photos.py` alone, no photos show. |
| `imprint/`, `privacy/` | The legal pages, plain HTML (Vite entries in `vite.config.js`, styles in `src/legal.css`). |
| `data/overrides.json` + `apply_overrides.py` | Hand-verified corrections, keyed by hut id. Run `apply_overrides.py` last, after rebuilding `huts.json` (`--check` previews). Fields set here carry `<field>_source: "verified"`, which outranks every other source in the merge scripts. An entry with `"_add": true` holds a whole hut the OSM import can't see (OSM tags it as something else, e.g. Berggasthof Steinerhaus as a restaurant); it's added when its id is missing, so a refresh can't lose it. Then `build_hut_pages.mjs --write-slugs`. |
| `data/hr_mapping.json` | Hut ↔ HRS booking matches. Entries with `verified: true` are kept by `match_huts.py` on re-runs. |
| `scripts/` | Data pipeline: OSM import, HRS matching, availability fetch. |
| `scripts/trail_lines.py` + `.github/workflows/trail-lines.yml` | Draws trail lines through each stage's `via` waypoints and records the terrain along them, on GitHub (it needs the internet and Geofabrik's Austria extract). Started by changing `.github/trail-lines-run.json` on a branch; results land on that branch. Then `scripts/stage_numbers.py` measures the stages. |
| `scripts/check_closures.py` + `.github/workflows/closure-check.yml` | Mondays: reads the websites and booking-form notes of the huts we show with free beds, and opens a GitHub issue (label `closure-check`) with new sentences that mention a closure. It never hides a hut itself: Elly checks, and a real closure goes into `data/overrides.json` as `closed` ranges or `winter_room_online: false`. `data/closure_check.json` remembers what was reported. `--check` previews. |
| `QA/mobile-qa.md` | The mobile QA checklist. Run it the same way every time. |
| `scripts/build_hut_pages.mjs` | One static page per hut in German and English (`/de/hut/<slug>/`), one per region with at least 10 huts (`/en/tyrol/`, `/de/tyrol/`: the address is English in both), three list pages, each linked from its tag on hut pages and in the pop-ups (`/en/huts-with-dogs/` from "Dogs welcome", `/en/huts-with-private-rooms/` from "Private rooms", `/en/free-beds-this-weekend/` from "Free this weekend", which comes and goes with the free beds), the homepage in every language (`/de/`, `/nl/`, `/fr/`, `/cs/`, see Languages), plus `dist/sitemap.xml`. Every hut gets a page; only huts with a photo, a description of their own or contact details are indexed and in the sitemap, the rest are `noindex` until they have one. Runs in `deploy.yml` after the build, so each deploy carries the latest free beds. Text is the `page.*` keys in `src/strings/`. Styles in `src/hut-page.css`, script in `src/hutpage.js` (the map, `src/hutmap.js`, loads only when scrolled near). `hut-template/` is a Vite entry that exists only to name those assets. |
| `src/regionpage.js` | The list pages' script (regions, dogs, private rooms, this weekend), loaded only there: the app's filters on the cards in the page (same rules as `passes()` in `App.jsx`) and the app's hut pop-up. A plain click on a card opens the pop-up; its name opens the hut page. Reads `availability.json`, and `hut_texts.json` when the first pop-up opens. |
| `data/hut_pages.json` | Optional, and not there now: a list of hut ids that limits which huts get a page (it held the ten test huts). |
| `public/hut_slugs.json` | Every hut page's address, so it never changes once it's out. The app loads it to link cards and pop-ups to the pages. `build_hut_pages.mjs --write-slugs` adds new huts; commit the file. |
| `scripts/make_collages.py` | The photo collage on a hut page, made once on a laptop (needs rembg): writes `public/collages/` and `data/collages.json`. Keeps existing collages unless `--force`. Main photos taller than 5:4 (tall or square) are cropped to 4:3, so every collage has the same shape. `data/collage_choices.json` lists the huts Elly wants a close-up for instead of the cut-out. |
| `src/NightLandscape.jsx` + `src/night-landscape.css` | The landscape behind the foot of the list: a live 3D scene in an iframe, or a still picture for reduce-motion, save-data and browsers that can't draw it. It fades in as you scroll and is fully clear by the foot of the page. Text on it (`.hf-on-scene`) switches colour and gets soft fades behind it, so it keeps 4.5:1 on every scene. Which scene a visitor gets is decided in `src/landscapeSky.js`; `?sky=<name>` previews one in `npm run dev` only. |
| `public/landscape.html` | The scene itself: one self-contained page (its own 3D engine, no network, no sound). `noindex` and not in the sitemap. Draws about 30 frames a second at one pixel per CSS pixel, and stops when its parent tells it to (the app does, 4 seconds after the last scroll). Ignores messages from anything but its parent. |
| `public/landscape-stills/` + `scripts/make_landscape_stills.mjs` | One 1200×1000 WebP per scene, the stills above. Run `node scripts/make_landscape_stills.mjs` whenever a scene's look changes, then commit the images. Needs Node 22 and a Chrome-type browser, installs nothing, takes a few minutes. |

## Deploying and git

- **Pushing to `main` puts it live.** `deploy.yml` builds and publishes to GitHub
  Pages on every push to main. Work on a branch, or ask before pushing to main.
- `refresh-availability.yml` commits `public/availability.json` (and `availability_later.json`) about 5 times a
  day. **Always `git pull --rebase` before pushing**, or the push is rejected.
- Elly's flow: stage specific files (never `git add .`) → commit → `git pull --rebase` → push.
  Small, frequent commits with a clear subject line.

## Design system (src/tokens.css)

- Colours: `--cream` page, `--card` panels, `--ink` primary text,
  `--ink-soft` **all** secondary text, `--hair` decorative edges only,
  `--line-control` borders on anything clickable, `--blue` actions and pins,
  `--blue-deep` hover and link text, `--powder` / `--powder-lt` accents,
  `--pine` / `--rust` / `--burgundy` for bed counts (4+ / 1–3 / full).
- Only two text colours. Build hierarchy with size and weight, never a third grey
  or opacity. Faded text is where contrast fails.
- There is **no `--stone` token**. `#9C8B7D` exists only as `--map-pin-muted` in `map.css`.
- Type: Fraunces (display, needs the `fraunces/full.css` import for the SOFT and
  WONK axes) and Figtree (UI). Scale, spacing, radius and motion are all tokens.
- The bed-count colours sit at similar lightness, so they never carry meaning on
  their own. The gauge shape (full / half / empty) and the number do the work.
- Elly has rejected: large hero treatments ("vibe-coded and generic"), tabular
  figures, coloured tile backgrounds, and architecture beyond what's needed.
- The menu, top right on every page: Plan a hike as a link (no "All huts", Elly 21 Dec: the logo goes home), then the language as a **squarish white pill**
  (white fill, no border, 4px corners, drawn 32px tall whatever the tap area; globe + code; light blue on hover).
  Elly, 18 Dec: it should look different from the links, and a bordered box was too much. App: `.hf-langbtn` (LanguageMenu.jsx); static pages: `.hp-lang`.
  The open list's rows line up on the left, under the pill's right edge.
- No `font-variant-numeric: tabular-nums` anywhere (tokens.css explains why).
  `DateRange.jsx` still uses it in two places; those should come out.

## Languages

English, German, Dutch, French and Czech. The site opens in the browser's
language, remembers a change, and sets `<html lang>`.

- **The homepage has an address per language**: `/` (English), `/de/`, `/nl/`,
  `/fr/`, `/cs/`, linked with hreflang in `index.html`. `build_hut_pages.mjs`
  writes all five from `dist/index.html` with their own lang, title,
  description and link preview (the `meta.*` keys), so a search shows each
  language its own text. The address wins over the remembered choice; `/`
  keeps the old detection; switching language changes the address. Hut and
  list pages link home to `/de/` in German.

- **No string in a component.** `const { t, nf } = useI18n()`, then
  `t("pill.all")`. A key missing from a language falls back to English, so a
  half-finished translation still renders a whole page.
- **Plurals** are `{ one, other }` (Czech adds `few`), picked by
  `Intl.PluralRules` from the count passed as `count`.
- **Numbers, dates, month names and weekday initials** come from `Intl`, never
  from a table: `nf()`, `monthName()`, `dowShort()`. German formats dates with
  de-AT (*Jänner*, not Januar) but numbers with de-DE, because de-AT follows
  ÖNORM and groups with a space where Austrian sites write "1.524".
- **Adding a language**: a new `src/strings/<code>.js` with the same keys, then
  a line in `LANGS` and `DICTS` in `src/i18n.js`. Same keys, same
  `{placeholders}` — a script that checks both is in the commit message for
  "Dutch, French and Czech".
- **Register**: German and Dutch are informal (du / je), French and Czech are
  formal (vous / vykání), each following that country's alpine club.
- **Hut types stay German** in every language (Schutzhütte, Alm,
  Jausenstation): that is what is written on the hut and on the map.
- **Region names** are each language's own (Styria, Steiermark, Styrie): the
  `region.*` keys, used by the app and the pages. The data keeps the German names.
- **Czech** avoids `{rooms}` in four sentences, because the word would need a
  different case in each; `src/strings/cs.js` says so at the top.
- The huts' own descriptions are not UI strings: they come from
  `public/hut_texts.json` in the hut's own languages (de, en, fr, it) plus ours
  for every site language the hut didn't write. A text of ours says so under the
  description. The booking-form notes work the same way (`note_ours`).

## Accessibility conventions (pass 9)

- Touch targets: 44px on coarse pointers. Use `.hf-tap` for small controls,
  `.hf-tap-min` for controls with their own layout, `.hf-pill` for filter pills,
  and `.hf-close` for the modal close button. Desktop stays compact.
  An inline `minHeight` outranks these classes, so don't set one.
- Icon-only buttons need an `aria-label`, with the glyph in `aria-hidden`.
- Toggles such as filter pills use `aria-pressed`. `FilterGroup` names each group.
- Overlays (the hut modal, and More filters on a phone) trap Tab with the shared
  `FOCUSABLE` selector, close on Escape, and return focus to their trigger.
- The skip link targets `#results`, or `#hut-map` in Map view. The results list
  is `<main>`; in Map view the map takes that role.
- Text contrast is at least 4.5:1. Use `--ink-soft` for quiet text, not opacity.
- Screen-reader-only text: `.hf-vh`.
- The landscape is decoration: `aria-hidden`, no focus. With reduce-motion on it is a still picture, not the animation.

## Gotchas already paid for

- Leaflet's `.leaflet-touch` and `a:link` selectors outrank normal rules. The
  `map.css` overrides need `!important` **and** must repeat the `:link` variant,
  or they silently lose.
- The map sits in its own stacking context, so Leaflet's z-index 1000 stays
  contained under overlays.
- `position: sticky` inside a `column-reverse` flex container is unreliable. Use
  `column` with `order: -1`.
- Sharp map tiles (src/AustriaTiles.js, every map on a high-DPI screen): a tile wholly inside Austria is basemap.at's
  512px JPEG; a border tile is that JPEG cut to the map the standard PNG draws, **keeping every label whole where it
  runs over the border** (Elly, 21 Dec: no white ghosts, no cut-off text, and keep the sharpness). The cut is
  `cutBorderTile()` in src/tileMask.js, run on a worker (src/tileMaskWorker.js) so zooming stays smooth; it reads the
  tiles' pixels, so they load with CORS (basemap.at allows it). If the pixels can't be read, the tile falls back to
  the standard PNG.
- Leaflet caches the container size. `AutoResize` in `MapPanel.jsx` handles
  height changes that don't come with a window resize.

## Summer hiking only (Elly, 20 Dec; `src/season.js`)

Our routes, grades and rope notes are summer ones: in winter the same trails need winter mountaineering, most
huts are closed, and what's free online is mostly the winter room, which we don't promote.
- Every calendar (homepage `DateRange.jsx`, Plan a hike, trail pages, Plan a trip, the list pages) offers only
  summer nights, `SUMMER` = the first summer opening to the last closing among the hand-checked seasons in
  data/overrides.json (1 May to 30 October in 2026). It opens on the first one and says why under the grid
  (`date.summerOnly`). A winter `start` in a link is ignored.
- Outside `SUMMER` (by today's date): a thin banner on top of every page (`banner.summer`, `.hf-season-banner`;
  the app decides in the browser, the static pages when they're built), and "Free beds this weekend" is off:
  no pill on the homepage, no tag on huts, the page says when it's back, noindex and out of the sitemap.
- `MAIN` (mid-May to the end of September, Elly) is when most huts are open: Plan a hike shows a rust-edged note
  above its heading for a first night outside it, and no line about beds under it.
- The lists never count the winter room as free beds (Elly, 20 Dec: it's a bare room for winter mountaineers):
  the app, the list pages, the weekend page, Plan a hike and their cards read `servicedOnly(rec)` (src/avail.js). A hut whose only free nights in
  the window are winter-room nights gets `later` all the same. The hut's own page still shows its winter-room
  nights, labelled.
- **Never "Available from <date>"** anywhere, and "Next free" only within the bot's 120-night window
  (`nextFreeOf(…, to)` with `windowEnd()`), on cards, pop-ups and list pages (Elly, 21 Dec: we don't know that;
  Adamekhütte shows its whole summer as "full" on hut-reservation.org before its bookings open). The bot keeps
  the coming summer only, never the one after.
- **The hut page's Free beds** (`bedsSection()`, Elly 21 Dec), : one month at a time on every screen, the month's
  name on top with arrows, small (14px, 600: Elly, not big). Nights open in the window: from this month, under the season line. None, but hut-reservation.org shows the coming summer: "Summer 2027 season
  begins from 10 June." in blue (`--blue-deep`: Elly's exception to the two text colours; its first night there) and the calendar from that month. Neither: no calendar, only the
  hut website's dates for the coming season (the season line), else "Closed until next summer; the 2027 dates
  aren't out yet." A night we have no word on shows only its number, never "Closed".
- **A card never shows last summer's dates** (Elly, 21 Dec: "Summer 2026: 13 Jun – 26 Sept" read as this year's).
  When a hut's hand-checked season is over (src/seasons.js, `when === 'past'`), card and pop-up say "Summer 2027 from
  10 June" when hut-reservation.org already shows the coming summer (its first night with beds, free or full:
  `summerStart()` in src/avail.js, the same night as the hut page's blue line), else the card says "Summer 2027:
  dates not out yet" and the pop-up keeps last summer's dates with their year and "Closed until next summer".

## Data rules

- Never default "unknown" to a confident value. It silently corrupts hundreds of
  huts. Every inferred field is labelled as inferred.
- "Not online" is not "Full" (Elly, 21 Dec). hut-reservation.org lists some serviced nights with 0 beds
  offered (`totalSleepingPlaces` 0): bookings not open yet, a rest day, a blocked week. The bot keeps them
  in `offline` ranges, never in `days`; hut pages say "not online" (a dash on a phone, with a note), the
  lists "Not bookable online for these dates" and keep the hut, as for unknown huts (src/avail.js
  notOnline, unknownWhy). Full means beds were offered and all are taken.
- Data changes go through targeted scripts: run `--check` / `--dry-run` first,
  and match on content, not line numbers.
- Don't trust grep counts when comments contain the search term. Check the actual output.
- Never re-run import_osm.py to refresh the data: it writes data/huts.json, and the region
  boundaries it needs were never saved, so it would lose regions, estimated elevations,
  warden labels and bed fixes. Refresh in place with `bash scripts/refresh_huts.sh`, which
  runs every source in the right order and asks before each step.
- Nothing loads in visitors' browsers from another server without `privacy/index.html` saying so first.
  Photos come only from `public/photos/`: don't add a fallback to Wikimedia URLs.

## How Elly likes to work

- Show a mockup before any structural or visual change.
- Explain what a change does before applying it.
- Keep changes small and surgical. Don't over-engineer.
- She gives direct feedback when something is wrong. Take it at face value.
- When she asks for a design rule to be kept, add it to this file in the same change, so it survives a new or summarised session.

## Trails: taken down (Elly, 21 Dec 2026)

The 26 trail pages, Plan a trip, the booking page and the trail cards / "Plan a custom trail" on hut pages are **off
the site**: `SHOW_TRAILS = false` in `src/features.js` (the build reads it through TRAILS and PLAN, the app's menu
directly). Their addresses return 404. **Plan a hike stays in the menu** and its page (`/<lang>/hikes/`, in all five
languages) says only "Coming soon: plan your hut-to-hut hike :)" in Elly's own font, Hutfinder Hand
(`public/fonts/hutfinder-hand.woff2`; `comingSoonPage()` in the build, `page.soon.text`; noindex, not in the
sitemap). The font has English, German and Dutch letters; "á" was added from her own "a" and the accent of her
"é" (21 Dec). Before using it for other text, check every letter is in it (French "ô", Czech "í", "ž" … aren't). Nothing was deleted: the
rules below still describe them for when they come back. **docs/trails-status.md** is the record: what went live
and when, how to bring them back (the switch, the imprint's "Hiking routes and safety" section from b46400d, the
sitemap), what's open before relaunch, the ratings / hazards model, the Wiener Höhenweg research and the paused
Lechquellenrunde. Read it before any trail work, and keep it up to date in the same change.

## Trail pages follow the A2 mockup (don't deviate)

The trail page (`/hikes/<slug>/`, src/trailpage.js) and its booking page copy the "A2 with stages" boards of the
Hut Treks Concepts canvas (MainStages.dc.html, TrekPhoneStages.dc.html): wording, sizes, colours and order.
Before styling anything new there, find the nearest thing on those boards and copy it.
- Warning boxes (night taken out or swapped: rust edge; night full or closed: burgundy edge) use A2's sentences,
  except a closed night, which names the hut: "Starkenburger Hütte is closed that night." Then the suggestions as
  full-width buttons with a second line. **In the full-night box the first suggestion is blue (`.hp-gap-go`), the
  rest outlined (`.hp-fix-skip`)**, so it has exactly one blue button. New kinds of suggestion (another hut, a
  different finish) join the same list; they never get a style of their own. "Undo: put X back" is always outlined.
- A night that doesn't work (closed, full, too few spots) has a small burgundy "!" in front of its words on the hut
  card ("! Closed that night"). The burgundy box under it only appears when there's a way out to offer; with
  none, there's no box.
- "Sleep at X instead" is A2's swap: it puts the hut off the trail in the trip for that night (`&alt=` in the
  address), and the list, map pins, profile and booking page follow. A rust box under it says "Instead of
  Starkenburger Hütte." (a different finish adds where the trip ends) with "Undo: put Starkenburger back".
- Add night, Review and book and the lines under them start at the cards' left edge, not the timeline.
- Hut cards in the list: photo, name, height and club, free spots. No bed count. Opened: the free spots by room
  type, then "Hut page ›" and "Website" where the hut has them. No shower, dogs, half board, hut note or call.
- The map card: photo, night and date, name, height, the walk there. No club. On a phone a tap on the pin or on
  the hut's name label opens it (no hover there). Suggested huts' names are placed with the trail huts' names,
  so no label covers another or a pin.
- German names huts in full in the boxes ("Bremer Hütte dazwischen einfügen"); English keeps short names
  ("Add Bremer in between"). The profile and map labels stay short in both.
- The booking sentence under the trail's name stops after "…take bookings on hut-reservation.org."
- A night inside a closure checked by hand (`closed` in data/overrides.json, a hut's own or a season's gap) is
  closed on the trail page and Plan a hike, also past the 120 days of free beds (`inClosure()` in src/avail.js).
  E.g. the Nördlinger Hütte, shut for renovation from 1 September 2026 to June 2028.
- A closure that is a renovation (`"closed_reason": "renovation"` in data/overrides.json) with a known end says
  so wherever its nights or "next free" show: "Closed for renovations till June 2028" / "Wegen Renovierung
  geschlossen bis Juni 2028" (Elly, 16 Dec): the month after the range ends (`renovationOf()` in src/avail.js).
  Check the hut's own website for the dates first.
  E.g. the Nördlinger Hütte, shut for renovation from September 2026 to the 2028 season.
- Trails go on the site even when some huts don't book online (Elly, 16 Dec). The chips under the booking
  sentence then say "3 huts bookable online" and "2 huts to contact directly" ("Hütten direkt anfragen"); with
  none online, "Contact each hut directly". All online: "All 7 huts bookable online" ("Both huts" for two).
- A night in a village (data/trails.json `villages`, "village:<key>" in `huts` and the stages, e.g. the Dachstein
  Rundwanderweg's Bad Mitterndorf, Hallstatt and Bad Goisern) gets a card like a hut's (Elly, 16 Dec, option A):
  name, "Village · 806 m", "Guesthouses and hotels in the village", opened "Places to stay ›" (the tourist board's
  page). It never counts as a hut: "2 of the 4 huts", a chip "3 nights in villages", "4 nights in huts, 3 in
  villages", and on the booking page "book a guesthouse or hotel there yourself".

- "Rope-secured sections" and "Glacier crossing" follow the grade on a stage's line (trail page, planner rows and
  options) only where a guide we read says so (Elly, 18 Dec): `alpine`, `alpine_source` (and `alpine_note` when the
  guide offers two ways) on the stage in data/trails.json, `alpine` on a routed walk in data/hut_links.json. The
  sources line names them ("rope and glacier sections"). No guide, no words: never infer it from OSM tags.

- Stage figures are our own (Elly, 19 Dec): `scripts/stage_numbers.py` measures km, ↑ and ↓ on the trail's line in
  data/trail_geo.json (OpenStreetMap + EU-DEM, taxi/lift/ferry `rides` left out) and times by DIN 33466, the
  Alpenverein's formula, times a terrain factor: the km-weighted mean over what the stage walks on (OSM sac_scale
  along the line, the trail's `terrain` in trail_geo.json) of the factors in data/time_model.json. The factors are
  tuned by `scripts/fit_time_model.py` on alpenvereinaktiv.com's stage times, which stay outside this public repo.
  Where alpenvereinaktiv.com's time for the same stage is still more than 20% off, the stage keeps that time with a
  `time_source`. Never copy another site's figures in: Bergwelten and the rest are what we check
  against. A stage with `"numbers": "pending"` keeps its published figures only until its line follows the route.
  A stage's line follows the official route: route it on OpenStreetMap paths through every place the guide's
  description names (huts, saddles, villages, lakes), in order — the shortest path alone skips detours and summits.
- **Adding a trail scales by data, not by hand** (Elly, 19 Dec): put the trail in data/trails.json with its huts and,
  on every stage, `via`: the places its guide's description names, in order (names, or `{"name", "at"}` where a name is
  ambiguous, or `{"ride", "from", "to"}` for a taxi, lift or ferry, or a bare `{"at"}`: a point on the checked line where
  no named place is near enough to keep the route from cutting a corner); `from_at` / `to_at` where the trail starts or ends
  at a place. Then on a branch set `.github/trail-lines-run.json` to `{"job": "route", "trails": "<slug>"}` and push:
  the "Trail lines" action (scripts/trail_lines.py, on Geofabrik's Austria extract) draws the line through the
  waypoints, adds heights and terrain, measures the stages and commits to that branch. Check the map and the figures
  against the guide (the waypoints it used are in trail_geo.json), then merge. `{"job": "terrain"}` refreshes only
  the terrain of existing lines. The 26 trails of 19 Dec got their `via` from their checked lines (`vias`), and `check`
  redraws a trail through its `via` and compares the km without writing anything: run it after changing a `via`. Nothing in that action ever pushes to main.
- **Ratings and rope / glacier notes are OFF the site (Elly, 21 Dec: to be safe on liability).** `SHOW_GRADES = false`
  in scripts/build_hut_pages.mjs hides them everywhere: the stage lines ("Intermediate · Rope-secured sections"), the
  sources line, Plan a trip / B3 and the page scripts' strings. Keep collecting and keeping the data exactly as below
  (`grade`, `grade_source`, `alpine`, `alpine_source`, `alpine_note`, hut_links `grade`) so they can come back by
  flipping the switch, but show none of it until Elly says so. Hazard boxes (cables, snow, variants: the Wiener
  Höhenweg 4 mockup of 20 Dec) wait for the same decision. Each trail page instead has, under its figures, all year:
  "Walking times and the route are for summer, on dry, snow-free paths…" linking to the imprint's "Hiking routes and
  safety" (#safety, German #sicherheit), which says Hüttenfinder doesn't rate difficulty. Change those together.
- Sources on trail pages (Elly, 20 Dec): official sources first for the stage plan (`stages_source`), the colours and
  rope/glacier warnings — alpenvereinaktiv.com, Alpenverein brochures and articles, the regional tourist boards
  (tirol.at, kaernten.at, steiermark.com, salzkammergut.at, wieneralpen.at, montafon.at …). Bergwelten only where none
  of them covers it. `alpine_source` may be a list when the rope and the glacier come from different sources.
  Check the valley's own tourist office (gosautal.net, nassfeld.at …) and alpenvereinaktiv.com tours of the whole round
  before Bergwelten: Elly wants Bergwelten quoted as little as possible (20 Dec). A whole-round official rating beats
  Bergwelten's rating of the stage. `grade_source` may be a list when two official pages cover a stage's parts; the
  stage takes the colour of its hardest part.
- Stage colours (Elly, 19 Dec): Austria's own rating first — the regional tourist board or alpenvereinaktiv.com
  (leicht blue, mittel red, schwer black) — and only where none rates the stage, Bergwelten's T-scale: T1 blue, T2–T3 red,
  T4+ black. Bergwelten's "schwer" alone is T3, not black. Each stage keeps its `grade_source` (name, url, what it says);
  the sources line lists them. Kept on purpose (Elly, 20 Dec): Gosaukamm 2 black per gosautal.net and
  alpenvereinaktiv.com, though salzkammergut.at's BergeSeen D3 rates it mittel; Karnischer Höhenweg 1, 2, 4 and 6 black per nassfeld.at. Routed walks (data/hut_links.json): OSM sac_scale the same way, a guide's rating where known.

## Plan a hike (`/en/hikes/`, src/hikespage.js) follows the A1 board (Treks.dc.html)

- Every trail in data/trails.json gets a card; adding a trail is data, not code. All trails launch together
  (Plan a hike, its trails and the custom-trip planner B3), until then everything is `noindex` and unlinked.
- No region picked: the first cards are the top trail (`rank`) of Salzburg, Tyrol, Upper Austria and Styria,
  in that order. A region picked: its top trails by rank. 4 cards on a wide screen, 3 on a phone, then "Show all".
- **Always 4 cards on a wide screen, 3 on a phone** (then "Show all"), so the page never looks empty: the trails
  with beds for the group every night first, then the others, most nights with beds first. A night only counts
  against a trail when it's known to be full or closed (unknown isn't no).
- The heading reads "Popular trails in Austria" (or the regions picked: "in Tyrol", "in der Steiermark"). Under it,
  once the first night's beds are published (and only in the main season, see Summer hiking only), counting only
  trails known to have beds every night: a hut that doesn't publish its beds leaves the trail out (Elly, 20 Dec): "2 trails have mountain huts with beds for 2 every night from Mon 12
  Jul.", or, when none does, "These trails have huts with free beds on Mon 12 Jul." Otherwise no line, and no
  "free beds show from …" text anywhere (not under the heading, not on the cards).
- A card with huts that don't book online says "2 of the 3 huts don't book online: check availability with them
  directly", or "These huts don't book online: …" when none does (never "the other" huts); not at all for a first
  night outside the main season (Elly, 20 Dec).
- Trail names on pills and tags (Plan a trip's "Around the Gosaukamm, stage 2") are English on English pages
  (`name_en`); titles and the H1 keep the trail's German name (Elly, 20 Dec).
- Filters: First night, People, Nights and Room type in one row; Region under them.
- Plan a custom trail is A1's blue panel (on a phone: heading, framed photo, search). Picking a suggested hut
  fills the field with its name; "Start trail from here" then starts from it. The search shows no count
  ("4 huts with beds match"), only "No hut with beds matches …". "Or start from a hut with beds for 2 on …" and
  five huts always show; with no published first night it's "Or start from one of these huts". The huts there
  are the ones Plan a trip has walks from, and each opens Plan a trip from that hut with the first night, group
  and room types picked here.
- With nights picked, a longer trail is cut to that many (the stretch closest to the first night, then the most
  room); trails with huts that aren't online only show whole.

## Plan a trip (`/en/plan/`, src/planpage.js + src/planmap.js) follows the B3 boards (MapPlanner.dc.html)

- Start at a hut, then pick each night from "Where will you sleep?": a rest day first, then the huts a day's walk
  away, nearest first, each with its free spots that night for the group and the room types. The list, cards,
  boxes and buttons are the trail page's (A2), so the trail-page rules above hold here too.
- The walks come from `dist/plan.json`, built by `planData()` in scripts/build_hut_pages.mjs: the trails' own stages
  between two huts (published km, time, up, down in the trail's direction; the other way the time is DIN 33466 and
  says "about"), and `data/hut_links.json`: walks routed along OpenStreetMap's paths between a trail's hut and a hut
  with beds within 8 km (Elly, 16 Dec: bookable online or not, as long as it's a day's walk). Their km, up and down
  come from the route and EU-DEM, their time is DIN 33466, so always "about". A walk over 8 hours one way isn't
  offered that way. Huts on the same trail aren't linked past each other.
- The whole trip lives in the address (`#huts=w1,w2,w2&start=…&end=…&people=…&rooms=…`); a hut twice in a row is a
  rest day. "Review and book" opens the booking page with the same `#huts=`.
- × takes a night out. When the huts either side have no walk between them, the row says "No trail from A to B
  in a day" and offers the huts that join them ("Sleep at X in between") and "Undo: put X back".
- On the map the trip is the solid blue line with numbered pins; from the last night's hut a dashed line runs to
  each hut on offer, under the trip's line.

- "Where will you sleep?" options are B3's cards exactly (MapPlanner.dc.html, MapPlannerPhone.dc.html): **no photo**;
  name, facts, the trail as a light-blue pill, spots; "Add night 2" on the right ("Add" on a phone).

- Each hut's nights are known up to `knownUntil()` (src/avail.js): the bot's 120-night window, or the hut's
  `until` when hut-reservation.org already shows its summer further on (the bot keeps those summer nights). A
  night past it says "Availability not published yet", with the note "Some huts don't take online bookings for
  these nights yet: each hut opens its summer bookings at its own time." Never a guessed date: "Availability
  will be published on 29 Jan" was our window's date, not the hut's, and showed for Hofpürglhütte while it
  already took bookings for 27 May (Elly, 20 Dec). On the homepage and region lists such a hut is unknown for
  those dates, never full: it stays, with the unlisted huts, saying so. A hut that doesn't publish: "Ask the hut
  about availability".
- **Avoid "free beds" in new copy** (Elly, 18 Dec: it sounds weird). Say "availability", or "spots free" for a
  count. The Plan a hike pages' visible copy no longer uses it (19 Dec); page titles, meta descriptions and the hut pages still do, and change only when Elly decides (they're search phrases).
- A trail's heads-up (a closed section, a detour) goes under its description only from an official source
  (`notices` in data/trails.json, with source, date checked and `recheck`); none from forums or hearsay.

## The booking page (`/en/plan/book/`, src/bookpage.js) follows C and C2 (Trip.dc.html, TripContact.dc.html)

- H1 "Your trip: <trail>", the dates, nights and people under it; "Copy trip link" and "Add to calendar" (a .ics
  made in the browser, one all-day event per night) on the right. Then two columns: "Book night by night" and
  the aside (progress card with a bar per night, "Before you book", "This plan is saved in its link only").
- Each night is its own card: photo (a house icon without one), "Night N · date", the hut, free spots now (or
  "Free beds not online" with a dashed circle) and the price line, the action on the right: "Book on
  hut-reservation.org", or for a hut not online "Call <number>" and/or "Email the hut" (blue when it's the only
  one), or the "Booked" pill once ticked. Under it what to enter or ask for, then "Mark as booked".
- A night that doesn't work (closed, full, too few spots) gets the burgundy 2px edge, the "!" on its line and a box
  with what's wrong, the hut's number and "Change the plan" (back to the trail or planner). No made-up prices: the
  line points to the hut's page or website.

## Decisions already made (don't reopen unless asked)

- Map pins stay on canvas, so they aren't keyboard-focusable. The list is the
  keyboard route to the same huts.
- Pin clustering is deferred until after live testing.
- Scroll-wheel zoom behaviour and marker re-render performance on hover are accepted as they are.
- On a phone the page is one scroller: the view toggle and map are pinned above
  the list. The draggable bottom sheet was removed.
- Unknown isn't no. Huts that don't publish room types or free beds (not bookable online) are "Unlisted": they stay in the results when a room
  type or dates are picked, in a section after the known matches. Only huts known not to match drop out. Attended huts filter with Serviced.
- The landscape's cream and deep-brown text colours, its text shadows and the soft fades behind the notes and footer are a deliberate exception to the two-text-colour rule: the scene is photographic, so the usual greys can't reach 4.5:1 on it.
- Visitors can't choose a landscape scene. It comes from their own clock and calendar (`src/landscapeSky.js`, the rule is written at the top of it): sunrise 05:00 to 08:59, day to 16:59, sunset to 20:59, night after. Snow replaces the day scene from December to March. On about one day in five (picked from the date, so everyone sees the same) rain replaces it, and from June to August a storm from 14:00 to 21:00. It is decoration, not a forecast, and nothing is looked up. `?sky=<name>` previews any scene in `npm run dev` only.
- Battery comes first for the landscape: it draws only while someone is scrolling, at about 30 frames a second. No sound, ever, and nothing loads from another server.

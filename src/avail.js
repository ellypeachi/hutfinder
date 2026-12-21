/* Free beds per night, the same for the app (src/App.jsx), the hut and list
   pages (scripts/build_hut_pages.mjs) and their script (src/regionpage.js).

   availability.json keeps a hut's serviced nights in `days`, as
   [dorm, shared, private] free beds. Some huts also take online bookings on
   nights without a host: hut-reservation.org calls them "unserviced", and in
   practice it is the winter room. Those nights are in `wr` as one number, the
   free beds, and `wrcap` is how many beds that room has.

   Here both become one array per night, [dorm, shared, private, winter room]:
   a serviced night has 0 in the winter room, a winter-room night 0 in the
   rest. A night in neither is closed (null). A room-type filter only ever
   looks at its own index, so the winter room never counts as a dormitory or a
   private room. */

import { firstSummerNight, SUMMER } from './season.js'

export const WINTER = 3

/* availability.json comes packed (format 2, scripts/fetch_availability.py): a hut's `days` is a list from
   `from`, one entry a night, 0 for a closed one. Every reader passes the file through here once, right
   after loading it, and gets `days` as { "2027-07-15": [dorm, shared, private] } again. A file in the older
   shape (a browser's cached copy, or before the bot's first run in the new one) passes as it is. */
export function unpack(avail) {
  if (!avail || avail.format !== 2 || !avail.huts || !avail.from) return avail
  const recs = Object.values(avail.huts)
  const len = recs.reduce((m, r) => (Array.isArray(r.days) && r.days.length > m ? r.days.length : m), 0)
  const t0 = Date.parse(`${avail.from}T00:00:00Z`)
  const iso = Array.from({ length: len }, (_, i) => new Date(t0 + i * 86400000).toISOString().slice(0, 10))
  for (const r of recs) {
    if (!Array.isArray(r.days)) continue
    const days = {}
    for (let i = 0; i < r.days.length; i++) if (r.days[i]) days[iso[i]] = r.days[i]
    r.days = days
  }
  return avail
}

export function bedsOn(rec, d) {
  if (!rec) return null
  const a = rec.days && rec.days[d]
  if (a) return [a[0] || 0, a[1] || 0, a[2] || 0, 0]
  if (rec.wr && d in rec.wr) return [0, 0, 0, rec.wr[d] || 0]
  return null
}

/* The same record without its winter-room nights, for the lists (the app, the list pages and their
   cards): the winter room is a bare room without a host, for winter mountaineers, and Hüttenfinder is for
   summer hiking (Elly, 20 Dec), so the lists don't count it as free beds. The hut's own page still shows it. */
export const servicedOnly = (rec) => (rec && rec.wr ? { ...rec, wr: undefined, wrcap: 0 } : rec)

/* The last night of the bot's window, which every hut's nights reach ("generated" + "window_days"). */
export function windowEnd(avail) {
  if (!avail || !avail.generated || !avail.window_days) return ''
  const d = new Date(`${avail.generated.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + avail.window_days - 1)
  return d.toISOString().slice(0, 10)
}

/* The last night we know for a hut: the window, or its "until" when hut-reservation.org already shows
   its summer further on (scripts/fetch_availability.py). Past it a night isn't published yet: unknown,
   never full or closed (Elly, 20 Dec). '' when there's no snapshot. */
export const knownUntil = (avail, rec) => {
  const w = windowEnd(avail)
  return rec && rec.until && rec.until > w ? rec.until : w
}

/* Nights hut-reservation.org lists as serviced but with no beds offered online ("offline": [from, to] ranges,
   scripts/fetch_availability.py): bookings not open yet (Adamekhütte, 11 June to 23 September 2027), a
   weekly rest day, a blocked week. Not full and not closed: "not online" (Elly, 21 Dec). */
export const notOnline = (rec, d) => !!rec && !!rec.offline && rec.offline.some(([a, b]) => a <= d && d <= b)

/* Why picked nights are unknown for a hut: 'notOnline' (one of them isn't offered online), 'notYet' (they
   reach past what it publishes, knownUntil), else null. The lists keep such a hut, as they keep the huts
   with no availability online. */
export function unknownWhy(avail, rec, nights) {
  if (!rec || !nights.length) return null
  if (nights.some((d) => notOnline(rec, d))) return 'notOnline'
  if (nights[nights.length - 1] > knownUntil(avail, rec)) return 'notYet'
  return null
}

/* The coming summer's first night hut-reservation.org shows for a hut, free or full (`days` only, so never a
   "not online" night), up to what it publishes; null if none. The hut page says "Summer 2027 season begins
   from 10 June" from it, and a card whose hand-checked season is last year's uses it (src/seasons.js). */
export function summerStart(avail, rec, today) {
  if (!rec || !rec.days) return null
  const from = firstSummerNight(today)
  const to = `${from.slice(0, 4)}-${SUMMER.to}`
  const k = knownUntil(avail, rec)
  let first = null
  for (const d of Object.keys(rec.days)) if (d >= from && d <= to && d <= k && (!first || d < first)) first = d
  return first
}

export const isWinterNight = (rec, d) => !!rec && !(rec.days && rec.days[d]) && !!rec.wr && d in rec.wr

export const totalOf = (a) => (a ? a[0] + a[1] + a[2] + a[3] : 0)

// The beds of each kind the hut has, in the same order.
export const capsOf = (rec) => {
  const c = (rec && rec.caps) || []
  return [c[0] || 0, c[1] || 0, c[2] || 0, (rec && rec.wrcap) || 0]
}

// Every night the hut is open, serviced or winter room, in date order.
export function openNights(rec) {
  if (!rec) return []
  return [...new Set([...Object.keys(rec.days || {}), ...Object.keys(rec.wr || {})])].sort()
}

// At least one free bed of any kind on each of the nights.
export const freeEvery = (rec, nights) => nights.every((d) => totalOf(bedsOn(rec, d)) > 0)

/* For picked nights: the fewest free beds of each kind the hut offers on
   them. A room type counts on the serviced nights, the winter room on its own
   nights, so a stay that starts in the winter room and moves into the hut
   isn't shown as full. Null if any night is closed. `winter` says whether
   none, some or all of the nights are winter-room nights. */
export function fewestOn(rec, nights) {
  if (!rec || !nights.length) return null
  const caps = capsOf(rec)
  const mins = [Infinity, Infinity, Infinity, Infinity]
  let winter = 0
  for (const d of nights) {
    const a = bedsOn(rec, d)
    if (!a) return null
    const w = isWinterNight(rec, d)
    if (w) winter++
    for (let i = 0; i < 4; i++) if ((i === WINTER) === w) mins[i] = Math.min(mins[i], a[i])
  }
  const rows = []
  for (let i = 0; i < 4; i++) if (mins[i] !== Infinity && caps[i] > 0) rows.push({ i, n: mins[i] })
  return { rows, winter: winter === 0 ? 'none' : winter === nights.length ? 'all' : 'some' }
}

/* The first night from `from` on with a free bed: of any kind, or of room
   type `i` (0 dorm, 1 shared, 2 private) for a page about that type. */
/* The first night from `from` with a free bed (of room type i, or any), up to `to` when given: the lists
   pass the bot's window (windowEnd), so "Next free" never names a far-off date we can't vouch for (Elly,
   21 Dec: Adamekhütte showed "Available from 24.09.2027" behind a summer of placeholder "full" nights). */
export function nextFreeOf(rec, from, i, to) {
  for (const d of openNights(rec)) {
    if (d < from) continue
    if (to && d > to) break
    const a = bedsOn(rec, d)
    const n = i == null ? totalOf(a) : a[i]
    if (n > 0) return { date: d, free: n, winter: isWinterNight(rec, d) }
  }
  return null
}

/* The hut's own message in the booking form ("note", read by
   fetch_availability.py), in the visitor's language where the hut wrote one,
   else English, else German. One or two words ("Geschlossen", "Winter") say
   no more than "no open dates" already does, so those don't show.
   Returns { text, lang } or null. */
/* A hut with nothing free in the window: its first free night after it, when
   hut-reservation.org already shows one (scripts/fetch_availability.py), of room
   type i if given. { date, free } or null. */
/* Whether a night falls inside one of a hut's closures checked by hand ([from, to]
   pairs, both nights included), as the trail and Plan a hike pages get them. */
export const inClosure = (ranges, iso) => !!ranges && ranges.some(([a, b]) => a <= iso && iso <= b)

/* A hut shut for renovation on a night (its "closed_reason" in data/overrides.json):
   the first day after the closure, e.g. "2028-06-01" for "till June 2028", else null. */
export function renovationOf(h, iso) {
  if (!h || h.closed_reason !== 'renovation') return null
  const r = (h.closed || []).find(([a, b]) => a <= iso && iso <= b)
  if (!r) return null
  const d = new Date(`${r[1]}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function laterOf(rec, i) {
  if (!rec || !rec.later || !rec.later_beds) return null
  const free = i == null ? rec.later_beds.reduce((a, b) => a + b, 0) : rec.later_beds[i] || 0
  return free > 0 ? { date: rec.later, free } : null
}

export function noteOf(rec, lang) {
  const n = rec && rec.note
  if (!n) return null
  const pick = [lang, 'en', 'de', 'fr', 'it'].find((l) => n[l])
  if (!pick || n[pick].split(/\s+/).filter(Boolean).length < 3) return null
  // ours: our translation (fetch_availability.py adds them, listed in note_ours), said in the heading
  return { text: n[pick], lang: pick, ours: (rec.note_ours || []).includes(pick) }
}

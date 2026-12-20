/* Hüttenfinder is for summer hiking (Elly, 20 Dec). Our routes, grades and rope notes are the summer
   ones; in winter the same trails need winter mountaineering, most huts are closed, and what is free
   online is mostly the winter room, which we don't promote.

   SUMMER: the nights anyone can pick in a calendar, from the first summer opening to the last summer
   closing among the hut seasons checked by hand in data/overrides.json (1 May and 30 October in 2026).
   Outside it: a banner on every page, no "Free beds this weekend".
   MAIN: when most huts are open, mid-June to the end of September (as the Alpenverein's hut brochures
   say). Plan a hike says so above its trails for a first night outside it.

   Shared by the app, the static pages' scripts and scripts/build_hut_pages.mjs. Dates are ISO strings. */
export const SUMMER = { from: '05-01', to: '10-30' }
export const MAIN = { from: '06-15', to: '09-30' }

const md = (iso) => iso.slice(5, 10)
export const inSummer = (iso) => md(iso) >= SUMMER.from && md(iso) <= SUMMER.to
export const inMain = (iso) => md(iso) >= MAIN.from && md(iso) <= MAIN.to

/* The first night that can be picked on or after iso: iso itself in the summer, else the next 1 May. */
export const firstSummerNight = (iso) =>
  inSummer(iso) ? iso : `${Number(iso.slice(0, 4)) + (md(iso) > SUMMER.to ? 1 : 0)}-${SUMMER.from}`

/* A check-out day can be picked when the night before it is in the summer. */
export const summerCheckOut = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return inSummer(d.toISOString().slice(0, 10))
}

/* "1 May" and "30 October" in the page's language (cs: "1. května"), for the calendars' note. */
export const summerDates = (locale) => {
  const f = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' })
  const at = (m) => f.format(new Date(`2026-${m}T12:00:00Z`))
  return { from: at(SUMMER.from), to: at(SUMMER.to) }
}
/* The month the huts open, as it reads after "from" (cs: "května"), for the banner. */
export const openingMonth = (locale) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .formatToParts(new Date(`2026-${SUMMER.from}T12:00:00Z`))
    .find((p) => p.type === 'month').value

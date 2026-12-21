#!/usr/bin/env node
/* ==========================================================================
   build_hut_pages.mjs: one static page per hut, in German and English

     /de/hut/<slug>/index.html
     /en/hut/<slug>/index.html

   Runs after `npm run build`, in deploy.yml, so every deploy (about five a
   day, after each availability refresh) writes pages with the latest free
   beds. Everything a search engine needs is in the HTML: title, description,
   hreflang, structured data, the bed calendar, the hut's own text. The
   page's CSS and JS come from the Vite entry hut-template/index.html.

   Also writes dist/sitemap.xml: the pages in public/sitemap.xml plus every
   hut page, with its other language as an alternate. And the homepage in
   every language: dist/index.html is the English one, and /de/, /nl/, /fr/
   and /cs/ are copies of it with their own lang, title, description and
   link preview (the meta.* strings), so a search shows each language its
   own text.

   Which huts get a page: all of them. Search engines get the ones with a
   photo, a description of their own or contact details; the others are
   noindex and left out of the sitemap until they have one of those (see
   indexable below). data/hut_pages.json, when it exists, narrows the build
   to the ids it lists. Each page's address is kept in
   public/hut_slugs.json, which the app reads too.

   Text comes from src/strings/<code>.js (the "page." keys plus the app's own
   tag, availability and booking strings), so a word changed there changes
   here too. The collage layout comes from data/collages.json, written once
   by scripts/make_collages.py.

     node scripts/build_hut_pages.mjs            write into dist/
     node scripts/build_hut_pages.mjs --check    say what it would write
     node scripts/build_hut_pages.mjs --all      ignore data/hut_pages.json
   ========================================================================== */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { en } from '../src/strings/en.js'
import { profileHTML as profilePlot, shortName } from '../src/profile.js'
import { de } from '../src/strings/de.js'
import { nl } from '../src/strings/nl.js'
import { fr } from '../src/strings/fr.js'
import { cs } from '../src/strings/cs.js'
import { bedsOn, capsOf, isWinterNight, nextFreeOf, notOnline, noteOf, openNights, renovationOf, servicedOnly, summerStart, totalOf, unpack, WINTER } from '../src/avail.js'
import { seasonText } from '../src/seasons.js'
import { SHOW_TRAILS } from '../src/features.js'
import { firstSummerNight, inSummer, openingMonth, SUMMER } from '../src/season.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const CHECK = args.includes('--check')
const ALL = args.includes('--all')
const DIST = path.join(ROOT, 'dist')

const SITE = 'https://www.hutfinder.at'
const CONTACT_EMAIL = 'hutfinder.at@gmail.com'
const PAGE_LANGS = ['de', 'en']
const DEFAULT_LANG = 'en'
// The homepage is in every language the app speaks (LANGS in src/i18n.js).
const HOME_LANGS = ['en', 'de', 'nl', 'fr', 'cs']
const DICTS = { en, de, nl, fr, cs }
// As in src/i18n.js: dates in de-AT (Jänner), numbers in de-DE (1.524).
const LOCALES = { en: 'en-GB', de: 'de-AT', nl: 'nl-NL', fr: 'fr-FR', cs: 'cs-CZ' }
const NUMBER_LOCALES = { de: 'de-DE' }
const OG_LOCALES = { en: 'en_GB', de: 'de_AT', nl: 'nl_NL', fr: 'fr_FR', cs: 'cs_CZ' }
// As homePath in src/i18n.js: / in English, /de/ and so on for the others.
const homePath = (c) => (c === 'en' ? '/' : `/${c}/`)
const TZ = 'Europe/Vienna'
// As in src/App.jsx.
const CLUB_LABEL = { OEAV: 'ÖAV', DAV: 'DAV', AVS: 'AVS', alpGesPreintaler: 'Alpengesellschaft Preintaler' }
const TYPE_KEYS = ['schutzhuette', 'alm', 'jausenstation']
const HUT_TEXT_LANGS = ['de', 'en', 'fr', 'it']
const BUCKETS = ['dorm', 'shared', 'priv']
const TITLE_MAX = 60
const DESC_MAX = 155

const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'))
const exists = (p) => fs.existsSync(path.join(ROOT, p))

// ---------------------------------------------------------------- data

const huts = readJSON('public/huts.json')
const avail = unpack(readJSON('public/availability.json'))
// Huts with nothing free in the window: their nights after it (scripts/fetch_availability.py), for the hut page calendar only.
const photos = readJSON('public/photos.json').photos
const texts = readJSON('public/hut_texts.json').texts
const collages = exists('data/collages.json') ? readJSON('data/collages.json') : {}
const seconds = exists('data/second_photos.json') ? readJSON('data/second_photos.json') : {}
const only = !ALL && exists('data/hut_pages.json') ? new Set(readJSON('data/hut_pages.json').ids) : null

const textOf = (h) => (h.hr_hut_id != null ? texts[String(h.hr_hut_id)] : null)
const hasOwnText = (h) => {
  const e = textOf(h)
  return !!e && HUT_TEXT_LANGS.some((c) => e[c] && !(e.translated || []).includes(c))
}
// A hut's closures checked by hand (data/overrides.json: its own "closed" ranges and its
// seasons' gaps), still to come, for the trail and Plan a hike pages: a night inside one
// is closed even past the 120 days of free beds. null when there are none.
function closedOf(h) {
  const today = new Date().toISOString().slice(0, 10)
  const all = [...(h.closed || []), ...(h.seasons || []).flatMap((s) => s.closed || [])].filter(([, b]) => b >= today)
  return all.length ? all : null
}

const isBookable = (h) => h.hr_hut_id != null && !!h.hr_booking_url
const recOf = (h) => (h.hr_hut_id != null && avail.huts ? avail.huts[String(h.hr_hut_id)] || null : null)
const isNum = (v) => typeof v === 'number' && !Number.isNaN(v)

/* Every hut gets a page. A page goes to search engines (indexed, in the
   sitemap) once the hut has something of its own to show: a photo, its own
   description, or a way to contact it. The rest are noindex until they do,
   so hundreds of near-empty pages don't count against the site. The nearby
   huts on a page come only from huts with a photo or description, as before. */
const hasPhoto = (h) => !!(photos[h.id] && photos[h.id].full)
const hasContact = (h) => !!(h.phone || h.website || h.email)
const indexable = (h) => hasPhoto(h) || hasOwnText(h) || hasContact(h)
const eligible = huts
const featured = huts.filter((h) => hasPhoto(h) || hasOwnText(h))
const built = eligible.filter((h) => !only || only.has(h.id))

/* Slugs: the name in ASCII, lower case. German letters are spelled out
   (ä → ae, ß → ss), everything else loses its accent. */
function slugify(name) {
  return name
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
/* A page's address never changes once it is out, so every hut's slug is
   kept in public/hut_slugs.json. A hut not in it yet gets its name, or, when
   another hut already has that, its name and region, then its elevation too
   (enzianhuette-salzburg-1313). --write-slugs saves the new ones. */
const SLUGS_FILE = 'public/hut_slugs.json'
const slugs = new Map(Object.entries(exists(SLUGS_FILE) ? readJSON(SLUGS_FILE).slugs : {}))
{
  const taken = new Map([...slugs].map(([id, s]) => [s, id]))
  const fresh = []
  // How many huts share a name within one region: those all get their elevation.
  const sameInRegion = new Map()
  for (const h of huts) {
    const k = `${slugify(h.name)}|${h.region}`
    sameInRegion.set(k, (sameInRegion.get(k) || 0) + 1)
  }
  // Huts with a page already first, so the addresses that are live keep their plain name.
  for (const h of [...featured, ...huts.filter((x) => !featured.includes(x))]) {
    if (slugs.has(h.id)) continue
    const base = slugify(h.name)
    const region = `${base}-${slugify(h.region || '')}`
    const tries = [base, sameInRegion.get(`${base}|${h.region}`) > 1 ? null : region, `${region}-${Math.round(h.elevation || 0)}`]
      .filter(Boolean)
    let s = tries.find((t) => !taken.has(t))
    for (let n = 2; !s; n++) if (!taken.has(`${tries.at(-1)}-${n}`)) s = `${tries.at(-1)}-${n}`
    taken.set(s, h.id)
    slugs.set(h.id, s)
    fresh.push(h)
  }
  if (args.includes('--write-slugs')) {
    const out = Object.fromEntries([...slugs].sort(([a], [b]) => (a < b ? -1 : 1)))
    fs.writeFileSync(path.join(ROOT, SLUGS_FILE), JSON.stringify({ _note: 'Each hut page\'s address, kept so it never changes. Written by build_hut_pages.mjs --write-slugs.', slugs: out }, null, 1) + '\n')
    console.log(`${SLUGS_FILE}: ${fresh.length} new, ${slugs.size} in all.`)
  } else if (fresh.length) {
    console.warn(`  ${fresh.length} huts have no saved slug yet (${fresh.slice(0, 3).map((h) => slugs.get(h.id)).join(', ')}…): run with --write-slugs and commit ${SLUGS_FILE}.`)
  }
}
const builtIds = new Set(built.map((h) => h.id))
const pagePath = (lang, h) => `/${lang}/hut/${slugs.get(h.id)}/`
const pageUrl = (lang, h) => SITE + pagePath(lang, h)

// ---------------------------------------------------------------- dates

const isoInTZ = (d) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const TODAY = isoInTZ(new Date())
const utc = (iso) => new Date(iso + 'T12:00:00Z')
const addDays = (iso, n) => new Date(utc(iso).getTime() + n * 86400000).toISOString().slice(0, 10)
const mondayOf = (iso) => addDays(iso, -((utc(iso).getUTCDay() + 6) % 7))
const WINDOW_END = addDays((avail.generated || TODAY).slice(0, 10), avail.window_days || 120)

// ---------------------------------------------------------------- strings

function i18n(lang) {
  const locale = LOCALES[lang]
  const dict = DICTS[lang]
  const plural = new Intl.PluralRules(locale)
  const t = (key, vars) => {
    let s = dict[key] ?? en[key]
    if (s == null) throw new Error(`No string "${key}" in src/strings/en.js`)
    if (typeof s === 'object') s = s[plural.select(Number(vars?.count ?? 0))] ?? s.other ?? ''
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
  }
  const nf = (n, opts) => Number(n).toLocaleString(NUMBER_LOCALES[lang] || locale, opts)
  const date = (iso, opts) => utc(iso).toLocaleDateString(locale, { timeZone: 'UTC', ...opts })
  const dows = (() => {
    const f = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    return Array.from({ length: 7 }, (_, i) => f.format(utc(addDays('2021-02-01', i))).replace(/\./g, '').slice(0, 2))
  })()
  const langName = (code) => new Intl.DisplayNames([locale], { type: 'language' }).of(code)
  return { lang, locale, t, nf, date, dows, langName }
}

// ---------------------------------------------------------------- html

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const pct = (v) => `${+v.toFixed(2)}%`
/* What the guides say a stage has, in words: "Rope-secured sections · Glacier crossing", or the stage's
   own alpine_note when the guide gives a choice of ways. Empty when no guide says either. */
/* Difficulty ratings (blue, red, black) and the rope / glacier notes are off the site (Elly, 21 Dec: to be
   safe on liability). Their data stays in data/trails.json (grade, grade_source, alpine, alpine_source,
   alpine_note) and data/hut_links.json (grade), and all the code that shows them: set this to true to show
   them again on the trail pages' stage lines and sources line and in the planners (Plan a trip, B3). */
const SHOW_GRADES = false
// The page scripts' strings for them, left out while they're off.
const gradeKey = (k) => !SHOW_GRADES && /^page\.trail\.(grade\.|rope$|glacier$)/.test(k)
const alpineText = (L, st) =>
  !SHOW_GRADES || !st || !st.alpine ? '' : st.alpine_note ? st.alpine_note[L.lang] || st.alpine_note.en : st.alpine.map((k) => L.t(`page.trail.${k}`)).join(' · ')

const ICON = {
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>',
  expand: '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
}
const icon = (name, size = 15, sw = 1.9) =>
  `<svg class="hp-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[name]}</svg>`

/* Free beds keep the app's traffic light, and the colours never work alone:
   the gauge's shape (full, half, empty) and the number carry the meaning. */
const bedColor = (n) => (n <= 0 ? 'var(--burgundy)' : n <= 3 ? 'var(--rust)' : 'var(--pine)')
const gauge = (n, size = 9) => {
  const c = bedColor(n)
  const body =
    n > 3
      ? `<circle cx="10" cy="10" r="8" fill="${c}"/>`
      : n > 0
        ? `<circle cx="10" cy="10" r="8" fill="none" stroke="${c}" stroke-width="2.8"/><path d="M10 2a8 8 0 0 1 0 16z" fill="${c}"/>`
        : `<circle cx="10" cy="10" r="8" fill="none" stroke="${c}" stroke-width="2.8"/>`
  return `<svg class="hp-gauge" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true" focusable="false" style="flex-shrink:0">${body}</svg>`
}

// ---------------------------------------------------------------- washi tape

const SVG_TAPES = {
  'blue-wave': (w, h) => {
    const n = Math.floor(w / 12)
    const wave = (y) => `M4 ${y} ` + Array.from({ length: n }, () => 'q 3 -4 6 0 t 6 0').join(' ')
    return `<path d="${wave(Math.round(h * 0.38))}" stroke="#FFFDF8" stroke-width="1.8" fill="none" stroke-linecap="round"/><path d="${wave(Math.round(h * 0.75))}" stroke="#FFFDF8" stroke-width="1.8" fill="none" stroke-linecap="round"/>`
  },
  'red-floral': (w, h) => {
    let out = ''
    let row = 0
    for (let y = 5; y < h; y += 10, row++) {
      for (let x = 4 + (row % 2 ? 5 : 0); x < w - 2; x += 10) {
        for (let k = 0; k < 6; k++) {
          const a = ((30 + 60 * k) * Math.PI) / 180
          out += `<path d="M${x} ${y} l${(3 * Math.cos(a)).toFixed(1)} ${(3 * Math.sin(a)).toFixed(1)}"/>`
        }
      }
    }
    return `<g stroke="#FFF6F0" stroke-width="1.1" stroke-linecap="round">${out}</g>`
  },
}
const SVG_TAPE_BASE = { 'blue-wave': '#6A86B0', 'red-floral': '#B23A48' }

function tape(tp, frameH) {
  const style = `left:${pct(tp.x / 10)};top:${pct((tp.y / frameH) * 100)};width:${pct(tp.w / 10)};transform:rotate(${tp.rot}deg)`
  if (SVG_TAPES[tp.kind]) {
    // Drawn at the tape's size in a 576px-wide frame, then scaled with it.
    const w = Math.round(tp.w * 0.576)
    const h = Math.round(tp.h * 0.576)
    const strip = `0,2 4,0 ${w - 4},1 ${w},4 ${w - 3},${Math.round(h * 0.35)} ${w},${Math.round(h * 0.6)} ${w - 3},${h} 3,${h - 1} 0,${Math.round(h * 0.7)} 3,${Math.round(h * 0.4)}`
    const id = `tp-${tp.kind}-${Math.round(tp.x)}`
    return `<svg class="hp-tape" aria-hidden="true" focusable="false" viewBox="0 0 ${w} ${h}" style="${style};height:auto"><clipPath id="${id}"><polygon points="${strip}"/></clipPath><g clip-path="url(#${id})"><polygon points="${strip}" fill="${SVG_TAPE_BASE[tp.kind]}"/>${SVG_TAPES[tp.kind](w, h)}</g></svg>`
  }
  return `<span class="hp-tape tape-${tp.kind}" aria-hidden="true" style="${style};height:${+(tp.h / 10).toFixed(2)}cqw"></span>`
}

// The traced sparkles: a cluster of two asterisks and dots, and a single one.
const SPARK_LINES = (cx, cy) => {
  const arms = [[0, 17.7], [51, 18.7], [90, 28.2], [129, 16.2]]
  return arms
    .map(([deg, r]) => {
      const a = (deg * Math.PI) / 180
      const dx = (r * Math.cos(a)).toFixed(1)
      const dy = (r * Math.sin(a)).toFixed(1)
      return `<line x1="${(cx - dx).toFixed(1)}" y1="${(cy - dy).toFixed(1)}" x2="${(cx + +dx).toFixed(1)}" y2="${(cy + +dy).toFixed(1)}"/>`
    })
    .join('')
}
const SPARK_CLUSTER =
  `<g fill="none" stroke="#FFFFFF" stroke-width="4.6" stroke-linecap="round">${SPARK_LINES(53.5, 31.5)}${SPARK_LINES(116.0, 75.8)}</g>` +
  '<g fill="#FFFFFF"><circle cx="91.7" cy="33.0" r="3.3"/><circle cx="72.5" cy="84.5" r="2.8"/><circle cx="147.2" cy="58.0" r="2.7"/><circle cx="23.0" cy="65.2" r="2.7"/><circle cx="114.8" cy="26.3" r="1.95"/></g>'
const SPARK_SINGLE =
  `<g fill="none" stroke="#FFFFFF" stroke-width="4.6" stroke-linecap="round">${SPARK_LINES(116.0, 75.8)}</g>` +
  '<g fill="#FFFFFF"><circle cx="147.2" cy="58.0" r="2.7"/><circle cx="114.8" cy="26.3" r="1.95"/></g>'

// ---------------------------------------------------------------- hut facts

function typeLabel(L, h) {
  return TYPE_KEYS.includes(h.type) ? L.t(`type.${h.type}`) : h.type || ''
}
const regionOf = (h) => (h.region && h.region !== 'Other/Unknown' ? h.region : null)
// Each language's own name for a region (region.* in src/strings/, as in the
// app). The data keeps the German names.
const REGION_KEYS = {
  Tirol: 'tirol', Salzburg: 'salzburg', Steiermark: 'steiermark', Kärnten: 'kaernten', Niederösterreich: 'niederoesterreich',
  Oberösterreich: 'oberoesterreich', Vorarlberg: 'vorarlberg', Burgenland: 'burgenland', Wien: 'wien',
}
const regionName = (L, r) => (r && REGION_KEYS[r] ? L.t(`region.${REGION_KEYS[r]}`) : r)
const bedsOf = (h) => (isNum(h.hr_capacity) ? h.hr_capacity : isNum(h.sleeping) ? h.sleeping : null)
const elevText = (L, h) =>
  isNum(h.elevation) ? L.t(h.elevation_estimated ? 'page.elevApprox' : 'page.elev', { n: L.nf(Math.round(h.elevation)) }) : null

// The app's filter values (ELEV_BANDS, wardenOf, assocOf in src/App.jsx).
const ELEV_BANDS = [
  { key: 'e1', lo: -Infinity, hi: 1000 },
  { key: 'e2', lo: 1000, hi: 1500 },
  { key: 'e3', lo: 1500, hi: 2000 },
  { key: 'e4', lo: 2000, hi: 2500 },
  { key: 'e5', lo: 2500, hi: Infinity },
]
const bandOf = (h) => (isNum(h.elevation) && ELEV_BANDS.find((b) => h.elevation >= b.lo && h.elevation < b.hi)?.key) || 'unknown'
const bandLabel = (L, b) => L.t(`elev.${b.key}`, { n: L.nf(b.key === 'e1' ? b.hi : b.lo), a: L.nf(b.lo), b: L.nf(b.hi) })
// "Attended" huts filter with Serviced: someone is there.
const wardenOf = (h) => (h.warden === 'bewartet' ? 'bewirtschaftet' : h.warden || '')
const assocOf = (h) => h.association || 'unknown'

// Same order and wording as hutTags() in src/App.jsx.
function hutTags(L, h) {
  const { t } = L
  const tags = []
  if (h.club) tags.push({ label: CLUB_LABEL[h.club] || h.club, club: true })
  else if (h.association) tags.push({ label: ['alpine_club', 'naturfreunde', 'private'].includes(h.association) ? t(`assoc.${h.association}`) : h.association })
  const beds = bedsOf(h)
  if (beds > 0) tags.push({ label: t('tag.beds', { count: beds, n: L.nf(beds) }) })
  else if (beds === 0) tags.push({ label: t('tag.noOvernight') })
  if (h.warden === 'bewirtschaftet') tags.push({ label: h.warden_source === 'inferred' ? t('tag.usuallyServiced') : t('warden.bewirtschaftet') })
  else if (h.warden === 'bewartet') tags.push({ label: t('warden.bewartet') })
  else if (h.warden === 'selbstversorger') tags.push({ label: t('warden.selbstversorger') })
  if (h.shower === true) tags.push({ label: t('tag.shower') })
  if (h.winterraum === true || h.winterraum_beds > 0) tags.push({ label: t('tag.winterRoom') })
  // Private rooms, from the hut's booking page; it opens the huts with private rooms.
  if (isBookable(h) && recOf(h)?.caps?.[PRIV] > 0) tags.push({ label: t('tag.privateRooms'), href: privPath(L.lang) })
  if (h.hr_dogs === true) tags.push({ label: t('tag.dogsWelcome'), href: dogsPath(L.lang) })
  // Free every night of the coming weekend (pages rebuild with the free beds); it opens that list.
  if (isBookable(h) && weekendFree(h) > 0) tags.push({ label: t('tag.freeWeekend'), href: weekendPath(L.lang) })
  else if (h.hr_dogs === false) tags.push({ label: t('tag.noDogs') })
  return tags
}
// A tag with an address opens that list page (Dogs welcome: the huts with dogs).
const tagList = (tags) =>
  `<ul class="hf-tags">${tags
    .map((g) =>
      g.href
        ? `<li class="hf-tag hf-tag-link"><a href="${g.href}">${esc(g.label)}</a></li>`
        : `<li class="${g.club ? 'hf-tag hf-tag-club' : 'hf-tag'}">${esc(g.label)}</li>`)
    .join('')}</ul>`

const webHref = (u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)
const webLabel = (u) => {
  try {
    return new URL(webHref(u)).hostname.replace(/^www\./, '')
  } catch {
    return u
  }
}
const phoneLabel = (p) => p.replace(/\s*\/\s*/g, ' ').trim()
const telHref = (p) => 'tel:' + p.replace(/[^\d+]/g, '')

/* "ÖAV hut", "Naturfreunde hut", or the hut type. In English the article
   depends on the sound: an ÖAV hut, a DAV hut. */
function who(L, h) {
  if (h.club) return L.t('page.who.club', { club: CLUB_LABEL[h.club] || h.club })
  if (h.association === 'naturfreunde') return L.t('page.who.naturfreunde')
  if (h.association === 'alpine_club') return L.t('page.who.alpine_club')
  return TYPE_KEYS.includes(h.type) ? L.t(`type.${h.type}`) : L.t('page.who.hut')
}
const article = (L, w) => L.t(/^[AEIOUÄÖÜ]/i.test(w) ? 'page.article.vowel' : 'page.article.consonant')

function roomsPhrase(L, h) {
  const rec = recOf(h)
  if (!rec || !rec.caps) return ''
  const [d, s, p] = rec.caps.map((c) => c > 0)
  if (d && p) return L.t('page.rooms.range')
  if (d && s) return L.t('page.rooms.dormShared')
  if (s && p) return L.t('page.rooms.sharedPriv')
  if (d) return L.t('page.rooms.dorm')
  if (s) return L.t('page.rooms.shared')
  if (p) return L.t('page.rooms.priv')
  return ''
}

/* The opening sentence ("An ÖAV hut at 1,736 m in Salzburg with 113 beds,
   from dorms to private rooms.") and, without the elevation, the start of
   the search description. Pieces the data doesn't have are left out. */
function opening(L, h, { meta = false, rooms = true, beds = true } = {}) {
  const w = who(L, h)
  let s = L.t(meta ? 'page.m.lead' : 'page.s.lead', { a: article(L, w), who: w }).trim()
  const el = elevText(L, h)
  if (!meta && el) s += L.t('page.s.at', { elev: el })
  if (regionOf(h)) s += L.t('page.s.in', { region: regionName(L, regionOf(h)) })
  const n = bedsOf(h)
  if (beds && n > 0) {
    s += L.t('page.s.with', { beds: L.t('tag.beds', { count: n, n: L.nf(n) }) })
    if (rooms) s += roomsPhrase(L, h)
  }
  return s + '.'
}

/* How to ask a hut that can't be booked online, most direct first: phone,
   then email, then its website. */
function contactKind(h) {
  if (h.phone && h.email) return 'callOrEmail'
  if (h.phone) return 'call'
  if (h.email) return 'email'
  if (h.website) return 'web'
  return 'none'
}

function summary(L, h) {
  let second
  if (isBookable(h)) second = L.t(h.hr_dogs === true ? 'page.sum.bookDogs' : h.hr_dogs === false ? 'page.sum.bookNoDogs' : 'page.sum.book')
  else second = L.t(`page.sum.${contactKind(h)}`)
  return `${opening(L, h)} ${second}`
}

function titleOf(L, h) {
  const kind = isBookable(h) ? 'book' : 'info'
  const el = elevText(L, h)
  const tries = [
    el ? L.t(`page.title.${kind}`, { name: h.name, elev: el }) : null,
    L.t(`page.title.${kind}Short`, { name: h.name }),
    h.name,
  ].filter(Boolean)
  return tries.find((s) => s.length <= TITLE_MAX) || h.name
}

function descriptionOf(L, h) {
  const end = L.t(isBookable(h) ? 'page.meta.book' : 'page.meta.info')
  const tries = [
    `${opening(L, h, { meta: true })} ${end}`,
    `${opening(L, h, { meta: true, rooms: false })} ${end}`,
    `${opening(L, h, { meta: true, beds: false })} ${end}`,
  ]
  return tries.find((s) => s.length <= DESC_MAX) || tries[tries.length - 1]
}

// ---------------------------------------------------------------- distance

function km(a, b) {
  const R = 6371
  const r = (d) => (d * Math.PI) / 180
  const x = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(x))
}
/* The three nearest huts that have (or will have) a page. A hut that can't
   be booked online points to bookable ones instead, since free beds are what
   its visitor came for. */
function nearby(h) {
  const pool = featured.filter((o) => o.id !== h.id && (isBookable(h) || isBookable(o)))
  return pool
    .map((o) => ({ hut: o, d: km(h, o) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
}

// ---------------------------------------------------------------- availability

// The next serviced night with a free bed: the lists and cards don't count the winter room (src/avail.js;
// Elly, 20 Dec). The hut's own calendar still shows its winter-room nights, labelled.
// Within the bot's window only: never a far-off date (Elly, 21 Dec).
const nextFree = (h) => nextFreeOf(servicedOnly(recOf(h)), TODAY, undefined, addDays(WINDOW_END, -1))
// The same for one room type (0 dorm, 1 shared, 2 private), for a page about it.
const nextFreeIn = (h, i) => nextFreeOf(servicedOnly(recOf(h)), TODAY, i, addDays(WINDOW_END, -1))
// "Next free: 21.11.2026 (28 beds)", saying so when they are in the winter room.
// Nothing free in the next months: "Available from 12.06.2027" when hut-reservation.org already shows a later night.
// "Closed for renovations till June 2028", for a hut shut for renovation on `iso` (today by default), else null.
const renovationText = (L, h, iso = TODAY) => {
  const back = renovationOf(h, iso)
  return back ? L.t('avail.renovation', { month: L.date(back, { month: 'long', year: 'numeric' }) }) : null
}
// No "Available from <date>" for a later night (Elly, 21 Dec: we don't know that).
const noneText = (L, h) => renovationText(L, h) || L.t('avail.none')
const nextFreeText = (L, nf) => L.t(nf.winter ? 'avail.nextFreeWinter' : 'avail.nextFree', { date: fmtISO(nf.date), n: L.nf(nf.free) })

/* The hut's opening season as words (src/seasons.js), or null. As a sentence
   for the hut page and the pop-up: "Winter: 12 Jan – 29 Mar 2027. Rest days:
   Monday and Tuesday." */
const seasonOf = (L, h) =>
  h.seasons ? seasonText(h.seasons, { t: L.t, locale: L.locale, today: TODAY, coming: summerStart(avail, recOf(h), TODAY) }) : null
// The hut's own message in the booking form, as a paragraph under "Free beds".
const hutNoteHTML = (L, h) => {
  const n = noteOf(recOf(h), L.lang)
  return n ? `<p class="hp-hut-note"><b>${esc(L.t(n.ours ? 'note.headingOurs' : 'note.heading'))}:</b> <span lang="${n.lang}">${esc(n.text)}</span></p>` : ''
}
const seasonHTML = (s) => `<b>${esc(`${s.title}.`.replace(/\.\.$/, '.'))}</b>${s.details ? ` ${esc(s.details)}` : ''}`
const fmtISO = (s) => s.split('-').reverse().join('.')

function generatedLabel(L) {
  try {
    return new Date(avail.generated).toLocaleString(L.locale, {
      timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
    })
  } catch {
    return avail.generated
  }
}

function openDays(rec) {
  return openNights(rec).filter((d) => d >= TODAY && d < WINDOW_END)
}

/* The kinds of bed a hut has, as [key, index into a night's beds]: its room
   types, and the winter room where it can be booked on nights without a host. */
const typesOf = (rec) => [...BUCKETS, 'winter'].map((k, j) => [k, j]).filter(([, j]) => capsOf(rec)[j] > 0)

function cellRows(L, rec, iso, phone) {
  const a = bedsOn(rec, iso)
  const winter = isWinterNight(rec, iso)
  if (phone) {
    /* On a phone a day shows one number: the free beds of the room types
       picked above the calendar, added up. The page is written with all of
       them picked; data-beds holds each type's count, so src/hutpage.js can
       redo the sum when the pick changes. */
    const n = typesOf(rec).reduce((sum, [, j]) => sum + (a[j] || 0), 0)
    return `<span class="hp-v" data-beds="${a.join(',')}">${gauge(n, 9)}<b style="color:${bedColor(n)}">${esc(n > 0 ? L.nf(n) : L.t('avail.full'))}</b></span>`
  }
  // A night is either serviced (its room types) or a winter-room night (that row alone).
  return typesOf(rec).map(([k, j]) => {
    if ((j === WINTER) !== winter) return ''
    const n = a[j] || 0
    const text = n > 0 ? L.nf(n) : L.t('avail.full')
    const color = bedColor(n)
    return `<span class="hp-row">${gauge(n)}<span class="hp-lbl">${esc(L.t(`page.short.${k}`))}</span><b style="color:${color}">${esc(text)}</b></span>`
  }).join('')
}

/* A day of the calendar. A night we have no word on (past, or `known` says its beds aren't published) shows only
   its number, never "Closed". */
function dayCell(L, rec, iso, { phone = false, inMonth = true, dated = !phone, known = (d) => d < WINDOW_END } = {}) {
  if (!inMonth) return '<div class="hp-day" aria-hidden="true"></div>'
  const dnum = Number(iso.slice(8))
  const num = dated && dnum === 1 ? L.date(iso, { day: 'numeric', month: 'short' }) : String(dnum)
  if (iso < TODAY) return `<div class="hp-day hp-day-past"><span class="hp-num">${esc(num)}</span></div>`
  // Serviced but no beds offered online (src/avail.js notOnline): the closed night's box, "not online" (a
  // dash on a phone, where the words don't fit).
  if (notOnline(rec, iso))
    return `<div class="hp-day hp-day-closed"><span class="hp-num">${esc(num)}</span>${phone ? `<span aria-hidden="true">–</span><span class="hf-vh">${esc(L.t('page.notOnline'))}</span>` : `<span>${esc(L.t('page.notOnline'))}</span>`}</div>`
  if (!known(iso)) return `<div class="hp-day hp-day-past"><span class="hp-num">${esc(num)}</span></div>`
  if (bedsOn(rec, iso)) return `<div class="hp-day hp-day-open"><span class="hp-num">${esc(num)}</span>${cellRows(L, rec, iso, phone)}</div>`
  return `<div class="hp-day hp-day-closed"><span class="hp-num">${esc(num)}</span>${phone ? `<span class="hf-vh">${esc(L.t('page.closed'))}</span>` : `<span>${esc(L.t('page.closed'))}</span>`}</div>`
}

const dowRow = (L) => `<div class="hp-dow" aria-hidden="true">${L.dows.map((d) => `<span>${esc(d)}</span>`).join('')}</div>`

function legend(L) {
  return `<span class="hp-legend"><span>${gauge(9, 10)}${esc(L.t('page.legend.many'))}</span><span>${gauge(2, 10)}${esc(L.t('page.legend.few'))}</span><span>${gauge(0, 10)}${esc(L.t('avail.full'))}</span></span>`
}

// No booking button while a hut is shut for renovation: its "Closed for renovations till …" line says why.
function bookButton(L, h, cls = 'hp-btn') {
  if (renovationOf(h, TODAY)) return ''
  return `<a class="${cls}" href="${esc(h.hr_booking_url)}" target="_blank" rel="noopener" aria-label="${esc(L.t('book.aria', { hut: h.name }))}">${esc(L.t('book.online'))}</a>`
}

/* Free beds on a hut page (Elly, 21 Dec):
   - nights open in the bot's window (the next 120 days): the calendar month by month from this month, under the
     season line;
   - none, but hut-reservation.org already shows the coming summer: "Summer 2027 season begins from 10 June."
     (its first night there) and the calendar from that month;
   - neither: no calendar. The coming summer's dates from the hut's own website where we have them (the season
     line), else only "Closed until next summer; the 2027 dates aren't out yet."
   Never "Available from <date>": a hut can show a whole summer as full before its bookings open (Adamekhütte). */
function bedsSection(L, h) {
  const season = seasonOf(L, h)
  if (!isBookable(h)) {
    // Not bookable online: the season is still worth knowing before you call.
    return season
      ? `<section class="hp-section" aria-labelledby="season-h"><h2 class="hp-h2" id="season-h">${esc(L.t('season.heading'))}</h2><p class="hp-season">${seasonHTML(season)}</p></section>`
      : ''
  }
  const rec = recOf(h)
  const head = `<div class="hp-section-head"><h2 class="hp-h2" id="beds-h">${esc(L.t('page.beds'))}</h2>${avail.generated ? `<p class="hp-note">${esc(L.t('avail.asOf', { time: generatedLabel(L) }))}</p>` : ''}</div>`
  const reno = renovationText(L, h)
  // The coming summer (src/season.js), and what we know of it: the window, and the summer nights the hut
  // publishes past it, up to its `until` (scripts/fetch_availability.py).
  const summerFrom = firstSummerNight(TODAY)
  const summerYear = summerFrom.slice(0, 4)
  const summerTo = `${summerYear}-${SUMMER.to}`
  const until = rec && rec.until ? rec.until : ''
  const known = (d) => d < WINDOW_END || (d <= until && inSummer(d))
  const open = openNights(rec).filter((d) => d >= TODAY && known(d))
  const inWindow = open.filter((d) => d < WINDOW_END)
  const summer = open.filter((d) => d >= summerFrom && d <= summerTo)
  const box = (inner) => `<section class="hp-section" aria-labelledby="beds-h">${head}${inner}</section>`

  let from
  let line
  if (!reno && inWindow.length) {
    from = TODAY
    line = season ? `<p class="hp-season">${seasonHTML(season)}</p>` : ''
  } else if (!reno && summer.length) {
    from = summer[0]
    line = `<p class="hp-season hp-season-begins"><b>${esc(L.t('season.beginsFrom', { year: summerYear, date: L.date(summer[0], { day: 'numeric', month: 'long' }) }))}</b></p>`
  } else {
    // No calendar: the renovation, the season the hut's website gives (running or coming), or that next
    // summer's dates aren't out yet.
    const ahead = (h.seasons || []).some((s) => s && s.to && s.to >= TODAY)
    const why = reno
      ? esc(reno)
      : ahead && season
        ? seasonHTML(season)
        : inSummer(TODAY)
          ? esc(L.t('avail.none'))
          : esc(L.t('season.untilNext.summer', { year: summerYear }))
    return box(`<div class="hp-cal"><p class="hp-summary hp-season">${why}</p>${hutNoteHTML(L, h)}<div>${bookButton(L, h)}</div></div>`)
  }
  const shown = open.filter((d) => d >= from)
  // Winter-room nights have no host: say what that means under the calendar.
  const winterNote = shown.some((d) => isWinterNight(rec, d)) ? `<p class="hp-note hp-wr-note">${esc(L.t('avail.winterNote'))}</p>` : ''
  // Nights not offered online among the months shown: what "not online" means, once.
  const lastShown = shown[shown.length - 1].slice(0, 7) + '-31'
  const offNote = ((rec && rec.offline) || []).some(([a, b]) => b >= from.slice(0, 7) + '-01' && a <= lastShown)
    ? `<p class="hp-note hp-wr-note hp-off-wide">${esc(L.t('page.notOnlineNote'))}</p><p class="hp-note hp-wr-note hp-off-phone">${esc(L.t('page.notOnlineNotePhone'))}</p>`
    : ''

  // One month at a time on every screen (Elly, 21 Dec: the month's name on top makes it easier to read), from the
  // first month shown to the last with an open night.
  const monthKeys = []
  for (let m = from.slice(0, 7); m <= shown[shown.length - 1].slice(0, 7); ) {
    monthKeys.push(m)
    const [y, mo] = m.split('-').map(Number)
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
  }
  const monthName = (m) => L.date(`${m}-01`, { month: 'long', year: 'numeric' })
  const monthsHTML = (phone = true) =>
    monthKeys
      .map((m, idx) => {
        const gridStart = mondayOf(`${m}-01`)
        const [y, mo] = m.split('-').map(Number)
        const lastDay = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)
        let rows = ''
        for (let d = gridStart; d <= lastDay; ) {
          let row = ''
          for (let i = 0; i < 7; i++, d = addDays(d, 1)) row += dayCell(L, rec, d, { phone, inMonth: d.slice(0, 7) === m, dated: false, known })
          rows += `<div class="hp-week">${row}</div>`
        }
        const prev = idx > 0 ? monthName(monthKeys[idx - 1]) : null
        const next = idx < monthKeys.length - 1 ? monthName(monthKeys[idx + 1]) : null
        const step = (dir, label, ic) =>
          `<button type="button" class="hp-step" data-step="${dir}"${label ? ` aria-label="${esc(L.t(dir < 0 ? 'page.prevMonth' : 'page.nextMonth', { month: label }))}"` : ' disabled aria-hidden="true"'}>${icon(ic, 18, 2)}</button>`
        return `<div class="hp-month"><div class="hp-month-head">${step(-1, prev, 'prev')}<p class="hp-month-name">${esc(monthName(m))}</p>${step(1, next, 'chevron')}</div>${dowRow(L)}<div class="hp-weeks">${rows}</div></div>`
      })
      .join('')

  // Wide screens: each day shows its room types.
  const wide = `<div class="hp-weeks-view"><div class="hp-cal-top"><p class="hp-note">${esc(L.t('page.perNight'))}</p></div><div class="hp-months-wide" data-months>${monthsHTML(false)}</div></div>`

  // Phones: room type pills, all picked to start with; each day shows the picked types added up.
  const types = typesOf(rec)
  const pill = (k, j) =>
    `<button type="button" class="hf-chip hf-pill hp-type" data-i="${j}" aria-pressed="true">${esc(L.t(`page.short.${k}`))}</button>`
  const keys =
    types.length > 1
      ? `<div class="hp-types" role="group" aria-label="${esc(L.t('page.roomType'))}">${types.map(([k, j]) => pill(k, j)).join('')}</div>`
      : `<p class="hp-types-one">${esc(L.t(`bucket.${types[0][0]}`))}</p>`
  const phone = `<div class="hp-months" data-months data-full="${esc(L.t('avail.full'))}" data-locale="${NUMBER_LOCALES[L.lang] || L.locale}">${keys}${monthsHTML(true)}</div>`

  return box(`${line}${hutNoteHTML(L, h)}<div class="hp-cal">${wide}${phone}${winterNote}${offNote}<div class="hp-cal-foot">${legend(L)}${bookButton(L, h)}</div></div>`)
}

// ---------------------------------------------------------------- description

function plainParas(html) {
  const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
      e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ent[e.toLowerCase()] ?? m
    )
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t\r\n]+/g, ' ').trim())
    .filter(Boolean)
}

/* The hut's own text in this language, or else our translation of it into this
   language (Elly, 20 Dec: an English page shows English), labelled as ours; only
   without either, the first language the hut wrote one in, labelled as such. */
/* The hut's own text, folded into the intro behind "View more information".
   It opens above the button, so "Show less" ends up under the text. It is in
   the HTML either way, so search engines read it; without JavaScript it is
   simply shown. */
function moreInfo(L, h) {
  const e = textOf(h)
  if (!e) return ''
  const ours = e.translated || []
  const own = HUT_TEXT_LANGS.find((c) => e[c] && !ours.includes(c))
  const code = e[L.lang] ? L.lang : own
  if (!code) return ''
  const paras = plainParas(e[code])
  if (!paras.length) return ''
  const note = ours.includes(code)
    ? L.t('page.descTranslated', { language: L.langName(own) })
    : code === L.lang ? L.t('page.descSource') : L.t('page.descSourceIn', { language: L.langName(own) })
  const langAttr = code === L.lang ? '' : ` lang="${code}"`
  return (
    `<div class="hp-info"><div class="hp-info-body" id="hut-info"><div${langAttr}>${paras.map((p) => `<p>${esc(p)}</p>`).join('')}</div><p class="hp-source">${esc(note)}</p></div>` +
    `<button type="button" class="hp-info-btn hf-tap-min" aria-expanded="false" aria-controls="hut-info"><span class="hp-u hp-info-open">${esc(L.t('page.moreInfo'))}</span><span class="hp-u hp-info-close">${esc(L.t('page.lessInfo'))}</span>${icon('chevron', 15, 2)}</button></div>`
  )
}

// ---------------------------------------------------------------- top

function contactLinks(L, h, skip) {
  const out = []
  if (h.phone && skip !== 'phone')
    out.push(`<a class="hf-tap-min" href="${esc(telHref(h.phone))}" aria-label="${esc(L.t('call.aria', { hut: h.name, phone: phoneLabel(h.phone) }))}">${icon('phone')}<span class="hp-u">${esc(phoneLabel(h.phone))}</span></a>`)
  if (h.website && skip !== 'website')
    out.push(`<a class="hf-tap-min" href="${esc(webHref(h.website))}" target="_blank" rel="noopener" aria-label="${esc(L.t('contact.websiteAria', { hut: h.name, host: webLabel(h.website) }))}">${icon('globe')}<span class="hp-u">${esc(webLabel(h.website))}</span></a>`)
  if (h.email && skip !== 'email')
    out.push(`<a class="hf-tap-min" href="mailto:${esc(h.email)}" aria-label="${esc(L.t('contact.emailAria', { hut: h.name, email: h.email }))}">${icon('mail')}<span class="hp-u">${esc(h.email)}</span></a>`)
  return out.length ? `<div class="hp-contact">${out.join('')}</div>` : ''
}

/* The booking row under the facts. Bookable: Book, where it is booked, the
   price list. Not bookable: the hut's phone (or email, or website) as the
   button, since that is how to ask. */
function band(L, h) {
  if (isBookable(h)) {
    const price = h.hr_price_pdf
      ? `<a class="hf-tap-min" href="${esc(h.hr_price_pdf)}" target="_blank" rel="noopener" aria-label="${esc(L.t('detail.priceListAria', { hut: h.name }))}"><span class="hp-u">${esc(L.t('page.priceList'))}</span></a>`
      : ''
    const reno = renovationText(L, h)
    if (reno) return { html: `<div class="hp-band"><span class="hp-long">${esc(reno)}</span></div>`, skip: null }
    return { html: `<div class="hp-band">${bookButton(L, h)}<span class="hp-long">${esc(L.t('page.bookedThrough'))}</span>${price}</div>`, skip: null }
  }
  if (h.phone)
    return {
      html: `<div class="hp-band"><a class="hp-btn-line" href="${esc(telHref(h.phone))}" aria-label="${esc(L.t('call.aria', { hut: h.name, phone: phoneLabel(h.phone) }))}">${icon('phone')}${esc(L.t('call.label', { phone: phoneLabel(h.phone) }))}</a><span>${esc(L.t('page.notBookable'))}</span></div>`,
      skip: 'phone',
    }
  if (h.email)
    return {
      html: `<div class="hp-band"><a class="hp-btn-line" href="mailto:${esc(h.email)}" aria-label="${esc(L.t('contact.emailAria', { hut: h.name, email: h.email }))}">${icon('mail')}${esc(L.t('contact.email'))}</a><span>${esc(L.t('page.notBookable'))}</span></div>`,
      skip: 'email',
    }
  if (h.website)
    return {
      html: `<div class="hp-band"><a class="hp-btn-line" href="${esc(webHref(h.website))}" target="_blank" rel="noopener" aria-label="${esc(L.t('contact.websiteAria', { hut: h.name, host: webLabel(h.website) }))}">${icon('globe')}${esc(L.t('contact.website'))}</a><span>${esc(L.t('page.notBookable'))}</span></div>`,
      skip: 'website',
    }
  return { html: `<div class="hp-band"><span>${esc(L.t('page.notBookableNoContact'))}</span></div>`, skip: null }
}

/* The photo credit, for the main photo and the second one when the collage
   has it. A collage is an adaptation, so it says so; if either photo is
   CC BY-SA, the collage is shared under CC BY-SA too, as the licence requires. */
function credit(L, ph, isCollage, two) {
  // Looks like plain text, as in the app's pop-up, but the photographer links
  // to the photo on Commons and the licence to its terms, which the licences
  // ask for. A licence name stays on one line ("CC BY-SA" never breaks at its
  // hyphen).
  const link = (href, text) => (href ? `<a href="${esc(href)}">${text}</a>` : text)
  const lic = (name, href) => link(href, `<span class="hp-nowrap">${esc(name || '')}</span>`)
  const one = (p) => `${link(p.page, esc(p.credit || ''))} · ${lic(p.license, p.license_url)}`
  // Both photos by the same person ("Simon Legner (simon04)", or a longer form
  // of the same name): the name once, the licences once each. The name links
  // to the main photo and the word "Photos" to the second, so each photo still
  // links to its page.
  const who = (c) => (c || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  const [a, b] = two ? [who(ph.credit), who(two.credit)] : []
  const same = two && a && b && (a === b || a.includes(b) || b.includes(a))
  let s
  if (same) {
    const name = b.length > a.length ? two.credit : ph.credit
    const lics = ph.license === two.license
      ? lic(ph.license, ph.license_url)
      : `${lic(ph.license, ph.license_url)} ${esc(L.t('page.and'))} ${lic(two.license, two.license_url)}`
    s = `${link(two.page, esc(L.t('page.photos')))} ${link(ph.page, esc(name))} · ${lics}`
  } else {
    s = two
      ? `${esc(L.t('page.photos'))} ${one(ph)} ${esc(L.t('page.and'))} ${one(two)}`
      : `${esc(L.t('detail.photoCredit'))} ${one(ph)}`
  }
  if (isCollage) {
    s += ` · ${esc(L.t('page.collageBy'))}`
    if ([ph, two].some((p) => p && /^CC BY-SA/i.test(p.license || '')))
      s += `, ${esc(L.t('page.sharedUnder', { license: '' }).trim())} ${lic('CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/')}`
  }
  return `<figcaption class="hp-credit">${s}</figcaption>`
}

// A collage's sparkles, on its main piece.
function sparks(c) {
  const sp = c.sparkles
  return sp
    ? `<svg class="hp-spark" aria-hidden="true" focusable="false" viewBox="18 -3 134 114" style="left:${pct(sp.cluster[0] / 10)};top:${pct((sp.cluster[1] / c.main_h) * 100)};width:11.6%">${SPARK_CLUSTER}</svg>` +
        `<svg class="hp-spark" aria-hidden="true" focusable="false" viewBox="92 23 59 87" style="left:${pct(sp.single[0] / 10)};top:${pct((sp.single[1] / c.main_h) * 100)};width:4.8%">${SPARK_SINGLE}</svg>`
    : ''
}

function figure(L, h) {
  const ph = photos[h.id]
  if (!ph || !ph.full) return ''
  const c = collages[h.id]
  if (!c) {
    return `<figure class="hp-figure"><img class="hp-photo" src="/${esc(ph.full)}" alt="${esc(h.name)}" fetchpriority="high"/>${credit(L, ph, false)}</figure>`
  }
  const fh = c.frame_h
  const sparkHTML = sparks(c)
  const el = isNum(h.elevation) ? elevText(L, h) : null
  const labels = [el, regionName(L, regionOf(h))].filter(Boolean)
  const s = c.second
  return (
    `<figure class="hp-figure"><div class="hp-collage" style="aspect-ratio:1000/${fh}">` +
    `<div class="hp-piece"><img src="/${esc(c.main.src)}" width="${c.main.w}" height="${c.main.h}" alt="${esc(h.name)}" fetchpriority="high"/>${sparkHTML}</div>` +
    `<img class="hp-second" src="/${esc(s.src)}" width="${s.w}" height="${s.h}" alt="" style="left:${pct(s.x / 10)};top:${pct((s.y / fh) * 100)};width:${pct(s.width / 10)}"/>` +
    c.tapes.map((tp) => tape(tp, fh)).join('') +
    (labels.length ? `<div class="hp-labels" aria-hidden="true" style="top:${pct((c.label_top / fh) * 100)}">${labels.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : '') +
    `</div>${credit(L, ph, true, s.kind === 'photo' && seconds[h.id] && seconds[h.id].file ? seconds[h.id] : null)}</figure>`
  )
}

// ---------------------------------------------------------------- nearby

// What the region page filters read off a card (src/regionpage.js).
const filterData = (o) =>
  ` data-hut data-id="${esc(o.id)}" data-region="${esc(o.region || '')}" data-type="${esc(o.type || '')}" data-band="${bandOf(o)}" data-warden="${esc(wardenOf(o))}" data-assoc="${esc(assocOf(o))}"` +
  (o.shower === true ? ' data-shower' : '') +
  (bedsOf(o) != null ? ` data-beds="${bedsOf(o)}"` : '') +
  (o.hr_hut_id != null ? ` data-hr="${esc(o.hr_hut_id)}"` : '')

// `lineOf`: a list page's own availability line for a bookable hut (the next
// free private room, the beds free this weekend) instead of the next free bed.
function card(L, o, d, filterable = false, lineOf = null) {
  const ph = photos[o.id]
  const linked = builtIds.has(o.id)
  const meta = [typeLabel(L, o), elevText(L, o)].filter(Boolean).join(' · ')
  const name = linked ? `<a class="hp-card-link" href="${pagePath(L.lang, o)}">${esc(o.name)}</a>` : esc(o.name)
  let bandHTML
  if (isBookable(o)) {
    const nf = nextFree(o)
    let line = lineOf
      ? lineOf(o)
      : nf
      ? `<span>${gauge(nf.free, 11)} ${esc(nextFreeText(L, nf))}</span>`
      : recOf(o)
        ? `<span>${esc(noneText(L, o))}</span>`
        : ''
    // With dates picked, the filters put the free beds of those nights here.
    if (filterable) line = `<div class="hp-avail">${line}</div>`
    // The opening season under it, as on the app's cards; the filters leave it be.
    const season = seasonOf(L, o)
    if (season) line = `<div>${line}<div class="hf-season-line">${esc(season.card)}</div></div>`
    bandHTML = `<div class="hf-card-band">${line}<div>${bookButton(L, o)}</div></div>`
  } else if (o.phone) {
    bandHTML = `<div class="hf-card-band hf-card-band-row"><a class="hf-call hf-tap" href="${esc(telHref(o.phone))}" aria-label="${esc(L.t('call.aria', { hut: o.name, phone: phoneLabel(o.phone) }))}">${icon('phone', 14, 1.8)}${esc(L.t('call.label', { phone: phoneLabel(o.phone) }))}</a><span>${esc(L.t('page.notBookable'))}</span></div>`
  } else if (o.website) {
    bandHTML = `<div class="hf-card-band hf-card-band-row"><a class="hf-call hf-tap" href="${esc(webHref(o.website))}" target="_blank" rel="noopener" aria-label="${esc(L.t('contact.websiteAria', { hut: o.name, host: webLabel(o.website) }))}">${icon('globe', 14, 1.8)}${esc(L.t('contact.website'))}</a><span>${esc(L.t('page.notBookable'))}</span></div>`
  } else {
    bandHTML = `<div class="hf-card-band"><span>${esc(L.t('page.notBookableNoContact'))}</span></div>`
  }
  return (
    `<div class="hp-card"${filterable ? filterData(o) : ''}><div class="hf-card-head">` +
    (ph && ph.card ? `<img class="hf-thumb" src="/${esc(ph.card)}" width="96" height="72" alt="" loading="lazy" decoding="async"/>` : '') +
    `<div class="hf-card-title"><div class="hp-card-name">${name}</div>` +
    (meta ? `<div class="hf-card-meta">${esc(meta)}</div>` : '') +
    (d != null ? `<div class="hf-card-meta">${esc(L.t('page.away', { km: L.nf(d, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) }))}</div>` : '') + '</div>' +
    (linked ? `<svg class="hf-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON.chevron}</svg>` : '') +
    `</div>${tagList(hutTags(L, o).slice(0, 3))}${bandHTML}</div>`
  )
}

/* B1 on the design canvas (HutPage, HutPageWF): above Huts nearby, the trails through this
   hut, as Plan a hike's cards (two at most, the top-ranked first): photo with the nights,
   name, length and stages, the walks to and from this hut, See the trail. A hut on no trail
   that Plan a trip has walks from gets "Plan a custom trail" instead, opening Plan a trip
   there. Any other hut gets neither. */
function hutTrailsSection(L, h) {
  const on = TRAILS.filter((t) => t.huts.includes(h.id))
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .slice(0, 2)
  if (on.length) {
    const placeName = (t, s, end) => {
      const id = s[`${end}_hut`]
      if (id && id.startsWith('village:')) return t.villages[id.slice(8)].name
      if (id) return hutById.get(id).name
      const pl = s[`${end}_place`]
      return pl && typeof pl === 'object' ? pl[L.lang] || pl.en : pl
    }
    const cards = on.map((t) => {
      const ph = photos[t.photo_hut]
      const km = t.stages.reduce((a, s) => a + s.km, 0)
      const meta = L.t('page.hut.trailMeta', { km: L.nf(km, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), stages: L.t('page.trail.stages', { count: t.stages.length, n: L.nf(t.stages.length) }) })
      const legs = t.stages
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => s.to_hut === h.id || s.from_hut === h.id)
        .map(({ s, i }) =>
          `<li><b>${esc(L.t('page.trail.fromTo', { from: placeName(t, s, 'from'), to: placeName(t, s, 'to') }))}</b>` +
          `<span>${esc(L.t('page.hut.leg', { t: s.time, km: L.nf(Math.round(s.km)), n: L.nf(i + 1) }))}</span></li>`,
        )
        .join('')
      const n = t.huts.length
      return (
        `<article class="hp-hike">` +
        `<div class="hp-hike-img">` +
        (ph && ph.full ? `<img src="/${esc(ph.full)}" alt="${esc(L.t('page.trail.photoOf', { hut: hutById.get(t.photo_hut).name, name: t.name }))}" loading="lazy" decoding="async">` : '') +
        `<span class="hp-hike-tag">${esc(L.t('page.hikes.nightsTag', { count: n, n: L.nf(n) }))}</span></div>` +
        `<div class="hp-hike-body"><div><h3 class="hp-hike-name">${esc(t.name)}</h3><p class="hp-hike-meta">${esc(meta)}</p></div>` +
        (legs ? `<ul class="hp-hike-legs">${legs}</ul>` : '') +
        `<a class="hp-btn hp-hike-go" href="${trailPath(L.lang, t)}" aria-label="${esc(L.t('page.hikes.seeAria', { name: t.name }))}">${esc(L.t('page.hikes.see'))}<span aria-hidden="true">→</span></a>` +
        `</div></article>`
      )
    })
    return `<section class="hp-section hp-hut-trails" aria-labelledby="trails-h"><h2 class="hp-h2" id="trails-h">${esc(L.t('page.hut.trails'))}</h2><div class="hp-hut-trail-grid">${cards.join('')}</div></section>`
  }
  if (!planIds.has(h.id)) return ''
  return (
    `<section class="hp-hutcustom" aria-labelledby="custom-h"><div class="hp-hutcustom-text">` +
    `<h2 class="hp-hutcustom-h" id="custom-h">${esc(L.t('page.hikes.custom'))}</h2>` +
    `<p>${esc(L.t('page.hut.customText', { hut: h.name }))}</p></div>` +
    `<a class="hp-hutcustom-go" href="${planStart(L.lang, h.id)}">${esc(L.t('page.hikes.customGo'))}<span aria-hidden="true">→</span></a></section>`
  )
}

function nearbySection(L, h) {
  const near = nearby(h)
  if (!near.length) return ''
  const heading = isBookable(h) ? L.t('page.nearby') : L.t('page.nearbyBookable')
  const mapData = {
    self: { name: h.name, lat: h.lat, lng: h.lng, bookable: isBookable(h) },
    near: near.map(({ hut: o }) => ({ name: o.name, lat: o.lat, lng: o.lng, bookable: isBookable(o), url: builtIds.has(o.id) ? pagePath(L.lang, o) : null })),
  }
  const coords = L.t('page.coords', { lat: L.nf(h.lat, { minimumFractionDigits: 4, maximumFractionDigits: 4 }), lng: L.nf(h.lng, { minimumFractionDigits: 4, maximumFractionDigits: 4 }) })
  const map =
    `<div class="hp-mapcol"><div class="hp-mapbox" id="hut-map" data-map role="region" aria-label="${esc(L.t('page.mapAria', { hut: h.name }))}">` +
    `<div class="hp-map"></div>` +
    `<div class="hp-map-legend" aria-hidden="true"><span><span class="hp-pin"></span>${esc(L.t('legend.bookable'))}</span><span><span class="hp-pin hp-pin-muted"></span>${esc(L.t('legend.contact'))}</span></div>` +
    `<button type="button" class="hp-map-close" hidden>${icon('close', 16, 2)}${esc(L.t('page.closeMap'))}</button>` +
    `<script type="application/json">${JSON.stringify(mapData).replace(/</g, '\\u003c')}</script></div>` +
    `<div class="hp-map-foot"><span>${esc(coords)}</span><button type="button" class="hf-tap-min" data-expand aria-controls="hut-map" hidden>${icon('expand', 14, 2)}<span class="hp-u">${esc(L.t('page.expandMap'))}</span></button></div></div>`
  const more = isBookable(h) ? '' : `<a class="hp-more hf-tap-min" href="${homePath(L.lang)}"><span class="hp-u">${esc(L.t('page.pickDates'))}</span></a>`
  return `<section class="hp-section" aria-labelledby="near-h"><h2 class="hp-h2" id="near-h">${esc(heading)}</h2><div class="hp-near"><div class="hp-cards">${near.map(({ hut, d }) => card(L, hut, d)).join('')}</div>${map}</div>${more}</section>`
}

// ---------------------------------------------------------------- region pages

/* One page per region (/de/tyrol/, /en/tyrol/): its huts with something of
   their own to show, the bookable ones first (soonest free beds first), then
   the ones you contact directly. Every name links to its hut page, so these
   are the plain links a search engine can follow to the huts. A region with
   fewer than REGION_MIN huts gets no page. */
const REGION_MIN = 10
// Addresses are English in every language: /de/styria/ and /en/styria/.
const regionSlug = (r) => slugify(regionName(i18n('en'), r))
const regionPath = (lang, r) => `/${lang}/${regionSlug(r)}/`
const regionUrl = (lang, r) => SITE + regionPath(lang, r)
const countIn = (r) => huts.filter((h) => h.region === r).length
const REGIONS = [...new Set(huts.map(regionOf).filter(Boolean))]
  .filter((r) => countIn(r) >= REGION_MIN)
  .sort((a, b) => countIn(b) - countIn(a))
const hasRegionPage = (r) => REGIONS.includes(r)

// Soonest free beds first (of one room type, given `i`); ISO dates compare as
// plain text, nothing free last.
const bySoonest = (list, i = null) =>
  list
    .map((h) => ({ h, nf: i == null ? nextFree(h) : nextFreeIn(h, i) }))
    .sort((a, b) => {
      const x = a.nf ? a.nf.date : '9999'
      const y = b.nf ? b.nf.date : '9999'
      return x < y ? -1 : x > y ? 1 : a.h.name.localeCompare(b.h.name, 'de')
    })
    .map((x) => x.h)

function regionData(r) {
  const all = huts.filter((h) => h.region === r)
  const listed = all.filter((h) => builtIds.has(h.id) && (isBookable(h) || indexable(h)))
  const book = bySoonest(listed.filter(isBookable))
  const contact = listed.filter((h) => !isBookable(h)).sort((a, b) => a.name.localeCompare(b.name, 'de'))
  // Only measured elevations: an estimate shouldn't set the range.
  const known = all.filter((h) => isNum(h.elevation) && !h.elevation_estimated)
  const pick = (cmp) => known.reduce((m, h) => (cmp(h.elevation, m.elevation) ? h : m), known[0])
  return {
    all, book, contact,
    low: pick((x, y) => x < y),
    high: pick((x, y) => x > y),
    free: book.filter((h) => nextFree(h)).length,
    hidden: all.length - listed.length,
  }
}

/* The app's filters, above the cards: dates and room type, then More filters
   (type, elevation, warden, association, shower). Rendered here so the page
   doesn't jump; src/regionpage.js makes them work and fills in the
   counts. Without JavaScript they are hidden, and every card shows. */
const CLIENT_STRINGS = [
  'date.checkIn', 'date.checkOut', 'date.add', 'date.prevMonth', 'date.nextMonth', 'date.pickCheckIn', 'date.pickCheckOut', 'date.summerOnly',
  'date.dayAria', 'date.nights', 'date.checkInPending', 'date.noDates',
  'avail.free', 'avail.fewest', 'avail.full', 'avail.notYet', 'avail.notOnline', 'avail.beds', 'avail.asOf',
  'bucket.dorm', 'bucket.shared', 'bucket.priv', 'bucketPlural.dorm', 'bucketPlural.shared', 'bucketPlural.priv',
  'unlisted.noteDatesRoom', 'unlisted.noteDates', 'unlisted.noteRoom',
  'empty.nothingFreeNights', 'empty.nothingFreeNight', 'empty.noMatch',
  'more.applied', 'more.show', 'chip.removeAria',
  // the hut pop-up
  'avail.nextFree', 'avail.none', 'avail.noneUntil', 'book.online', 'book.aria', 'call.label', 'call.aria', 'band.notBookable',
  'contact.website', 'contact.websiteAria', 'contact.email', 'contact.emailAria',
  'detail.closeAria', 'detail.hutPageAria', 'detail.description', 'detail.readMore', 'detail.showLess', 'detail.translatedNote',
  'detail.priceList', 'detail.priceListAria', 'page.nextFree.priv',
  // the winter room and the opening season
  'avail.nextFreeWinter', 'avail.winterNote', 'avail.winterSome', 'bucket.winter', 'season.heading', 'note.heading', 'note.headingOurs',
]
/* What the hut pop-up on a region page shows, as in the app's pop-up: the
   photo, the name (linking to the hut page), how to reach the hut, every tag
   and the booking row. The hut's own text loads with /hut_texts.json when the
   first pop-up opens, as in the app. */
function popData(L, h) {
  const ph = photos[h.id]
  const o = { n: h.name, m: [typeLabel(L, h), regionName(L, regionOf(h)), elevText(L, h)].filter(Boolean).join(' · ') }
  if (builtIds.has(h.id)) o.u = pagePath(L.lang, h)
  // The opening season, worded here so the page script needs no season rules.
  const season = seasonOf(L, h)
  if (season) o.s = [season.title, season.details]
  // The hut's own message in the booking form: [text, its language, 1 when it's our translation]. Its own key:
  // `n` is the name (until 21 Dec they shared it, and pop-ups showed "Note from the hut: A").
  const hutNote = noteOf(recOf(h), L.lang)
  if (hutNote) o.nt = hutNote.ours ? [hutNote.text, hutNote.lang, 1] : [hutNote.text, hutNote.lang]
  // The credit as on the hut page: plain to look at, but the photographer links
  // to the photo on Commons and the licence to its terms. HTML, made here.
  if (ph && ph.full) {
    const link = (href, text) => (href ? `<a href="${esc(href)}">${text}</a>` : text)
    o.p = `/${ph.full}`
    o.c = `${esc(L.t('detail.photoCredit'))} ${link(ph.page, esc(ph.credit || ''))} · ${link(ph.license_url, `<span class="hp-nowrap">${esc(ph.license || '')}</span>`)}`
  }
  if (h.phone) o.tel = [telHref(h.phone), phoneLabel(h.phone)]
  const reno = renovationText(L, h)
  if (reno) o.reno = reno
  if (h.website) o.web = [webHref(h.website), webLabel(h.website)]
  if (h.email) o.mail = h.email
  o.tags = hutTags(L, h).map((g) => (g.href ? [g.label, 0, g.href] : g.club ? [g.label, 1] : [g.label]))
  if (isBookable(h)) {
    if (!renovationOf(h, TODAY)) o.book = h.hr_booking_url
    const x = (h.club ? CLUB_LABEL[h.club] || h.club : '') +
      (isNum(h.hr_half_board_eur) ? L.t('detail.halfBoard', { n: h.hr_half_board_eur }) : '') +
      (h.hr_dogs === true ? L.t('detail.dogsWelcome') : h.hr_dogs === false ? L.t('detail.noDogs') : '')
    if (x) o.x = x.replace(/^ · /, '')
    if (h.hr_price_pdf) o.pdf = h.hr_price_pdf
  }
  if (h.hr_hut_id != null) o.hr = String(h.hr_hut_id)
  if (textOf(h)) o.txt = 1
  return o
}

function listFilters(L, listed, regions = null, room = null, dates = null) {
  const pill = (g, v, label, chip = label) =>
    `<button type="button" class="hf-tap hf-pill hp-pill" data-g="${g}" data-v="${esc(v)}" data-chip="${esc(chip)}" aria-pressed="false">${esc(label)}<span class="hp-pill-n"></span></button>`
  const all = (g, label) => `<button type="button" class="hf-tap hf-pill hp-pill" data-g="${g}" data-v="" aria-pressed="true">${esc(label)}</button>`
  const group = (id, label, pills, note = '') =>
    `<div class="hp-fgroup"><div class="hp-flabel" id="${id}">${esc(label)}</div><div class="hp-pills" role="group" aria-labelledby="${id}">${pills}</div>` +
    (note ? `<p class="hp-fnote">${esc(note)}</p>` : '') + '</div>'
  const field = (which, caption) =>
    `<button type="button" class="hp-dfield hf-tap-min" data-field="${which}" aria-expanded="false" aria-haspopup="dialog"><span class="hp-dcap">${esc(caption)}</span><span class="hp-dval">${esc(L.t('date.add'))}</span></button>`
  const bands = ELEV_BANDS.map((b) => pill('band', b.key, bandLabel(L, b)))
  if (listed.some((h) => bandOf(h) === 'unknown')) bands.push(pill('band', 'unknown', L.t('elev.unknown')))
  const more =
    group('f-type', L.t('filter.type'), all('type', L.t('pill.all')) + TYPE_KEYS.map((k) => pill('type', k, L.t(`type.${k}`))).join('')) +
    group('f-band', L.t('filter.elevation'), all('band', L.t('pill.all')) + bands.join('')) +
    group('f-warden', L.t('filter.warden'), all('warden', L.t('pill.all')) + ['bewirtschaftet', 'selbstversorger'].map((w) => pill('warden', w, L.t(`warden.${w}`))).join('')) +
    group('f-assoc', L.t('filter.association'), all('assoc', L.t('pill.all')) +
      ['alpine_club', 'naturfreunde', 'private'].map((a) => pill('assoc', a, L.t(`assoc.${a}`))).join('') +
      pill('assoc', 'unknown', L.t('pill.unlisted'), L.t('label.assocUnlisted'))) +
    group('f-shower', L.t('filter.amenities'), pill('shower', '1', L.t('pill.hasShower'), L.t('tag.shower')))
  const config = {
    locale: L.locale,
    numLocale: NUMBER_LOCALES[L.lang] || L.locale,
    maxNights: 31,
    strings: Object.fromEntries(CLIENT_STRINGS.map((k) => [k, DICTS[L.lang][k] ?? en[k]])),
  }
  return (
    `<div class="hp-filters" role="search" aria-label="${esc(L.t('page.region.filters'))}" data-filters data-avail="/availability.json" data-texts="/hut_texts.json"${room ? ` data-room="${room}"` : ''}${dates ? ` data-from="${dates.from}" data-to="${dates.to}"` : ''}>` +
    `<div class="hp-frow">` +
    `<div class="hp-fgroup hp-fdates"><div class="hp-flabel" id="f-dates">${esc(L.t('filter.available'))}</div>` +
    `<div class="hp-dfields" role="group" aria-labelledby="f-dates">${field('start', L.t('date.checkIn'))}${field('end', L.t('date.checkOut'))}` +
    `<button type="button" class="hp-dclear" data-dclear hidden>${esc(L.t('date.clear'))}</button></div>` +
    `<p class="hp-dstatus" data-dstatus>${esc(L.t('date.noDates'))}</p><p class="hp-asof" data-asof></p></div>` +
    // The calendar opens under the dates on a phone, under the whole row where there is room.
    `<div class="hp-pick" role="dialog" aria-label="${esc(L.t('date.dialogAria'))}" data-cal hidden></div>` +
    // A page across regions (huts with dogs) gets the app's region pills too.
    (regions ? group('f-region', L.t('filter.region'), all('region', L.t('pill.all')) + regions.map((r) => pill('region', r, regionName(L, r))).join('')) : '') +
    (room ? '' : group('f-room', L.t('filter.roomType'), all('room', L.t('pill.any')) + BUCKETS.map((k) => pill('room', k, L.t(`bucket.${k}`))).join(''), L.t('filter.roomTypeNote'))) +
    `</div>` +
    `<div class="hp-fbar"><button type="button" class="hp-morebtn hf-tap" aria-expanded="false" aria-controls="more-filters">${esc(L.t('more.button'))}` +
    `<span class="hp-badge" aria-hidden="true" hidden></span><span class="hf-vh" data-applied></span></button>` +
    `<div class="hp-chips" data-chips></div>` +
    `<button type="button" class="hp-linkbtn hf-tap" data-clearall hidden>${esc(L.t('clear.filters'))}</button></div>` +
    `<div class="hp-morepanel" id="more-filters" aria-label="${esc(L.t('more.button'))}" tabindex="-1" hidden>` +
    `<div class="hp-morehead"><span class="hp-moretitle">${esc(L.t('more.button'))}</span>` +
    `<button type="button" class="hp-done hf-tap" data-close>${esc(L.t('more.done'))}</button>` +
    `<button type="button" class="hp-x hf-tap" data-close aria-label="${esc(L.t('more.closeAria'))}">${icon('close', 20, 2)}</button></div>` +
    `<div class="hp-moregroups">${more}</div>` +
    `<div class="hp-morefoot"><button type="button" class="hp-linkbtn hf-tap" data-clearmore>${esc(L.t('more.clear'))}</button>` +
    `<button type="button" class="hp-show hf-tap" data-close data-show></button></div></div>` +
    `<script type="application/json">${JSON.stringify(config).replace(/</g, '\\u003c')}</script>` +
    `</div>`
  )
}

/* A section of cards. The note says what the filters can't know about
   these huts, and the empty line is for when they leave none; the filters
   fill both in. A section that `collapses` goes instead, when it is one of
   several of the same kind (the regions on the dogs page). */
function listSection(L, { id, kind, heading, list, aside = '', collapse = false, lineOf = null }) {
  if (!list.length) return ''
  const h2 = `<h2 class="hp-h2" id="${id}">${esc(heading)} <span class="hp-count" data-count>${esc(L.nf(list.length))}</span></h2>`
  return (
    `<section class="hp-section" aria-labelledby="${id}" data-section="${kind}"${collapse ? ' data-collapse' : ''}>` +
    (aside ? `<div class="hp-section-head">${h2}${aside}</div>` : h2) +
    `<p class="hp-note" data-note hidden></p><p class="hp-fempty" data-empty hidden></p>` +
    `<div class="hp-grid">${list.map((h) => card(L, h, null, true, lineOf)).join('')}</div></section>`
  )
}

/* The frame of a list page (a region, huts with dogs): the head with its
   structured data, the crumbs, H1 and intro, the filters, the sections, and
   the data the hut pop-up shows. */
function listPage(L, p, assets) {
  const other = PAGE_LANGS.find((c) => c !== L.lang)
  const url = SITE + p.path(L.lang)
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'CollectionPage', '@id': `${url}#page`, name: p.h1, url, description: p.desc, inLanguage: L.lang, isPartOf: { '@id': `${SITE}/#website` } },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Hüttenfinder', item: SITE + homePath(L.lang) },
          { '@type': 'ListItem', position: 2, name: p.crumb },
        ],
      },
    ],
  }
  const head = [
    '<meta charset="utf-8">',
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(p.title)}</title>`,
    `<meta name="description" content="${esc(p.desc)}">`,
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    `<link rel="canonical" href="${url}">`,
    ...(p.noindex ? ['<meta name="robots" content="noindex, follow">'] : []),
    ...PAGE_LANGS.map((c) => `<link rel="alternate" hreflang="${c}" href="${SITE + p.path(c)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE + p.path(DEFAULT_LANG)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Hüttenfinder">',
    `<meta property="og:title" content="${esc(p.title)}">`,
    `<meta property="og:description" content="${esc(p.desc)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${OG_LOCALES[L.lang]}">`,
    `<meta property="og:image" content="${SITE}/og-image.png">`,
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
    ...assets,
  ].join('\n')
  const crumbs =
    `<nav class="hp-crumbs" aria-label="${esc(L.t('page.crumbs'))}"><ol>` +
    `<li><a href="${homePath(L.lang)}">${esc(L.t('page.huts'))}</a></li><li aria-current="page">${esc(p.crumb)}</li></ol></nav>`
  const pop = Object.fromEntries(p.listed.map((h) => [h.id, popData(L, h)]))
  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp">` +
    siteHeader(L, other, p.path(other)) +
    `<main class="hp-wrap hp-main"><div>${crumbs}<div class="hp-region-top"><h1 class="hp-name">${esc(p.h1)}</h1>` +
    `<p class="hp-summary">${esc(p.intro)}</p></div>${p.bare ? '' : listFilters(L, p.listed, p.regions, p.room, p.dates)}</div>` +
    p.sections +
    // When the filters leave no hut in any section that collapses.
    (p.sections.includes('data-collapse') ? `<p class="hp-fempty" data-none hidden></p>` : '') +
    (p.more || '') +
    `<script type="application/json" data-pop>${JSON.stringify(pop).replace(/</g, '\\u003c')}</script>` +
    `</main>` +
    siteFooter(L, p.crumb, 'page.footer.wrongPage') +
    `</div>\n</body>\n</html>\n`
  )
}

function regionPage(L, r, assets) {
  const d = regionData(r)
  const name = regionName(L, r)
  // a non-breaking space, so "3,272 m" never splits over two lines
  const m = (h) => L.t('page.elev', { n: L.nf(Math.round(h.elevation)) }).replace(' ', '\u00a0')
  const intro = [
    L.t('page.region.intro', { n: L.nf(d.all.length), region: name, low: m(d.low), high: m(d.high) }),
    d.book.length ? L.t('page.region.introBook', { count: d.book.length, b: L.nf(d.book.length) }) : '',
    d.book.length ? (d.free ? L.t('page.region.introFree', { count: d.free, f: L.nf(d.free) }) : L.t('page.region.introNoFree')) : '',
    L.t('page.region.introHigh', { hut: d.high.name, elev: m(d.high) }),
  ].filter(Boolean).join(' ')
  const more = d.hidden
    // Not filtered, so the filters hide it while any is on. The app opens on the region.
    ? `<p class="hp-region-more" data-unfiltered><a class="hp-more hf-tap-min" href="${homePath(L.lang)}?region=${REGION_KEYS[r]}"><span class="hp-u">${esc(L.t('page.region.more', { count: d.hidden, n: L.nf(d.hidden), region: name }))}</span>&nbsp;→</a></p>`
    : ''
  return listPage(L, {
    path: (c) => regionPath(c, r),
    title: L.t('page.region.title', { region: name }),
    desc: L.t('page.region.meta', { n: L.nf(d.all.length), region: name, b: L.nf(d.book.length) }),
    h1: L.t('page.region.h1', { region: name }),
    crumb: name,
    intro,
    listed: [...d.book, ...d.contact],
    sections:
      listSection(L, { id: 'book-h', kind: 'book', heading: L.t('page.region.book'), list: d.book }) +
      listSection(L, { id: 'contact-h', kind: 'contact', heading: L.t('page.region.contact'), list: d.contact }),
    more,
  }, assets)
}

/* Huts with dogs (/en/huts-with-dogs/): the huts that say on hut-reservation.org
   that dogs are welcome, all bookable online, by region. Most huts don't say
   either way; they aren't on the list, and the intro says so. */
const dogsPath = (lang) => `/${lang}/huts-with-dogs/`
const DOG_HUTS = huts.filter((h) => h.hr_dogs === true && isBookable(h) && builtIds.has(h.id))

function dogsPage(L, assets) {
  const groups = new Map()
  for (const h of DOG_HUTS) groups.set(regionOf(h), [...(groups.get(regionOf(h)) || []), h])
  const regions = [...groups.keys()].sort((a, b) => groups.get(b).length - groups.get(a).length)
  const n = DOG_HUTS.length
  const free = DOG_HUTS.filter((h) => nextFree(h)).length
  const intro = [
    L.t('page.dogs.intro', { count: n, n: L.nf(n) }),
    free ? L.t('page.dogs.introFree', { count: free, f: L.nf(free) }) : L.t('page.dogs.introNoFree'),
    L.t('page.dogs.introUnknown'),
  ].join(' ')
  const sections = regions
    .map((r) => {
      const name = r ? regionName(L, r) : L.t('region.other')
      const aside = hasRegionPage(r)
        ? `<a class="hp-more hf-tap-min" href="${regionPath(L.lang, r)}"><span class="hp-u">${esc(L.t('page.list.allIn', { region: name }))}</span>&nbsp;→</a>`
        : ''
      return listSection(L, { id: `dogs-${REGION_KEYS[r] || 'other'}`, kind: 'book', heading: name, list: bySoonest(groups.get(r)), aside, collapse: true })
    })
    .join('')
  return listPage(L, {
    path: dogsPath,
    title: L.t('page.dogs.title'),
    desc: L.t('page.dogs.meta', { count: n, n: L.nf(n) }),
    h1: L.t('page.dogs.h1'),
    crumb: L.t('page.dogs.crumb'),
    intro,
    listed: regions.flatMap((r) => bySoonest(groups.get(r))),
    regions: regions.filter(Boolean),
    sections,
  }, assets)
}

/* Huts with private rooms (/en/huts-with-private-rooms/): the huts whose
   booking page lists private rooms, all bookable online, by region. Room
   type is fixed to private rooms, so dates mean a private room free every
   night, and each card gives the next free private room. */
const privPath = (lang) => `/${lang}/huts-with-private-rooms/`
const PRIV = 2 // private rooms in the availability arrays
const PRIV_HUTS = huts.filter((h) => isBookable(h) && builtIds.has(h.id) && recOf(h)?.caps?.[PRIV] > 0)
function privPage(L, assets) {
  const groups = new Map()
  for (const h of PRIV_HUTS) groups.set(regionOf(h), [...(groups.get(regionOf(h)) || []), h])
  const regions = [...groups.keys()].sort((a, b) => groups.get(b).length - groups.get(a).length)
  const n = PRIV_HUTS.length
  const free = PRIV_HUTS.filter((h) => nextFreeIn(h, PRIV)).length
  const intro = [
    L.t('page.priv.intro', { count: n, n: L.nf(n) }),
    free ? L.t('page.priv.introFree', { count: free, f: L.nf(free) }) : L.t('page.priv.introNoFree'),
    L.t('page.priv.introUnknown'),
  ].join(' ')
  // Each card: the next free private room.
  const lineOf = (o) => {
    const nf = nextFreeIn(o, PRIV)
    return nf
      ? `<span>${gauge(nf.free, 11)} ${esc(L.t('page.nextFree.priv', { date: fmtISO(nf.date), n: L.nf(nf.free) }))}</span>`
      : recOf(o) ? `<span>${esc(noneText(L, o, PRIV))}</span>` : ''
  }
  const sections = regions
    .map((r) => {
      const name = r ? regionName(L, r) : L.t('region.other')
      const aside = hasRegionPage(r)
        ? `<a class="hp-more hf-tap-min" href="${regionPath(L.lang, r)}"><span class="hp-u">${esc(L.t('page.list.allIn', { region: name }))}</span>&nbsp;→</a>`
        : ''
      return listSection(L, { id: `priv-${REGION_KEYS[r] || 'other'}`, kind: 'book', heading: name, list: bySoonest(groups.get(r), PRIV), aside, collapse: true, lineOf })
    })
    .join('')
  return listPage(L, {
    path: privPath,
    title: L.t('page.priv.title'),
    desc: L.t('page.priv.meta', { count: n, n: L.nf(n) }),
    h1: L.t('page.priv.h1'),
    crumb: L.t('page.priv.h1'),
    intro,
    listed: regions.flatMap((r) => bySoonest(groups.get(r), PRIV)),
    regions: regions.filter(Boolean),
    room: 'priv',
    sections,
  }, assets)
}

/* Free beds this weekend (/en/free-beds-this-weekend/): the bookable huts
   with a free bed every night of the coming weekend, Friday and Saturday
   night (on a Saturday, that night only). Built with every deploy, which
   the free beds' refresh runs about five times a day, so the weekend moves
   on by itself. The page starts with those dates picked in the filters. */
const weekendPath = (lang) => `/${lang}/free-beds-this-weekend/`
const WEEKEND = (() => {
  const dow = utc(TODAY).getUTCDay() // 0 Sunday … 6 Saturday
  const from = dow === 6 ? TODAY : addDays(TODAY, (5 - dow + 7) % 7)
  const nights = dow === 6 ? [from] : [from, addDays(from, 1)]
  return { from, to: addDays(from, nights.length), nights }
})()
// Only in the summer (src/season.js, Elly, 20 Dec): in winter what's free online is mostly winter rooms,
// so the page says when it's back, is noindex and out of the sitemap, and no hut gets the tag.
const WEEKEND_ON = inSummer(WEEKEND.nights[0])
// The fewest free beds across the weekend's nights, winter room included; 0 if any night is full or closed.
const weekendFree = (h) => {
  if (!WEEKEND_ON) return 0
  // Serviced nights only: the list doesn't count the winter room (src/avail.js).
  const rec = servicedOnly(recOf(h))
  if (!rec) return 0
  return Math.min(...WEEKEND.nights.map((d) => totalOf(bedsOn(rec, d))))
}
const WEEKEND_HUTS = huts.filter((h) => isBookable(h) && builtIds.has(h.id) && weekendFree(h) > 0)

function weekendPage(L, assets) {
  if (!WEEKEND_ON) {
    return listPage(L, {
      path: weekendPath,
      title: L.t('page.weekend.title'),
      desc: L.t('page.weekend.offSeason', { month: openingMonth(L.locale) }),
      h1: L.t('page.weekend.h1'),
      crumb: L.t('page.weekend.h1'),
      intro: L.t('page.weekend.offSeason', { month: openingMonth(L.locale) }),
      listed: [],
      regions: [],
      sections: '',
      noindex: true,
      bare: true,
    }, assets)
  }
  const groups = new Map()
  for (const h of WEEKEND_HUTS) groups.set(regionOf(h), [...(groups.get(regionOf(h)) || []), h])
  const regions = [...groups.keys()].sort((a, b) => groups.get(b).length - groups.get(a).length)
  // Most free beds first.
  const ordered = (r) => [...groups.get(r)].sort((a, b) => weekendFree(b) - weekendFree(a) || a.name.localeCompare(b.name, 'de'))
  const n = WEEKEND_HUTS.length
  const day = (iso) => L.date(iso, { weekday: 'short', day: 'numeric', month: 'short' })
  const range = `${day(WEEKEND.from)} – ${day(WEEKEND.to)}`
  const intro = [
    n ? L.t('page.weekend.intro', { count: n, n: L.nf(n), range }) : L.t('page.weekend.introNone', { range }),
    L.t('page.weekend.introFresh'),
    L.t('page.weekend.introUnknown'),
  ].join(' ')
  // Each card: the beds free every night of the weekend (the filters then show them per room type).
  const lineOf = (o) => {
    const f = weekendFree(o)
    return `<span>${gauge(f, 11)} ${esc(L.t('page.weekend.cardFree', { count: f, n: L.nf(f) }))}</span>`
  }
  const sections = regions
    .map((r) => {
      const name = r ? regionName(L, r) : L.t('region.other')
      const aside = hasRegionPage(r)
        ? `<a class="hp-more hf-tap-min" href="${regionPath(L.lang, r)}"><span class="hp-u">${esc(L.t('page.list.allIn', { region: name }))}</span>&nbsp;→</a>`
        : ''
      return listSection(L, { id: `weekend-${REGION_KEYS[r] || 'other'}`, kind: 'book', heading: name, list: ordered(r), aside, collapse: true, lineOf })
    })
    .join('')
  return listPage(L, {
    path: weekendPath,
    title: L.t('page.weekend.title'),
    desc: L.t('page.weekend.meta', { count: n, n: L.nf(n) }),
    h1: L.t('page.weekend.h1'),
    crumb: L.t('page.weekend.h1'),
    intro,
    listed: regions.flatMap(ordered),
    regions: regions.filter(Boolean),
    dates: { from: WEEKEND.from, to: WEEKEND.to },
    sections,
  }, assets)
}

// ---------------------------------------------------------------- trail pages

/* One page per named hut-to-hut trail (/en/hikes/stubaier-hoehenweg/), from
   data/trails.json: the stages, each night's hut with its next free beds, and
   the ways up from the valley, every figure with its source. Static, like the
   hut pages, so search engines and AI crawlers read all of it without running
   JavaScript. Addresses are English in every language. */
// Off the site while SHOW_TRAILS is false (src/features.js): no trail, Plan a hike, Plan a trip or booking page,
// and no link to them, since everything below follows TRAILS (and PLAN, built from it).
const TRAILS = SHOW_TRAILS && exists('data/trails.json') ? readJSON('data/trails.json').trails : []
const hutById = new Map(huts.map((h) => [h.id, h]))
/* A night in a village rather than a hut (data/trails.json "villages", e.g. the Dachstein
   Rundwanderweg's Bad Mitterndorf): a night stop like a hut, as "village:<key>" in the trail's
   huts and stages, with its own card ("Village · 812 m", "Guesthouses and hotels in the
   village", a link to places to stay: its tourist board's page, "stay": { de, en }, de when
   there's no English one). It never gets a hut page and never counts as a hut. */
const stayOf = (L, h) => (h.stay ? h.stay[L.lang] || h.stay.de || null : null)
for (const t of TRAILS) {
  for (const [k, v] of Object.entries(t.villages || {})) {
    hutById.set(`village:${k}`, { id: `village:${k}`, name: v.name, elevation: v.elevation, lat: v.lat, lng: v.lng, village: true, stay: v.stay, hr_hut_id: null, phone: null, website: null })
  }
}
const trailPath = (lang, t) => `/${lang}/hikes/${t.slug}/`
const trailUrl = (lang, t) => SITE + trailPath(lang, t)
const minutesOf = (hm) => {
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}
const hmOf = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

/* The build stops on a trail that doesn't add up, so a slip in the data never
   reaches the site: an unknown hut, a stage that ends at the wrong hut, a slug
   used twice or one that isn't a plain address. */
{
  const seen = new Set()
  for (const t of TRAILS) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.slug)) throw new Error(`data/trails.json: "${t.slug}" is not a plain address`)
    if (seen.has(t.slug)) throw new Error(`data/trails.json: the slug "${t.slug}" is used twice`)
    seen.add(t.slug)
    for (const id of t.huts) if (!hutById.has(id)) throw new Error(`data/trails.json (${t.slug}): no hut ${id} in public/huts.json`)
    if (t.stages.length !== t.huts.length + 1) throw new Error(`data/trails.json (${t.slug}): ${t.huts.length} huts need ${t.huts.length + 1} stages`)
    t.stages.forEach((s, i) => {
      const to = i < t.huts.length ? t.huts[i] : undefined
      if (s.to_hut !== to) throw new Error(`data/trails.json (${t.slug}): stage ${i + 1} should end at ${to || 'the end place'}`)
      if (i > 0 && s.from_hut !== t.huts[i - 1]) throw new Error(`data/trails.json (${t.slug}): stage ${i + 1} should start at ${t.huts[i - 1]}`)
    })
    for (const w of t.ways_up || []) if (!t.huts.includes(w.hut)) throw new Error(`data/trails.json (${t.slug}): a way up to ${w.hut}, which isn't on the trail`)
    for (const a of t.alternatives || []) {
      if (!hutById.has(a.hut)) throw new Error(`data/trails.json (${t.slug}): no hut ${a.hut} in public/huts.json`)
      const n = t.huts.indexOf(a.night)
      if (n < 0) throw new Error(`data/trails.json (${t.slug}): the alternative ${a.hut} is for ${a.night}, which isn't on the trail`)
      if (a.in.from !== a.night && a.in.from !== t.huts[n - 1]) throw new Error(`data/trails.json (${t.slug}): the walk to ${a.hut} should start at that night's hut or the one before`)
      if (a.out.place ? n !== t.huts.length - 1 : a.out.to !== t.huts[n + 1]) throw new Error(`data/trails.json (${t.slug}): the walk from ${a.hut} should go on to the next night, or (last night only) to a place in the valley`)
      if (!a.in.url || !a.out.url) throw new Error(`data/trails.json (${t.slug}): the alternative ${a.hut} needs a source for each walk`)
    }
  }
  // /hikes/ is the trails' own folder: no region page may take that address.
  if (REGIONS.some((r) => regionSlug(r) === 'hikes')) throw new Error('A region page would take /hikes/, the trail pages\' folder')
}

function trailData(t) {
  const list = t.huts.map((id) => hutById.get(id))
  const km = t.stages.reduce((a, s) => a + s.km, 0)
  const min = t.stages.reduce((a, s) => a + minutesOf(s.time), 0)
  const up = t.stages.reduce((a, s) => a + s.up, 0)
  const down = t.stages.reduce((a, s) => a + s.down, 0)
  const high = list.filter((h) => isNum(h.elevation) && !h.village).sort((a, b) => b.elevation - a.elevation)[0]
  const book = list.filter(isBookable).length
  // Huts and village nights, counted apart: "2 of the 4 huts", "3 nights in villages".
  const villages = list.filter((h) => h.village).length
  return { list, km, min, up, down, high, book, hutsN: list.length - villages, villages }
}

/* A trail's line on the map and its elevation profile, from
   data/trail_geo.json (OpenStreetMap's route and EU-DEM heights, fetched once
   by hand). Both stop at the last night's hut, where the list of nights stops. */
const TRAIL_GEO = exists('data/trail_geo.json') ? readJSON('data/trail_geo.json') : {}
function decodeLine(s) {
  const pts = []
  let i = 0
  let la = 0
  let lo = 0
  while (i < s.length) {
    for (let k = 0; k < 2; k++) {
      let sh = 0
      let r = 0
      let b
      do {
        b = s.charCodeAt(i++) - 63
        r |= (b & 0x1f) << sh
        sh += 5
      } while (b >= 0x20)
      const v = r & 1 ? ~(r >> 1) : r >> 1
      if (k === 0) la += v
      else lo += v
    }
    pts.push([la / 1e5, lo / 1e5])
  }
  return pts
}
function encodeLine(pts) {
  let out = ''
  let pla = 0
  let plo = 0
  const one = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1
    let s = ''
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
      v >>= 5
    }
    return s + String.fromCharCode(v + 63)
  }
  for (const [la, lo] of pts) {
    const a = Math.round(la * 1e5)
    const b = Math.round(lo * 1e5)
    out += one(a - pla) + one(b - plo)
    pla = a
    plo = b
  }
  return out
}
const metresBetween = (a, b) => {
  const r = Math.PI / 180
  const s = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.sqrt(s))
}
// The line up to the last hut, and where along it each hut is. The build stops
// if a hut is more than 150 m from the line or the huts are out of order on it.
function trailGeo(t) {
  const g = TRAIL_GEO[t.slug]
  if (!g) return null
  const pts = decodeLine(g.line)
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + metresBetween(pts[i - 1], pts[i]))
  const at = t.huts.map((id) => {
    const h = hutById.get(id)
    let best = 0
    let bd = Infinity
    pts.forEach((p, i) => {
      const dd = metresBetween(p, [h.lat, h.lng])
      if (dd < bd) {
        bd = dd
        best = i
      }
    })
    if (bd > 150) throw new Error(`data/trail_geo.json (${t.slug}): ${h.name} is ${Math.round(bd)} m from the line`)
    return { i: best, m: cum[best] }
  })
  at.forEach((a, k) => {
    if (k && a.m <= at[k - 1].m) throw new Error(`data/trail_geo.json (${t.slug}): ${hutById.get(t.huts[k]).name} comes before the hut before it on the line`)
  })
  const end = at[at.length - 1].i
  const length = cum[end]
  const heights = g.heights.slice(0, Math.floor(length / g.heights_step_m) + 1)
  // The named passes (data/trails.json), placed where the line comes closest.
  const passes = (t.passes || []).map((ps) => {
    let best = 0
    let bd = Infinity
    pts.forEach((p, i) => {
      const dd = metresBetween(p, [ps.lat, ps.lng])
      if (dd < bd) {
        bd = dd
        best = i
      }
    })
    if (bd > 150) throw new Error(`data/trails.json (${t.slug}): the pass ${ps.name} is ${Math.round(bd)} m from the line`)
    return { name: ps.name, h: ps.m, at: Math.round(cum[best]) }
  })
  return { line: encodeLine(pts.slice(0, end + 1)), at: at.map((a) => a.m), length, heights, step: g.heights_step_m, passes, src: g }
}
for (const t of TRAILS) t.geo = trailGeo(t)

/* Plan a trip (/en/plan/, B3 on the design canvas): the walks between huts it can offer,
   written to dist/plan.json for src/planpage.js. Two kinds:
   - the trails' own stages between two huts (data/trails.json, the line and heights from
     data/trail_geo.json), with their published km, time, up and down in the trail's
     direction; the other way the time is worked out (DIN 33466) and marked as an estimate;
   - walks routed along OpenStreetMap's paths between a trail's hut and a hut with beds
     near it (data/hut_links.json, fetched once by hand): km, up and down from the route
     and EU-DEM, the time worked out, so always "about", the grade from OSM's sac_scale
     along it. Where a trail's alternatives publish that walk's time (data/trails.json),
     that time is used instead.
   A walk over 8 hours one way isn't offered that way. Huts on the same trail aren't
   linked past each other: the planner joins their stages, as the trail page does. */
const PLAN_LINKS = exists('data/hut_links.json') ? readJSON('data/hut_links.json') : null
const MAX_WALK_MIN = 480
// DIN 33466: 4 km an hour on the flat, 300 m an hour up, 500 m down; half the smaller
// of the two added to the larger. Rounded to 5 minutes.
const dinMin = (km, up, down) => {
  const h = km / 4
  const v = up / 300 + down / 500
  return Math.round(((Math.max(h, v) + Math.min(h, v) / 2) * 60) / 5) * 5
}
const nearestIdx = (pts, ll) => {
  let best = 0
  let bd = Infinity
  pts.forEach((p, i) => {
    const d = metresBetween(p, ll)
    if (d < bd) {
      bd = d
      best = i
    }
  })
  return best
}
function planData() {
  if (!TRAILS.length) return null
  const links = []
  const seen = new Set()
  const pairKey = (a, b) => [a, b].sort().join('|')
  // The trails' alternatives with a published walk: hut → hut → minutes (and km).
  const published = new Map()
  for (const t of TRAILS) {
    for (const a of t.alternatives || []) {
      published.set(`${a.in.from}>${a.hut}`, { min: minutesOf(a.in.time), km: a.in.km ?? null })
      if (a.out.to) published.set(`${a.hut}>${a.out.to}`, { min: minutesOf(a.out.time), km: a.out.km ?? null })
    }
  }
  for (const t of TRAILS) {
    const g = TRAIL_GEO[t.slug]
    const pts = g ? decodeLine(g.line) : null
    const cum = [0]
    if (pts) for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + metresBetween(pts[i - 1], pts[i]))
    t.stages.forEach((s, i) => {
      if (!s.from_hut || !s.to_hut) return
      const A = hutById.get(s.from_hut)
      const B = hutById.get(s.to_hut)
      if (A.village || B.village) return
      const key = pairKey(A.id, B.id)
      if (seen.has(key)) return
      seen.add(key)
      let line = null
      let hs = null
      if (pts) {
        const ia = nearestIdx(pts, [A.lat, A.lng])
        const ib = nearestIdx(pts, [B.lat, B.lng])
        if (ib > ia) {
          line = encodeLine(pts.slice(ia, ib + 1))
          hs = g.heights.slice(Math.floor(cum[ia] / g.heights_step_m), Math.floor(cum[ib] / g.heights_step_m) + 1)
        }
      }
      const back = dinMin(s.km, s.down, s.up)
      links.push({
        a: A.id,
        b: B.id,
        km: s.km,
        f: [minutesOf(s.time), s.up, s.down, 0],
        r: back <= MAX_WALK_MIN ? [back, s.down, s.up, 1] : null,
        g: SHOW_GRADES ? s.grade || null : null,
        t: t.slug,
        n: i + 1,
        line,
        hs,
        ...(SHOW_GRADES && s.alpine ? { al: s.alpine, ...(s.alpine_note ? { an: s.alpine_note } : {}) } : {}),
      })
    })
  }
  const onTrail = new Map()
  for (const t of TRAILS) for (const id of t.huts) onTrail.set(id, [...(onTrail.get(id) || []), t.slug])
  for (const l of PLAN_LINKS ? PLAN_LINKS.links : []) {
    if (!hutById.has(l.a) || !hutById.has(l.b)) throw new Error(`data/hut_links.json: no hut ${hutById.has(l.a) ? l.b : l.a} in public/huts.json`)
    const key = pairKey(l.a, l.b)
    if (seen.has(key)) continue
    const ta = onTrail.get(l.a) || []
    if ((onTrail.get(l.b) || []).some((s) => ta.includes(s))) continue
    seen.add(key)
    // A time the guides publish for that way (in the file, or a trail's alternative) wins.
    const dir = (from, to, up, down, own) => {
      const p = own != null ? { min: own } : published.get(`${from}>${to}`)
      const min = p ? p.min : dinMin(l.km, up, down)
      return min <= MAX_WALK_MIN ? [min, up, down, p ? 0 : 1] : null
    }
    const f = dir(l.a, l.b, l.up, l.down, l.time_ab)
    const r = dir(l.b, l.a, l.down, l.up, l.time_ba)
    if (!f && !r) continue
    links.push({ a: l.a, b: l.b, km: l.km, f, r, g: SHOW_GRADES ? l.grade || null : null, t: null, n: null, line: l.line, hs: l.heights, ...(SHOW_GRADES && l.alpine ? { al: l.alpine } : {}) })
  }
  const ids = new Set(links.flatMap((l) => [l.a, l.b]))
  const hutsOut = {}
  for (const id of ids) {
    const h = hutById.get(id)
    const ph = photos[h.id]
    const closed = closedOf(h)
    hutsOut[id] = {
      n: h.name,
      s: shortName(h.name),
      m: isNum(h.elevation) ? Math.round(h.elevation) : null,
      me: !!h.elevation_estimated,
      c: h.club ? CLUB_LABEL[h.club] || h.club : null,
      la: h.lat,
      lo: h.lng,
      hr: isBookable(h) && h.hr_hut_id != null ? String(h.hr_hut_id) : null,
      u: builtIds.has(h.id) ? slugs.get(h.id) : null,
      ph: ph && ph.card ? `/${ph.card}` : null,
      w: h.website ? webHref(h.website) : null,
      tel: h.phone || null,
      em: h.email || null,
      book: isBookable(h) ? h.hr_booking_url : null,
      cl: closed,
      reno: h.closed_reason === 'renovation' && closed ? h.closed : null,
      tr: onTrail.get(id) || null,
    }
  }
  return {
    _note: 'Built by scripts/build_hut_pages.mjs for Plan a trip (src/planpage.js). Walks: f is a to b, r is b to a: [minutes, up, down, 1 when the time is worked out]. null: over 8 hours that way.',
    huts: hutsOut,
    links,
    sources: PLAN_LINKS ? PLAN_LINKS.sources : null,
  }
}

/* The elevation profile, drawn at build time so it is there without
   JavaScript: day by day as A2's "Rough elevation profile", one slot per
   night (src/profile.js draws it, here and again in src/trailpage.js as the
   trip changes). The heights go to the script too, for the read-out under
   the pointer. */
function profileHTML(L, t, geo, list) {
  const hs = geo.heights
  const hi0 = Math.max(...hs)
  const maxM = hs.indexOf(hi0) * geo.step
  // Which stage the highest point is on: after the last hut before it.
  const after = geo.at.filter((m) => m < maxM).length
  const between = after === 0 ? null : after >= list.length ? null : [list[after - 1].name, list[after].name]
  const m = (v) => L.t('page.trail.metres', { n: L.nf(Math.round(v)) })
  const aria = L.t('page.trail.profileAria', {
    from: m(hs[0]),
    to: m(hs[hs.length - 1]),
    hut: list[list.length - 1].name,
    high: m(hi0),
    where: between ? L.t('page.trail.between', { a: between[0], b: between[1] }) : '',
  })
  const days = list.map((h, i) => ({
    from: i === 0 ? 0 : geo.at[i - 1],
    to: geo.at[i],
    n: L.nf(i + 1),
    name: shortName(h.name),
    label: `${L.t('page.trail.stage', { n: L.nf(i + 1) })} · ${L.t('page.trail.hours', { t: t.stages[i].time })}`,
    start: i === 0 && !!t.stages[0].from_place,
  }))
  const data = { step: geo.step, heights: hs, at: geo.at.map(Math.round), passes: geo.passes }
  const src = geo.src
  return (
    `<section class="hp-profile-box" aria-labelledby="profile-h"><h2 class="hp-h3" id="profile-h">${esc(L.t('page.trail.profileHeading'))}</h2>` +
    `<div class="hp-pf" role="img" aria-label="${esc(aria)}" data-profile><div class="hp-pf-in" aria-hidden="true">` +
    profilePlot({ ...geo, passes: geo.passes }, days, { m }) +
    `</div><script type="application/json">${JSON.stringify(data)}</script></div>` +
    `<p class="hp-trail-source">${esc(L.t('page.trail.profileSource'))} <a href="${esc(src.line_source.url)}">${esc(src.line_source.credit)}</a> · ${esc(L.t('page.trail.heightsFrom'))} <a href="${esc(src.heights_source.url)}">${esc(src.heights_source.credit)}</a></p>` +
    `</section>`
  )
}

function trailPage(L, t, assets) {
  const other = PAGE_LANGS.find((c) => c !== L.lang)
  const d = trailData(t)
  const url = trailUrl(L.lang, t)
  const n = d.list.length
  const km1 = (v) => L.nf(v, { maximumFractionDigits: 1, minimumFractionDigits: 1 })
  const m = (v) => L.t('page.trail.metres', { n: L.nf(v) }).replace(' ', '\u00a0')
  const stages = L.t('page.trail.stages', { count: t.stages.length, n: L.nf(t.stages.length) })
  const hn = d.hutsN
  const nights = d.villages
    ? L.t('page.trail.nightsMixed', { huts: L.t('date.nights', { count: hn, n: L.nf(hn) }), v: L.nf(d.villages) })
    : L.t('page.trail.nights', { count: n, n: L.nf(n) })
  const region = regionName(L, t.region)
  const title = L.t('page.trail.title', { name: t.name, alt: t.name_en })
  const desc = L.t('page.trail.meta', { name: t.name, alt: t.name_en, stages, km: km1(d.km), nights })
  // Under the name: where and how many stages ("Stubai Alps, Tyrol · 9 stages"). The English
  // name and the kind of hike stay in the title and the structured data.
  const meta = [`${t.range[L.lang]}, ${region}`, stages].join(' · ')
  const summary = [
    d.villages
      ? L.t('page.trail.routeMixed', { range: t.range_in[L.lang], from: t.from[L.lang], to: t.to[L.lang], huts: L.t('date.nights', { count: hn, n: L.nf(hn) }), villages: L.t('date.nights', { count: d.villages, n: L.nf(d.villages) }) })
      : L.t('page.trail.route', { range: t.range_in[L.lang], from: t.from[L.lang], to: t.to[L.lang] }),
    d.book === hn ? L.t(hn === 2 ? 'page.trail.bookBoth' : 'page.trail.bookAll', { n: L.nf(hn) }) : d.book ? `${L.t('page.trail.bookSome', { count: d.book, k: L.nf(d.book), n: L.nf(hn) })} ${L.t('page.trail.bookSomeRest', { count: hn - d.book })}` : L.t('page.trail.bookNone'),
    d.villages ? L.t('page.trail.villagesBook') : '',
  ].filter(Boolean).join(' ')

  const ph = photos[t.photo_hut]
  const photoHut = hutById.get(t.photo_hut)
  // The photo as on the hut pages: the photo hut's collage piece (the photo on torn white
  // paper, tilted a little, with its sparkles) and the washi tape over its top corners.
  // Without a collage, the plain photo.
  const c = collages[t.photo_hut]
  const photoAlt = esc(L.t('page.trail.photoOf', { hut: photoHut.name, name: t.name }))
  const fig = !(ph && ph.full)
    ? ''
    : c
      ? `<figure class="hp-figure hp-trailphoto"><div class="hp-collage" style="aspect-ratio:1000/${c.main_h}">` +
        `<div class="hp-piece"><img src="/${esc(c.main.src)}" width="${c.main.w}" height="${c.main.h}" alt="${photoAlt}" fetchpriority="high"/>${sparks(c)}</div>` +
        c.tapes.filter((tp) => tp.y < c.main_h / 4).map((tp) => tape(tp, c.main_h)).join('') +
        `</div>${credit(L, ph, true)}</figure>`
      : `<figure class="hp-figure hp-trailphoto"><img class="hp-photo" src="/${esc(ph.full)}" alt="${photoAlt}" fetchpriority="high"/>${credit(L, ph, false)}</figure>`

  const tags = [
    // All huts book online, some do (and the rest are asked directly), or none does.
    ...(d.book === hn
      ? [{ label: L.t(hn === 2 ? 'page.trail.allBookableBoth' : 'page.trail.allBookable', { n: L.nf(hn) }) }]
      : d.book
        ? [{ label: L.t('page.trail.someBookable', { count: d.book, n: L.nf(d.book) }) }, { label: L.t('page.trail.someDirect', { count: hn - d.book, n: L.nf(hn - d.book) }) }]
        : [{ label: L.t('page.trail.noneBookable') }]),
    ...(d.villages ? [{ label: L.t('page.trail.villageNights', { count: d.villages, n: L.nf(d.villages) }) }] : []),
    ...(d.high ? [{ label: L.t('page.trail.highest', { elev: elevText(L, d.high) }) }] : []),
  ]
  const facts =
    `<dl class="hp-trail-facts">` +
    [
      ['page.trail.distance', L.t('page.trail.km', { n: km1(d.km) })],
      ['page.trail.walking', L.t('page.trail.hours', { t: hmOf(d.min) })],
      ['page.trail.ascent', `↑ ${m(d.up)}`],
      ['page.trail.descent', `↓ ${m(d.down)}`],
    ].map(([k, v]) => `<div><dt>${esc(L.t(k))}</dt><dd>${esc(v)}</dd></div>`).join('') +
    `</dl>` +
    // All year: the figures are for summer, with the imprint's safety section (Elly, 21 Dec).
    `<p class="hp-season-note">${esc(L.t('page.trail.summerNote'))} <a href="/imprint/#${L.lang === 'de' ? 'sicherheit' : 'safety'}">${esc(L.t('page.trail.safetyLink'))}</a></p>`

  // Heads-ups from an official source (a closed section, a detour), each with its source.
  const notices = (t.notices || [])
    .map((nt) => {
      if (nt.recheck && TODAY >= nt.recheck) console.warn(`data/trails.json: ${t.slug}: notice due a recheck since ${nt.recheck}`)
      return `<p class="hp-summary hp-trail-notice"><b>${esc(L.t('page.trail.headsUp'))}</b> ${esc(nt.text[L.lang] || nt.text.en)} ${esc(L.t('page.trail.noticeSrc', { date: L.date(nt.source.checked, { day: 'numeric', month: 'long', year: 'numeric' }) }))} <a href="${esc(nt.source.url)}">${esc(nt.source.name)}</a>.</p>`
    })
    .join('')

  // Plan a hike › the trail: trails have their own folder, under the page of trails.
  const crumbs =
    `<nav class="hp-crumbs" aria-label="${esc(L.t('page.crumbs'))}"><ol>` +
    `<li><a href="${hikesPath(L.lang)}">${esc(L.t('page.nav.planHike'))}</a></li>` +
    `<li aria-current="page">${esc(t.name)}</li></ol></nav>`

  const top =
    `<div class="hp-facts"><div><h1 class="hp-name">${esc(t.name)}</h1><p class="hp-meta">${esc(meta)}</p></div>` +
    `<div><p class="hp-summary">${esc(summary)}</p>${notices}</div>` +
    tagList(tags) + facts + `</div>`

  // A place at either end, or a hut: the hut's name.
  const placeName = (s, end) => (end === 'from' ? (s.from_hut ? hutById.get(s.from_hut).name : s.from_place) : s.to_hut ? hutById.get(s.to_hut).name : s.to_place)
  const src = (name, href) => `<a href="${esc(href)}">${esc(name)}</a>`
  const wayOf = new Map((t.ways_up || []).map((w) => [w.hut, w]))
  // A stage's difficulty in Austria's trail colours (data/trails.json, from tirol.at): a dot in
  // the colour and the word.
  const grade = (g) => (SHOW_GRADES && g ? `<span class="hp-grade is-${g}"><i aria-hidden="true"></i>${esc(L.t(`page.trail.grade.${g}`))}</span> · ` : '')
  // What the guides say a stage has: rope-secured sections, a glacier (alpine_source in data/trails.json: one
  // source, or a list when the rope and the glacier come from different guides).
  const alpine = (st) => alpineText(L, st)

  // What the hut's card opens to, besides that night's free spots by room type: the hut's
  // page and its website, where it has them. The rest is on the hut page.
  const cardMore = (h) => {
    const links = [
      builtIds.has(h.id) ? `<a href="${pagePath(L.lang, h)}">${esc(L.t('page.trail.hutPage'))}&nbsp;›</a>` : null,
      h.website ? `<a href="${esc(webHref(h.website))}" rel="noopener">${esc(L.t('page.trail.website'))}</a>` : null,
    ].filter(Boolean)
    return links.length ? `<span class="hp-stop-links">${links.join('<span aria-hidden="true"> · </span>')}</span>` : ''
  }
  // As A2's "Your trip", one row a night: the stage that ends at the hut, then the hut's card,
  // which opens in place. src/trailpage.js adds the dates, takes nights out and joins the
  // stages either side, and says what to do about a night that's full.
  // A night's hut card, which opens in place. `attrs` marks a hut off the trail's card
  // (data-alt-card, hidden): the planner shows it instead when that hut is picked for the night.
  // A village night's card (Elly, 16 Dec: like a hut's): "Village · 812 m", where to sleep,
  // and opened, a link to the village's places to stay.
  const villageCard = (h) =>
    `<details class="hp-stop"><summary class="hf-card-head">` +
    `<span class="hf-card-title"><span class="hp-card-name">${esc(h.name)}</span>` +
    `<span class="hf-card-meta">${esc([L.t('page.trail.village'), elevText(L, h)].filter(Boolean).join(' · '))}</span>` +
    `<span class="hp-stop-free" data-free>${esc(L.t('page.trail.villageStay'))}</span>` +
    `</span><svg class="hf-chevron hp-stop-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg></summary>` +
    `<div class="hp-stop-more"><span data-parts hidden></span>` +
    (stayOf(L, h) ? `<span class="hp-stop-links"><a href="${esc(stayOf(L, h))}" rel="noopener">${esc(L.t('page.trail.stayLink'))}&nbsp;›</a></span>` : '') +
    `</div></details>`
  const stopCard = (h, attrs = '') => {
    if (h.village) return villageCard(h)
    const ph = photos[h.id]
    const hutMeta = [elevText(L, h), h.club ? CLUB_LABEL[h.club] || h.club : null].filter(Boolean).join(' · ')
    const nf = isBookable(h) ? nextFree(h) : null
    const free = nf ? `${gauge(nf.free, 11)} ${esc(nextFreeText(L, nf))}` : isBookable(h) && recOf(h) ? esc(noneText(L, h)) : ''
    return (
      `<details class="hp-stop"${attrs}><summary class="hf-card-head">` +
      (ph && ph.card ? `<img class="hf-thumb" src="/${esc(ph.card)}" width="96" height="72" alt="" loading="lazy" decoding="async"/>` : '') +
      `<span class="hf-card-title"><span class="hp-card-name">${esc(h.name)}</span>` +
      (hutMeta ? `<span class="hf-card-meta">${esc(hutMeta)}</span>` : '') +
      `<span class="hp-stop-free" data-free>${free}</span>` +
      `</span><svg class="hf-chevron hp-stop-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg></summary>` +
      `<div class="hp-stop-more"><span data-parts hidden></span>${cardMore(h)}</div></details>`
    )
  }
  const rows = t.stages
    .filter((s) => s.to_hut)
    .map((s, i) => {
      const h = hutById.get(s.to_hut)
      const stageFacts = L.t('page.trail.stageFacts', { km: km1(s.km), t: s.time, up: L.nf(s.up), down: L.nf(s.down) })
      const altCards = (t.alternatives || [])
        .map((a, ai) => (a.night === h.id ? stopCard(hutById.get(a.hut), ` data-alt-card="${ai}" hidden`) : ''))
        .join('')
      return (
        `<li class="hp-night" data-night data-i="${i}"${h.hr_hut_id != null && isBookable(h) ? ` data-hr="${esc(h.hr_hut_id)}"` : ''}><span class="hp-num" aria-hidden="true">${L.nf(i + 1)}</span>` +
        `<div class="hp-night-text"><p class="hp-stage-n">${esc(L.t('page.trail.stage', { n: L.nf(i + 1) }))}</p>` +
        `<h3 class="hp-stage-name">${esc(L.t('page.trail.fromTo', { from: placeName(s, 'from'), to: placeName(s, 'to') }))}</h3>` +
        `<p class="hp-stage-facts">${grade(s.grade)}${alpine(s) ? `${esc(alpine(s))} · ` : ''}${esc(stageFacts)}</p></div>` +
        stopCard(h) +
        altCards +
        `<button type="button" class="hp-night-x" data-out aria-label="${esc(L.t('page.trail.takeOut', { n: L.nf(i + 1), hut: h.name }))}"><span aria-hidden="true">×</span></button>` +
        `<div class="hp-fix" data-fix role="status" hidden></div>` +
        `<div class="hp-gap" data-gap role="status" hidden></div></li>`
      )
    })
    .join('')
  const waySources = [...new Map((t.ways_up || []).flatMap((w) => [[w.source, w.url], ...(w.note_source ? [[w.note_source.name, w.note_source.url]] : [])])).entries()]
  const checked = (iso) => L.date(iso, { day: 'numeric', month: 'long', year: 'numeric' })
  const stagesSection =
    `<section class="hp-section hp-trip" aria-labelledby="stages-h"><div class="hp-trip-head"><h2 class="hp-h2" id="stages-h">${esc(L.t('page.trail.stagesHeading'))}</h2>` +
    `<span class="hp-trip-sum" data-tripsum>${esc(nights)}</span></div>` +
    `<p class="hp-trip-note" data-tripnote hidden></p>` +
    `<ol class="hp-nights">${rows}</ol>` +
    `<button type="button" class="hp-addnight" data-addnight hidden></button>` +
    `<a class="hp-btn hp-bookall" data-bookall hidden></a>` +
    `<p class="hp-trip-asof" data-asof hidden></p>` +
    // Where the figures come from, in one quiet line: stages, ways up, difficulty, passes.
    `<p class="hp-trail-source">${esc(L.t('page.trail.sources', { date: checked(t.stages_source.checked) }))} ` +
    [
      // A trail whose stages come from two places lists both ("also": [{ name, url }]).
      `${esc(L.t('page.trail.srcStages'))} ${[t.stages_source, ...(t.stages_source.also || [])].map((s) => src(s.name, s.url)).join(', ')}`,
      // Our own km, metres and times (scripts/stage_numbers.py): the line and its heights, the formula, and
      // alpenvereinaktiv.com where a stage keeps its time.
      t.geo ? `${esc(L.t('page.trail.srcNumbers'))} ${src(t.geo.src.line_source.name, t.geo.src.line_source.url)}, ${src(t.geo.src.heights_source.name, t.geo.src.heights_source.url)}` : '',
      `${esc(L.t('page.trail.srcTimes'))}${t.stages.some((st) => st.time_source) ? ` ${esc(L.t('page.trail.srcTimesAnd'))} ${[...new Map(t.stages.filter((st) => st.time_source).map((st) => [st.time_source.name, st.time_source.url])).entries()].map(([nm, u]) => src(nm, u)).join(', ')}` : ''}`,
      waySources.length ? `${esc(L.t('page.trail.srcWays'))} ${waySources.map(([nm, u]) => src(nm, u)).join(', ')}` : '',
      // Difficulty: each stage's own grade_source where it has one, else the trail's (one link per source name).
      // A stage's grade_source may be a list when two official pages cover its parts (Elly, 20 Dec).
      SHOW_GRADES && (t.grades_source || t.stages.some((st) => st.grade_source))
        ? `${esc(L.t('page.trail.srcGrades'))} ${[...new Map([...t.stages.flatMap((st) => [].concat(st.grade_source || [])), ...(t.grades_source && t.stages.some((st) => st.grade && !st.grade_source) ? [t.grades_source] : [])].map((g) => [g.name, g.url])).entries()].map(([nm, u]) => src(nm, u)).join(', ')}`
        : '',
      SHOW_GRADES && t.stages.some((st) => st.alpine)
        ? `${esc(L.t('page.trail.srcAlpine'))} ${[...new Map(t.stages.filter((st) => st.alpine).flatMap((st) => [].concat(st.alpine_source)).map((a) => [a.name, a.url])).entries()].map(([nm, u]) => src(nm, u)).join(', ')}`
        : '',
      (t.alternatives || []).length
        ? `${esc(L.t('page.trail.srcAlts'))} ${[...new Map(t.alternatives.flatMap((a) => [a.in, a.out]).map((w) => [w.src, w.url])).entries()].map(([nm, u]) => src(nm, u)).join(', ')}`
        : '',
      t.passes && t.passes.length ? `${esc(L.t('page.trail.srcPasses'))} ${src('OpenStreetMap', 'https://www.openstreetmap.org/relation/6560812')}, ${src('almenrausch.at', 'https://www.almenrausch.at/touren/detail/tag-4-neue-regensburger-huette-dresdnerhuette/')}` : '',
    ].filter(Boolean).join(' · ') +
    `. ${esc(L.t('page.trail.srcNote'))}</p></section>`

  // The trail for the script: each night's hut, its stage, its way up, so taking a
  // night out can join the stages either side.
  const trip = {
    slug: t.slug,
    book: bookPath(L.lang),
    start: t.stages[0].from_place || null,
    end: t.stages[t.stages.length - 1].to_place || null,
    nights: d.list.map((h, i) => {
      const w = wayOf.get(h.id)
      return {
        name: h.name,
        short: shortName(h.name),
        hr: isBookable(h) && h.hr_hut_id != null ? String(h.hr_hut_id) : null,
        village: h.village ? L.t('page.trail.villageStay') : null,
        closed: closedOf(h),
        reno: h.closed_reason === 'renovation' && closedOf(h) ? { range: (h.closed || []).find(([, b]) => b >= TODAY) || null, text: renovationText(L, h, ((h.closed || []).find(([, b]) => b >= TODAY) || [])[0] || TODAY) } : null,
        way: w ? { km: km1(w.km), t: w.time, from: w.from[L.lang] } : null,
        stage: { km: t.stages[i].km, t: t.stages[i].time, up: t.stages[i].up, down: t.stages[i].down, g: SHOW_GRADES ? t.stages[i].grade || null : null, al: alpineText(L, t.stages[i]) || null },
      }
    }),
    // Huts off the trail to sleep at instead of a night (data/trails.json), suggested when that night is full.
    // In German the boxes name huts in full ("Bremer Hütte dazwischen einfügen"): "Bremer" alone
    // reads as a person from Bremen. English keeps the short names ("Add Bremer in between").
    fullNames: L.lang === 'de',
    alts: (t.alternatives || []).map((a) => {
      const h = hutById.get(a.hut)
      return {
        i: t.huts.indexOf(a.night),
        prev: a.in.from !== a.night,
        place: a.out.place || null,
        name: h.name,
        short: shortName(h.name),
        m: isNum(h.elevation) ? Math.round(h.elevation) : null,
        hr: isBookable(h) && h.hr_hut_id != null ? String(h.hr_hut_id) : null,
        closed: closedOf(h),
        url: builtIds.has(h.id) ? pagePath(L.lang, h) : null,
        in: a.in.time,
        out: a.out.time,
        outKm: isNum(a.out.km) ? km1(a.out.km) : null,
      }
    }),
  }
  // The first and last night, the group and the room types: each night then shows its
  // hut's free spots that night (src/trailpage.js). Needs JavaScript, so it only shows with it.
  const TRAIL_CLIENT = ['page.trail.start', 'page.trail.end', 'page.trail.pickStart', 'page.trail.pickEnd', 'page.trail.spots', 'page.trail.only',
    'page.trail.winterSpots', 'page.trail.noneInRooms', 'page.trail.closed', 'page.trail.notYet', 'page.trail.notOnline', 'page.trail.notYetNote',
    'page.trail.checked', 'page.trail.sum', 'page.trail.stage', 'page.trail.stagesN', 'page.trail.fromTo', 'page.trail.upFrom', 'page.trail.startAt',
    'page.trail.stageFacts', 'page.trail.wayFacts', 'page.trail.leftOut', 'page.trail.addNight', 'page.trail.hours', 'page.trail.profileNotShown',
    'page.trail.inDorms', 'page.trail.inShared', 'page.trail.inPriv', 'page.trail.bookN', 'page.trail.maxNights', 'page.trail.kmPoint', 'page.trail.metres',
    'page.trail.takeOut', 'page.trail.nights', 'page.trail.afterEnd', 'page.trail.noTrail', 'page.trail.addBetween', 'page.trail.twoStages', 'page.trail.nStages',
    'page.trail.undoPut', 'page.trail.fixClosed', 'page.trail.fixFull', 'page.trail.fixRooms', 'page.trail.fixShort', 'page.trail.startInstead',
    'page.trail.sameHuts', 'page.trail.sameHutsTight', 'page.trail.skipTo', 'page.trail.skipSub', 'page.trail.grade.blue', 'page.trail.grade.red', 'page.trail.grade.black', 'page.trail.rope', 'page.trail.glacier',
    'page.trail.mapWalk', 'page.trail.mapOut', 'page.trail.sleepAt', 'page.trail.altSub', 'page.trail.altSubEnd', 'page.trail.altAsk', 'page.trail.altFor', 'page.trail.altVia',
    'page.trail.altOn', 'page.trail.walkFrom', 'page.trail.swapNote', 'page.trail.swapEnd', 'page.trail.profileOff',
    'date.add', 'date.prevMonth', 'date.nextMonth', 'date.dayAria', 'date.nights', 'avail.full', 'page.trail.and', 'date.summerOnly']
  const tripConfig = {
    locale: L.locale,
    numLocale: NUMBER_LOCALES[L.lang] || L.locale,
    avail: '/availability.json',
    people: 2,
    maxPeople: 12,
    trip,
    strings: Object.fromEntries(TRAIL_CLIENT.filter((k) => !gradeKey(k)).map((k) => [k, DICTS[L.lang][k] ?? en[k]])),
  }
  // On a phone the room types are the hut pages' short names (Dorm, Shared, Private), so all four fit on one line.
  const roomPill = (v, label, on, short = label) =>
    `<button type="button" class="hf-tap hf-pill hp-pill" data-room="${v}" aria-pressed="${on}">` +
    (short === label ? esc(label) : `<span class="hp-long">${esc(label)}</span><span class="hp-short">${esc(short)}</span>`) +
    `</button>`
  // As A2: Start, End, People, Room type in a row, and under them the box for huts that
  // aren't bookable online, only on a trail that has one (on the others it would do nothing).
  const offline = d.list.some((h) => !(isBookable(h) && h.hr_hut_id != null))
  const tripBar =
    `<section class="hp-tripbar" aria-label="${esc(L.t('page.trail.barAria'))}" data-trail>` +
    `<div class="hp-tripbar-row">` +
    `<div class="hp-tripdates">` +
    `<button type="button" class="hp-dfield hf-tap-min" data-start aria-expanded="false" aria-haspopup="dialog"><span class="hp-dcap">${esc(L.t('page.trail.start'))}</span><span class="hp-dval">${esc(L.t('date.add'))}</span></button>` +
    `<button type="button" class="hp-dfield hf-tap-min" data-end aria-expanded="false" aria-haspopup="dialog"><span class="hp-dcap">${esc(L.t('page.trail.end'))}</span><span class="hp-dval">${esc(L.t('date.add'))}</span></button>` +
    `</div>` +
    `<div class="hp-people"><span class="hp-flabel" id="people-l">${esc(L.t('page.trail.people'))}</span>` +
    `<div class="hp-stepper" role="group" aria-labelledby="people-l"><button type="button" data-people="-1" aria-label="${esc(L.t('page.trail.peopleLess'))}">−</button>` +
    `<output aria-live="polite">${L.nf(tripConfig.people)}</output>` +
    `<button type="button" data-people="1" aria-label="${esc(L.t('page.trail.peopleMore'))}">+</button></div></div>` +
    `<div class="hp-rooms"><span class="hp-flabel" id="rooms-l">${esc(L.t('filter.roomType'))}</span>` +
    `<div class="hp-pills" role="group" aria-labelledby="rooms-l">` +
    roomPill('', L.t('pill.any'), true) +
    roomPill('0', L.t('bucket.dorm'), false, L.t('page.short.dorm')) +
    roomPill('1', L.t('bucket.shared'), false, L.t('page.short.shared')) +
    roomPill('2', L.t('bucket.priv'), false, L.t('page.short.priv')) +
    `</div></div>` +
    `<button type="button" class="hp-linkbtn hp-barclear hf-tap-min" data-clear hidden>${esc(L.t('date.clear'))}</button></div>` +
    `<div class="hp-pick" role="dialog" aria-label="${esc(L.t('page.trail.pickStart'))}" data-cal hidden></div>` +
    `<script type="application/json">${JSON.stringify(tripConfig).replace(/</g, '\\u003c')}</script></section>` +
    // Under the bar, not in it, so the bar stays one row (Elly, 20 Dec).
    (offline ? `<label class="hp-offline"><input type="checkbox" data-offline checked> ${esc(L.t('page.trail.inclOffline'))}</label>` : '')

  // The huts in walking order on the hut pages' map (src/hutmap.js), numbered by stage,
  // with the trail's line where data/trail_geo.json has it.
  const mapData = {
    // Each hut with what its card on the map shows (A2): photo and height. The night,
    // its date and the walk there come from the planner (src/trailpage.js), as they change.
    trail: d.list.map((h, i) => ({
      n: i + 1,
      name: h.name,
      lat: h.lat,
      lng: h.lng,
      url: builtIds.has(h.id) ? pagePath(L.lang, h) : null,
      meta: elevText(L, h) || '',
      img: photos[h.id] && photos[h.id].card ? `/${photos[h.id].card}` : null,
    })),
    // The huts off the trail the planner may suggest, shown on the map only then.
    alts: (t.alternatives || []).map((a) => {
      const h = hutById.get(a.hut)
      return {
        name: h.name,
        lat: h.lat,
        lng: h.lng,
        url: builtIds.has(h.id) ? pagePath(L.lang, h) : null,
        meta: elevText(L, h) || '',
        img: photos[h.id] && photos[h.id].card ? `/${photos[h.id].card}` : null,
      }
    }),
    hutPage: L.t('page.trail.hutPage'),
    ...(t.geo ? { line: t.geo.line } : {}),
  }
  const mapCol =
    `<div class="hp-trailmap"><div class="hp-mapbox" id="trail-map" data-map role="region" aria-label="${esc(L.t('page.trail.mapAria', { name: t.name }))}">` +
    `<div class="hp-map"></div>` +
    `<button type="button" class="hp-map-close" hidden>${icon('close', 16, 2)}${esc(L.t('page.closeMap'))}</button>` +
    `<script type="application/json">${JSON.stringify(mapData).replace(/</g, '\\u003c')}</script></div>` +
    `<div class="hp-map-foot"><span>${esc(L.t('page.trail.mapNote'))}</span><button type="button" class="hf-tap-min" data-expand aria-controls="trail-map" hidden>${icon('expand', 14, 2)}<span class="hp-u">${esc(L.t('page.expandMap'))}</span></button></div>` +
    (t.geo ? profileHTML(L, t, t.geo, d.list) : '') +
    `</div>`

  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TouristTrip',
        '@id': `${url}#trail`,
        name: t.name,
        alternateName: [t.name_en, ...t.spellings],
        url,
        description: desc,
        inLanguage: L.lang,
        touristType: L.t('page.trail.kind'),
        ...(ph && ph.full ? { image: `${SITE}/${ph.full}` } : {}),
        itinerary: {
          '@type': 'ItemList',
          numberOfItems: n,
          itemListElement: d.list.map((h, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            item: h.village ? { '@type': 'Place', name: h.name } : { '@type': 'LodgingBusiness', name: h.name, ...(builtIds.has(h.id) ? { '@id': `${pageUrl(L.lang, h)}#hut`, url: pageUrl(L.lang, h) } : {}) },
          })),
        },
        isPartOf: { '@id': `${SITE}/#website` },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Hüttenfinder', item: SITE + homePath(L.lang) },
          { '@type': 'ListItem', position: 2, name: L.t('page.nav.planHike'), item: SITE + hikesPath(L.lang) },
          { '@type': 'ListItem', position: 3, name: t.name },
        ],
      },
    ],
  }
  const head = [
    '<meta charset="utf-8">',
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    // Live but not yet for search engines, until data/trails.json marks it indexed.
    ...(t.indexed ? [] : ['<meta name="robots" content="noindex, follow">']),
    `<link rel="canonical" href="${url}">`,
    ...PAGE_LANGS.map((c) => `<link rel="alternate" hreflang="${c}" href="${trailUrl(c, t)}">`),
    `<link rel="alternate" hreflang="x-default" href="${trailUrl(DEFAULT_LANG, t)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Hüttenfinder">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${OG_LOCALES[L.lang]}">`,
    ph && ph.full ? `<meta property="og:image" content="${SITE}/${esc(ph.full)}">` : `<meta property="og:image" content="${SITE}/og-image.png">`,
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
    ...assets,
  ].join('\n')

  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp hp-trailpage">` +
    siteHeader(L, other, trailPath(other, t), trailPath(L.lang, t)) +
    `<main class="hp-wrap hp-main"><div>${crumbs}<div class="hp-top${fig ? '' : ' hp-top-solo'}">${top}${fig}</div></div>` +
    tripBar +
    `<div class="hp-trailgrid">${mapCol}${stagesSection}</div>` +
    `</main>` +
    siteFooter(L, t.name, 'page.footer.wrongPage') +
    `</div>\n</body>\n</html>\n`
  )
}

/* Plan a hike (/en/hikes/), as A1 on the design canvas: the popular trails, filtered by
   first night (± a day or two), people, nights, region and room type. Every trail's card
   is in the page, so it reads without JavaScript; src/hikespage.js then shows the ones
   with beds for the group every night (a night is only "no" when it's known to be full
   or closed: unknown isn't no), cuts longer trails to the nights picked, and picks
   which show first. With no region picked that's one trail each from Salzburg, Tyrol,
   Upper Austria and Styria; with one, its top trails (`rank` in data/trails.json). */
const HIKE_REGIONS = ['Salzburg', 'Tirol', 'Oberösterreich', 'Steiermark', 'Kärnten', 'Vorarlberg', 'Niederösterreich']
function hikesPage(L, assets) {
  const other = PAGE_LANGS.find((c) => c !== L.lang)
  const url = SITE + hikesPath(L.lang)
  const regions = HIKE_REGIONS.filter((r) => TRAILS.some((t) => t.region === r))
  const trails = TRAILS.map((t) => {
    const d = trailData(t)
    const wayOf = new Map((t.ways_up || []).map((w) => [w.hut, w]))
    return {
      slug: t.slug,
      path: trailPath(L.lang, t),
      name: t.name,
      region: t.region,
      rank: t.rank || 99,
      huts: d.list.map((h, i) => {
        const w = wayOf.get(h.id)
        return {
          name: h.name,
          hr: isBookable(h) && h.hr_hut_id != null ? String(h.hr_hut_id) : null,
          // A night in a village: no hut to ask, so it isn't in "ask the other huts".
          ...(h.village ? { v: 1 } : {}),
          closed: closedOf(h),
          m: isNum(h.elevation) ? Math.round(h.elevation) : null,
          km: t.stages[i].km,
          from: i ? d.list[i - 1].name : t.stages[0].from_place,
          way: w ? { from: w.from[L.lang], km: w.km != null ? w.km : null, t: w.time || null } : null,
        }
      }),
    }
  })
  const CLIENT = Object.keys(en).filter((k) => k.startsWith('page.hikes.')).concat(['page.trail.highest', 'date.add', 'date.dayAria', 'date.prevMonth', 'date.nextMonth', 'page.trail.and', 'date.summerOnly'])
  /* Plan a custom trail (A1): the huts it can start from, for the suggestions as you type
     and the huts with beds on the first night: the huts Plan a trip has walks from (the
     trails' huts and the huts with beds near them), each opening Plan a trip from there.
     [name, region, height, online booking (1/0), Plan a trip from it, hut-reservation.org id, photo (1/0), beds] */
  const startHuts = huts
    .filter((h) => planIds.has(h.id))
    .map((h) => [h.name, regionOf(h) || '', isNum(h.elevation) ? Math.round(h.elevation) : 0, isBookable(h) ? 1 : 0, planStart(L.lang, h.id), isBookable(h) ? String(h.hr_hut_id) : '', hasPhoto(h) ? 1 : 0, bedsOf(h) || 0])
  const cfg = {
    locale: L.locale,
    numLocale: NUMBER_LOCALES[L.lang] || L.locale,
    avail: '/availability.json',
    people: 2,
    maxPeople: 12,
    regions,
    first: ['Salzburg', 'Tirol', 'Oberösterreich', 'Steiermark'],
    // "Popular trails in …": Austria, or the regions picked (German: "in der Steiermark").
    where: Object.fromEntries([['', L.t('page.hikes.where.austria')], ...regions.map((r) => [r, L.t(`page.hikes.where.${REGION_KEYS[r]}`)])]),
    regionNames: Object.fromEntries(Object.keys(REGION_KEYS).map((r) => [r, regionName(L, r)])),
    trails,
    huts: startHuts,
    strings: Object.fromEntries(CLIENT.map((k) => [k, DICTS[L.lang][k] ?? en[k]])),
  }
  const pill = (attr, v, label, on, n = '') =>
    `<button type="button" class="hf-tap hf-pill hp-pill" ${attr}="${esc(v)}" aria-pressed="${on}">${esc(label)}<span class="hp-pill-n">${n}</span></button>`
  const stepper = (id, label, key, val, less, more) =>
    `<div class="hp-hikef"><span class="hp-flabel" id="${id}-l">${esc(label)}</span>` +
    `<div class="hp-stepper" role="group" aria-labelledby="${id}-l"><button type="button" data-${key}="-1" aria-label="${esc(less)}">−</button>` +
    `<output aria-live="polite" data-${key}-out>${esc(val)}</output><button type="button" data-${key}="1" aria-label="${esc(more)}">+</button></div></div>`
  const filters =
    `<section class="hp-hikefilters" aria-label="${esc(L.t('page.hikes.filters'))}" data-hikes>` +
    `<div class="hp-hikef-row">` +
    `<div class="hp-hikef"><span class="hp-flabel" id="first-l">${esc(L.t('page.hikes.firstNight'))}</span>` +
    `<button type="button" class="hp-firstfield hf-tap-min" data-first aria-labelledby="first-l first-v" aria-expanded="false" aria-haspopup="dialog">` +
    `${icon('calendar', 16, 1.8)}<span class="hp-dval" id="first-v">${esc(L.t('date.add'))}</span></button></div>` +
    stepper('people', L.t('page.trail.people'), 'people', L.nf(2), L.t('page.trail.peopleLess'), L.t('page.trail.peopleMore')) +
    stepper('nights', L.t('page.hikes.nights'), 'nights', L.t('pill.any'), L.t('page.hikes.nightsLess'), L.t('page.hikes.nightsMore')) +
    `<div class="hp-hikef"><span class="hp-flabel" id="rooms-l">${esc(L.t('filter.roomType'))}</span><div class="hp-pills" role="group" aria-labelledby="rooms-l">` +
    pill('data-room', '', L.t('pill.any'), true) + pill('data-room', '0', L.t('bucket.dorm'), false) + pill('data-room', '1', L.t('bucket.shared'), false) + pill('data-room', '2', L.t('bucket.priv'), false) +
    `</div></div>` +
    `</div>` +
    `<div class="hp-pick hp-firstpick" role="dialog" aria-label="${esc(L.t('page.hikes.firstNight'))}" data-cal hidden></div>` +
    (regions.length
      ? `<div class="hp-hikef"><span class="hp-flabel" id="region-l">${esc(L.t('page.hikes.region'))}</span><div class="hp-pills" role="group" aria-labelledby="region-l">` +
        pill('data-region', '', L.t('page.hikes.all'), true) +
        regions.map((r) => pill('data-region', r, regionName(L, r), false, L.nf(TRAILS.filter((t) => t.region === r).length))).join('') +
        `</div></div>`
      : '') +
    `<script type="application/json">${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script></section>`

  // One card a trail, as A1: its photo with the nights on it, name, where and how many
  // stages, the highest night, then (with nights picked) the huts of the stretch, a note,
  // and See the trail. The whole card opens the trail.
  const cards = TRAILS.map((t) => {
    const d = trailData(t)
    const ph = photos[t.photo_hut]
    const n = t.huts.length
    const meta = [`${t.range[L.lang]}, ${regionName(L, t.region)}`, L.t('page.trail.stages', { count: t.stages.length, n: L.nf(t.stages.length) })].join(' · ')
    return (
      `<article class="hp-hike" data-hike="${esc(t.slug)}">` +
      `<div class="hp-hike-img">` +
      (ph && ph.full ? `<img src="/${esc(ph.full)}" alt="${esc(L.t('page.trail.photoOf', { hut: hutById.get(t.photo_hut).name, name: t.name }))}" loading="lazy" decoding="async">` : '') +
      `<span class="hp-hike-tag" data-tag>${esc(L.t('page.hikes.nightsTag', { count: n, n: L.nf(n) }))}</span></div>` +
      `<div class="hp-hike-body"><div><h3 class="hp-hike-name">${esc(t.name)}</h3><p class="hp-hike-meta">${esc(meta)}</p></div>` +
      (d.high ? `<span class="hp-hike-chip" data-high>${esc(L.t('page.trail.highest', { elev: elevText(L, d.high) }))}</span>` : '') +
      `<ol class="hp-hike-stops" data-stops hidden></ol>` +
      `<p class="hp-hike-note" data-note hidden></p>` +
      `<a class="hp-btn hp-hike-go" href="${trailPath(L.lang, t)}" data-go aria-label="${esc(L.t('page.hikes.seeAria', { name: t.name }))}">${esc(L.t('page.hikes.see'))}<span aria-hidden="true">→</span></a>` +
      `</div></article>`
    )
  }).join('')
  const results =
    `<section class="hp-section hp-hikes" aria-labelledby="pop-h"><div class="hp-hikes-head">` +
    // A first night outside the hiking season: a note above the heading (src/hikespage.js shows it).
    `<p class="hp-hikes-season" data-season hidden><b>${esc(L.t('page.hikes.offSeasonT'))}</b> ${esc(L.t('page.hikes.offSeason'))}</p>` +
    `<h2 class="hp-h2" id="pop-h" data-heading>${esc(L.t('page.hikes.popularIn', { where: L.t('page.hikes.where.austria') }))}</h2>` +
    `<p class="hp-hikes-line" data-line aria-live="polite"></p></div>` +
    `<div class="hp-hike-grid" data-grid>${cards}</div>` +
    `<button type="button" class="hp-btn-line hf-tap-min hp-hikes-more" data-more hidden></button>` +
    `<div class="hp-hikes-empty" data-empty hidden><p class="hp-hikes-empty-t" data-empty-t></p><p data-empty-x></p></div></section>`

  /* Plan a custom trail, as A1: a hut photo, then a hut name to start from (suggestions
     as you type) and the huts with beds for the group on the first night. Until the
     custom-trip planner (B3) is built, a hut leads to its own page. */
  const cHut = hutById.get('w84547654')
  const cPh = photos[cHut.id]
  const custom =
    `<section class="hp-custom" aria-labelledby="custom-h" data-custom>` +
    `<div class="hp-custom-img">` +
    (cPh && cPh.full ? `<img src="/${esc(cPh.full)}" alt="${esc(cHut.name)}" loading="lazy" decoding="async">` : '') +
    `<span class="hp-custom-cap">${esc(cHut.name)} · ${esc(elevText(L, cHut))}</span></div>` +
    `<div class="hp-custom-body"><h2 class="hp-custom-h" id="custom-h">${esc(L.t('page.hikes.custom'))}</h2>` +
    `<div class="hp-custom-find"><label for="start-hut" class="hf-vh">${esc(L.t('page.hikes.customLabel'))}</label>` +
    `<input id="start-hut" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(L.t('page.hikes.customPh'))}" aria-describedby="sug-n" aria-controls="sug-list" aria-expanded="false" data-hutq>` +
    `<a class="hp-custom-go" href="#start-hut" data-hutgo>${esc(L.t('page.hikes.customGo'))}</a>` +
    `<div class="hp-sug" data-sug hidden><p class="hp-sug-t" id="sug-n" role="status"></p><ul id="sug-list" data-sug-list></ul></div></div>` +
    `<div class="hp-starts" data-starts hidden><p class="hp-starts-t" data-starts-t></p><div class="hp-starts-list" data-starts-list></div></div>` +
    `</div></section>`

  const title = `${L.t('page.hikes.title')} · Hüttenfinder`
  const desc = L.t('page.hikes.desc')
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#page`,
        name: L.t('page.hikes.title'),
        url,
        description: desc,
        inLanguage: L.lang,
        isPartOf: { '@id': `${SITE}/#website` },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: TRAILS.length,
          itemListElement: TRAILS.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, url: trailUrl(L.lang, t) })),
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Hüttenfinder', item: SITE + homePath(L.lang) },
          { '@type': 'ListItem', position: 2, name: L.t('page.nav.planHike') },
        ],
      },
    ],
  }
  const head = [
    '<meta charset="utf-8">',
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    // Not for search engines until the trails launch together (any trail still marked not indexed).
    ...(TRAILS.every((t) => t.indexed) ? [] : ['<meta name="robots" content="noindex, follow">']),
    `<link rel="canonical" href="${url}">`,
    ...PAGE_LANGS.map((c) => `<link rel="alternate" hreflang="${c}" href="${SITE + hikesPath(c)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE + hikesPath(DEFAULT_LANG)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Hüttenfinder">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${OG_LOCALES[L.lang]}">`,
    `<meta property="og:image" content="${SITE}/og-image.png">`,
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
    ...assets,
  ].join('\n')
  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp hp-hikespage">` +
    siteHeader(L, other, hikesPath(other), hikesPath(L.lang)) +
    `<main class="hp-wrap hp-main">` +
    `<div class="hp-hikes-top"><h1 class="hp-name">${esc(L.t('page.hikes.h1'))}</h1><p class="hp-lead">${esc(L.t('page.hikes.lead'))}</p></div>` +
    filters +
    results +
    custom +
    `</main>` +
    siteFooter(L, L.t('page.nav.planHike'), 'page.footer.wrongPage') +
    `</div>\n</body>\n</html>\n`
  )
}

/* Plan a hike while the trails are off (SHOW_TRAILS, src/features.js): one line, "Coming soon: plan your
   hut-to-hut hike :)", in Elly's own font (Hutfinder Hand, public/fonts/hutfinder-hand.woff2), at /<lang>/hikes/
   in all five languages, so the menu's Plan a hike always lands in the visitor's language (Elly, 21 Dec).
   noindex and out of the sitemap: there's nothing to find yet. */
function soonLines(text) {
  const m = text.match(/^(.*?:)\s+(.*)$/)
  return m ? `<span>${esc(m[1])}</span> <span>${esc(m[2])}</span>` : esc(text)
}
function comingSoonPage(L, assets) {
  const other = L.lang === 'en' ? 'de' : 'en'
  const title = `${L.t('page.nav.planHike')} · Hüttenfinder`
  const head = [
    '<meta charset="utf-8">',
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(L.t('page.soon.text'))}">`,
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    '<meta name="robots" content="noindex, follow">',
    '<link rel="preload" href="/fonts/hutfinder-hand.woff2" as="font" type="font/woff2" crossorigin>',
    ...assets,
  ].join('\n')
  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp hp-soonpage">` +
    siteHeader(L, other, hikesPath(other), hikesPath(L.lang)) +
    // "Coming soon:" on one line, "plan your hut-to-hut hike :)" on the next (Elly, 21 Dec).
    `<main class="hp-wrap hp-main hp-soon"><h1 class="hp-soon-text">${soonLines(L.t('page.soon.text'))}</h1></main>` +
    siteFooter(L, L.t('page.nav.planHike'), 'page.footer.wrongPage') +
    `</div>\n</body>\n</html>\n`
  )
}

/* Plan a trip (/en/plan/), as B3 on the design canvas: start at a hut, then pick where
   to sleep each night from the huts a day's walk away (dist/plan.json, from planData()).
   The trip lives in the address (#huts=…&start=…), so the page is the same for every trip
   and not for search engines. src/planpage.js does the planning, src/planmap.js the map. */
const planPath = (lang) => `/${lang}/plan/`
const PLAN = planData()
// The huts Plan a trip can start from, for "Start trail from here" elsewhere.
const planIds = new Set(PLAN ? Object.keys(PLAN.huts) : [])
const planStart = (lang, id) => `${planPath(lang)}#huts=${id}`
function planPage(L, assets) {
  const other = PAGE_LANGS.find((c) => c !== L.lang)
  const PLAN_CLIENT = Object.keys(en).filter((k) => k.startsWith('page.plan.')).concat(['page.trail.start', 'page.trail.end', 'page.trail.pickStart', 'page.trail.pickEnd',
    'page.trail.spots', 'page.trail.only', 'page.trail.winterSpots', 'page.trail.noneInRooms', 'page.trail.closed', 'page.trail.notYet', 'page.trail.notOnline',
    'page.trail.notYetNote', 'page.trail.checked', 'page.trail.sum', 'page.trail.fromTo', 'page.trail.startAt', 'page.trail.stageFacts', 'page.trail.hours',
    'page.trail.inDorms', 'page.trail.inShared', 'page.trail.inPriv', 'page.trail.bookN', 'page.trail.kmPoint', 'page.trail.metres', 'page.trail.km',
    'page.trail.takeOut', 'page.trail.afterEnd', 'page.trail.noTrail', 'page.trail.undoPut', 'page.trail.fixClosed', 'page.trail.fixFull', 'page.trail.fixRooms',
    'page.trail.fixShort', 'page.trail.startInstead', 'page.trail.sameHuts', 'page.trail.sameHutsTight', 'page.trail.skipTo', 'page.trail.grade.blue',
    'page.trail.grade.red', 'page.trail.grade.black', 'page.trail.rope', 'page.trail.glacier', 'page.trail.sleepAt', 'page.trail.hutPage', 'page.trail.website', 'page.trail.call', 'page.trail.and',
    'page.hikes.match', 'page.hikes.askHut', 'avail.renovation', 'date.prevMonth', 'date.nextMonth', 'date.dayAria', 'date.nights', 'avail.full', 'date.summerOnly'])
  const cfg = {
    lang: L.lang,
    locale: L.locale,
    numLocale: NUMBER_LOCALES[L.lang] || L.locale,
    avail: '/availability.json',
    plan: '/plan.json',
    book: bookPath(L.lang),
    people: 2,
    maxPeople: 12,
    // German names huts in full in the boxes, as the trail page does.
    fullNames: L.lang === 'de',
    // The trail's own name in German, its English name in English (Elly, 20 Dec: the pills in Plan a trip).
    trails: Object.fromEntries(TRAILS.map((t) => [t.slug, L.lang === 'de' ? t.name : t.name_en || t.name])),
    strings: Object.fromEntries(PLAN_CLIENT.filter((k) => !gradeKey(k)).map((k) => [k, DICTS[L.lang][k] ?? en[k]])),
  }
  const roomPill = (v, label, on, short = label) =>
    `<button type="button" class="hf-tap hf-pill hp-pill" data-room="${v}" aria-pressed="${on}">` +
    (short === label ? esc(label) : `<span class="hp-long">${esc(label)}</span><span class="hp-short">${esc(short)}</span>`) +
    `</button>`
  const tripBar =
    `<section class="hp-tripbar" aria-label="${esc(L.t('page.trail.barAria'))}" data-plan>` +
    `<div class="hp-tripbar-row">` +
    `<div class="hp-tripdates">` +
    `<button type="button" class="hp-dfield hf-tap-min" data-start aria-expanded="false" aria-haspopup="dialog"><span class="hp-dcap">${esc(L.t('page.trail.start'))}</span><span class="hp-dval">${esc(L.t('date.add'))}</span></button>` +
    `<button type="button" class="hp-dfield hf-tap-min" data-end aria-expanded="false" aria-haspopup="dialog"><span class="hp-dcap">${esc(L.t('page.trail.end'))}</span><span class="hp-dval">${esc(L.t('date.add'))}</span></button>` +
    `</div>` +
    `<div class="hp-people"><span class="hp-flabel" id="people-l">${esc(L.t('page.trail.people'))}</span>` +
    `<div class="hp-stepper" role="group" aria-labelledby="people-l"><button type="button" data-people="-1" aria-label="${esc(L.t('page.trail.peopleLess'))}">−</button>` +
    `<output aria-live="polite">${L.nf(cfg.people)}</output>` +
    `<button type="button" data-people="1" aria-label="${esc(L.t('page.trail.peopleMore'))}">+</button></div></div>` +
    `<div class="hp-rooms"><span class="hp-flabel" id="rooms-l">${esc(L.t('filter.roomType'))}</span>` +
    `<div class="hp-pills" role="group" aria-labelledby="rooms-l">` +
    roomPill('', L.t('pill.any'), true) +
    roomPill('0', L.t('bucket.dorm'), false, L.t('page.short.dorm')) +
    roomPill('1', L.t('bucket.shared'), false, L.t('page.short.shared')) +
    roomPill('2', L.t('bucket.priv'), false, L.t('page.short.priv')) +
    `</div></div>` +
    `<button type="button" class="hp-linkbtn hp-barclear hf-tap-min" data-clear hidden>${esc(L.t('date.clear'))}</button></div>` +
    `<div class="hp-pick" role="dialog" aria-label="${esc(L.t('page.trail.pickStart'))}" data-cal hidden></div>` +
    `<script type="application/json">${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script></section>` +
    `<label class="hp-offline"><input type="checkbox" data-offline checked> ${esc(L.t('page.trail.inclOffline'))}</label>`
  const mapCol =
    `<div class="hp-trailmap"><div class="hp-mapbox hp-planmap" data-planmap role="region" aria-label="${esc(L.t('page.plan.mapAria'))}">` +
    `<div class="hp-map"></div>` +
    `<script type="application/json">${JSON.stringify({ lang: L.lang, hutPage: L.t('page.trail.hutPage') })}</script></div>` +
    `<div class="hp-map-foot"><span>${esc(L.t('page.plan.mapNote'))}</span><button type="button" class="hf-tap-min" data-fitall><span class="hp-u">${esc(L.t('page.plan.showAll'))}</span></button></div>` +
    `<section class="hp-profile-box" aria-labelledby="profile-h" data-profile-box hidden><h2 class="hp-h3" id="profile-h">${esc(L.t('page.trail.profileHeading'))}</h2>` +
    `<div class="hp-pf" data-profile aria-hidden="true"><div class="hp-pf-in"></div></div>` +
    `<p class="hp-trail-source">${esc(L.t('page.trail.profileSource'))} <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · ${esc(L.t('page.trail.heightsFrom'))} <a href="https://land.copernicus.eu/en/products/products-that-are-no-longer-disseminated-on-the-clms-website">Copernicus EU-DEM</a></p></section>` +
    `</div>`
  const startBox =
    `<div class="hp-planstart" data-plan-start hidden><h2 class="hp-h2" id="start-h">${esc(L.t('page.plan.startHeading'))}</h2>` +
    `<p class="hp-planstart-note">${esc(L.t('page.plan.startNote'))}</p>` +
    `<label class="hf-vh" for="plan-hut">${esc(L.t('page.plan.startLabel'))}</label>` +
    `<div class="hp-custom-find hp-plan-find"><input id="plan-hut" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(L.t('page.hikes.customPh'))}" aria-describedby="sug-n" aria-controls="sug-list" aria-expanded="false" data-hutq>` +
    `<div class="hp-sug" data-sug hidden><p class="hp-sug-t" id="sug-n" role="status"></p><ul id="sug-list" data-sug-list></ul></div></div></div>`
  const trip =
    `<section class="hp-section hp-trip" aria-labelledby="trip-h">` +
    `<p class="hp-plan-loading" data-plan-loading>${esc(L.t('page.plan.loading'))}</p>` +
    startBox +
    `<div data-plan-trip hidden><div class="hp-trip-head"><h2 class="hp-h2" id="trip-h">${esc(L.t('page.trail.stagesHeading'))}</h2>` +
    `<span class="hp-trip-sum" data-tripsum></span></div>` +
    `<p class="hp-trip-note" data-tripnote hidden></p>` +
    `<ol class="hp-nights hp-plannights" data-plan-nights></ol>` +
    `<button type="button" class="hp-addnight" data-extend hidden></button>` +
    `<a class="hp-btn hp-bookall" data-bookall href="#"></a>` +
    `<p class="hp-trip-asof" data-asof hidden></p>` +
    `<button type="button" class="hp-linkbtn hp-restart hf-tap-min" data-restart>${esc(L.t('page.plan.restart'))}</button>` +
    `<p class="hp-trail-source">${esc(L.t('page.plan.sources'))} <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · ${esc(L.t('page.trail.heightsFrom'))} <a href="https://land.copernicus.eu/">Copernicus EU-DEM</a>. ${esc(L.t('page.trail.srcNote'))}</p>` +
    `</div></section>`
  const crumbs =
    `<nav class="hp-crumbs" aria-label="${esc(L.t('page.crumbs'))}"><ol>` +
    `<li><a href="${hikesPath(L.lang)}">${esc(L.t('page.nav.planHike'))}</a></li>` +
    `<li aria-current="page">${esc(L.t('page.plan.crumb'))}</li></ol></nav>`
  const head = [
    '<meta charset="utf-8">',
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(L.t('page.plan.title'))} · Hüttenfinder</title>`,
    `<meta name="description" content="${esc(L.t('page.plan.lead'))}">`,
    '<meta name="robots" content="noindex, follow">',
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    ...assets,
  ].join('\n')
  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp hp-trailpage hp-planpage">` +
    siteHeader(L, other, planPath(other), hikesPath(L.lang)) +
    `<main class="hp-wrap hp-main" data-planpage>${crumbs}` +
    `<div class="hp-plan-top"><h1 class="hp-name">${esc(L.t('page.plan.h1'))}</h1><p class="hp-summary">${esc(L.t('page.plan.lead'))}</p></div>` +
    tripBar +
    `<div class="hp-trailgrid">${mapCol}${trip}</div>` +
    `</main>` +
    siteFooter(L, L.t('page.plan.crumb'), 'page.footer.wrongPage') +
    `</div>\n</body>\n</html>\n`
  )
}

/* The booking page (/en/plan/book/): the nights picked on a trail page, one
   to book at a time on hut-reservation.org. The trip comes in the address
   (#t=<trail>&start=…&people=…), so nothing is stored anywhere; ticking a
   night as booked only changes that address. Built once per language, the
   same for every trail; src/bookpage.js fills it in. Not for search engines. */
const bookPath = (lang) => `/${lang}/plan/book/`
// Plan a hike (A1): the page of trails, /en/hikes/.
const hikesPath = (lang) => `/${lang}/hikes/`
const hikesHome = hikesPath
function bookPage(L, assets) {
  const other = PAGE_LANGS.find((c) => c !== L.lang)
  const trails = Object.fromEntries(
    TRAILS.map((t) => {
      const wayOf = new Map((t.ways_up || []).map((w) => [w.hut, w]))
      return [
        t.slug,
        {
          name: t.name,
          path: trailPath(L.lang, t),
          nights: t.huts.map((id, i) => {
            const h = hutById.get(id)
            const ph = photos[h.id]
            return {
              name: h.name,
              hr: isBookable(h) && h.hr_hut_id != null ? String(h.hr_hut_id) : null,
              url: isBookable(h) ? h.hr_booking_url : null,
              page: builtIds.has(h.id) ? pagePath(L.lang, h) : null,
              photo: ph && ph.card ? `/${ph.card}` : null,
              phone: h.phone || null,
              email: h.email || null,
              website: h.website || null,
              // A night in a village: book a guesthouse or hotel there, from its places to stay.
              ...(h.village ? { village: L.t('page.trail.villageStay'), stay: stayOf(L, h) } : {}),
              stage: { km: t.stages[i].km, t: t.stages[i].time },
              way: wayOf.get(h.id) ? { km: wayOf.get(h.id).km, from: wayOf.get(h.id).from[L.lang] } : null,
            }
          }),
          last: { to: t.stages[t.stages.length - 1].to_place || null, km: t.stages[t.stages.length - 1].km, t: t.stages[t.stages.length - 1].time },
          // Huts off the trail picked instead of a night on the trail page (&alt=…).
          alts: (t.alternatives || []).map((a) => {
            const h = hutById.get(a.hut)
            return {
              i: t.huts.indexOf(a.night),
              name: h.name,
              hr: isBookable(h) && h.hr_hut_id != null ? String(h.hr_hut_id) : null,
              url: isBookable(h) ? h.hr_booking_url : null,
              page: builtIds.has(h.id) ? pagePath(L.lang, h) : null,
              photo: photos[h.id] && photos[h.id].card ? `/${photos[h.id].card}` : null,
              phone: h.phone || null,
              email: h.email || null,
              website: h.website || null,
              place: a.out.place || null,
              out: a.out.time,
            }
          }),
        },
      ]
    }),
  )
  const BOOK_CLIENT = Object.keys(en).filter((k) => k.startsWith('page.book.')).concat(['page.trail.spots', 'page.trail.only', 'page.trail.winterSpots',
    'page.trail.noneInRooms', 'page.trail.closed', 'page.trail.notYet', 'page.trail.notOnline', 'avail.full', 'date.nights', 'bucket.dorm', 'bucket.shared',
    'bucket.priv', 'page.trail.and', 'page.trail.checked', 'page.trail.fromTo'])
  const cfg = {
    locale: L.locale,
    numLocale: NUMBER_LOCALES[L.lang] || L.locale,
    avail: '/availability.json',
    trails,
    // A trip from Plan a trip (#huts=…): its huts come from dist/plan.json.
    lang: L.lang,
    plan: '/plan.json',
    planPage: planPath(L.lang),
    planName: L.t('page.plan.crumb'),
    strings: Object.fromEntries(BOOK_CLIENT.map((k) => [k, DICTS[L.lang][k] ?? en[k]])),
  }
  const head = [
    '<meta charset="utf-8">',
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(L.t('page.book.title'))} · Hüttenfinder</title>`,
    '<meta name="robots" content="noindex, follow">',
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    ...assets,
  ].join('\n')
  const tips = ['page.book.tip1', 'page.book.tip2', 'page.book.tip3'].map((k) => `<p>${esc(L.t(k))}</p>`).join('')
  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp">` +
    siteHeader(L, other, bookPath(other), hikesHome(L.lang)) +
    `<main class="hp-wrap hp-main hp-bookpage" data-book>` +
    `<nav class="hp-crumbs" aria-label="${esc(L.t('page.crumbs'))}"><ol><li><a href="${homePath(L.lang)}">${esc(L.t('page.huts'))}</a></li>` +
    `<li data-book-crumb hidden></li><li aria-current="page">${esc(L.t('page.book.title'))}</li></ol></nav>` +
    `<div class="hp-book-head"><div><h1 class="hp-name" data-book-h1>${esc(L.t('page.book.title'))}</h1><p class="hp-meta" data-book-meta></p></div>` +
    `<div class="hp-book-actions" data-book-actions hidden>` +
    `<button type="button" class="hp-btn-line hf-tap-min" data-copy>${icon('link', 16, 1.8)}<span>${esc(L.t('page.book.copy'))}</span></button>` +
    `<button type="button" class="hp-btn-line hf-tap-min" data-ics>${icon('calendar', 16, 1.8)}<span>${esc(L.t('page.book.calendar'))}</span></button></div></div>` +
    `<p class="hp-book-empty" data-book-empty>${esc(L.t('page.book.empty'))}</p>` +
    `<div class="hp-book-cols" data-book-list hidden>` +
    `<section class="hp-booklist" aria-labelledby="book-h"><h2 class="hp-h2" id="book-h">${esc(L.t('page.book.heading'))}</h2>` +
    `<ol class="hp-bnights" data-book-nights></ol><p class="hp-book-out" data-book-out hidden></p></section>` +
    `<aside class="hp-book-side" aria-labelledby="sum-h">` +
    `<div class="hp-bprog"><h2 class="hp-bprog-h" id="sum-h" data-book-progress aria-live="polite"></h2><div class="hp-bbar" role="img" data-book-bar></div><p data-book-todo></p></div>` +
    `<div class="hp-book-tips"><h3 class="hp-book-tips-h">${esc(L.t('page.book.tipsHeading'))}</h3>${tips}</div>` +
    `<p class="hp-book-asof" data-book-asof>${esc(L.t('page.book.saved2'))}</p></aside></div>` +
    `<script type="application/json">${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>` +
    `</main>` +
    siteFooter(L, L.t('page.book.title'), 'page.footer.wrongPage') +
    `</div>\n</body>\n</html>\n`
  )
}

// ---------------------------------------------------------------- page frame

// The header and footer every page shares: hut pages and region pages. The trail
// and booking pages pass `hike` (where Plan a hike goes) and get A2's menu: All huts,
// Plan a hike, language. Hut and region pages get it once trail pages are public.
// The menu on every page: All huts · Plan a hike · the other language. `hike` marks a page
// of Plan a hike's (trails, the planner, booking); every other page belongs to All huts.
function siteHeader(L, other, otherPath, hike = null) {
  const O = i18n(other)
  const now = (on) => (on ? ' hp-navnow" aria-current="true' : '')
  const nav =
    // No "All huts" (Elly, 21 Dec): the logo goes home.
    `<a class="hf-tap-min${now(!!hike)}" href="${hikesPath(L.lang)}"><span class="hp-u">${esc(L.t('page.nav.planHike'))}</span></a>`
  // Hüttenfinder is for summer hiking (src/season.js): outside the summer, a thin banner on top.
  // Decided when the pages are built, which the free beds' refresh does about five times a day.
  const banner = inSummer(TODAY) ? '' : `<p class="hf-season-banner">${esc(L.t('banner.summer', { month: openingMonth(L.locale) }))}</p>`
  return (
    banner +
    `<header class="hp-head"><div class="hp-wrap">` +
    `<a class="hp-mark" href="${homePath(L.lang)}" aria-label="${esc(L.t('page.home'))}"><img src="/h-line-600-light.svg" alt="Hüttenfinder" width="172" height="26"></a>` +
    `<nav class="hp-head-links" aria-label="${esc(L.t('page.nav.aria'))}">` + nav +
    `<a class="hp-lang hf-tap-min" href="${otherPath}" hreflang="${other}" lang="${other}" aria-label="${esc(O.t('page.thisPageIn'))}">${icon('globe', 16, 1.8)}${other.toUpperCase()}</a></nav>` +
    `</div></header>`
  )
}
function siteFooter(L, subject, wrongKey = 'page.footer.wrong') {
  return (
    `<footer class="hp-foot"><div class="hp-wrap"><div class="hp-foot-text">` +
    `<span>${esc(L.t('page.footer.data', { osm: '\u0000' })).replace('\u0000', '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>')} ${esc(L.t('page.footer.check'))}</span>` +
    `<span>${esc(L.t(wrongKey, { email: '\u0000' })).replace('\u0000', `<a href="mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}">${CONTACT_EMAIL}</a>`)}</span>` +
    `</div><div class="hp-foot-links"><a href="/faq/">${esc(L.t('footer.faq'))}</a><a href="/imprint/">${esc(L.t('footer.imprint'))}</a><a href="/privacy/">${esc(L.t('footer.privacy'))}</a></div></div></footer>`
  )
}

// ---------------------------------------------------------------- the page

function jsonLd(L, h, desc) {
  const url = pageUrl(L.lang, h)
  const ph = photos[h.id]
  const lodging = isBookable(h) || bedsOf(h) > 0
  const place = {
    '@type': lodging ? 'LodgingBusiness' : 'Place',
    '@id': `${url}#hut`,
    name: h.name,
    url,
    description: desc,
    geo: { '@type': 'GeoCoordinates', latitude: h.lat, longitude: h.lng, ...(isNum(h.elevation) && !h.elevation_estimated ? { elevation: Math.round(h.elevation) } : {}) },
    address: { '@type': 'PostalAddress', addressCountry: 'AT', ...(regionOf(h) ? { addressRegion: regionOf(h) } : {}) },
  }
  if (ph && ph.full) place.image = `${SITE}/${ph.full}`
  if (h.phone) place.telephone = phoneLabel(h.phone)
  if (h.email) place.email = h.email
  if (h.website) place.sameAs = [webHref(h.website)]
  if (lodging && h.hr_dogs != null) place.petsAllowed = h.hr_dogs === true
  const crumbs = {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Hüttenfinder', item: SITE + homePath(L.lang) },
      ...(hasRegionPage(regionOf(h)) ? [{ '@type': 'ListItem', position: 2, name: regionName(L, regionOf(h)), item: regionUrl(L.lang, regionOf(h)) }] : []),
      { '@type': 'ListItem', position: hasRegionPage(regionOf(h)) ? 3 : 2, name: h.name },
    ],
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [place, crumbs] }).replace(/</g, '\\u003c')
}

function page(L, h, assets) {
  const other = PAGE_LANGS.find((c) => c !== L.lang)
  const title = titleOf(L, h)
  const desc = descriptionOf(L, h)
  const url = pageUrl(L.lang, h)
  const ph = photos[h.id]
  const fig = figure(L, h)
  const b = band(L, h)
  const meta = [typeLabel(L, h), regionName(L, regionOf(h)), elevText(L, h)].filter(Boolean).join(' · ')

  const head = [
    '<meta charset="utf-8">',
    // Before anything renders, so parts that only work with JavaScript (the
    // folded text, the calendar pills) don't show for a moment first.
    "<script>document.documentElement.classList.add('hp-js')</script>",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    ...(indexable(h) ? [] : ['<meta name="robots" content="noindex, follow">']),
    '<meta name="theme-color" content="#3A2A20">',
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    `<link rel="canonical" href="${url}">`,
    ...PAGE_LANGS.map((c) => `<link rel="alternate" hreflang="${c}" href="${pageUrl(c, h)}">`),
    `<link rel="alternate" hreflang="x-default" href="${pageUrl(DEFAULT_LANG, h)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Hüttenfinder">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${OG_LOCALES[L.lang]}">`,
    `<meta property="og:locale:alternate" content="${OG_LOCALES[other]}">`,
    ph && ph.full ? `<meta property="og:image" content="${SITE}/${esc(ph.full)}">` : `<meta property="og:image" content="${SITE}/og-image.png">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<script type="application/ld+json">${jsonLd(L, h, desc)}</script>`,
    ...assets,
  ].join('\n')

  const header = siteHeader(L, other, pagePath(other, h))

  const crumbs =
    `<nav class="hp-crumbs" aria-label="${esc(L.t('page.crumbs'))}"><ol>` +
    `<li><a href="${homePath(L.lang)}">${esc(L.t('page.huts'))}</a></li>` +
    (regionOf(h) ? `<li>${hasRegionPage(regionOf(h)) ? `<a href="${regionPath(L.lang, regionOf(h))}">${esc(regionName(L, regionOf(h)))}</a>` : esc(regionName(L, regionOf(h)))}</li>` : '') +
    `<li aria-current="page">${esc(h.name)}</li></ol></nav>`

  const facts =
    `<div class="hp-facts"><div><h1 class="hp-name">${esc(h.name)}</h1>${meta ? `<p class="hp-meta">${esc(meta)}</p>` : ''}</div>` +
    `<div><p class="hp-summary">${esc(summary(L, h))}</p>${moreInfo(L, h)}</div>` +
    tagList(hutTags(L, h)) +
    contactLinks(L, h, b.skip) +
    b.html +
    `</div>`

  const footer = siteFooter(L, h.name)

  return (
    `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body>\n<div class="hp">` +
    header +
    `<main class="hp-wrap hp-main"><div>${crumbs}<div class="hp-top${fig ? '' : ' hp-top-solo'}">${facts}${fig}</div></div>` +
    bedsSection(L, h) +
    hutTrailsSection(L, h) +
    nearbySection(L, h) +
    `</main>` +
    footer +
    `</div>\n</body>\n</html>\n`
  )
}

// ---------------------------------------------------------------- homepages

/* The homepage in one language: dist/index.html with that language's lang,
   title, description, address and link preview, all from the meta.* strings
   (English too, so the hut count stays current). Each tag must be found, so
   a change to index.html can't quietly leave English on the German page. */
function homePage(c, html) {
  const L = i18n(c)
  const n = L.nf(huts.length)
  const title = esc(L.t('meta.title'))
  const swaps = [
    ['lang', /(<html lang=")[^"]*/, c],
    ['title', /(<title>)[^<]*/, title],
    ['description', /(<meta\s+name="description"\s+content=")[^"]*/, esc(L.t('meta.description', { n }))],
    ['canonical', /(<link rel="canonical" href=")[^"]*/, SITE + homePath(c)],
    ['og:url', /(<meta property="og:url" content=")[^"]*/, SITE + homePath(c)],
    ['og:title', /(<meta property="og:title" content=")[^"]*/, title],
    ['og:description', /(<meta\s+property="og:description"\s+content=")[^"]*/, esc(L.t('meta.share', { n }))],
    ['og:locale', /(<meta property="og:locale" content=")[^"]*/, OG_LOCALES[c]],
    ['twitter:title', /(<meta name="twitter:title" content=")[^"]*/, title],
    ['twitter:description', /(<meta\s+name="twitter:description"\s+content=")[^"]*/, esc(L.t('meta.shareShort'))],
  ]
  for (const [name, re, value] of swaps) {
    if (!re.test(html)) throw new Error(`dist/index.html: no ${name} to replace`)
    html = html.replace(re, (m, before) => before + value)
  }
  return html
}

// ---------------------------------------------------------------- sitemap

function sitemap() {
  const base = fs.readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8')
  const locs = [...base.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  // The homepage once per language, each with the others as alternates.
  const homeAlts = [...HOME_LANGS.map((c) => [c, SITE + homePath(c)]), ['x-default', SITE + homePath(DEFAULT_LANG)]]
    .map(([c, u]) => `    <xhtml:link rel="alternate" hreflang="${c}" href="${u}"/>`)
    .join('\n')
  const urls = locs.flatMap((l) =>
    l === `${SITE}/`
      ? HOME_LANGS.map((c) => `  <url>\n    <loc>${SITE + homePath(c)}</loc>\n${homeAlts}\n  </url>`)
      : [`  <url>\n    <loc>${l}</loc>\n  </url>`],
  )
  for (const h of built.filter(indexable)) {
    const alts = [...PAGE_LANGS.map((c) => [c, pageUrl(c, h)]), ['x-default', pageUrl(DEFAULT_LANG, h)]]
      .map(([c, u]) => `    <xhtml:link rel="alternate" hreflang="${c}" href="${u}"/>`)
      .join('\n')
    for (const c of PAGE_LANGS) urls.push(`  <url>\n    <loc>${pageUrl(c, h)}</loc>\n${alts}\n  </url>`)
  }
  for (const where of [...REGIONS.map((r) => (c) => regionPath(c, r)), dogsPath, privPath, ...(WEEKEND_ON ? [weekendPath] : []), ...TRAILS.filter((t) => t.indexed).map((t) => (c) => trailPath(c, t))]) {
    const alts = [...PAGE_LANGS.map((c) => [c, SITE + where(c)]), ['x-default', SITE + where(DEFAULT_LANG)]]
      .map(([c, u]) => `    <xhtml:link rel="alternate" hreflang="${c}" href="${u}"/>`)
      .join('\n')
    for (const c of PAGE_LANGS) urls.push(`  <url>\n    <loc>${SITE + where(c)}</loc>\n${alts}\n  </url>`)
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`
}

// ---------------------------------------------------------------- run

function templateAssets() {
  const p = path.join(DIST, 'hut-template', 'index.html')
  if (!fs.existsSync(p)) throw new Error('dist/hut-template/index.html is missing: run `npm run build` first.')
  const html = fs.readFileSync(p, 'utf8')
  const tags = html.match(/<script\b[^>]*type="module"[^>]*><\/script>|<link\b[^>]*rel="(?:stylesheet|modulepreload)"[^>]*>/g) || []
  if (!tags.some((s) => s.startsWith('<script'))) throw new Error('No script in dist/hut-template/index.html')
  return tags
}

const pages = built.length * PAGE_LANGS.length
if (CHECK) {
  console.log(`${eligible.length} huts could have a page, ${built.length} would be built (${pages} pages)${only ? ' from data/hut_pages.json' : ''}.`)
  for (const h of built) {
    for (const c of PAGE_LANGS) {
      const L = i18n(c)
      const tt = titleOf(L, h)
      const dd = descriptionOf(L, h)
      console.log(`  ${pagePath(c, h)}\n    ${tt.length}  ${tt}\n    ${dd.length}  ${dd}`)
    }
  }
  console.log('The homepage:')
  for (const c of HOME_LANGS) {
    const L = i18n(c)
    const tt = L.t('meta.title')
    const dd = L.t('meta.description', { n: L.nf(huts.length) })
    console.log(`  ${homePath(c)}\n    ${tt.length}  ${tt}\n    ${dd.length}  ${dd}`)
  }
} else {
  const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  for (const c of HOME_LANGS) {
    const dir = path.join(DIST, homePath(c))
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'index.html'), homePage(c, home))
  }
  const assets = templateAssets()
  for (const h of built) {
    for (const c of PAGE_LANGS) {
      const dir = path.join(DIST, c, 'hut', slugs.get(h.id))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'index.html'), page(i18n(c), h, assets))
    }
  }
  const lists = [...REGIONS.map((r) => [(c) => regionPath(c, r), (L) => regionPage(L, r, assets)]), [dogsPath, (L) => dogsPage(L, assets)], [privPath, (L) => privPage(L, assets)], [weekendPath, (L) => weekendPage(L, assets)], ...TRAILS.map((t) => [(c) => trailPath(c, t), (L) => trailPage(L, t, assets)]), ...(TRAILS.length ? [[hikesPath, (L) => hikesPage(L, assets)], [bookPath, (L) => bookPage(L, assets)]] : []), ...(PLAN ? [[planPath, (L) => planPage(L, assets)]] : [])]
  for (const [where, make] of lists) {
    for (const c of PAGE_LANGS) {
      const dir = path.join(DIST, where(c))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'index.html'), make(i18n(c)))
    }
  }
  if (!SHOW_TRAILS) {
    for (const c of HOME_LANGS) {
      const dir = path.join(DIST, hikesPath(c))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'index.html'), comingSoonPage(i18n(c), assets))
    }
  }
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), sitemap())
  // Plan a trip's huts and walks (src/planpage.js).
  if (PLAN) fs.writeFileSync(path.join(DIST, 'plan.json'), JSON.stringify(PLAN))
  fs.rmSync(path.join(DIST, 'hut-template'), { recursive: true, force: true })
  console.log(`Wrote ${pages} hut pages (${built.length} huts × ${PAGE_LANGS.length} languages), ${REGIONS.length * PAGE_LANGS.length} region pages, 3 list pages (dogs, private rooms, this weekend), ${TRAILS.length ? `${TRAILS.length} trail page${TRAILS.length === 1 ? '' : 's'}, Plan a hike, Plan a trip and the booking page in ${PAGE_LANGS.length} languages` : `Plan a hike's "Coming soon" in ${HOME_LANGS.length} languages (SHOW_TRAILS is off)`}, the homepage in ${HOME_LANGS.length} and sitemap.xml.`)
}

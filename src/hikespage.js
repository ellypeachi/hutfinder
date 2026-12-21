/* Plan a hike (/en/hikes/, scripts/build_hut_pages.mjs), as A1 on the design
   canvas: the popular trails, filtered by first night (± a day or two), people,
   nights, region and room type. Every trail's card is in the page already; this
   shows the ones with beds for the group every night, in order, and fills in
   what each card says for the dates picked.

   The trails with beds for the group every night come first. A night only counts
   against a trail when it's known not to work: closed, full, or too few spots in
   the rooms picked; a hut that doesn't publish its free beds, or a night past the
   120 days availability.json covers, is unknown, and unknown isn't no. The other
   trails follow (most nights with beds first), so the page always shows four
   cards, three on a phone (Elly, 15 Dec).

   With a number of nights, a longer trail is cut to that many: the stretch that
   works closest to the first night, then the one with most room. Trails with huts
   that aren't online only show whole (as A1). With no region picked, the first
   cards are the top trail of Salzburg, Tyrol, Upper Austria and Styria; with one,
   its top trails ("rank" in data/trails.json). Four show, three on a phone, then
   "Show all". The choices stay in the address.

   Plan a custom trail (A1's blue panel): a hut name to start from, with
   suggestions as you type (accents, hyphens and spaces ignored; "ue" finds
   "ü"; names starting with it first; only the regions picked; picking one fills
   the field, and "Start trail from here" goes from that hut), and up to five
   huts with beds for the group on the first night. A hut opens Plan a trip
   (/en/plan/, B3) from there, with the first night, group and room types
   picked here. Loaded by src/hutpage.js. */
import { bedsOn, inClosure, knownUntil, servicedOnly, totalOf, unpack, windowEnd } from './avail.js'
import { firstSummerNight, inMain, inSummer, summerDates } from './season.js'

const pad = (n) => String(n).padStart(2, '0')
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseISO = (s) => (s ? new Date(`${s}T00:00:00`) : null)
const addDays = (d, n) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
const firstOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// Free beds decide which trails show (A1). Off, every trail shows in order and the
// dates only go on to the trail page.
const BY_DATES = true

export function init(root) {
  const cfg = JSON.parse(root.querySelector('script[type="application/json"]').textContent)
  const plural = new Intl.PluralRules(cfg.locale)
  const t = (key, vars) => {
    let s = cfg.strings[key] ?? key
    if (typeof s === 'object') s = s[plural.select(Number(vars?.count ?? 0))] ?? s.other
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
  }
  const nf = (n) => Number(n).toLocaleString(cfg.numLocale)
  const km0 = (v) => nf(Math.round(v))
  const day = (d) => new Intl.DateTimeFormat(cfg.locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(d)
  const monthName = (d) => new Intl.DateTimeFormat(cfg.locale, { month: 'long' }).format(d)
  const metres = (m) => `${nf(m)} m`
  // " in dormitories or private rooms", when room types are picked.
  const roomWords = () => (st.rooms.size ? t('page.hikes.rooms', { list: [...st.rooms].sort().map((r) => t(`page.hikes.room${r}`)).join(` ${t('page.hikes.or')} `) }) : '')
  const joinNames = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${t('page.trail.and')} ${a[a.length - 1]}`)
  const dows = (() => {
    const f = new Intl.DateTimeFormat(cfg.locale, { weekday: 'short' })
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 1 + i)).replace(/\.$/, '').slice(0, 2))
  })()
  const today = parseISO(toISO(new Date()))
  const narrow = () => window.matchMedia('(max-width: 720px)').matches
  const TR = cfg.trails
  const maxN = Math.max(...TR.map((x) => x.huts.length))

  // ---------------------------------------------------------------- the choices, from the address

  const q = new URLSearchParams(location.search)
  const st = { start: '', flex: 1, people: cfg.people, nights: 0, regions: new Set(), rooms: new Set(), more: false }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('start') || '') && parseISO(q.get('start')) >= today && inSummer(q.get('start'))) st.start = q.get('start')
  if (['0', '1', '2'].includes(q.get('flex'))) st.flex = Number(q.get('flex'))
  const qp = Number(q.get('people'))
  if (Number.isInteger(qp) && qp >= 1 && qp <= cfg.maxPeople) st.people = qp
  const qn = Number(q.get('nights'))
  if (Number.isInteger(qn) && qn >= 1 && qn <= maxN) st.nights = qn
  for (const r of (q.get('region') || '').split(',')) if (cfg.regions.includes(r)) st.regions.add(r)
  for (const r of (q.get('rooms') || '').split(',')) if (['0', '1', '2'].includes(r)) st.rooms.add(r)
  const params = () => {
    const p = new URLSearchParams()
    if (st.start) p.set('start', st.start)
    if (st.start && st.flex !== 1) p.set('flex', String(st.flex))
    if (st.people !== cfg.people) p.set('people', String(st.people))
    if (st.nights) p.set('nights', String(st.nights))
    if (st.regions.size) p.set('region', [...st.regions].join(','))
    if (st.rooms.size) p.set('rooms', [...st.rooms].sort().join(','))
    return p
  }

  // ---------------------------------------------------------------- the page's parts

  const $ = (sel) => document.querySelector(sel)
  const first = root.querySelector('[data-first]')
  const firstVal = first.querySelector('.hp-dval')
  const emptyVal = firstVal.textContent
  const calEl = root.querySelector('[data-cal]')
  const peopleOut = root.querySelector('[data-people-out]')
  const nightsOut = root.querySelector('[data-nights-out]')
  const anyNights = nightsOut.textContent
  const stepBtn = (k, d) => root.querySelector(`[data-${k}="${d}"]`)
  const regionPills = [...root.querySelectorAll('[data-region]')]
  const roomPills = [...root.querySelectorAll('[data-room]')]
  const grid = $('[data-grid]')
  const line = $('[data-line]')
  const heading = $('[data-heading]')
  const season = $('[data-season]')
  const moreBtn = $('[data-more]')
  const empty = $('[data-empty]')
  const cards = new Map(
    [...grid.querySelectorAll('[data-hike]')].map((el) => [
      el.dataset.hike,
      { el, tag: el.querySelector('[data-tag]'), high: el.querySelector('[data-high]'), stops: el.querySelector('[data-stops]'), note: el.querySelector('[data-note]'), go: el.querySelector('[data-go]') },
    ]),
  )

  let avail = null
  if (BY_DATES) {
    fetch(cfg.avail)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        avail = unpack(d)
        draw()
      })
      .catch(() => {})
  }
  /* The main season (src/season.js): a first night outside it gets a note above the heading, no line
     about beds under it and no "check with the huts" on the cards (Elly, 20 Dec). */
  const inSeason = inMain
  /* The furthest night any hut publishes (src/avail.js knownUntil): past it nothing is known yet. Each
     hut's own range is checked in nightOf (Elly, 20 Dec: Hofpürglhütte books from 27 May). */
  const lastNight = () =>
    avail && avail.huts ? Object.values(avail.huts).reduce((m, r) => { const u = knownUntil(avail, r); return u > m ? u : m }, windowEnd(avail)) : ''

  /* One hut's night for the group: 'no' when it's known not to work, 'later' when the
     night isn't published yet, 'ask' when the hut doesn't publish its beds, else the
     spots free in the rooms picked. */
  const nightOf = (h, iso, last) => {
    // A closure checked by hand (a renovation, a holiday) is a no, published or not.
    if (inClosure(h.closed, iso)) return { k: 'no' }
    if (!h.hr) return { k: 'ask' }
    // Serviced nights only: the winter room isn't counted as beds (src/avail.js).
    const rec = avail && avail.huts ? servicedOnly(avail.huts[h.hr]) || null : null
    if (!rec) return { k: 'ask' }
    const until = knownUntil(avail, rec)
    if (!last || !until || iso > until) return { k: 'later' }
    const a = bedsOn(rec, iso)
    if (!a || totalOf(a) <= 0) return { k: 'no' }
    const n = st.rooms.size ? [...st.rooms].reduce((s, r) => s + a[Number(r)], 0) : totalOf(a)
    return n < st.people ? { k: 'no' } : { k: 'ok', n }
  }
  // A stretch of huts from a first night: whether it works, and its tightest night.
  const check = (huts, start, last) => {
    let min = Infinity
    let later = false
    let ask = false
    for (let i = 0; i < huts.length; i++) {
      const v = nightOf(huts[i], toISO(addDays(start, i)), last)
      if (v.k === 'no') return null
      if (v.k === 'later') later = true
      // A hut that doesn't publish its beds: we can't say there's room (a village night can).
      if (v.k === 'ask' && !huts[i].v) ask = true
      if (v.k === 'ok') min = Math.min(min, v.n)
    }
    return { min, later, ask }
  }
  /* How a trail does for the choices: the stretch (from, len), the first night that works
     best (closest to the one picked), the first nights that work, and its tightest night.
     null: no first night in reach works. */
  function judge(tr) {
    const all = tr.huts.every((h) => h.hr)
    const N = st.nights
    const len = N && tr.huts.length > N ? N : tr.huts.length
    if (len < tr.huts.length && !all) return null
    const starts = []
    for (let p = 0; p + len <= tr.huts.length; p++) starts.push(p)
    if (!st.start || !avail) return { from: 0, len, best: st.start ? parseISO(st.start) : null, works: 1, min: Infinity, later: false, all }
    const s = parseISO(st.start)
    const last = lastNight()
    const tries = []
    for (let d = -st.flex; d <= st.flex; d++) if (addDays(s, d) >= today) tries.push(addDays(s, d))
    let pick = null
    for (const p of starts) {
      const huts = tr.huts.slice(p, p + len)
      const ok = tries.map((c) => [c, check(huts, c, last)]).filter(([, r]) => r)
      if (!ok.length) continue
      ok.sort((a, b) => Math.abs(a[0] - s) - Math.abs(b[0] - s) || a[0] - b[0])
      const [best, res] = ok[0]
      // Closest to the first night picked, then the most room, then earliest along the trail.
      const score = Math.abs(best - s) / 864e5 * 1000 - Math.min(res.min, 99) + p * 0.01
      if (!pick || score < pick.score) pick = { from: p, len, best, works: ok.length, min: res.min, later: res.later, known: !res.ask && !res.later, all, score }
    }
    return pick
  }
  /* A trail that doesn't work every night from the first night picked: the stretch with the
     most nights not known to be full, and whether any of its huts has beds that night. */
  function partial(tr) {
    const all = tr.huts.every((h) => h.hr)
    const N = st.nights
    const len = N && tr.huts.length > N ? N : tr.huts.length
    if (len < tr.huts.length && !all) return null
    const s = parseISO(st.start)
    const last = lastNight()
    let pick = null
    for (let p = 0; p + len <= tr.huts.length; p++) {
      const vs = tr.huts.slice(p, p + len).map((h, i) => nightOf(h, toISO(addDays(s, i)), last))
      const good = vs.filter((v) => v.k !== 'no').length
      if (!pick || good > pick.good) pick = { from: p, len, best: s, works: 0, min: 0, later: false, all, good, free: vs.some((v) => v.k === 'ok'), part: true }
    }
    return pick
  }

  // ---------------------------------------------------------------- drawing

  function fillCard(tr, j) {
    const c = cards.get(tr.slug)
    const huts = tr.huts.slice(j.from, j.from + j.len)
    c.tag.textContent = t('page.hikes.nightsTag', { count: j.len, n: nf(j.len) })
    const high = huts.filter((h) => h.m != null).sort((a, b) => b.m - a.m)[0]
    if (c.high) {
      c.high.hidden = !high
      if (high) c.high.textContent = t('page.trail.highest', { elev: metres(high.m) })
    }
    // With nights picked, the huts of the stretch and the walk to each (A1).
    const stops = st.nights && j.all
      ? huts.map((h, q) => {
          const i = j.from + q
          let walk = ''
          if (q > 0 || i === 0) walk = t('page.hikes.walkStage', { km: km0(h.km), from: h.from, n: nf(i + 1) })
          else if (h.way) walk = h.way.km != null ? t('page.hikes.walkUp', { km: km0(h.way.km), from: h.way.from }) : h.way.t ? t('page.hikes.walkUpT', { t: h.way.t, from: h.way.from }) : ''
          return `<li><b>${esc(h.name)}</b>${walk ? `<span>${esc(walk)}</span>` : ''}</li>`
        }).join('')
      : ''
    c.stops.hidden = !stops
    c.stops.innerHTML = stops
    // The note: another first night, huts to ask, nights not published yet.
    const notes = []
    if (st.start && j.best && toISO(j.best) !== st.start) notes.push(t('page.hikes.from', { date: day(j.best) }))
    // Huts that don't book online: check with them, in the season only (Elly, 20 Dec). "These huts"
    // when none of the stretch's huts books online, never "the other" huts.
    const hutNights = huts.filter((h) => !h.v)
    const asks = hutNights.filter((h) => !h.hr).length
    if (asks && !(st.start && !inSeason(st.start))) {
      notes.push(asks === hutNights.length
        ? t('page.hikes.askAll', { count: asks, n: nf(asks) })
        : t('page.hikes.askSome', { count: asks, n: nf(asks), total: nf(hutNights.length) }))
    }
    c.note.hidden = !notes.length
    c.note.textContent = notes.join(' ')
    // See the trail: the trail page with the stretch and the first night that works.
    const p = new URLSearchParams()
    if (st.start && j.best) p.set('start', toISO(j.best))
    if (st.people !== cfg.people) p.set('people', String(st.people))
    if (st.rooms.size) p.set('rooms', [...st.rooms].sort().join(','))
    const out = tr.huts.map((_, i) => i).filter((i) => i < j.from || i >= j.from + j.len)
    if (out.length) p.set('out', out.join(','))
    const qs = p.toString()
    c.go.href = tr.path + (qs ? `?${qs}` : '')
  }

  function draw() {
    const N = st.nights
    const s = st.start ? parseISO(st.start) : null
    // Every trail judged: those with beds every night first, then the rest, so the page
    // always has its four cards (three on a phone).
    const judged = TR.map((tr) => ({ tr, j: judge(tr) }))
    const fits = (tr) => !N || tr.huts.length <= N || tr.huts.every((h) => h.hr)
    const counts = {}
    for (const { tr } of judged) if (fits(tr)) counts[tr.region] = (counts[tr.region] || 0) + 1
    const inRegion = (tr) => !st.regions.size || st.regions.has(tr.region)
    const pool = judged.filter(({ tr }) => inRegion(tr))
    const fitting = pool.filter(({ tr }) => fits(tr))
    const works = fitting.filter(({ j }) => j)
    // Order: with nights picked, the lengths closest to it first; then the region's rank;
    // then a first night that works as picked; then the most room.
    works.sort((a, b) => (N ? N - a.j.len - (N - b.j.len) : 0) || a.tr.rank - b.tr.rank || (a.j.best && b.j.best ? Math.abs(a.j.best - s) - Math.abs(b.j.best - s) : 0) || b.j.min - a.j.min)
    const rest = fitting
      .filter(({ j }) => !j)
      .map(({ tr }) => ({ tr, j: partial(tr) }))
      .filter(({ j }) => j)
      .sort((a, b) => b.j.good - a.j.good || a.tr.rank - b.tr.rank)
    // No region picked: the top trail of each first region (one with beds every night if it
    // has one), then the rest.
    let order = [...works, ...rest]
    if (!st.regions.size) {
      const lead = cfg.first.map((r) => works.find((x) => x.tr.region === r) || rest.find((x) => x.tr.region === r)).filter(Boolean)
      order = [...lead, ...order.filter((x) => !lead.includes(x))]
    }
    const limit = narrow() ? 3 : 4
    const visible = st.more ? order : order.slice(0, limit)
    for (const c of cards.values()) c.el.hidden = true
    for (const { tr, j } of visible) {
      fillCard(tr, j)
      const c = cards.get(tr.slug)
      c.el.hidden = false
      grid.appendChild(c.el)
    }
    moreBtn.hidden = order.length <= limit
    moreBtn.textContent = st.more ? t('page.hikes.showFewer') : t('page.hikes.showAll', { count: order.length, n: nf(order.length) })

    /* The line under the heading, once the first night's free beds are published: how many
       trails are known to have beds every night from it (a hut that doesn't publish its beds
       leaves a trail out: Elly, 20 Dec), or else that the trails shown have huts with free beds
       that night. Otherwise none. Outside the hiking season, a note above the heading instead. */
    const people = nf(st.people)
    const last = lastNight()
    const off = !!s && !inSeason(st.start)
    season.hidden = !off
    const published = BY_DATES && s && avail && last && st.start <= last && !off
    const known = works.filter(({ j }) => j.known)
    heading.textContent = t('page.hikes.popularIn', { where: st.regions.size ? joinNames(cfg.regions.filter((r) => st.regions.has(r)).map((r) => cfg.where[r])) : cfg.where[''] })
    line.textContent = !published || !visible.length
      ? ''
      : known.length
        ? t('page.hikes.resultDates', { count: known.length, n: nf(known.length), people, rooms: roomWords(), date: day(s) })
        : visible.every(({ j }) => j.free)
          ? t('page.hikes.resultSome', { date: day(s) })
          : ''
    // A date that ends in a full stop ("Di., 12. Jän.") ends the sentence too.
    line.textContent = line.textContent.replace(/\.\.$/, '.')
    // Nothing to show: no trail in the regions picked, or none that fits the nights.
    let et = ''
    let ex = ''
    const names = [...st.regions].map((r) => cfg.regionNames[r] || r)
    if (!pool.length && st.regions.size) [et, ex] = [t('page.hikes.emptyRegion', { regions: names.join(` ${t('page.trail.and')} `) }), t('page.hikes.emptyRegionText')]
    else if (!fitting.length) [et, ex] = [t('page.hikes.emptyNights', { n: nf(N) }), t('page.hikes.emptyNightsText')]
    empty.hidden = !et
    $('[data-empty-t]').textContent = et
    $('[data-empty-x]').textContent = ex

    // The filters
    firstVal.textContent = s ? (st.flex ? `${day(s)} ${s.getFullYear()} · ${t('page.hikes.flex', { count: st.flex, n: nf(st.flex) })}` : `${day(s)} ${s.getFullYear()}`) : emptyVal
    first.classList.toggle('is-set', !!s)
    peopleOut.textContent = nf(st.people)
    stepBtn('people', -1).disabled = st.people <= 1
    stepBtn('people', 1).disabled = st.people >= cfg.maxPeople
    nightsOut.textContent = N ? nf(N) : anyNights
    stepBtn('nights', -1).disabled = !N
    stepBtn('nights', 1).disabled = N >= maxN
    for (const b of regionPills) {
      const r = b.dataset.region
      b.setAttribute('aria-pressed', String(r ? st.regions.has(r) : !st.regions.size))
      if (r) {
        b.querySelector('.hp-pill-n').textContent = nf(counts[r] || 0)
        b.classList.toggle('is-empty', !counts[r] && !st.regions.has(r))
      }
    }
    for (const b of roomPills) b.setAttribute('aria-pressed', String(b.dataset.room ? st.rooms.has(b.dataset.room) : !st.rooms.size))

    drawStarts()

    const qs = params().toString()
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash)
  }

  // ---------------------------------------------------------------- Plan a custom trail

  const H = cfg.huts.map(([name, region, m, online, path, hr, photo, beds]) => ({ name, region, m, online, path, hr, photo, beds }))
  /* A name as a search key: lower case, accents gone, only letters and digits, with
     where each key letter sits in the name (to bold the match). */
  const keyOf = (str) => {
    let key = ''
    const at = []
    ;[...str].forEach((ch, i) => {
      const c = ch.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
      for (const x of c) if (/[a-z0-9]/.test(x)) {
        key += x
        at.push(i)
      }
    })
    return { key, at }
  }
  const keys = H.map((h) => keyOf(h.name))
  // Plan a trip from a hut carries on with the first night, the group and the room types.
  const withTrip = (path) => {
    const p = new URLSearchParams()
    if (st.start) p.set('start', st.start)
    if (st.people !== cfg.people) p.set('people', String(st.people))
    if (st.rooms.size) p.set('rooms', [...st.rooms].sort().join(','))
    const qs = p.toString().replace(/%2C/g, ',')
    return qs && path.includes('#huts=') ? `${path}&${qs}` : path
  }
  const qIn = document.querySelector('[data-hutq]')
  const goBtn = document.querySelector('[data-hutgo]')
  const sugBox = document.querySelector('[data-sug]')
  const sugT = sugBox && sugBox.querySelector('.hp-sug-t')
  const sugList = sugBox && sugBox.querySelector('[data-sug-list]')
  const starts = document.querySelector('[data-starts]')
  let sugShut = false
  // The hut picked from the suggestions, while the field still holds its name.
  let picked = null
  let shownSugs = []
  function drawSug() {
    if (!qIn) return
    const raw = qIn.value.trim()
    const q1 = keyOf(raw).key
    const q2 = q1.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    const found = []
    if (q1.length >= 2) {
      H.forEach((h, k) => {
        if (st.regions.size && !st.regions.has(h.region)) return
        let q = q1
        let at = keys[k].key.indexOf(q1)
        if (at < 0 && q2 !== q1) {
          q = q2
          at = keys[k].key.indexOf(q2)
        }
        if (at < 0) return
        const from = keys[k].at[at]
        const to = keys[k].at[at + q.length - 1] + 1
        const rank = at === 0 ? 0 : /[\s\-(.]/.test(h.name.charAt(from - 1)) ? 1 : 2
        found.push({ h, from, to, rank })
      })
      found.sort((a, b) => a.rank - b.rank || b.h.online - a.h.online || a.h.name.localeCompare(b.h.name, cfg.locale))
    }
    const open = q1.length >= 2 && !sugShut
    sugBox.hidden = !open
    qIn.setAttribute('aria-expanded', String(open))
    const top = found.slice(0, 6)
    // "Start trail from here": the hut picked, else the best match for what's typed.
    const from = picked && picked.name === raw ? picked : top.length ? top[0].h : null
    goBtn.href = from && from.path ? withTrip(from.path) : '#start-hut'
    shownSugs = top.map((x) => x.h)
    if (!open) return
    const n = found.length
    sugT.textContent = !n ? t('page.hikes.matchNone', { q: raw }) : n > 6 ? t('page.hikes.matchSome', { k: nf(6), n: nf(n) }) : t('page.hikes.match', { count: n, n: nf(n) })
    // Only "No hut matches" shows; the count is for screen readers.
    sugT.classList.toggle('hf-vh', n > 0)
    sugList.innerHTML = top
      .map(({ h, from, to }) => {
        const meta = [cfg.regionNames[h.region] || '', h.m ? metres(h.m) : '', h.online ? '' : t('page.hikes.askHut')].filter(Boolean).join(' · ')
        const name = `${esc(h.name.slice(0, from))}<b>${esc(h.name.slice(from, to))}</b>${esc(h.name.slice(to))}`
        return `<li><button type="button" class="hp-sug-a" data-sug-i="${shownSugs.indexOf(h)}"><span>${name}</span><span class="hp-sug-m">${esc(meta)}</span></button></li>`
      })
      .join('')
  }
  /* Always five huts to start from, as A1, in the regions picked. With the first night's free
     beds published: huts with beds for the group that night (photo first, then most room).
     Otherwise, or when none has: the biggest huts that book online, without a word on beds. */
  function drawStarts() {
    if (!starts) return
    const s = st.start ? parseISO(st.start) : null
    const last = lastNight()
    const inReg = (h) => h.hr && h.path && (!st.regions.size || st.regions.has(h.region))
    let list = !s || !avail || !last || st.start > last
      ? []
      : H.filter(inReg)
          .map((h) => ({ h, v: nightOf(h, st.start, last) }))
          .filter((x) => x.v.k === 'ok')
          .sort((a, b) => b.h.photo - a.h.photo || b.v.n - a.v.n)
          .slice(0, 5)
    const withBeds = list.length > 0
    if (!withBeds) list = H.filter(inReg).sort((a, b) => b.photo - a.photo || b.beds - a.beds).slice(0, 5).map((h) => ({ h }))
    starts.hidden = !list.length
    if (!list.length) return
    starts.querySelector('[data-starts-t]').textContent = withBeds
      ? t('page.hikes.starts', { people: nf(st.people), rooms: roomWords(), date: day(s) })
      : t('page.hikes.startsAny')
    starts.querySelector('[data-starts-list]').innerHTML = list
      .map(({ h }) => `<a class="hp-start" href="${esc(withTrip(h.path))}"><span class="hp-start-n">${esc(h.name)}</span>${h.m ? `<span>${esc(metres(h.m))}</span>` : ''}</a>`)
      .join('')
  }
  if (qIn) {
    qIn.addEventListener('input', () => {
      sugShut = false
      picked = null
      drawSug()
    })
    // Picking a suggestion fills the field with the hut's name; the button then starts from it.
    sugBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sug-i]')
      if (!b) return
      picked = shownSugs[Number(b.dataset.sugI)]
      qIn.value = picked.name
      sugShut = true
      drawSug()
      goBtn.focus()
    })
    qIn.addEventListener('focus', () => {
      if (sugShut) {
        sugShut = false
        drawSug()
      }
    })
    qIn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        sugShut = true
        drawSug()
      } else if (e.key === 'Enter' && goBtn.getAttribute('href') !== '#start-hut') location.href = goBtn.href
    })
    goBtn.addEventListener('click', (e) => {
      if (goBtn.getAttribute('href') === '#start-hut') {
        e.preventDefault()
        qIn.focus()
      }
    })
    document.addEventListener('pointerdown', (e) => {
      if (!sugBox.hidden && !sugBox.contains(e.target) && e.target !== qIn) {
        sugShut = true
        drawSug()
      }
    })
  }

  // ---------------------------------------------------------------- the filters

  for (const d of [-1, 1]) {
    stepBtn('people', d).addEventListener('click', () => {
      st.people = Math.min(cfg.maxPeople, Math.max(1, st.people + d))
      draw()
    })
    stepBtn('nights', d).addEventListener('click', () => {
      st.nights = Math.min(maxN, Math.max(0, st.nights + d))
      draw()
    })
  }
  for (const b of regionPills) {
    b.addEventListener('click', () => {
      const r = b.dataset.region
      if (!r) st.regions.clear()
      else if (st.regions.has(r)) st.regions.delete(r)
      else st.regions.add(r)
      st.more = false
      draw()
      if (qIn) drawSug()
    })
  }
  for (const b of roomPills) {
    b.addEventListener('click', () => {
      const v = b.dataset.room
      if (!v) st.rooms.clear()
      else if (st.rooms.has(v)) st.rooms.delete(v)
      else st.rooms.add(v)
      if (st.rooms.size === 3) st.rooms.clear()
      draw()
    })
  }
  moreBtn.addEventListener('click', () => {
    st.more = !st.more
    draw()
  })

  /* The first night: one calendar, any day from today, with how flexible at its
     foot (Exact, ± 1 day, ± 2 days). A click outside or Escape closes it. */
  const cal = { open: false, cursor: today }
  // Summer nights only (src/season.js): the calendar opens on the first one.
  const firstNight = parseISO(firstSummerNight(toISO(today)))
  function buildCal() {
    const months = narrow() ? 1 : 2
    const s = st.start ? parseISO(st.start) : null
    const monthGrid = (m1) => {
      const lead = (m1.getDay() + 6) % 7
      const lastDay = new Date(m1.getFullYear(), m1.getMonth() + 1, 0).getDate()
      let cells = '<span aria-hidden="true"></span>'.repeat(lead)
      for (let n = 1; n <= lastDay; n++) {
        const d = new Date(m1.getFullYear(), m1.getMonth(), n)
        const on = s && +d === +s
        const near = s && st.flex && !on && Math.abs(d - s) <= st.flex * 864e5 + 36e5
        cells +=
          `<button type="button" class="hp-pday hf-tap${+d === +today ? ' is-today' : ''}${on ? ' is-edge is-first is-last' : ''}${near ? ' is-in' : ''}" data-iso="${toISO(d)}"` +
          ` aria-pressed="${!!on}" aria-label="${esc(t('date.dayAria', { mode: t('page.hikes.firstNight'), day: n, month: monthName(d), year: d.getFullYear() }))}"${d < today || !inSummer(toISO(d)) ? ' disabled' : ''}>${n}</button>`
      }
      return (
        `<div class="hp-calmonth"><div class="hp-calname">${esc(monthName(m1))} ${m1.getFullYear()}</div>` +
        `<div class="hp-caldow" aria-hidden="true">${dows.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` +
        `<div class="hp-caldays">${cells}</div></div>`
      )
    }
    const firsts = Array.from({ length: months }, (_, i) => new Date(cal.cursor.getFullYear(), cal.cursor.getMonth() + i, 1))
    const flexPill = (v, label) => `<button type="button" class="hf-tap hf-pill hp-pill" data-flex="${v}" aria-pressed="${st.flex === v}">${esc(label)}</button>`
    calEl.innerHTML =
      `<div class="hp-calnav"><button type="button" class="hp-calstep hf-tap" data-step="-1" aria-label="${esc(t('date.prevMonth'))}"${cal.cursor <= firstOfMonth(firstNight) ? ' disabled' : ''}>‹</button>` +
      `<button type="button" class="hp-calstep hf-tap" data-step="1" aria-label="${esc(t('date.nextMonth'))}">›</button></div>` +
      `<div class="hp-calmonths">${firsts.map(monthGrid).join('')}</div>` +
      `<div class="hp-calfoot"><div class="hp-pills hp-flexpills" role="group">${flexPill(0, t('page.hikes.exact'))}${flexPill(1, t('page.hikes.flex', { count: 1, n: nf(1) }))}${flexPill(2, t('page.hikes.flex', { count: 2, n: nf(2) }))}</div>` +
      `<p class="hp-calsummer">${esc(t('date.summerOnly', summerDates(cfg.locale)))}</p></div>`
  }
  function openCal() {
    if (cal.open) return closeCal()
    cal.open = true
    calEl.hidden = false
    first.setAttribute('aria-expanded', 'true')
    first.classList.add('is-active')
    cal.cursor = firstOfMonth(st.start ? parseISO(st.start) : firstNight)
    buildCal()
  }
  function closeCal(focus) {
    if (!cal.open) return
    cal.open = false
    calEl.hidden = true
    first.setAttribute('aria-expanded', 'false')
    first.classList.remove('is-active')
    if (focus) first.focus({ preventScroll: true })
  }
  first.addEventListener('click', openCal)
  calEl.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]')
    if (step && !step.disabled) {
      cal.cursor = new Date(cal.cursor.getFullYear(), cal.cursor.getMonth() + Number(step.dataset.step), 1)
      buildCal()
      calEl.querySelector(`[data-step="${step.dataset.step}"]`)?.focus()
      return
    }
    const fx = e.target.closest('[data-flex]')
    if (fx) {
      st.flex = Number(fx.dataset.flex)
      buildCal()
      calEl.querySelector(`[data-flex="${st.flex}"]`)?.focus()
      draw()
      return
    }
    const d = e.target.closest('.hp-pday')
    if (!d || d.disabled) return
    st.start = d.dataset.iso
    st.more = false
    closeCal(true)
    draw()
  })
  document.addEventListener('pointerdown', (e) => {
    if (cal.open && !first.contains(e.target) && !calEl.contains(e.target)) closeCal()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cal.open) closeCal(true)
  })
  // Four cards on a wide screen, three on a phone.
  window.matchMedia('(max-width: 720px)').addEventListener('change', draw)

  draw()
}

/* Plan a trip (/en/plan/, scripts/build_hut_pages.mjs), as B3 on the design
   canvas: start at a hut, then pick where to sleep each night from the huts a
   day's walk away, each with its free spots that night for the group and the
   room types (availability.json). The walks come from dist/plan.json: the
   trails' own stages with their published times, and walks routed along
   OpenStreetMap's paths between a trail's huts and the huts with beds near
   them, whose times are worked out (DIN 33466) and say "about".

   The list is A2's "Your trip" (src/trailpage.js), night by night: the walk
   there, then the hut's card. × takes a night out; when the huts either side
   have no walk between them the row says so and offers the huts that join
   them up, or the way back. A night that doesn't work for the group gets A2's
   box: "Start <day> instead", "Sleep at X instead", "Skip X, walk on to Y".
   The next night to plan is "Where will you sleep?": a rest day, then the
   huts a day's walk away, nearest first.

   Unknown isn't no: a night past the end of availability.json is "not
   published yet", a hut that doesn't book online is "ask the hut". The whole
   trip lives in the address (#huts=…&start=…&end=…&people=…&rooms=…), so
   nothing is stored and a link opens it again. Loaded by src/hutpage.js. */
import { gauge } from './gauge.js'
import { firstSummerNight, inSummer, summerCheckOut, summerDates } from './season.js'
import { bedsOn, inClosure, isWinterNight, renovationOf, totalOf } from './avail.js'
import { profileHTML, profileAt } from './profile.js'

const pad = (n) => String(n).padStart(2, '0')
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseISO = (s) => (s ? new Date(`${s}T00:00:00`) : null)
const addDays = (d, n) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
const daysBetween = (a, b) => Math.round((b - a) / 86400000)
const firstOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1)
const escHTML = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const escAttr = (s) => escHTML(s).replace(/"/g, '&quot;')
const hmOf = (min) => `${Math.floor(min / 60)}:${pad(min % 60)}`

export function decodeLine(s) {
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

export function init(root) {
  const cfg = JSON.parse(root.querySelector('script[type="application/json"]').textContent)
  const plural = new Intl.PluralRules(cfg.locale)
  const t = (key, vars) => {
    let s = cfg.strings[key] ?? key
    if (typeof s === 'object') s = s[plural.select(Number(vars?.count ?? 0))] ?? s.other
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
  }
  const nf = (n, o) => Number(n).toLocaleString(cfg.numLocale, o)
  const km1 = (v) => nf(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const day = (d) => new Intl.DateTimeFormat(cfg.locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(d)
  const longDay = (d) => new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'long' }).format(d)
  const monthName = (d) => new Intl.DateTimeFormat(cfg.locale, { month: 'long' }).format(d)
  const monthYear = (iso) => new Intl.DateTimeFormat(cfg.locale, { month: 'long', year: 'numeric' }).format(parseISO(iso))
  const dows = (() => {
    const f = new Intl.DateTimeFormat(cfg.locale, { weekday: 'short' })
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2021, 1, i + 1)).replace(/\./g, '').slice(0, 2))
  })()
  const metres = (v) => t('page.trail.metres', { n: nf(v) })
  const today = parseISO(toISO(new Date()))
  const narrow = () => window.matchMedia('(max-width: 720px)').matches

  // ---------------------------------------------------------------- the trip, from the address

  const st = { huts: [], start: '', end: '', people: cfg.people, rooms: new Set(), offline: true }
  const isISO = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
  // The last night taken out, for "Undo: put … back".
  let removed = null
  function readHash() {
    const q = new URLSearchParams(location.hash.slice(1))
    st.huts = (q.get('huts') || '').split(',').filter((x) => /^[nwr]\d+$/.test(x)).slice(0, 30)
    st.start = isISO(q.get('start')) && parseISO(q.get('start')) >= today && inSummer(q.get('start')) ? q.get('start') : ''
    st.end = st.start && isISO(q.get('end')) && q.get('end') > st.start ? q.get('end') : ''
    const qp = Number(q.get('people'))
    st.people = Number.isInteger(qp) && qp >= 1 && qp <= cfg.maxPeople ? qp : cfg.people
    st.rooms = new Set((q.get('rooms') || '').split(',').filter((r) => ['0', '1', '2'].includes(r)))
    st.offline = q.get('offline') !== '0'
  }
  // Commas stay commas in the address, so a shared link reads "huts=w1,w2".
  const qsOf = (p) => p.toString().replace(/%2C/g, ',')
  const params = () => {
    const p = new URLSearchParams()
    if (st.huts.length) p.set('huts', st.huts.join(','))
    if (st.start) p.set('start', st.start)
    if (st.end) p.set('end', st.end)
    if (st.people !== cfg.people) p.set('people', String(st.people))
    if (st.rooms.size) p.set('rooms', [...st.rooms].sort().join(','))
    if (!st.offline) p.set('offline', '0')
    return p
  }
  readHash()

  // ---------------------------------------------------------------- the page's parts

  const fStart = root.querySelector('[data-start]')
  const fEnd = root.querySelector('[data-end]')
  const fStartVal = fStart.querySelector('.hp-dval')
  const fEndVal = fEnd.querySelector('.hp-dval')
  const emptyVal = fStartVal.textContent
  const out = root.querySelector('output')
  const less = root.querySelector('[data-people="-1"]')
  const more = root.querySelector('[data-people="1"]')
  const roomPills = [...root.querySelectorAll('[data-room]')]
  const calEl = root.querySelector('[data-cal]')
  const offline = document.querySelector('[data-offline]') // under the bar, outside it
  const clearAll = root.querySelector('[data-clear]')
  const page = document.querySelector('[data-planpage]')
  const startBox = page.querySelector('[data-plan-start]')
  const tripBox = page.querySelector('[data-plan-trip]')
  const list = page.querySelector('[data-plan-nights]')
  const sum = page.querySelector('[data-tripsum]')
  const note = page.querySelector('[data-tripnote]')
  const asof = page.querySelector('[data-asof]')
  const bookAll = page.querySelector('[data-bookall]')
  const extend = page.querySelector('[data-extend]')
  const loading = page.querySelector('[data-plan-loading]')

  let P = null
  let avail = null
  const ready = () => !!P
  Promise.all([
    fetch(cfg.plan).then((r) => (r.ok ? r.json() : null)),
    fetch(cfg.avail)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ])
    .then(([p, a]) => {
      P = p
      avail = a
      if (P) build()
      draw()
    })
    .catch(() => {
      if (loading) loading.textContent = t('page.plan.failed')
    })

  // ---------------------------------------------------------------- the walks between huts

  const H = (id) => P.huts[id]
  const adj = new Map()
  function build() {
    for (const l of P.links) {
      l.pts = null
      const add = (from, to, d, rev) => {
        if (!d) return
        if (!adj.has(from)) adj.set(from, [])
        adj.get(from).push({ to, l, d, rev })
      }
      add(l.a, l.b, l.f, false)
      add(l.b, l.a, l.r, true)
    }
    for (const id of st.huts.slice()) if (!P.huts[id]) st.huts = st.huts.filter((x) => x !== id)
  }
  // The walk from hut a to hut b in a day: { min, up, down, est, km, g, trail, stage, pts, hs } or null.
  function walk(a, b) {
    if (a === b) return { rest: true, min: 0, up: 0, down: 0, km: 0 }
    const e = (adj.get(a) || []).find((x) => x.to === b)
    if (!e) return null
    const [min, up, down, est] = e.d
    const l = e.l
    if (!l.pts && l.line) l.pts = decodeLine(l.line)
    return {
      min,
      up,
      down,
      est: !!est,
      km: l.km,
      g: l.g,
      // What the guides say the walk has (rope-secured sections, a glacier), in words.
      al: l.an ? l.an[cfg.lang] || l.an.en : l.al ? l.al.map((k) => t(`page.trail.${k}`)).join(' · ') : '',
      trail: l.t && !e.rev ? l.t : null,
      trailAny: l.t,
      stage: l.n,
      pts: l.pts ? (e.rev ? l.pts.slice().reverse() : l.pts) : null,
      hs: l.hs ? (e.rev ? l.hs.slice().reverse() : l.hs) : null,
    }
  }
  const nextHuts = (a) => (adj.get(a) || []).map((x) => x.to)

  // ---------------------------------------------------------------- free spots

  const lastNight = () => {
    if (!avail || !avail.generated || !avail.window_days) return ''
    return toISO(addDays(parseISO(avail.generated.slice(0, 10)), avail.window_days - 1))
  }
  const WARN = '<span class="hp-warn" aria-hidden="true">!</span>'
  // One hut's night for the group and the room types, as on the trail page.
  // A night past the free beds we have: the day it goes live ("Free beds go live on 14 Mar").
  const goesLive = (iso) =>
    avail && avail.window_days
      ? t('page.trail.liveFrom', { date: new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short' }).format(addDays(parseISO(iso), -(avail.window_days - 1))) })
      : t('page.trail.notYet')
  function nightOf(id, date) {
    const h = H(id)
    const iso = toISO(date)
    const last = lastNight()
    if (h.reno && inClosure(h.cl, iso)) {
      const back = renovationOf({ closed_reason: 'renovation', closed: h.reno }, iso)
      if (back) return { html: `${WARN} ${escHTML(t('avail.renovation', { month: monthYear(back) }))}`, text: t('avail.renovation', { month: monthYear(back) }), bad: true, kind: 'closed', n: 0 }
    }
    if (inClosure(h.cl, iso)) return { html: `${WARN} ${escHTML(t('page.trail.closed'))}`, text: t('page.trail.closed'), bad: true, kind: 'closed', n: 0 }
    if (!h.hr) return { html: escHTML(t('page.plan.ask')), text: t('page.plan.ask'), n: null, ask: true }
    const rec = avail && avail.huts ? avail.huts[h.hr] || null : null
    if (!rec) return { html: escHTML(t('page.trail.notOnline')), text: t('page.trail.notOnline'), n: null }
    if (!last || iso > last) return { html: escHTML(goesLive(iso)), text: goesLive(iso), n: null, later: true }
    const a = bedsOn(rec, iso)
    if (!a) return { html: `${WARN} ${escHTML(t('page.trail.closed'))}`, text: t('page.trail.closed'), bad: true, kind: 'closed', n: 0 }
    const all = totalOf(a)
    const n = st.rooms.size ? [...st.rooms].reduce((s, r) => s + a[Number(r)], 0) : all
    if (all <= 0) return { html: `${WARN} ${escHTML(t('avail.full'))}`, text: t('avail.full'), bad: true, kind: 'full', n: 0 }
    if (n <= 0) return { html: `${WARN} ${escHTML(t('page.trail.noneInRooms'))}`, text: t('page.trail.noneInRooms'), bad: true, kind: 'rooms', n: 0 }
    const winter = isWinterNight(rec, iso)
    const key = n < st.people ? 'page.trail.only' : winter ? 'page.trail.winterSpots' : 'page.trail.spots'
    const parts = winter ? '' : ['page.trail.inDorms', 'page.trail.inShared', 'page.trail.inPriv'].map((k, q) => (a[q] > 0 ? t(k, { n: nf(a[q]) }) : '')).filter(Boolean).join(' · ')
    const text = t(key, { count: n, n: nf(n) })
    return { html: `${n < st.people ? WARN : gauge(n, 11)} ${escHTML(text)}`, text, bad: n < st.people, kind: 'short', n, parts }
  }
  // Without a date: the hut's next free night, as the trail page shows before dates.
  function undated(id) {
    const h = H(id)
    if (!h.hr) return { html: escHTML(t('page.plan.ask')), n: null }
    return { html: '', n: null }
  }

  // ---------------------------------------------------------------- words for a walk

  const trailName = (slug) => (cfg.trails[slug] ? cfg.trails[slug] : slug)
  // "15.3 km · 6:45 h · ↑ 866 m · ↓ 959 m", or with "about" when the time is worked out.
  const factsOf = (w) => t(w.est ? 'page.plan.factsAbout' : 'page.trail.stageFacts', { km: km1(w.km), t: hmOf(w.min), up: nf(w.up), down: nf(w.down) })
  const timeOf = (w) => t(w.est ? 'page.plan.hoursAbout' : 'page.trail.hours', { t: hmOf(w.min) })
  const gradeHTML = (g) => (g ? `<span class="hp-grade is-${g}"><i aria-hidden="true"></i>${escHTML(t(`page.trail.grade.${g}`))}</span> · ` : '')
  const nm = (id) => (cfg.fullNames ? H(id).n : H(id).s)
  const elevOf = (id) => (H(id).m != null ? t(H(id).me ? 'page.plan.elevApprox' : 'page.trail.metres', { n: nf(H(id).m) }) : '')
  const hutPath = (id) => (H(id).u ? `/${cfg.lang}/hut/${H(id).u}/` : null)
  const elev = (h) => t(h.me ? 'page.plan.elevApprox' : 'page.trail.metres', { n: nf(h.m) })

  // ---------------------------------------------------------------- what the trip is now

  const N = () => st.huts.length
  // Nights the dates ask for (start to end), or null without an end date.
  const target = () => (st.start && st.end ? daysBetween(parseISO(st.start), parseISO(st.end)) : null)
  const dateOf = (i) => (st.start ? addDays(parseISO(st.start), i) : null)
  // A nearby start date that has spots every planned night (A2's "Start … instead").
  function verdictFrom(from) {
    const vs = st.huts.map((id, i) => nightOf(id, addDays(from, i)))
    return { ok: vs.every((v) => !v.bad), spare: vs.every((v) => v.n == null || v.n >= st.people + 3) }
  }

  // ---------------------------------------------------------------- the list

  const cardHTML = (id, i, v) => {
    const h = H(id)
    const meta = [elevOf(id), h.c].filter(Boolean).join(' · ')
    const links = [hutPath(id) ? `<a href="${escAttr(hutPath(id))}">${escHTML(t('page.trail.hutPage'))}&nbsp;›</a>` : null, h.w ? `<a href="${escAttr(h.w)}" rel="noopener">${escHTML(t('page.trail.website'))}</a>` : null, !h.hr && h.tel ? `<a href="tel:${escAttr(h.tel.replace(/\s/g, ''))}">${escHTML(t('page.trail.call', { phone: h.tel }))}</a>` : null].filter(Boolean)
    return (
      `<details class="hp-stop" data-card="${i}"><summary class="hf-card-head">` +
      (h.ph ? `<img class="hf-thumb" src="${escAttr(h.ph)}" width="96" height="72" alt="" loading="lazy" decoding="async"/>` : '') +
      `<span class="hf-card-title"><span class="hp-card-name">${escHTML(h.n)}</span>` +
      (meta ? `<span class="hf-card-meta">${escHTML(meta)}</span>` : '') +
      `<span class="hp-stop-free" data-free>${v.html}</span>` +
      `</span><svg class="hf-chevron hp-stop-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg></summary>` +
      `<div class="hp-stop-more">${v.parts ? `<span data-parts>${escHTML(v.parts)}</span>` : ''}` +
      (links.length ? `<span class="hp-stop-links">${links.join('<span aria-hidden="true"> · </span>')}</span>` : '') +
      `</div></details>`
    )
  }
  const btn = (cls, attrs, label, sub) => `<button type="button" class="${cls}" ${attrs}><span>${escHTML(label)}</span>${sub ? `<span class="hp-sub">${escHTML(sub)}</span>` : ''}</button>`
  const spotsText = (v) => (v.n == null ? v.text : t('page.trail.spots', { count: v.n, n: nf(v.n) }))

  // The huts that join a to b, each a day's walk from a and to b, with spots on `date` (null: any).
  function bridges(a, b, date) {
    return nextHuts(a)
      .filter((x) => x !== a && x !== b && walk(x, b))
      .filter((x) => st.offline || H(x).hr)
      .map((x) => ({ x, v: date ? nightOf(x, date) : { n: null }, w1: walk(a, x), w2: walk(x, b) }))
      .filter((o) => !o.v.bad)
      .sort((p, q) => p.w1.min + p.w2.min - (q.w1.min + q.w2.min))
      .slice(0, 3)
  }

  // Where the map's pins, lines and cards are (src/planmap.js listens for 'hp-plan').
  let mapState = null
  let openOpts = []
  function draw() {
    // The fields
    out.textContent = nf(st.people)
    less.disabled = st.people <= 1
    more.disabled = st.people >= cfg.maxPeople
    for (const b of roomPills) b.setAttribute('aria-pressed', String(b.dataset.room ? st.rooms.has(b.dataset.room) : st.rooms.size === 0))
    const start = st.start ? parseISO(st.start) : null
    const tg = target()
    const end = start ? addDays(start, tg != null ? tg : Math.max(1, N())) : null
    fStart.classList.toggle('is-set', !!start)
    fEnd.classList.toggle('is-set', !!st.end)
    fStartVal.textContent = start ? day(start) : emptyVal
    fEndVal.textContent = st.end ? day(parseISO(st.end)) : start && N() ? day(end) : emptyVal
    clearAll.hidden = !start && st.people === cfg.people && !st.rooms.size
    offline.checked = st.offline
    writeHash()
    if (!ready()) return
    if (loading) loading.hidden = true

    // No hut yet: where to start.
    startBox.hidden = N() > 0
    tripBox.hidden = N() === 0
    if (!N()) {
      drawStartSearch()
      mapState = { nights: [], opts: [], route: [], huts: P.huts, elev }
      window.hpPlan = mapState
      document.dispatchEvent(new CustomEvent('hp-plan'))
      drawProfile()
      return
    }

    let unpublished = null
    let firstBad = -1
    let dateFix = null
    const vs = st.huts.map((id, i) => (start && avail ? nightOf(id, dateOf(i)) : undated(id)))
    if (start && avail) {
      firstBad = vs.findIndex((v, i) => v.bad && (tg == null || i < tg))
      for (let d = 1; d <= 10 && firstBad >= 0 && !dateFix; d++) {
        for (const c of [addDays(start, -d), addDays(start, d)]) if (!dateFix && c >= today && verdictFrom(c).ok) dateFix = c
      }
    }

    const mapNights = []
    const route = []
    let html = ''
    st.huts.forEach((id, i) => {
      const date = dateOf(i)
      const past = tg != null && i >= tg
      const v = vs[i]
      if (v.later && !unpublished) unpublished = date
      const p = i ? st.huts[i - 1] : null
      const w = p ? walk(p, id) : null
      // The row's words: the walk there, or where the trip starts.
      let label = ''
      let name
      let facts = ''
      let gap = ''
      if (!p) {
        name = t('page.trail.startAt', { hut: H(id).n })
      } else if (w && w.rest) {
        name = t('page.plan.restRow', { hut: H(id).n })
        facts = escHTML(t('page.plan.restSub'))
      } else if (w) {
        name = t('page.trail.fromTo', { from: H(p).n, to: H(id).n })
        facts = gradeHTML(w.g) + (w.al ? `${escHTML(w.al)} · ` : '') + escHTML(factsOf(w))
        label = w.trail ? t('page.plan.stageOf', { trail: trailName(w.trail), n: nf(w.stage) }) : ''
        if (w.pts) route.push(w.pts)
      } else {
        // No walk between them in a day: say so, offer the huts that join them, or the way back.
        name = t('page.trail.fromTo', { from: H(p).n, to: H(id).n })
        const bs = bridges(p, id, date)
        gap =
          `<p>${escHTML(t('page.trail.noTrail', { a: nm(p), b: nm(id) }))}</p>` +
          bs.map((o, k) => btn(k ? 'hp-btn-line hp-fix-skip' : 'hp-gap-go', `data-bridge="${i}" data-hut="${o.x}"`, t('page.plan.addBetween', { hut: nm(o.x) }), `${timeOf(o.w1)} ${t('page.plan.from', { hut: nm(p) })} · ${timeOf(o.w2)} ${t('page.plan.onTo', { hut: nm(id) })}${date && avail ? ` · ${spotsText(o.v)}` : ''}`)).join('') +
          (removed && removed.i === i ? btn('hp-btn-line', 'data-undo', t('page.trail.undoPut', { hut: nm(removed.id) })) : '')
      }
      if (!gap && removed && removed.i === i) gap = `<p>${escHTML(t('page.plan.tookOut', { hut: H(removed.id).n }))}</p>${btn('hp-btn-line', 'data-undo', t('page.trail.undoPut', { hut: nm(removed.id) }))}`
      const when = [date ? day(date) : '', label, past ? t('page.trail.afterEnd') : ''].filter(Boolean).join(' · ')

      // A night that doesn't work: A2's box with the ways out (the first blue, the rest outlined).
      let fix = ''
      if (v.bad && !past && date) {
        const what = v.kind === 'closed' ? t('page.trail.fixClosed', { hut: H(id).n }) : v.kind === 'full' ? t('page.trail.fixFull') : v.kind === 'rooms' ? t('page.trail.fixRooms') : t('page.trail.fixShort', { count: v.n, n: nf(v.n), people: nf(st.people) })
        const outs = []
        if (i === firstBad && dateFix) outs.push({ attrs: `data-datefix="${toISO(dateFix)}"`, label: t('page.trail.startInstead', { day: day(dateFix) }), sub: t(verdictFrom(dateFix).spare ? 'page.trail.sameHuts' : 'page.trail.sameHutsTight') })
        const nx = st.huts[i + 1]
        // Another hut for this night: a day's walk from the night before and on to the next.
        const alts = (p ? nextHuts(p) : nx ? (adj.get(nx) || []).map((e) => e.to).filter((x) => walk(x, nx)) : [])
          .filter((x) => x !== id && x !== p && (!nx || (x !== nx && walk(x, nx))) && (st.offline || H(x).hr))
          .map((x) => ({ x, v: nightOf(x, date), w1: p ? walk(p, x) : null, w2: nx ? walk(x, nx) : null }))
          .filter((o) => !o.v.bad)
          .sort((a, b) => (a.v.n == null) - (b.v.n == null) || (a.w1 ? a.w1.min : 0) + (a.w2 ? a.w2.min : 0) - ((b.w1 ? b.w1.min : 0) + (b.w2 ? b.w2.min : 0)))
          .slice(0, 2)
        for (const o of alts) {
          const sub = [o.w1 ? `${timeOf(o.w1)} ${t('page.plan.from', { hut: nm(p) })}` : '', o.w2 ? `${timeOf(o.w2)} ${t('page.plan.onTo', { hut: nm(nx) })}` : '', spotsText(o.v)].filter(Boolean).join(' · ')
          outs.push({ attrs: `data-swap="${i}" data-hut="${o.x}"`, label: t('page.trail.sleepAt', { hut: H(o.x).n }), sub })
        }
        // Walk on past it, when that's a day's walk and the next hut has spots that night.
        if (p && nx && nx !== id) {
          const on = walk(p, nx)
          const vn = nightOf(nx, date)
          if (on && !on.rest && !vn.bad && vn.n != null) outs.push({ attrs: `data-skip="${i}"`, label: t('page.trail.skipTo', { hut: nm(id), next: nm(nx) }), sub: t('page.plan.skipSub', { t: timeOf(on), from: nm(p), spots: spotsText(vn), day: day(date) }) })
        }
        if (outs.length) fix = `<p>${escHTML(what)}</p>` + outs.map((o, n) => btn(n ? 'hp-btn-line hp-fix-skip' : 'hp-gap-go', o.attrs, o.label, o.sub)).join('')
      }
      mapNights.push({ id, n: nf(i + 1), bad: !!v.bad, label: [date ? day(date) : t('page.plan.nightN', { n: nf(i + 1) })].join(''), walk: w && !w.rest ? t('page.plan.mapWalk', { t: timeOf(w), from: nm(p), km: km1(w.km) }) : w && w.rest ? t('page.plan.restDay') : '', spots: date && avail ? v.text : '' })
      html +=
        `<li class="hp-night${i === 0 ? ' is-first' : ''}${v.bad && !past ? ' is-short' : ''}${past ? ' is-past' : ''}" data-i="${i}">` +
        `<span class="hp-num" aria-hidden="true">${v.bad && !past ? '!' : nf(i + 1)}</span>` +
        `<div class="hp-night-text">${when ? `<p class="hp-stage-n">${escHTML(when)}</p>` : ''}` +
        `<h3 class="hp-stage-name">${escHTML(name)}</h3>${facts ? `<p class="hp-stage-facts">${facts}</p>` : ''}</div>` +
        cardHTML(id, i, v) +
        `<button type="button" class="hp-night-x" data-out="${i}" aria-label="${escAttr(t('page.trail.takeOut', { n: nf(i + 1), hut: H(id).n }))}"><span aria-hidden="true">×</span></button>` +
        (fix ? `<div class="hp-fix" role="status">${fix}</div>` : '') +
        (gap ? `<div class="hp-gap" role="status">${gap}</div>` : '') +
        `</li>`
    })

    // The next night to plan: "Where will you sleep?", while the dates leave one open (or have no end).
    const n = N()
    const lastId = st.huts[n - 1]
    const openSlots = tg == null ? 1 : Math.max(0, tg - n)
    openOpts = []
    const mapOpts = []
    if (openSlots > 0) {
      const date = dateOf(n)
      const stay = date && avail ? nightOf(lastId, date) : undated(lastId)
      const opts = [{ id: lastId, rest: true, v: stay, w: { rest: true, min: 0 } }]
      for (const x of nextHuts(lastId)) {
        if (!st.offline && !H(x).hr) continue
        const w = walk(lastId, x)
        opts.push({ id: x, v: date && avail ? nightOf(x, date) : undated(x), w })
      }
      opts.sort((a, b) => (a.rest ? -1 : b.rest ? 1 : a.w.min - b.w.min))
      openOpts = opts
      // B3's button words: "Add night 2" on desktop, "Add" on a phone (MapPlannerPhone.dc.html).
      const both = (long, short, vars) => `<span class="hp-long">${escHTML(t(long, vars))}</span><span class="hp-short">${escHTML(t(short, vars))}</span>`
      const optHTML = opts
        .map((o, k) => {
          const h = H(o.id)
          const off = !!o.v.bad
          const meta = o.rest ? t('page.plan.restSub') : [elevOf(o.id), timeOf(o.w), t('page.trail.km', { n: km1(o.w.km) }), o.w.al].filter(Boolean).join(' · ')
          const tag = !o.rest && o.w.trailAny ? `<span class="hp-opt-tag">${escHTML(o.w.trail ? t('page.plan.stageOf', { trail: trailName(o.w.trail), n: nf(o.w.stage) }) : trailName(o.w.trailAny))}</span>` : ''
          const beds = o.v.ask ? (h.tel ? t('page.plan.askTel', { phone: h.tel }) : t('page.plan.ask')) : ''
          const free = date && avail ? o.v.html : beds ? escHTML(beds) : ''
          if (!o.rest && o.w.pts) mapOpts.push({ id: o.id, pts: o.w.pts, bad: off, label: h.n, walk: t('page.plan.mapWalk', { t: timeOf(o.w), from: nm(lastId), km: km1(o.w.km) }), spots: date && avail ? o.v.text : beds, add: off ? '' : t('page.plan.add', { n: nf(n + 1) }) })
          return (
            `<li class="hp-opt${off ? ' is-off' : ''}" data-opt="${k}">` +
            `<span class="hp-opt-text"><span class="hp-opt-name">${escHTML(o.rest ? t('page.plan.rest', { hut: h.n }) : h.n)}</span>` +
            `<span class="hp-opt-meta">${escHTML(meta)}</span>${tag}` +
            (free ? `<span class="hp-opt-free">${free}</span>` : '') +
            `</span>` +
            (off
              ? `<span class="hp-opt-go is-off">${o.v.kind === 'closed' ? both('page.plan.closedBtn', 'page.plan.closedShort') : both('page.plan.fullBtn', 'page.plan.fullShort')}</span>`
              : `<button type="button" class="hp-opt-go hf-tap-min" data-add="${o.id}" aria-label="${escAttr(t(o.rest ? 'page.plan.addRestAria' : 'page.plan.addAria', { hut: h.n, n: nf(n + 1) }))}">${both('page.plan.add', 'page.plan.addShort', { n: nf(n + 1) })}</button>`) +
            `</li>`
          )
        })
        .join('')
      html +=
        `<li class="hp-night hp-night-open" data-open>` +
        `<span class="hp-num" aria-hidden="true">${nf(n + 1)}</span>` +
        `<div class="hp-night-text">${date ? `<p class="hp-stage-n">${escHTML(day(date))}</p>` : ''}<h3 class="hp-stage-name">${escHTML(t('page.plan.where'))}</h3>` +
        `<p class="hp-stage-facts">${escHTML(t('page.plan.whereSub', { hut: H(lastId).n }))}</p></div>` +
        (opts.length > 1 ? `<ul class="hp-opts">${optHTML}</ul>` : `<ul class="hp-opts">${optHTML}</ul><p class="hp-opts-none">${escHTML(t('page.plan.none'))}</p>`) +
        (tg != null ? `<button type="button" class="hp-night-x" data-slot aria-label="${escAttr(t('page.plan.removeSlot', { n: nf(n + 1) }))}"><span aria-hidden="true">×</span></button>` : '') +
        `</li>`
      // The other nights the dates leave open.
      for (let u = n + 1; u < n + openSlots; u++) {
        html +=
          `<li class="hp-night hp-night-later"><span class="hp-num" aria-hidden="true">${nf(u + 1)}</span>` +
          `<div class="hp-night-text"><p class="hp-stage-n">${escHTML(day(dateOf(u)))}</p><h3 class="hp-stage-name">${escHTML(t('page.plan.notPlanned'))}</h3></div>` +
          `<button type="button" class="hp-night-x" data-slot aria-label="${escAttr(t('page.plan.removeSlot', { n: nf(u + 1) }))}"><span aria-hidden="true">×</span></button></li>`
      }
    }
    if (list.innerHTML !== html) list.innerHTML = html
    // All nights the dates ask for are planned: one more night, on the end.
    extend.hidden = !(tg != null && openSlots === 0)
    if (!extend.hidden) extend.textContent = t('page.plan.planNight', { n: nf(n + 1), date: day(dateOf(n)) })

    // The summary, the note on unpublished nights, the hand-off to booking.
    sum.textContent = tg != null && n < tg ? t('page.plan.planned', { k: nf(n), n: nf(tg) }) : start ? t('page.trail.sum', { nights: t('date.nights', { count: n, n: nf(n) }), from: day(start), to: day(addDays(start, n)) }) : t('date.nights', { count: n, n: nf(n) })
    note.hidden = !unpublished
    if (unpublished) note.textContent = t('page.trail.notYetNote', { days: nf(avail.window_days), date: longDay(unpublished), when: longDay(addDays(unpublished, -(avail.window_days - 1))) })
    const bp = params()
    bookAll.href = start ? `${cfg.book}#${qsOf(bp)}` : '#'
    bookAll.textContent = t('page.trail.bookN', { count: n, n: nf(n) })
    const time = avail && avail.generated ? new Date(avail.generated) : null
    asof.hidden = !time || Number.isNaN(+time)
    if (!asof.hidden) asof.textContent = t('page.trail.checked', { time: new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time) })

    mapState = { nights: mapNights, opts: mapOpts, route, huts: P.huts, elev }
    window.hpPlan = mapState
    document.dispatchEvent(new CustomEvent('hp-plan'))
    drawProfile()
  }

  let lastHash = ''
  function writeHash() {
    const qs = qsOf(params())
    if (qs === lastHash) return
    lastHash = qs
    history.replaceState(null, '', location.pathname + location.search + (qs ? `#${qs}` : ''))
  }
  window.addEventListener('hashchange', () => {
    if (location.hash.slice(1) === lastHash) return
    readHash()
    removed = null
    draw()
  })

  // ---------------------------------------------------------------- the first hut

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
  const qIn = startBox.querySelector('[data-hutq]')
  const sugBox = startBox.querySelector('[data-sug]')
  const sugT = sugBox.querySelector('.hp-sug-t')
  const sugList = sugBox.querySelector('[data-sug-list]')
  let keys = null
  let shown = []
  function drawStartSearch() {
    if (!keys) keys = Object.entries(P.huts).map(([id, h]) => ({ id, ...keyOf(h.n) }))
    const raw = qIn.value.trim()
    const q1 = keyOf(raw).key
    const q2 = q1.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    const found = []
    if (q1.length >= 2) {
      for (const k of keys) {
        let q = q1
        let at = k.key.indexOf(q1)
        if (at < 0 && q2 !== q1) {
          q = q2
          at = k.key.indexOf(q2)
        }
        if (at < 0) continue
        const h = H(k.id)
        const from = k.at[at]
        const to = k.at[at + q.length - 1] + 1
        const rank = at === 0 ? 0 : /[\s\-(.]/.test(h.n.charAt(from - 1)) ? 1 : 2
        found.push({ id: k.id, from, to, rank })
      }
      found.sort((a, b) => a.rank - b.rank || !!H(b.id).hr - !!H(a.id).hr || H(a.id).n.localeCompare(H(b.id).n, cfg.locale))
    }
    const open = q1.length >= 2
    sugBox.hidden = !open
    qIn.setAttribute('aria-expanded', String(open))
    shown = found.slice(0, 6)
    if (!open) return
    sugT.textContent = found.length ? t('page.hikes.match', { count: found.length, n: nf(found.length) }) : t('page.plan.noMatch', { q: raw })
    sugT.classList.toggle('hf-vh', found.length > 0)
    sugList.innerHTML = shown
      .map(({ id, from, to }, i) => {
        const h = H(id)
        const meta = [h.m != null ? metres(h.m) : '', h.tr ? h.tr.map(trailName).join(', ') : '', h.hr ? '' : t('page.hikes.askHut')].filter(Boolean).join(' · ')
        return `<li><button type="button" class="hp-sug-a" data-sug-i="${i}"><span>${escHTML(h.n.slice(0, from))}<b>${escHTML(h.n.slice(from, to))}</b>${escHTML(h.n.slice(to))}</span><span class="hp-sug-m">${escHTML(meta)}</span></button></li>`
      })
      .join('')
  }
  qIn.addEventListener('input', () => ready() && drawStartSearch())
  qIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && shown.length) startAt(shown[0].id)
  })
  sugBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sug-i]')
    if (b) startAt(shown[Number(b.dataset.sugI)].id)
  })
  function startAt(id) {
    st.huts = [id]
    removed = null
    qIn.value = ''
    draw()
    list.querySelector('[data-add]')?.focus({ preventScroll: true })
  }

  // ---------------------------------------------------------------- people, rooms, nights

  for (const b of [less, more]) {
    b.addEventListener('click', () => {
      st.people = Math.min(cfg.maxPeople, Math.max(1, st.people + Number(b.dataset.people)))
      draw()
    })
  }
  offline.addEventListener('change', () => {
    st.offline = offline.checked
    draw()
  })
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
  const focusAdd = () => list.querySelector('[data-open] [data-add]')?.focus({ preventScroll: true })
  // Picking a hut on the map or in the list: the next night.
  function addNight(id) {
    st.huts.push(id)
    removed = null
    draw()
    focusAdd()
  }
  document.addEventListener('click', (e) => {
    if (!ready()) return
    const add = e.target.closest('[data-add]')
    if (add) {
      addNight(add.dataset.add)
      return
    }
    const x = e.target.closest('[data-out]')
    if (x) {
      const i = Number(x.dataset.out)
      removed = { i, id: st.huts[i] }
      st.huts.splice(i, 1)
      if (!st.huts.length) removed = null
      // Dates: the nights after it move up a day; the end date stays.
      draw()
      ;(list.querySelector(`[data-i="${i}"] .hp-gap button`) || list.querySelector('[data-open] [data-add]'))?.focus({ preventScroll: true })
      return
    }
    if (e.target.closest('[data-undo]') && removed) {
      st.huts.splice(removed.i, 0, removed.id)
      const i = removed.i
      removed = null
      draw()
      list.querySelector(`[data-out="${i}"]`)?.focus({ preventScroll: true })
      return
    }
    const bridge = e.target.closest('[data-bridge]')
    if (bridge) {
      st.huts.splice(Number(bridge.dataset.bridge), 0, bridge.dataset.hut)
      removed = null
      draw()
      return
    }
    const swap = e.target.closest('[data-swap]')
    if (swap) {
      st.huts[Number(swap.dataset.swap)] = swap.dataset.hut
      draw()
      return
    }
    const skip = e.target.closest('[data-skip]')
    if (skip) {
      const i = Number(skip.dataset.skip)
      removed = { i, id: st.huts[i] }
      st.huts.splice(i, 1)
      draw()
      return
    }
    const fix = e.target.closest('[data-datefix]')
    if (fix) {
      const d = daysBetween(parseISO(st.start), parseISO(fix.dataset.datefix))
      st.start = fix.dataset.datefix
      if (st.end) st.end = toISO(addDays(parseISO(st.end), d))
      draw()
      return
    }
    // × on a night the dates leave open: one night off the end of the dates.
    if (e.target.closest('[data-slot]')) {
      const tg = target()
      if (tg != null && tg > 1) st.end = toISO(addDays(parseISO(st.end), -1))
      if (tg != null && tg - 1 <= N()) st.end = st.end && daysBetween(parseISO(st.start), parseISO(st.end)) >= 1 ? st.end : ''
      draw()
      return
    }
    if (e.target.closest('[data-extend]')) {
      st.end = toISO(addDays(parseISO(st.end), 1))
      draw()
      focusAdd()
      return
    }
    if (e.target.closest('[data-restart]')) {
      st.huts = []
      removed = null
      draw()
      qIn.focus()
      return
    }
    if (e.target.closest('[data-bookall]') && !st.start) {
      e.preventDefault()
      root.scrollIntoView({ block: 'start', behavior: 'smooth' })
      openCal('start')
    }
  })
  // The list and the map point at the same hut: hovering an option shows its way on the map.
  list.addEventListener('pointerover', (e) => {
    const o = e.target.closest('[data-opt]')
    const id = o ? openOpts[Number(o.dataset.opt)]?.id : null
    document.dispatchEvent(new CustomEvent('hp-plan-hover', { detail: id && openOpts[Number(o.dataset.opt)].rest ? null : id }))
  })
  list.addEventListener('pointerleave', () => document.dispatchEvent(new CustomEvent('hp-plan-hover', { detail: null })))
  clearAll.addEventListener('click', () => {
    st.start = ''
    st.end = ''
    st.people = cfg.people
    st.rooms.clear()
    closeCal()
    draw()
    fStart.focus({ preventScroll: true })
  })

  // ---------------------------------------------------------------- the calendar

  /* One calendar for both fields, as on the trail page. Start: any day from
     today. End: the morning you walk out, any day after the start; nights
     past it are marked "after your end date", nights it leaves open wait
     to be planned. */
  const cal = { open: false, mode: 'start', cursor: today }
  // Summer nights only (src/season.js): the calendar opens on the first one.
  const firstNight = parseISO(firstSummerNight(toISO(today)))
  function buildCal() {
    const months = narrow() ? 1 : 2
    const start = st.start ? parseISO(st.start) : null
    const end = st.end ? parseISO(st.end) : null
    const grid = (first) => {
      const lead = (first.getDay() + 6) % 7
      const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
      let cells = '<span aria-hidden="true"></span>'.repeat(lead)
      for (let n = 1; n <= lastDay; n++) {
        const d = new Date(first.getFullYear(), first.getMonth(), n)
        const iso = toISO(d)
        const off = cal.mode === 'end' ? d <= start || daysBetween(start, d) > 30 || !summerCheckOut(iso) : d < today || !inSummer(iso)
        const isStart = start && +d === +start
        const isEnd = end && +d === +end
        const edge = isStart || isEnd
        const inside = start && end && d > start && d < end
        cells +=
          `<button type="button" class="hp-pday hf-tap${+d === +today ? ' is-today' : ''}${edge ? ' is-edge' : ''}${isStart ? ' is-first' : ''}${isEnd ? ' is-last' : ''}${inside ? ' is-in' : ''}" data-iso="${iso}"` +
          ` aria-pressed="${!!edge}" aria-label="${escAttr(t('date.dayAria', { mode: t(cal.mode === 'end' ? 'page.trail.end' : 'page.trail.start'), day: n, month: monthName(d), year: d.getFullYear() }))}"${off ? ' disabled' : ''}>${n}</button>`
      }
      return (
        `<div class="hp-calmonth"><div class="hp-calname">${escHTML(monthName(first))} ${first.getFullYear()}</div>` +
        `<div class="hp-caldow" aria-hidden="true">${dows.map((x) => `<span>${escHTML(x)}</span>`).join('')}</div>` +
        `<div class="hp-caldays">${cells}</div></div>`
      )
    }
    const firsts = Array.from({ length: months }, (_, i) => new Date(cal.cursor.getFullYear(), cal.cursor.getMonth() + i, 1))
    const hint = cal.mode === 'end' ? t('page.trail.pickEnd') : t('page.trail.pickStart')
    calEl.setAttribute('aria-label', hint)
    calEl.innerHTML =
      `<div class="hp-calnav"><button type="button" class="hp-calstep hf-tap" data-step="-1" aria-label="${escAttr(t('date.prevMonth'))}"${cal.cursor <= firstOfMonth(firstNight) ? ' disabled' : ''}>‹</button>` +
      `<button type="button" class="hp-calstep hf-tap" data-step="1" aria-label="${escAttr(t('date.nextMonth'))}">›</button></div>` +
      `<div class="hp-calmonths">${firsts.map(grid).join('')}</div>` +
      `<div class="hp-calfoot"><p class="hp-calhint" role="status">${escHTML(hint)}</p><p class="hp-calsummer">${escHTML(t('date.summerOnly', summerDates(cfg.locale)))}</p></div>`
  }
  const fieldOf = (mode) => (mode === 'end' ? fEnd : fStart)
  function openCal(mode) {
    if (mode === 'end' && !st.start) mode = 'start'
    const same = cal.open && cal.mode === mode
    if (cal.open) closeCal()
    if (same) return
    cal.open = true
    cal.mode = mode
    calEl.hidden = false
    const f = fieldOf(mode)
    f.setAttribute('aria-expanded', 'true')
    f.classList.add('is-active')
    const base = mode === 'end' ? (st.end ? parseISO(st.end) : addDays(parseISO(st.start), Math.max(1, N()))) : st.start ? parseISO(st.start) : firstNight
    cal.cursor = firstOfMonth(base)
    buildCal()
  }
  function closeCal(focus) {
    if (!cal.open) return
    cal.open = false
    calEl.hidden = true
    const f = fieldOf(cal.mode)
    f.setAttribute('aria-expanded', 'false')
    f.classList.remove('is-active')
    if (focus) f.focus({ preventScroll: true })
  }
  fStart.addEventListener('click', () => openCal('start'))
  fEnd.addEventListener('click', () => openCal('end'))
  calEl.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]')
    if (step && !step.disabled) {
      const n = Number(step.dataset.step)
      cal.cursor = new Date(cal.cursor.getFullYear(), cal.cursor.getMonth() + n, 1)
      buildCal()
      const again = calEl.querySelector(`[data-step="${n}"]`)
      ;(again.disabled ? calEl.querySelector(`[data-step="${-n}"]`) : again).focus()
      return
    }
    const d = e.target.closest('.hp-pday')
    if (!d || d.disabled) return
    if (cal.mode === 'start') {
      // The same nights from the new start, and on to the end date.
      const len = target()
      st.start = d.dataset.iso
      st.end = len != null ? toISO(addDays(parseISO(st.start), len)) : ''
      draw()
      fieldOf('start').setAttribute('aria-expanded', 'false')
      fieldOf('start').classList.remove('is-active')
      cal.mode = 'end'
      fEnd.setAttribute('aria-expanded', 'true')
      fEnd.classList.add('is-active')
      buildCal()
      calEl.querySelector('.hp-pday:not([disabled])')?.focus({ preventScroll: true })
      return
    }
    st.end = d.dataset.iso
    closeCal(true)
    draw()
  })
  document.addEventListener('pointerdown', (e) => {
    if (cal.open && !fStart.contains(e.target) && !fEnd.contains(e.target) && !calEl.contains(e.target)) closeCal()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cal.open) closeCal(true)
  })

  // ---------------------------------------------------------------- the elevation profile

  /* Day by day, as on the trail page: the heights of each walk (EU-DEM every
     100 m) one after the other. A rest day has no curve. */
  const prof = page.querySelector('[data-profile]')
  const pIn = prof.querySelector('.hp-pf-in')
  const pBoxEl = page.querySelector('[data-profile-box]')
  let pdata = null
  let pDays = []
  let pBox = 776
  let pLast = null
  function drawProfile() {
    const n = N()
    const walks = st.huts.map((id, i) => (i ? walk(st.huts[i - 1], id) : null))
    const any = walks.some((w) => w && !w.rest && w.hs && w.hs.length > 1)
    pBoxEl.hidden = !ready() || n < 2 || !any
    if (pBoxEl.hidden) return
    pBox = pIn.clientWidth || pBox
    const heights = []
    pDays = []
    const start = st.start ? parseISO(st.start) : null
    walks.forEach((w, i) => {
      if (!i) return
      const id = st.huts[i]
      const label = [start ? day(addDays(start, i)) : t('page.plan.nightN', { n: nf(i + 1) }), w && !w.rest ? timeOf(w) : ''].filter(Boolean).join(' · ')
      if (w && !w.rest && w.hs && w.hs.length > 1) {
        // Each walk's heights follow on from the last: a step of 100 m between samples.
        const from = heights.length ? (heights.length - 1) * 100 : 0
        if (heights.length) heights.pop()
        heights.push(...w.hs)
        pDays.push({ from, to: (heights.length - 1) * 100, n: nf(i + 1), name: H(id).s, label, note: '' })
      } else {
        pDays.push({ from: null, to: 0, endH: H(id).m ?? 0, n: nf(i + 1), name: H(id).s, label, note: w && w.rest ? t('page.plan.restDay') : t('page.plan.profileNone') })
      }
    })
    pdata = { step: 100, heights, passes: [] }
    const html = profileHTML(pdata, pDays, { m: (v) => metres(v) }, pBox)
    if (html !== pLast) pIn.innerHTML = pLast = html
  }
  if ('ResizeObserver' in window) {
    let w0 = 0
    new ResizeObserver(() => {
      const w = pIn.clientWidth
      if (w && Math.abs(w - w0) > 1) {
        w0 = w
        pLast = null
        if (ready() && N()) drawProfile()
      }
    }).observe(pIn)
  }
  const move = (e) => {
    const pic = prof.querySelector('.hp-pf-draw')
    if (!pic || !pdata) return
    const cross = pic.querySelector('.hp-pf-cross')
    const tip = pic.querySelector('.hp-pf-tip')
    const x = e.clientX - pic.getBoundingClientRect().left
    const at = profileAt(pdata, pDays, pBox, x)
    cross.hidden = tip.hidden = !at
    if (!at) return
    cross.style.left = `${x}px`
    tip.style.left = `${Math.min(pic.offsetWidth - 70, Math.max(70, x))}px`
    tip.textContent = t('page.trail.kmPoint', { km: km1(at.m / 1000), m: metres(Math.round(at.h)) })
  }
  prof.addEventListener('pointermove', move)
  prof.addEventListener('pointerdown', move)
  prof.addEventListener('pointerleave', () => {
    for (const el of prof.querySelectorAll('.hp-pf-cross, .hp-pf-tip')) el.hidden = true
  })

  draw()
}

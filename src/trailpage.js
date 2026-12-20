/* The trail page's planner (/en/hikes/<slug>/, scripts/build_hut_pages.mjs),
   as A2 on the design canvas. Pick the first night, the group and the room
   types, and each night of the trail shows its hut's free spots that night,
   from availability.json. An earlier end date keeps the nights after it,
   marked "after your end date", as A2 does.

   A night can be taken out (×): the walks either side become one day
   ("Stages 5–6"). As in A2, the row says so: "Two stages in one day, past
   …" with Undo, or, when that's more than about 8 hours, "No trail from … in
   a day" with "Add … in between". The start date stays when a night comes
   out; the nights after it move up a day. A night that's full, short or
   closed for the group gets A2's box: "Start <day> instead" when a start
   within 10 days has spots every night, and "Skip <hut>, walk on to <next>"
   when that walk fits in a day and the next hut has spots, and the huts off
   the trail that published walks link to that night and the next one
   ("Sleep at Potsdamer Hütte instead"), linked to their own page: they're
   suggestions, the trip itself doesn't change.

   Without a date the page keeps what it was built with: each hut's next free
   date. A night past the end of availability.json is "not published yet",
   never full: unknown isn't no. The whole trip stays in the address
   (?start=2027-07-12&end=2027-07-17&people=2&rooms=0&out=4), so a link opens
   it again. Loaded by src/hutpage.js. */
import { gauge } from './gauge.js'
import { firstSummerNight, inSummer, summerCheckOut, summerDates } from './season.js'
import { bedsOn, inClosure, isWinterNight, totalOf } from './avail.js'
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
const minutesOf = (hm) => {
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}
const hmOf = (min) => `${Math.floor(min / 60)}:${pad(min % 60)}`

export function init(root) {
  const cfg = JSON.parse(root.querySelector('script[type="application/json"]').textContent)
  const trip = cfg.trip
  const N = trip.nights.length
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
  const dows = (() => {
    const f = new Intl.DateTimeFormat(cfg.locale, { weekday: 'short' })
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2021, 1, i + 1)).replace(/\./g, '').slice(0, 2))
  })()
  const joinNames = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${t('page.trail.and')} ${a[a.length - 1]}`)
  const today = parseISO(toISO(new Date()))
  const narrow = () => window.matchMedia('(max-width: 720px)').matches

  // ---------------------------------------------------------------- the trip, from the address

  const q = new URLSearchParams(location.search)
  // alts: night → the hut off the trail picked for it instead (trip.alts, data/trails.json).
  const st = { start: '', end: '', people: cfg.people, rooms: new Set(), out: new Set(), alts: new Map() }
  const isISO = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
  if (isISO(q.get('start')) && parseISO(q.get('start')) >= today && inSummer(q.get('start'))) st.start = q.get('start')
  if (st.start && isISO(q.get('end'))) st.end = q.get('end')
  const qp = Number(q.get('people'))
  if (Number.isInteger(qp) && qp >= 1 && qp <= cfg.maxPeople) st.people = qp
  for (const r of (q.get('rooms') || '').split(',')) if (['0', '1', '2'].includes(r)) st.rooms.add(r)
  for (const o of (q.get('out') || '').split(',')) if (/^\d+$/.test(o) && Number(o) < N) st.out.add(Number(o))
  if (st.out.size >= N) st.out.clear()
  for (const a of (q.get('alt') || '').split(',')) if (/^\d+$/.test(a) && trip.alts && trip.alts[Number(a)]) st.alts.set(trip.alts[Number(a)].i, Number(a))

  const kept = () => trip.nights.map((_, i) => i).filter((i) => !st.out.has(i))
  /* The end date: the morning after the last night. Left out, it follows the trip.
     An earlier one marks the nights after it; it can't be later than the trip. */
  const fixEnd = () => {
    if (!st.start) st.end = ''
    if (!st.end) return
    const n = daysBetween(parseISO(st.start), parseISO(st.end))
    if (n < 1 || n >= kept().length) st.end = ''
  }
  fixEnd()
  const nightsIn = () => (st.start && st.end ? daysBetween(parseISO(st.start), parseISO(st.end)) : kept().length)
  const params = () => {
    const p = new URLSearchParams()
    if (st.start) p.set('start', st.start)
    if (st.end) p.set('end', st.end)
    if (st.people !== cfg.people) p.set('people', String(st.people))
    if (st.rooms.size) p.set('rooms', [...st.rooms].sort().join(','))
    if (st.out.size) p.set('out', [...st.out].sort((a, b) => a - b).join(','))
    if (st.alts.size) p.set('alt', [...st.alts.values()].sort((a, b) => a - b).join(','))
    return p
  }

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
  const sum = document.querySelector('[data-tripsum]')
  const sumEmpty = sum.textContent
  const note = document.querySelector('[data-tripnote]')
  const offline = document.querySelector('[data-offline]') // under the bar, outside it
  const asof = document.querySelector('[data-asof]')
  const addNight = document.querySelector('[data-addnight]')
  const bookAll = document.querySelector('[data-bookall]')
  const clearAll = root.querySelector('[data-clear]')
  const rows = [...document.querySelectorAll('[data-night]')].map((el) => {
    const label = el.querySelector('.hp-stage-n')
    return {
      el,
      num: el.querySelector('.hp-num'),
      x: el.querySelector('[data-out]'),
      label,
      name: el.querySelector('.hp-stage-name'),
      facts: el.querySelector('.hp-stage-facts'),
      gap: el.querySelector('[data-gap]'),
      fix: el.querySelector('[data-fix]'),
      cards: [...el.querySelectorAll('.hp-stop')].map((c) => ({
        el: c,
        ai: c.dataset.altCard != null ? Number(c.dataset.altCard) : -1,
        free: c.querySelector('[data-free]'),
        freeHTML: c.querySelector('[data-free]').innerHTML,
        parts: c.querySelector('[data-parts]'),
      })),
    }
  })

  let avail = null
  fetch(cfg.avail)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      avail = d
      draw()
    })
    .catch(() => {})

  // The last night availability.json covers.
  const lastNight = () => {
    if (!avail || !avail.generated || !avail.window_days) return ''
    return toISO(addDays(parseISO(avail.generated.slice(0, 10)), avail.window_days - 1))
  }

  /* One night's free spots for the group and the room types, with the app's gauge;
     `bad` when the night is known not to work for the group (A2 marks it "!", in
     burgundy), and the free spots by room type for the opened card. Unknown is
     never bad. A winter-room night counts as free beds, never as a room type. */
  // A night that doesn't work for the group: a burgundy "!" in front of its words on the card.
  // A night past the free beds we have: the day it goes live ("Free beds go live on 14 Mar").
  const goesLive = (iso) =>
    avail && avail.window_days
      ? t('page.trail.liveFrom', { date: new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short' }).format(addDays(parseISO(iso), -(avail.window_days - 1))) })
      : t('page.trail.notYet')
  const WARN = '<span class="hp-warn" aria-hidden="true">!</span>'
  const night = (rec, iso, last, closed, reno) => {
    // A closure checked by hand (a renovation, a holiday) is closed, published or not;
    // a renovation says till when ("Closed for renovations till June 2028").
    if (reno && reno.range && reno.text && reno.range[0] <= iso && iso <= reno.range[1]) return { html: `${WARN} ${escHTML(reno.text)}`, bad: true, kind: 'closed', n: 0 }
    if (inClosure(closed, iso)) return { html: `${WARN} ${escHTML(t('page.trail.closed'))}`, bad: true, kind: 'closed', n: 0 }
    if (!rec) return { html: escHTML(t('page.trail.notOnline')), n: null }
    if (!last || iso > last) return { html: escHTML(goesLive(iso)), n: null }
    const a = bedsOn(rec, iso)
    if (!a) return { html: `${WARN} ${escHTML(t('page.trail.closed'))}`, bad: true, kind: 'closed', n: 0 }
    const all = totalOf(a)
    const n = st.rooms.size ? [...st.rooms].reduce((s, r) => s + a[Number(r)], 0) : all
    if (all <= 0) return { html: `${WARN} ${escHTML(t('avail.full'))}`, bad: true, kind: 'full', n: 0 }
    if (n <= 0) return { html: `${WARN} ${escHTML(t('page.trail.noneInRooms'))}`, bad: true, kind: 'rooms', n: 0 }
    const winter = isWinterNight(rec, iso)
    const key = n < st.people ? 'page.trail.only' : winter ? 'page.trail.winterSpots' : 'page.trail.spots'
    const parts = winter ? '' : ['page.trail.inDorms', 'page.trail.inShared', 'page.trail.inPriv'].map((k, q) => (a[q] > 0 ? t(k, { n: nf(a[q]) }) : '')).filter(Boolean).join(' · ')
    return { html: `${n < st.people ? WARN : gauge(n, 11)} ${escHTML(t(key, { count: n, n: nf(n) }))}`, bad: n < st.people, kind: 'short', n, parts }
  }
  /* The huts off the trail in force: night → trip.alts index. One only stands while the
     walks it was picked for still join up (its walk in starts at that night's hut or the
     night before's, its walk on reaches the next night or, on the last night, the valley),
     so taking a night out next to it puts the trail's hut back. */
  let sw = new Map()
  const swapsFor = (k) => {
    const m = new Map()
    for (const [i, ai] of st.alts) {
      const a = trip.alts[ai]
      const pos = k.indexOf(i)
      const ok = a && a.i === i && pos >= 0 && (!a.prev || (k[pos - 1] === i - 1 && !st.alts.has(i - 1))) && (a.place ? pos === k.length - 1 && i === N - 1 : k[pos + 1] === i + 1 && !st.alts.has(i + 1))
      if (ok) m.set(i, ai)
      else st.alts.delete(i)
    }
    return m
  }
  const hutOf = (i) => (sw.has(i) ? trip.alts[sw.get(i)] : trip.nights[i])
  // Night i on a date, once the free beds are in.
  const nightAt = (i, date) => {
    // A night in a village: guesthouses and hotels there, never full as far as we know.
    if (hutOf(i).village) return { html: escHTML(hutOf(i).village), n: null }
    const hr = hutOf(i).hr
    const rec = hr && avail && avail.huts ? avail.huts[hr] || null : null
    return night(hr ? rec : null, toISO(date), lastNight(), hutOf(i).closed, hutOf(i).reno)
  }
  // Whether every night inside the dates works for the group from this start (A2's "Start … instead").
  const verdictOf = (from) => {
    const k = kept()
    const vs = k.slice(0, nightsIn()).map((i, pos) => nightAt(i, addDays(from, pos)))
    return { ok: vs.every((v) => !v.bad), spare: vs.every((v) => v.n == null || v.n >= st.people + 3) }
  }
  // A hut's name in the boxes: short in English ("Bremer"), in full in German ("Bremer Hütte").
  const nm = (x) => (trip.fullNames ? x.name : x.short)
  const GRADES = ['blue', 'red', 'black']
  const gradeHTML = (g) => (g ? `<span class="hp-grade is-${g}"><i aria-hidden="true"></i>${escHTML(t(`page.trail.grade.${g}`))}</span> · ` : '')

  // The walk that ends at night i when the night before it is p (-1: the trip starts here).
  function walkTo(p, i) {
    const nt = trip.nights
    const name = nt[i].name
    if (p < 0 && i === 0) {
      const s = nt[0].stage
      return { stage: t('page.trail.stage', { n: nf(1) }), route: t('page.trail.fromTo', { from: trip.start, to: name }), facts: t('page.trail.stageFacts', { km: km1(s.km), t: s.t, up: nf(s.up), down: nf(s.down) }), time: s.t, min: minutesOf(s.t), g: s.g, from: trip.start, km: km1(s.km), al: s.al }
    }
    if (p < 0) {
      const w = nt[i].way
      return w
        ? { stage: '', route: t('page.trail.upFrom', { from: w.from, hut: name }), facts: t('page.trail.wayFacts', { km: w.km, t: w.t }), time: w.t, min: 0, g: null, from: w.from, km: w.km }
        : { stage: '', route: t('page.trail.startAt', { hut: name }), facts: '', time: '', min: 0, g: null }
    }
    const legs = nt.slice(p + 1, i + 1).map((x) => x.stage)
    const kmSum = legs.reduce((a, s) => a + s.km, 0)
    const min = legs.reduce((a, s) => a + minutesOf(s.t), 0)
    const up = legs.reduce((a, s) => a + s.up, 0)
    const down = legs.reduce((a, s) => a + s.down, 0)
    return {
      stage: i - p === 1 ? t('page.trail.stage', { n: nf(i + 1) }) : t('page.trail.stagesN', { a: nf(p + 2), b: nf(i + 1) }),
      route: t('page.trail.fromTo', { from: nt[p].name, to: name }),
      facts: t('page.trail.stageFacts', { km: km1(kmSum), t: hmOf(min), up: nf(up), down: nf(down) }),
      time: hmOf(min),
      min,
      from: nt[p].name,
      km: km1(kmSum),
      // The hardest of the stages walked.
      g: legs.reduce((g, s) => (GRADES.indexOf(s.g) > GRADES.indexOf(g) ? s.g : g), null),
      // What the guides say about the stages walked: rope-secured sections, a glacier.
      al: [...new Set(legs.map((s) => s.al).filter(Boolean))].join(' · '),
    }
  }

  /* The walk that ends at night i, as walkTo, when either end is a hut off the trail:
     its published time (and distance where there is one), no stage and no grade. */
  function walkOf(p, i) {
    const a = sw.has(i) ? trip.alts[sw.get(i)] : null
    const b = p >= 0 && sw.has(p) ? trip.alts[sw.get(p)] : null
    if (a) {
      const w = walkTo(p, i)
      const min = (a.prev ? 0 : w.min) + minutesOf(a.in)
      const from = a.prev ? trip.nights[p].name : w.from
      return {
        stage: '',
        route: t('page.trail.fromTo', { from, to: a.name }),
        facts: a.prev ? t('page.trail.hours', { t: a.in }) : t('page.trail.altVia', { t: hmOf(min), hut: trip.nights[i].name }),
        time: hmOf(min),
        min,
        g: null,
        from,
        km: '',
      }
    }
    if (b) {
      return {
        stage: '',
        route: t('page.trail.fromTo', { from: b.name, to: trip.nights[i].name }),
        facts: b.outKm ? t('page.trail.altOn', { km: b.outKm, t: b.out }) : t('page.trail.hours', { t: b.out }),
        time: b.out,
        min: minutesOf(b.out),
        g: null,
        from: b.name,
        km: b.outKm || '',
      }
    }
    return walkTo(p, i)
  }

  function draw() {
    fixEnd()
    const k = kept()
    sw = swapsFor(k)
    const start = st.start ? parseISO(st.start) : null
    const inN = nightsIn()
    const end = start ? addDays(start, inN) : null
    const last = lastNight()
    let unpublished = null

    // The fields
    out.textContent = nf(st.people)
    less.disabled = st.people <= 1
    more.disabled = st.people >= cfg.maxPeople
    for (const b of roomPills) b.setAttribute('aria-pressed', String(b.dataset.room ? st.rooms.has(b.dataset.room) : st.rooms.size === 0))
    fStart.classList.toggle('is-set', !!start)
    fEnd.classList.toggle('is-set', !!start)
    fStartVal.textContent = start ? day(start) : emptyVal
    fEndVal.textContent = end ? day(end) : emptyVal
    clearAll.hidden = !start && st.people === cfg.people && !st.rooms.size
    if (offline) offline.checked = !trip.nights.some((x, i) => !x.hr && st.out.has(i))

    // The first night that doesn't work for the group, and the nearest start that works for all (A2).
    let firstBad = -1
    let dateFix = null
    if (start && avail) {
      firstBad = k.findIndex((i, pos) => pos < inN && nightAt(i, addDays(start, pos)).bad)
      for (let d = 1; d <= 10 && firstBad >= 0 && !dateFix; d++) {
        for (const c of [addDays(start, -d), addDays(start, d)]) if (!dateFix && c >= today && verdictOf(c).ok) dateFix = c
      }
    }

    // What the map shows on its pins and cards (src/hutmap.js).
    const mapNights = trip.nights.map(() => ({ out: true, label: t('page.trail.mapOut'), walk: '' }))
    const mapAlts = []
    const mapAltHuts = []

    // The nights
    rows.forEach((r, i) => {
      const pos = k.indexOf(i)
      r.el.hidden = pos < 0
      r.el.classList.toggle('is-first', pos === 0)
      r.el.classList.toggle('is-last', pos === k.length - 1)
      if (pos < 0) return
      const p = pos ? k[pos - 1] : -1
      const w = walkOf(p, i)
      const hut = hutOf(i)
      const date = start ? addDays(start, pos) : null
      const past = !!start && pos >= inN
      r.el.classList.toggle('is-past', past)
      const mapNight = {
        label: [date ? day(date) : '', w.stage].filter(Boolean).join(' · '),
        walk: !w.time ? '' : w.km ? t('page.trail.mapWalk', { t: w.time, from: w.from, km: w.km }) : t('page.trail.walkFrom', { t: w.time, from: w.from }),
      }
      // A hut off the trail picked for the night: its own pin takes the night's number.
      if (sw.has(i)) mapAltHuts.push({ ai: sw.get(i), n: nf(i + 1), ...mapNight })
      else mapNights[i] = mapNight
      // The trail's own hut and the cards of the huts that can stand in for it: the one picked shows.
      const card = r.cards.find((c) => c.ai === (sw.has(i) ? sw.get(i) : -1))
      for (const c of r.cards) c.el.hidden = c !== card
      r.free = card.free
      r.freeHTML = card.freeHTML
      r.parts = card.parts
      r.num.textContent = nf(pos + 1)
      r.label.textContent = [date ? day(date) : '', w.stage, past ? t('page.trail.afterEnd') : ''].filter(Boolean).join(' · ')
      r.label.hidden = !r.label.textContent
      r.name.textContent = w.route
      const factsHTML = gradeHTML(w.g) + (w.al ? `${escHTML(w.al)} · ` : '') + escHTML(w.facts)
      if (r.facts.innerHTML !== factsHTML) r.facts.innerHTML = factsHTML
      r.facts.hidden = !w.facts

      // A night taken out before this one: as A2, say what that day is, with a way back.
      const skipped = []
      for (let j = p + 1; j < i; j++) skipped.push(j)
      const undo = () => skipped.map((j) => `<button type="button" class="hp-btn-line" data-putback="${j}">${escHTML(t('page.trail.undoPut', { hut: nm(trip.nights[j]) }))}</button>`).join('')
      const names = joinNames(skipped.map((j) => trip.nights[j].name))
      let gapHTML = ''
      // A hut off the trail in place of this night: which one it stands in for, and the way back.
      if (sw.has(i)) {
        const a = trip.alts[sw.get(i)]
        gapHTML =
          `<p>${escHTML(a.place ? t('page.trail.swapEnd', { hut: trip.nights[i].name, place: a.place, t: a.out, end: trip.end }) : t('page.trail.swapNote', { hut: trip.nights[i].name }))}</p>` +
          `<button type="button" class="hp-btn-line" data-unswap="${i}">${escHTML(t('page.trail.undoPut', { hut: nm(trip.nights[i]) }))}</button>`
      } else if (skipped.length && p < 0) gapHTML = `<p>${escHTML(t('page.trail.leftOut', { huts: names }))}</p>${undo()}`
      else if (skipped.length && w.min > 480)
        gapHTML =
          `<p>${escHTML(t('page.trail.noTrail', { a: nm(trip.nights[p]), b: nm(trip.nights[i]) }))}</p>` +
          `<button type="button" class="hp-gap-go" data-putback="${skipped.join(',')}">${escHTML(t('page.trail.addBetween', { huts: joinNames(skipped.map((j) => nm(trip.nights[j]))) }))}</button>`
      else if (skipped.length) gapHTML = `<p>${escHTML(t(skipped.length === 1 ? 'page.trail.twoStages' : 'page.trail.nStages', { n: nf(skipped.length + 1), huts: names }))}</p>${undo()}`
      r.gap.hidden = !gapHTML
      if (r.gap.innerHTML !== gapHTML) r.gap.innerHTML = gapHTML
      r.x.hidden = k.length < 2
      r.x.setAttribute('aria-label', t('page.trail.takeOut', { n: nf(pos + 1), hut: hut.name }))

      const mark = (v, fixHTML = '') => {
        r.el.classList.toggle('is-short', !!v.bad)
        r.num.textContent = v.bad ? '!' : nf(pos + 1)
        r.parts.hidden = !v.parts
        r.parts.textContent = v.parts || ''
        r.fix.hidden = !fixHTML
        if (r.fix.innerHTML !== fixHTML) r.fix.innerHTML = fixHTML
      }
      if (!date) {
        if (r.free.innerHTML !== r.freeHTML) r.free.innerHTML = r.freeHTML
        mark({})
        return
      }
      // Until the free beds are in, the next free date stays.
      if (!avail) return
      const v = nightAt(i, date)
      if (hut.hr && v.n == null && !unpublished && (!last || toISO(date) > last)) unpublished = date
      r.free.innerHTML = v.html

      // A2's box under a night that doesn't work: what's wrong, then the ways out.
      let fixHTML = ''
      if (v.bad && !past) {
        const what =
          v.kind === 'closed' ? t('page.trail.fixClosed', { hut: hut.name }) : v.kind === 'full' ? t('page.trail.fixFull') : v.kind === 'rooms' ? t('page.trail.fixRooms') : t('page.trail.fixShort', { count: v.n, n: nf(v.n), people: nf(st.people) })
        fixHTML = `<p>${escHTML(what)}</p>`
        // The ways out, in A2's order. As in A2 the first is the blue one, the others are outlined.
        const outs = []
        if (pos === firstBad && dateFix) {
          outs.push({ attrs: `data-datefix="${toISO(dateFix)}"`, label: t('page.trail.startInstead', { day: day(dateFix) }), sub: t(verdictOf(dateFix).spare ? 'page.trail.sameHuts' : 'page.trail.sameHutsTight') })
        }
        // A hut off the trail instead, when published walks link it up (data/trails.json) and it
        // isn't known to be full: its free spots, or "call the hut" when it isn't online. Picking
        // it puts it in the trip for that night (A2's swap); the row then offers the way back.
        ;(trip.alts || []).forEach((a, ai) => {
          if (a.i !== i || sw.get(i) === ai) return
          // The walk there starts at this night's hut, or at the night before's.
          if (a.prev && p !== i - 1) return
          // It goes on to the next night, or (the last night only) down to another valley.
          if (a.place ? pos !== k.length - 1 : k[pos + 1] !== i + 1) return
          let spots = t('page.trail.altAsk')
          if (a.hr) {
            const rec = avail && avail.huts ? avail.huts[a.hr] || null : null
            const va = night(rec, toISO(date), last, a.closed)
            if (va.bad) return
            spots = va.n == null ? va.html : t('page.trail.spots', { count: va.n, n: nf(va.n) })
          }
          const tw = walkTo(p, i)
          const t1 = hmOf((a.prev ? 0 : tw.min) + minutesOf(a.in))
          const from = a.prev ? nm(trip.nights[p]) : tw.from
          const route = a.place
            ? t('page.trail.altSubEnd', { t1, from, t2: a.out, place: a.place, end: trip.end })
            : t('page.trail.altSub', { t1, from, t2: a.out, to: nm(trip.nights[i + 1]) })
          outs.push({ attrs: `data-swap="${ai}"`, label: t('page.trail.sleepAt', { hut: a.name }), sub: `${route} · ${spots}` })
          mapAltHuts.push({ ai, label: t('page.trail.altFor', { hut: trip.nights[i].name }) })
        })
        // Walk on past it, when that fits in a day and the next hut has spots that night.
        const nx = k[pos + 1]
        if (p >= 0 && nx != null && !sw.has(i) && !sw.has(p) && !sw.has(nx)) {
          const on = walkTo(p, nx)
          const vn = nightAt(nx, date)
          if (on.min <= 480 && !vn.bad && vn.n != null) {
            mapAlts.push([p, nx])
            outs.push({
              attrs: `data-skip="${i}"`,
              label: t('page.trail.skipTo', { hut: nm(trip.nights[i]), next: nm(trip.nights[nx]) }),
              sub: t('page.trail.skipSub', { t: on.time, from: nm(trip.nights[p]), spots: t('page.trail.spots', { count: vn.n, n: nf(vn.n) }), day: day(date) }),
            })
          }
        }
        outs.forEach((o, n) => {
          const cls = n ? 'hp-btn-line hp-fix-skip' : 'hp-gap-go'
          const inner = `<span>${escHTML(o.label)}</span><span class="hp-sub">${escHTML(o.sub)}</span>`
          fixHTML += `<button type="button" class="${cls}" ${o.attrs}>${inner}</button>`
        })
        // Nothing to suggest: no box. The card already says it, with its "!".
        if (!outs.length) fixHTML = ''
      }
      mark(v, fixHTML)
      if (sw.has(i)) mapAltHuts.find((x) => x.ai === sw.get(i)).bad = !!v.bad
      else mapNights[i].bad = !!v.bad
    })
    window.hpTrip = { nights: mapNights, alts: mapAlts, altHuts: mapAltHuts }
    document.dispatchEvent(new CustomEvent('hp-trip'))

    // The next hut along the trail, after the last night, if it was taken out
    const after = k[k.length - 1] + 1
    addNight.hidden = after >= N
    if (after < N) {
      addNight.textContent = t('page.trail.addNight', { n: nf(k.length + 1), hut: trip.nights[after].name, date: start ? day(addDays(start, k.length)) : '' }).replace(/,\s*$/, '')
    }

    // The summary, the note on unpublished nights, the hand-off to booking
    const nightsText = t('date.nights', { count: inN, n: nf(inN) })
    sum.textContent = start ? t('page.trail.sum', { nights: nightsText, from: day(start), to: day(end) }) : k.length === N ? sumEmpty : nightsText
    note.hidden = !unpublished
    if (unpublished) {
      note.textContent = t('page.trail.notYetNote', { days: nf(avail.window_days), date: longDay(unpublished), when: longDay(addDays(unpublished, -(avail.window_days - 1))) })
    }
    // As A2, always there. Without dates it opens the calendar first.
    const bp = params()
    bp.set('t', trip.slug)
    bookAll.hidden = false
    bookAll.href = start ? `${trip.book}#${bp.toString()}` : '#'
    bookAll.textContent = t('page.trail.bookN', { count: k.length, n: nf(k.length) })
    const time = avail && avail.generated ? new Date(avail.generated) : null
    asof.hidden = !time || Number.isNaN(+time)
    if (!asof.hidden) asof.textContent = t('page.trail.checked', { time: new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time) })

    drawProfile(k, start)

    // Keep the trip in the address, so a link or a reload opens it again.
    const qs = params().toString()
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash)
  }

  // ---------------------------------------------------------------- people, rooms, nights

  for (const b of [less, more]) {
    b.addEventListener('click', () => {
      st.people = Math.min(cfg.maxPeople, Math.max(1, st.people + Number(b.dataset.people)))
      draw()
    })
  }
  // Unticked: the nights at huts that aren't bookable online come out (only on a trail that has one).
  offline?.addEventListener('change', () => {
    const off = trip.nights.map((x, i) => (x.hr ? -1 : i)).filter((i) => i >= 0)
    for (const i of off) offline.checked ? st.out.delete(i) : st.out.add(i)
    if (st.out.size >= N) for (const i of off) st.out.delete(i)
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
  // Take night i out, or put night j back. The start date stays; the nights after it move up.
  const takeOut = (i) => {
    if (kept().length < 2) return
    st.out.add(i)
    st.alts.delete(i)
    fixEnd()
  }
  const putBack = (j) => st.out.delete(j)
  document.addEventListener('click', (e) => {
    const x = e.target.closest('[data-out]')
    if (x) {
      const i = Number(x.closest('[data-night]').dataset.i)
      takeOut(i)
      draw()
      // Focus goes to the way back in: in the next night's row, or Add night at the end.
      const next = rows.find((r, j) => j > i && !r.el.hidden)
      ;(next ? next.gap.querySelector('button') : addNight.hidden ? null : addNight)?.focus({ preventScroll: true })
      return
    }
    const back = e.target.closest('[data-putback]')
    if (back) {
      const js = back.dataset.putback.split(',').map(Number)
      for (const j of js.slice().reverse()) putBack(j)
      draw()
      rows[js[0]].x.focus({ preventScroll: true })
      return
    }
    // A hut off the trail instead of a night, and back.
    const swap = e.target.closest('[data-swap]')
    if (swap) {
      const ai = Number(swap.dataset.swap)
      st.alts.set(trip.alts[ai].i, ai)
      draw()
      rows[trip.alts[ai].i].gap.querySelector('button')?.focus({ preventScroll: true })
      return
    }
    const unswap = e.target.closest('[data-unswap]')
    if (unswap) {
      const i = Number(unswap.dataset.unswap)
      st.alts.delete(i)
      draw()
      rows[i].x.focus({ preventScroll: true })
      return
    }
    const skip = e.target.closest('[data-skip]')
    if (skip) {
      takeOut(Number(skip.dataset.skip))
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
    if (e.target.closest('[data-addnight]')) {
      const k = kept()
      st.out.delete(k[k.length - 1] + 1)
      draw()
      return
    }
    if (e.target.closest('[data-bookall]') && !st.start) {
      e.preventDefault()
      root.scrollIntoView({ block: 'start', behavior: 'smooth' })
      openCal('start')
    }
  })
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

  /* One calendar for both fields. Start: any day from today. End: the morning
     you walk out, from the day after the start to the end of the trip; an
     earlier end marks the nights after it, as A2 does. */
  const cal = { open: false, mode: 'start', cursor: today }
  // Summer nights only (src/season.js): the calendar opens on the first one.
  const firstNight = parseISO(firstSummerNight(toISO(today)))
  const maxNights = () => kept().length
  function buildCal() {
    const months = narrow() ? 1 : 2
    const start = st.start ? parseISO(st.start) : null
    const end = start ? addDays(start, nightsIn()) : null
    const lastEnd = start ? addDays(start, maxNights()) : null
    const grid = (first) => {
      const lead = (first.getDay() + 6) % 7 // weeks start on Monday
      const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
      let cells = '<span aria-hidden="true"></span>'.repeat(lead)
      for (let n = 1; n <= lastDay; n++) {
        const d = new Date(first.getFullYear(), first.getMonth(), n)
        const iso = toISO(d)
        const off = cal.mode === 'end' ? d <= start || d > lastEnd || !summerCheckOut(iso) : d < today || !inSummer(iso)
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
    const hint = cal.mode === 'end' ? `${t('page.trail.pickEnd')} · ${t('page.trail.maxNights', { n: nf(maxNights()) })}` : t('page.trail.pickStart')
    calEl.setAttribute('aria-label', cal.mode === 'end' ? t('page.trail.pickEnd') : t('page.trail.pickStart'))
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
    const base = mode === 'end' ? addDays(parseISO(st.start), nightsIn()) : st.start ? parseISO(st.start) : firstNight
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
      // As A2: the same nights from the new start, and on to the end date.
      st.start = d.dataset.iso
      st.end = ''
      draw()
      fieldOf('start').setAttribute('aria-expanded', 'false')
      fieldOf('start').classList.remove('is-active')
      cal.mode = 'end'
      fEnd.setAttribute('aria-expanded', 'true')
      fEnd.classList.add('is-active')
      buildCal()
      calEl.querySelector('.hp-pday.is-last')?.focus({ preventScroll: true })
      return
    } else {
      // An earlier end keeps the nights after it, marked; the trip's own end clears it.
      st.end = d.dataset.iso
      fixEnd()
    }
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

  /* Drawn again, day by day, whenever the nights or their dates change, with
     a read-out under the pointer: how far along and how high. */
  const prof = document.querySelector('[data-profile]')
  const pdata = prof ? JSON.parse(prof.querySelector('script[type="application/json"]').textContent) : null
  const pIn = prof && prof.querySelector('.hp-pf-in')
  let pDays = []
  let pBox = 776
  let pLast = null
  function drawProfile(k, start) {
    if (!prof) return
    pBox = pIn.clientWidth || pBox
    pDays = k.map((i, pos) => {
      const p = pos ? k[pos - 1] : -1
      const w = walkOf(p, i)
      const off = sw.has(i) || (p >= 0 && sw.has(p))
      const onLine = !off && (p >= 0 || i === 0)
      const a = sw.has(i) ? trip.alts[sw.get(i)] : null
      return {
        from: onLine ? (p >= 0 ? pdata.at[p] : 0) : null,
        to: pdata.at[i],
        endH: a ? a.m : null,
        n: nf(pos + 1),
        name: a ? a.short : trip.nights[i].short,
        label: [start ? day(addDays(start, pos)) : w.stage, w.time ? t('page.trail.hours', { t: w.time }) : ''].filter(Boolean).join(' · '),
        note: off ? t('page.trail.profileOff') : onLine ? '' : t('page.trail.profileNotShown'),
        start: onLine && p < 0 && i === 0,
      }
    })
    const html = profileHTML(pdata, pDays, { m: (v) => t('page.trail.metres', { n: nf(v) }) }, pBox)
    if (html !== pLast) pIn.innerHTML = pLast = html
  }
  // A different width lays the days out again.
  if (prof && 'ResizeObserver' in window) {
    let w0 = 0
    new ResizeObserver(() => {
      const w = pIn.clientWidth
      if (w && Math.abs(w - w0) > 1) {
        w0 = w
        drawProfile(kept(), st.start ? parseISO(st.start) : null)
      }
    }).observe(pIn)
  }
  if (prof) {
    const move = (e) => {
      const pic = prof.querySelector('.hp-pf-draw')
      const cross = pic.querySelector('.hp-pf-cross')
      const tip = pic.querySelector('.hp-pf-tip')
      const x = e.clientX - pic.getBoundingClientRect().left
      const at = profileAt(pdata, pDays, pBox, x)
      cross.hidden = tip.hidden = !at
      if (!at) return
      cross.style.left = `${x}px`
      tip.style.left = `${Math.min(pic.offsetWidth - 70, Math.max(70, x))}px`
      tip.textContent = t('page.trail.kmPoint', { km: km1(at.m / 1000), m: t('page.trail.metres', { n: nf(Math.round(at.h)) }) })
    }
    prof.addEventListener('pointermove', move)
    prof.addEventListener('pointerdown', move)
    prof.addEventListener('pointerleave', () => {
      for (const el of prof.querySelectorAll('.hp-pf-cross, .hp-pf-tip')) el.hidden = true
    })
  }

  draw()
}

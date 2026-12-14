/* The trail page's planner (/en/hikes/<slug>/, scripts/build_hut_pages.mjs),
   as A2 on the design canvas. Pick the first night, the group and the room
   types, and each night of the trail shows its hut's free spots that night,
   from availability.json. A night can be taken out: the walks either side
   become one day ("Stages 5–6"), and taking out the first nights starts the
   trip with the next hut's way up from the valley. The row where that
   happens says so, with a button to put each hut back. The elevation
   profile (src/profile.js) follows the nights. "Review and book" hands
   the nights to the booking page (src/bookpage.js).

   Without a date the page keeps what it was built with: each hut's next free
   date. A night past the end of availability.json is "not published yet",
   never full: unknown isn't no. The whole trip stays in the address
   (?start=2027-07-12&people=2&rooms=0&out=4), so a link opens it again.
   Loaded by src/hutpage.js. */
import { gauge } from './gauge.js'
import { bedsOn, isWinterNight, totalOf } from './avail.js'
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
  const st = { start: '', people: cfg.people, rooms: new Set(), out: new Set() }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('start') || '') && parseISO(q.get('start')) >= today) st.start = q.get('start')
  const qp = Number(q.get('people'))
  if (Number.isInteger(qp) && qp >= 1 && qp <= cfg.maxPeople) st.people = qp
  for (const r of (q.get('rooms') || '').split(',')) if (['0', '1', '2'].includes(r)) st.rooms.add(r)
  for (const o of (q.get('out') || '').split(',')) if (/^\d+$/.test(o) && Number(o) < N) st.out.add(Number(o))
  if (st.out.size >= N) st.out.clear()

  const kept = () => trip.nights.map((_, i) => i).filter((i) => !st.out.has(i))
  const params = () => {
    const p = new URLSearchParams()
    if (st.start) p.set('start', st.start)
    if (st.people !== cfg.people) p.set('people', String(st.people))
    if (st.rooms.size) p.set('rooms', [...st.rooms].sort().join(','))
    if (st.out.size) p.set('out', [...st.out].sort((a, b) => a - b).join(','))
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
  const offline = root.querySelector('[data-offline]')
  const asof = document.querySelector('[data-asof]')
  const addNight = document.querySelector('[data-addnight]')
  const bookAll = document.querySelector('[data-bookall]')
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
      free: el.querySelector('[data-free]'),
      freeHTML: el.querySelector('[data-free]').innerHTML,
      parts: el.querySelector('[data-parts]'),
      high: el.querySelector('[data-high]'),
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
  const night = (rec, iso, last) => {
    if (!rec) return { html: escHTML(t('page.trail.notOnline')) }
    if (!last || iso > last) return { html: escHTML(t('page.trail.notYet')) }
    const a = bedsOn(rec, iso)
    if (!a) return { html: escHTML(t('page.trail.closed')), bad: true }
    const all = totalOf(a)
    const n = st.rooms.size ? [...st.rooms].reduce((s, r) => s + a[Number(r)], 0) : all
    if (all <= 0) return { html: `${gauge(0, 11)} ${escHTML(t('avail.full'))}`, bad: true }
    if (n <= 0) return { html: `${gauge(0, 11)} ${escHTML(t('page.trail.noneInRooms'))}`, bad: true }
    const winter = isWinterNight(rec, iso)
    const key = n < st.people ? 'page.trail.only' : winter ? 'page.trail.winterSpots' : 'page.trail.spots'
    const parts = winter ? '' : ['page.trail.inDorms', 'page.trail.inShared', 'page.trail.inPriv'].map((k, q) => (a[q] > 0 ? t(k, { n: nf(a[q]) }) : '')).filter(Boolean).join(' · ')
    return { html: `${gauge(n, 11)} ${escHTML(t(key, { count: n, n: nf(n) }))}`, bad: n < st.people, parts }
  }
  // The highest point between two places on the trail's line, from the profile's heights.
  const highBetween = (a, b) => {
    if (!pdata) return null
    const part = pdata.heights.slice(Math.floor(a / pdata.step), Math.ceil(b / pdata.step) + 1)
    const top = Math.max(...part)
    return top - Math.max(part[0], part[part.length - 1]) >= 50 ? Math.round(top / 10) * 10 : null
  }

  // The walk that ends at night i when the night before it is p (-1: the trip starts here).
  function walkTo(p, i) {
    const nt = trip.nights
    const name = nt[i].name
    if (p < 0 && i === 0) {
      const s = nt[0].stage
      return { stage: t('page.trail.stage', { n: nf(1) }), route: t('page.trail.fromTo', { from: trip.start, to: name }), facts: t('page.trail.stageFacts', { km: km1(s.km), t: s.t, up: nf(s.up), down: nf(s.down) }), time: s.t, long: false }
    }
    if (p < 0) {
      const w = nt[i].way
      return w
        ? { stage: '', route: t('page.trail.upFrom', { from: w.from, hut: name }), facts: t('page.trail.wayFacts', { km: w.km, t: w.t }), time: w.t, long: false }
        : { stage: '', route: t('page.trail.startAt', { hut: name }), facts: '', time: '', long: false }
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
      long: i - p > 1 && min > 480,
    }
  }

  function draw() {
    const k = kept()
    const start = st.start ? parseISO(st.start) : null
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
    fEndVal.textContent = start ? day(addDays(start, k.length)) : emptyVal
    if (offline) offline.checked = !trip.nights.some((x, i) => !x.hr && st.out.has(i))

    // The nights
    rows.forEach((r, i) => {
      const pos = k.indexOf(i)
      r.el.hidden = pos < 0
      r.el.classList.toggle('is-first', pos === 0)
      r.el.classList.toggle('is-last', pos === k.length - 1)
      if (pos < 0) return
      const p = pos ? k[pos - 1] : -1
      const w = walkTo(p, i)
      const date = start ? addDays(start, pos) : null
      r.num.textContent = nf(pos + 1)
      // The day's highest point: on the line from the night before, none for a way up from the valley.
      const high = !pdata || (p < 0 && i > 0) ? null : highBetween(p >= 0 ? pdata.at[p] : 0, pdata.at[i])
      r.high.hidden = !high
      r.high.textContent = high ? t('page.trail.highPoint', { m: t('page.trail.metres', { n: nf(high) }) }) : ''
      r.label.textContent = [date ? day(date) : '', w.stage].filter(Boolean).join(' · ')
      r.label.hidden = !r.label.textContent
      r.name.textContent = w.route
      r.facts.textContent = w.facts
      r.facts.hidden = !w.facts
      // The huts this day passes without a night, each with a way back in.
      const skipped = []
      for (let j = (pos ? k[pos - 1] : -1) + 1; j < i; j++) skipped.push(j)
      const names = joinNames(skipped.map((j) => trip.nights[j].name))
      const gapHTML = skipped.length
        ? `<p>${[pos ? t('page.trail.pastHuts', { huts: names }) : t('page.trail.leftOut', { huts: names }), w.long ? t('page.trail.long') : ''].filter(Boolean).map(escHTML).join('<br>')}</p>` +
          skipped.map((j) => `<button type="button" class="hp-btn-line" data-putback="${j}">${escHTML(t('page.trail.putBackHut', { hut: trip.nights[j].name }))}</button>`).join('')
        : ''
      r.gap.hidden = !skipped.length
      if (r.gap.innerHTML !== gapHTML) r.gap.innerHTML = gapHTML
      r.x.hidden = k.length < 2
      r.x.setAttribute('aria-label', t('page.trail.takeOut', { n: nf(pos + 1), hut: trip.nights[i].name }))
      const mark = (v) => {
        r.el.classList.toggle('is-short', !!v.bad)
        r.num.textContent = v.bad ? '!' : nf(pos + 1)
        r.parts.hidden = !v.parts
        r.parts.textContent = v.parts || ''
      }
      if (!date) {
        if (r.free.innerHTML !== r.freeHTML) r.free.innerHTML = r.freeHTML
        mark({})
        return
      }
      // Until the free beds are in, the next free date stays.
      if (!avail) return
      const iso = toISO(date)
      const hr = trip.nights[i].hr
      const rec = hr && avail.huts ? avail.huts[hr] || null : null
      if (rec && (!last || iso > last) && !unpublished) unpublished = date
      const v = night(hr ? rec : null, iso, last)
      r.free.innerHTML = v.html
      mark(v)
    })

    // The next hut along the trail, after the last night, if it was taken out
    const after = k[k.length - 1] + 1
    addNight.hidden = after >= N
    if (after < N) {
      addNight.textContent = t('page.trail.addNight', { n: nf(k.length + 1), hut: trip.nights[after].name, date: start ? day(addDays(start, k.length)) : '' }).replace(/,\s*$/, '')
    }

    // The summary, the note on unpublished nights, the hand-off to booking
    const nightsText = t('date.nights', { count: k.length, n: nf(k.length) })
    sum.textContent = start ? t('page.trail.sum', { nights: nightsText, from: day(start), to: day(addDays(start, k.length)) }) : k.length === N ? sumEmpty : nightsText
    note.hidden = !unpublished
    if (unpublished) {
      note.textContent = t('page.trail.notYetNote', { days: nf(avail.window_days), date: longDay(unpublished), when: longDay(addDays(unpublished, -(avail.window_days - 1))) })
    }
    bookAll.hidden = !start
    if (start) {
      const p = params()
      p.set('t', trip.slug)
      bookAll.href = `${trip.book}#${p.toString()}`
      bookAll.textContent = t('page.trail.bookN', { count: k.length, n: nf(k.length) })
    }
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
  document.addEventListener('click', (e) => {
    const x = e.target.closest('[data-out]')
    if (x) {
      const row = x.closest('[data-night]')
      const i = Number(row.dataset.i)
      if (kept().length < 2) return
      st.out.add(i)
      draw()
      // Focus goes to the button that puts it back: in the next night's row, or Add night at the end.
      const next = rows.find((r, j) => j > i && !r.el.hidden)
      ;(next ? next.gap.querySelector(`[data-putback="${i}"]`) : addNight.hidden ? null : addNight)?.focus({ preventScroll: true })
      return
    }
    const back = e.target.closest('[data-putback]')
    if (back) {
      const j = Number(back.dataset.putback)
      st.out.delete(j)
      draw()
      rows[j].x.focus({ preventScroll: true })
      return
    }
    if (e.target.closest('[data-addnight]')) {
      const k = kept()
      st.out.delete(k[k.length - 1] + 1)
      draw()
    }
  })

  // ---------------------------------------------------------------- the calendar

  /* One calendar for both fields. Start: any day from today. End: the morning
     you walk out, from the day after the start to the end of the trail;
     an earlier end takes nights off the end, a later one adds them back. */
  const cal = { open: false, mode: 'start', cursor: today }
  const maxNights = () => {
    const k = kept()
    return k.length + (N - 1 - k[k.length - 1])
  }
  function buildCal() {
    const months = narrow() ? 1 : 2
    const start = st.start ? parseISO(st.start) : null
    const end = start ? addDays(start, kept().length) : null
    const lastEnd = start ? addDays(start, maxNights()) : null
    const grid = (first) => {
      const lead = (first.getDay() + 6) % 7 // weeks start on Monday
      const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
      let cells = '<span aria-hidden="true"></span>'.repeat(lead)
      for (let n = 1; n <= lastDay; n++) {
        const d = new Date(first.getFullYear(), first.getMonth(), n)
        const iso = toISO(d)
        const off = cal.mode === 'end' ? d <= start || d > lastEnd : d < today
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
      `<div class="hp-calnav"><button type="button" class="hp-calstep hf-tap" data-step="-1" aria-label="${escAttr(t('date.prevMonth'))}"${cal.cursor <= firstOfMonth(today) ? ' disabled' : ''}>‹</button>` +
      `<button type="button" class="hp-calstep hf-tap" data-step="1" aria-label="${escAttr(t('date.nextMonth'))}">›</button></div>` +
      `<div class="hp-calmonths">${firsts.map(grid).join('')}</div>` +
      `<div class="hp-calfoot"><p class="hp-calhint" role="status">${escHTML(hint)}</p>` +
      (st.start ? `<button type="button" class="hp-linkbtn hf-tap-min" data-calclear>${escHTML(t('date.clear'))}</button>` : '') +
      `</div>`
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
    const base = mode === 'end' ? addDays(parseISO(st.start), kept().length) : st.start ? parseISO(st.start) : today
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
    if (e.target.closest('[data-calclear]')) {
      st.start = ''
      closeCal()
      draw()
      fStart.focus({ preventScroll: true })
      return
    }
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
      // As A2: the same number of nights from the new start, and on to the end date.
      st.start = d.dataset.iso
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
      // The end decides how many nights: fewer take nights off the end, more add the next ones back.
      const want = daysBetween(parseISO(st.start), parseISO(d.dataset.iso))
      let k = kept()
      while (k.length > want) {
        st.out.add(k[k.length - 1])
        k = kept()
      }
      while (k.length < want && k[k.length - 1] + 1 < N) {
        st.out.delete(k[k.length - 1] + 1)
        k = kept()
      }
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
      const w = walkTo(p, i)
      const onLine = p >= 0 || i === 0
      return {
        from: p >= 0 ? pdata.at[p] : i === 0 ? 0 : null,
        to: pdata.at[i],
        n: nf(pos + 1),
        name: trip.nights[i].short,
        label: [start ? day(addDays(start, pos)) : w.stage, w.time ? t('page.trail.hours', { t: w.time }) : ''].filter(Boolean).join(' · '),
        note: onLine ? '' : t('page.trail.profileNotShown'),
        start: p < 0 && i === 0,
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

/* The trail page's dates and people (/en/hikes/<slug>/, scripts/build_hut_pages.mjs).
   Pick the first night and how many you are, and each night of the trail shows
   its hut's free spots that night, from availability.json. Without a date the
   page keeps what it was built with: each hut's next free date.

   A night past the end of availability.json is "not published yet", never
   full: unknown isn't no. The date and the group stay in the address
   (?start=2027-07-12&people=2), so a link opens the same trip.
   Loaded by src/hutpage.js. */
import { gauge } from './gauge.js'
import { bedsOn, isWinterNight, totalOf } from './avail.js'

const pad = (n) => String(n).padStart(2, '0')
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseISO = (s) => (s ? new Date(`${s}T00:00:00`) : null)
const addDays = (d, n) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
const firstOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1)
const escHTML = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const escAttr = (s) => escHTML(s).replace(/"/g, '&quot;')

export function init(root) {
  const cfg = JSON.parse(root.querySelector('script[type="application/json"]').textContent)
  const plural = new Intl.PluralRules(cfg.locale)
  const t = (key, vars) => {
    let s = cfg.strings[key] ?? key
    if (typeof s === 'object') s = s[plural.select(Number(vars?.count ?? 0))] ?? s.other
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
  }
  const nf = (n) => Number(n).toLocaleString(cfg.numLocale)
  const day = (d) => new Intl.DateTimeFormat(cfg.locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(d)
  const longDay = (d) => new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'long' }).format(d)
  const monthName = (d) => new Intl.DateTimeFormat(cfg.locale, { month: 'long' }).format(d)
  const dows = (() => {
    const f = new Intl.DateTimeFormat(cfg.locale, { weekday: 'short' })
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2021, 1, i + 1)).replace(/\./g, '').slice(0, 2))
  })()
  const today = parseISO(toISO(new Date()))
  const narrow = () => window.matchMedia('(max-width: 720px)').matches

  // The trip: from the address if it holds one, else no date and the default group.
  const q = new URLSearchParams(location.search)
  const st = { start: '', people: cfg.people }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('start') || '') && parseISO(q.get('start')) >= today) st.start = q.get('start')
  const qp = Number(q.get('people'))
  if (Number.isInteger(qp) && qp >= 1 && qp <= cfg.maxPeople) st.people = qp

  const field = root.querySelector('[data-start]')
  const fieldVal = field.querySelector('.hp-dval')
  const fieldEmpty = fieldVal.textContent
  const clear = root.querySelector('[data-dclear]')
  const out = root.querySelector('output')
  const less = root.querySelector('[data-people="-1"]')
  const more = root.querySelector('[data-people="1"]')
  const calEl = root.querySelector('[data-cal]')
  const sum = document.querySelector('[data-tripsum]')
  const note = document.querySelector('[data-tripnote]')
  const asof = document.querySelector('[data-asof]')
  const sumEmpty = sum.textContent
  const rows = [...document.querySelectorAll('[data-night]')].map((el) => {
    const label = el.querySelector('.hp-stage-n')
    const free = el.querySelector('[data-free]')
    return { hr: el.dataset.hr || null, label, free, labelText: label.textContent, freeHTML: free.innerHTML }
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

  // One night's free spots for the group, with the app's gauge.
  const nightHTML = (rec, iso, last) => {
    if (!rec) return escHTML(t('page.trail.notOnline'))
    if (!last || iso > last) return escHTML(t('page.trail.notYet'))
    const a = bedsOn(rec, iso)
    if (!a) return escHTML(t('page.trail.closed'))
    const n = totalOf(a)
    if (n <= 0) return `${gauge(0, 11)} ${escHTML(t('avail.full'))}`
    const key = n < st.people ? 'page.trail.only' : isWinterNight(rec, iso) ? 'page.trail.winterSpots' : 'page.trail.spots'
    return `${gauge(n, 11)} ${escHTML(t(key, { count: n, n: nf(n) }))}`
  }

  function draw() {
    out.textContent = nf(st.people)
    less.disabled = st.people <= 1
    more.disabled = st.people >= cfg.maxPeople
    field.classList.toggle('is-set', !!st.start)
    fieldVal.textContent = st.start ? day(parseISO(st.start)) : fieldEmpty
    clear.hidden = !st.start
    // Keep the trip in the address, so a link or a reload opens it again.
    const p = new URLSearchParams(location.search)
    if (st.start) p.set('start', st.start)
    else p.delete('start')
    if (st.people !== cfg.people) p.set('people', String(st.people))
    else p.delete('people')
    const qs = p.toString()
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash)

    if (!st.start) {
      for (const r of rows) {
        r.label.textContent = r.labelText
        if (r.free.innerHTML !== r.freeHTML) r.free.innerHTML = r.freeHTML
      }
      sum.textContent = sumEmpty
      note.hidden = true
      asof.hidden = true
      return
    }
    const start = parseISO(st.start)
    const last = lastNight()
    let unpublished = null
    rows.forEach((r, i) => {
      const d = addDays(start, i)
      const iso = toISO(d)
      r.label.textContent = `${day(d)} · ${r.labelText}`
      // Until the free beds are in, the next free date stays.
      if (!avail) return
      const rec = r.hr && avail.huts ? avail.huts[r.hr] || null : null
      if (rec && (!last || iso > last) && !unpublished) unpublished = d
      r.free.innerHTML = nightHTML(rec, iso, last)
    })
    sum.textContent = t('page.trail.sum', { nights: t('date.nights', { count: rows.length, n: nf(rows.length) }), from: day(start), to: day(addDays(start, rows.length)) })
    note.hidden = !unpublished
    if (unpublished) {
      note.textContent = t('page.trail.notYetNote', { days: nf(avail.window_days), date: longDay(unpublished), when: longDay(addDays(unpublished, -(avail.window_days - 1))) })
    }
    const time = avail && avail.generated ? new Date(avail.generated) : null
    asof.hidden = !time || Number.isNaN(+time)
    if (!asof.hidden) asof.textContent = t('page.trail.checked', { time: new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time) })
  }

  // ---------------------------------------------------------------- people

  for (const b of [less, more]) {
    b.addEventListener('click', () => {
      st.people = Math.min(cfg.maxPeople, Math.max(1, st.people + Number(b.dataset.people)))
      draw()
    })
  }

  // ---------------------------------------------------------------- the calendar

  // One date: the first night. Two months where there is room, one on a phone.
  const cal = { open: false, cursor: firstOfMonth(st.start ? parseISO(st.start) : today) }
  function buildCal() {
    const months = narrow() ? 1 : 2
    const grid = (first) => {
      const lead = (first.getDay() + 6) % 7 // weeks start on Monday
      const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
      let cells = '<span aria-hidden="true"></span>'.repeat(lead)
      for (let n = 1; n <= lastDay; n++) {
        const d = new Date(first.getFullYear(), first.getMonth(), n)
        const iso = toISO(d)
        cells +=
          `<button type="button" class="hp-pday hf-tap${+d === +today ? ' is-today' : ''}${iso === st.start ? ' is-edge' : ''}" data-iso="${iso}"` +
          ` aria-pressed="${iso === st.start}" aria-label="${escAttr(t('date.dayAria', { mode: t('page.trail.start'), day: n, month: monthName(d), year: d.getFullYear() }))}"${d < today ? ' disabled' : ''}>${n}</button>`
      }
      return (
        `<div class="hp-calmonth"><div class="hp-calname">${escHTML(monthName(first))} ${first.getFullYear()}</div>` +
        `<div class="hp-caldow" aria-hidden="true">${dows.map((x) => `<span>${escHTML(x)}</span>`).join('')}</div>` +
        `<div class="hp-caldays">${cells}</div></div>`
      )
    }
    const firsts = Array.from({ length: months }, (_, i) => new Date(cal.cursor.getFullYear(), cal.cursor.getMonth() + i, 1))
    calEl.innerHTML =
      `<div class="hp-calnav"><button type="button" class="hp-calstep hf-tap" data-step="-1" aria-label="${escAttr(t('date.prevMonth'))}"${cal.cursor <= firstOfMonth(today) ? ' disabled' : ''}>‹</button>` +
      `<button type="button" class="hp-calstep hf-tap" data-step="1" aria-label="${escAttr(t('date.nextMonth'))}">›</button></div>` +
      `<div class="hp-calmonths">${firsts.map(grid).join('')}</div><p class="hp-calhint" role="status">${escHTML(t('page.trail.pickStart'))}</p>`
  }
  function openCal() {
    cal.open = !cal.open
    calEl.hidden = !cal.open
    field.setAttribute('aria-expanded', String(cal.open))
    field.classList.toggle('is-active', cal.open)
    if (cal.open) {
      cal.cursor = firstOfMonth(st.start ? parseISO(st.start) : today)
      buildCal()
    }
  }
  function closeCal(focus) {
    if (!cal.open) return
    cal.open = false
    calEl.hidden = true
    field.setAttribute('aria-expanded', 'false')
    field.classList.remove('is-active')
    if (focus) field.focus({ preventScroll: true })
  }
  field.addEventListener('click', openCal)
  clear.addEventListener('click', () => {
    st.start = ''
    closeCal()
    draw()
    field.focus({ preventScroll: true })
  })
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
    if (d && !d.disabled) {
      st.start = d.dataset.iso
      closeCal(true)
      draw()
    }
  })
  document.addEventListener('pointerdown', (e) => {
    if (cal.open && !field.contains(e.target) && !calEl.contains(e.target)) closeCal()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cal.open) closeCal(true)
  })

  draw()
}

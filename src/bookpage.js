/* The booking page (/en/plan/book/, scripts/build_hut_pages.mjs), as C on
   the design canvas: the nights picked on a trail page, each to book on its
   own on hut-reservation.org, with what to enter there and a tick when it's
   done. The trip is the address (#t=stubaier-hoehenweg&start=…&people=…&
   rooms=…&out=…&booked=…): nothing is stored, and ticking a night only
   changes the address, so the link is the plan. Free spots come from
   availability.json; a night past its end is "not published yet", never full.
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
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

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
  const ROOM = ['bucket.dorm', 'bucket.shared', 'bucket.priv']

  const $ = (sel) => root.querySelector(sel)
  const list = $('[data-book-nights]')

  /* A trip from Plan a trip (#huts=w1,w2,…): its huts from dist/plan.json, loaded only
     for such a trip, as a trail of its own. */
  let plan = null
  const custom = (p) => {
    const ids = (p.get('huts') || '').split(',').filter((x) => plan && plan.huts[x])
    if (!ids.length) return null
    const back = new URLSearchParams(p)
    back.delete('booked')
    const nights = ids.map((id) => {
      const h = plan.huts[id]
      return { name: h.n, hr: h.hr, url: h.book, page: h.u ? `/${cfg.lang}/hut/${h.u}/` : null, photo: h.ph, phone: h.tel, email: h.em, website: h.w }
    })
    const a = nights[0].name
    const b = nights[nights.length - 1].name
    return {
      name: a === b ? a : t('page.trail.fromTo', { from: a, to: b }),
      crumb: cfg.planName,
      path: `${cfg.planPage}#${back.toString().replace(/%2C/g, ',')}`,
      nights,
      last: { to: null },
      alts: [],
    }
  }
  let planAsked = false
  const loadPlan = () => {
    if (planAsked) return
    planAsked = true
    fetch(cfg.plan)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        plan = d
        draw()
      })
      .catch(() => {})
  }

  // The trip, from the address. Anything that doesn't add up leaves the page's own text.
  const read = () => {
    const p = new URLSearchParams(location.hash.slice(1))
    if (p.get('huts')) loadPlan()
    const tr = p.get('huts') ? custom(p) : cfg.trails[p.get('t')]
    const start = /^\d{4}-\d{2}-\d{2}$/.test(p.get('start') || '') ? p.get('start') : ''
    if (!tr || !start) return null
    const people = Math.min(12, Math.max(1, Number(p.get('people')) || 2))
    const rooms = (p.get('rooms') || '').split(',').filter((r) => ['0', '1', '2'].includes(r))
    const out = new Set((p.get('out') || '').split(',').filter((x) => /^\d+$/.test(x)).map(Number))
    const keep = tr.nights.map((_, i) => i).filter((i) => !out.has(i))
    if (!keep.length) return null
    const booked = new Set((p.get('booked') || '').split(',').filter((x) => /^\d+$/.test(x)).map(Number))
    // A hut off the trail picked on the trail page instead of a night (&alt=…): night → its hut.
    const alts = new Map()
    for (const a of (p.get('alt') || '').split(',')) {
      const x = /^\d+$/.test(a) && tr.alts ? tr.alts[Number(a)] : null
      if (x && keep.includes(x.i)) alts.set(x.i, x)
    }
    return { p, tr, start, people, rooms, keep, booked, alts }
  }

  let avail = null
  fetch(cfg.avail)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      avail = d
      draw()
    })
    .catch(() => {})
  const lastNight = () => (avail && avail.generated && avail.window_days ? toISO(addDays(parseISO(avail.generated.slice(0, 10)), avail.window_days - 1)) : '')

  /* Free beds that night for the group, as C on the canvas: "8 beds free now" with the
     gauge; a night that doesn't work is a problem to sort out (burgundy edge). */
  // A night past the free beds we have: the day it goes live ("Free beds go live on 14 Mar").
  const goesLive = (iso) =>
    avail && avail.window_days
      ? t('page.trail.liveFrom', { date: new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short' }).format(addDays(parseISO(iso), -(avail.window_days - 1))) })
      : t('page.trail.notYet')
  const DASHED = '<span class="hp-bdot" aria-hidden="true"></span>'
  const WARN = '<span class="hp-warn" aria-hidden="true">!</span>'
  function freeLine(n, rec, iso, trip) {
    if (n.village) return { html: '' }
    if (!n.hr || (avail && !rec)) return { html: `${DASHED}${esc(t('page.book.notOnlineBeds'))}`, offline: true }
    if (!avail) return { html: '' }
    const last = lastNight()
    if (!last || iso > last) return { html: `${DASHED}${esc(goesLive(iso))}` }
    const a = bedsOn(rec, iso)
    if (!a) return { html: `${WARN}${esc(t('page.trail.closed'))}`, problem: t('page.book.closedMsg') }
    const all = totalOf(a)
    const k = trip.rooms.length ? trip.rooms.reduce((s, r) => s + a[Number(r)], 0) : all
    if (all <= 0 || k <= 0) return { html: `${WARN}${esc(t(all <= 0 ? 'avail.full' : 'page.trail.noneInRooms'))}`, problem: t('page.book.fullMsg') }
    const key = isWinterNight(rec, iso) ? 'page.trail.winterSpots' : 'page.book.freeNow'
    return {
      html: `${k < trip.people ? WARN : gauge(k, 11)}${esc(t(key, { count: k, n: nf(k) }))}`,
      problem: k < trip.people ? t('page.book.short', { n: nf(k), people: nf(trip.people) }) : null,
    }
  }

  /* A night at a hut that isn't on hut-reservation.org (C2 on the canvas): Call and/or
     "Email the hut" (the email has the date and the group in it), what to ask for, its
     email address and website. */
  const longDate = (d) => new Intl.DateTimeFormat(cfg.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d)
  const mailOf = (n, when, peopleText) =>
    `mailto:${n.email}?subject=${encodeURIComponent(t('page.book.mailSubject', { date: when }))}&body=${encodeURIComponent(t('page.book.mailBody', { date: when, people: peopleText }))}`
  const ICON = {
    phone: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>',
    mail: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
    check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12l5 5 9-10"/></svg>',
    hut: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 20h18M5 20v-8l7-6 7 6v8"/><path d="M10 20v-5h4v5"/></svg>',
  }
  const tel = (p) => `tel:${p.replace(/\s/g, '')}`

  function nightHTML(n, i, k, trip, start) {
    const date = addDays(start, k)
    const iso = toISO(date)
    const rec = n.hr && avail && avail.huts ? avail.huts[n.hr] || null : null
    const f = freeLine(n, rec, iso, trip)
    const done = trip.booked.has(i)
    const peopleText = t('page.book.people', { count: trip.people, n: nf(trip.people) })
    const when = longDate(date)
    const rooms = trip.rooms.map((r) => t(ROOM[Number(r)])).join(', ')
    const ask = [t('page.book.ask', { date: when, people: peopleText }), rooms].filter(Boolean).join(' · ')
    const offline = !n.url && !n.village
    const problem = !done && f.problem
    // The price line: online, the hut's page (hut-reservation.org shows the prices); not online, its website.
    const price = n.village ? '' : offline ? (n.website ? `<a href="${esc(n.website)}" target="_blank" rel="noopener">${esc(t('page.book.pricesSite'))}</a>` : '') : n.page ? `<a href="${esc(n.page)}">${esc(t('page.book.pricesPage'))}</a>` : ''
    let act = ''
    if (done) act = `<span class="hp-bpill">${ICON.check}${esc(t('page.book.booked'))}</span>`
    else if (n.url) act = `<a class="hp-btn hp-bbtn" href="${esc(n.url)}" target="_blank" rel="noopener">${esc(t('page.book.bookOn'))}</a>`
    else if (n.village && n.stay) act = `<a class="hp-btn hp-bbtn" href="${esc(n.stay)}" target="_blank" rel="noopener">${esc(t('page.book.stay'))}</a>`
    else if (offline)
      act =
        (n.phone ? `<a class="hp-btn hp-bbtn" href="${esc(tel(n.phone))}">${ICON.phone}${esc(t('page.book.call', { phone: n.phone }))}</a>` : '') +
        (n.email ? `<a class="${n.phone ? 'hp-btn-line' : 'hp-btn'} hp-bbtn" href="${esc(mailOf(n, when, peopleText))}">${ICON.mail}${esc(t('page.book.emailBtn'))}</a>` : '')
    let below = ''
    if (!done && n.url && !problem) below = `<p class="hp-bnight-enter">${esc(t('page.book.enter'))} <b>${esc(ask)}</b></p>`
    if (!done && n.village) below = `<p class="hp-bnight-enter">${esc(t('page.book.village'))}</p>`
    if (!done && offline) {
      const how = n.phone && n.email ? 'page.book.howBoth' : n.phone ? 'page.book.howCall' : n.email ? 'page.book.howEmail' : 'page.book.howWeb'
      const extra = [n.email ? `<span>${esc(t('page.book.emailLine', { email: n.email }))}</span>` : '', n.website ? `<a href="${esc(n.website)}" target="_blank" rel="noopener">${esc(t('page.book.websiteLink'))}</a>` : ''].filter(Boolean).join('')
      below = `<div class="hp-bnight-how"><p>${esc(t(how))} <b>${esc(ask)}</b></p>${extra ? `<p class="hp-book-contact">${extra}</p>` : ''}</div>`
    }
    // A night that no longer works: say so, the hut's number, and the way back to change the plan.
    if (problem)
      below =
        `<div class="hp-bproblem" role="status"><p class="hp-bproblem-h">${esc(f.problem)}</p>` +
        (n.phone ? `<p>${esc(t('page.book.askHut'))} <a href="${esc(tel(n.phone))}">${esc(n.phone)}</a></p>` : '') +
        `<a class="hp-btn-line hf-tap-min" href="${esc(trip.tr.path)}">${esc(t('page.book.change'))}</a></div>`
    return (
      `<li class="hp-bnight${problem ? ' is-problem' : ''}${done ? ' is-booked' : ''}">` +
      `<div class="hp-bnight-row">` +
      (n.photo ? `<img class="hp-bnight-img" src="${esc(n.photo)}" alt="" width="72" height="54" loading="lazy" decoding="async">` : `<span class="hp-bnight-img is-none">${ICON.hut}</span>`) +
      `<div class="hp-bnight-text"><p class="hp-bnight-when">${esc(t('page.book.night', { n: nf(k + 1), date: day(date) }))}</p>` +
      `<h3 class="hp-bnight-hut">${n.page ? `<a href="${esc(n.page)}">${esc(n.name)}</a>` : esc(n.name)}</h3>` +
      `<p class="hp-bnight-meta">${f.html ? `<span class="hp-bnight-beds">${f.html}</span>` : ''}${price ? `<span>${price}</span>` : ''}</p></div>` +
      (act ? `<div class="hp-bnight-act">${act}</div>` : '') +
      `</div>` +
      below +
      `<label class="hp-bookmark"><input type="checkbox" data-booked="${i}"${done ? ' checked' : ''}> ${esc(t('page.book.mark'))}</label>` +
      `</li>`
    )
  }

  function draw() {
    const trip = read()
    $('[data-book-empty]').hidden = !!trip
    $('[data-book-list]').hidden = !trip
    $('[data-book-actions]').hidden = !trip
    if (!trip) return
    const { tr, keep, booked, alts } = trip
    trip.tr = tr
    const start = parseISO(trip.start)
    const crumb = $('[data-book-crumb]')
    crumb.hidden = false
    crumb.innerHTML = `<a href="${esc(tr.path)}">${esc(tr.crumb || tr.name)}</a>`
    $('[data-book-h1]').textContent = t('page.book.h1', { name: tr.name })
    const peopleText = t('page.book.people', { count: trip.people, n: nf(trip.people) })
    const range = new Intl.DateTimeFormat(cfg.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    $('[data-book-meta]').textContent = t('page.book.meta2', {
      dates: range.formatRange ? range.formatRange(start, addDays(start, keep.length)) : `${day(start)} – ${day(addDays(start, keep.length))}`,
      nights: t('date.nights', { count: keep.length, n: nf(keep.length) }),
      people: peopleText,
    })
    list.innerHTML = keep.map((i, k) => nightHTML(alts.get(i) || tr.nights[i], i, k, trip, start)).join('')
    // The walk out after the last night: the trail's last stage, or the last hut's way down.
    const lastI = keep[keep.length - 1]
    const outEl = $('[data-book-out]')
    const endDate = day(addDays(start, keep.length))
    const lastHut = alts.get(lastI) || tr.nights[lastI]
    outEl.hidden = false
    if (alts.has(lastI) && lastHut.place) outEl.textContent = t('page.book.walkOut', { date: endDate, hut: lastHut.name, to: lastHut.place, t: lastHut.out })
    else if (alts.has(lastI)) outEl.hidden = true
    else if (lastI === tr.nights.length - 1 && tr.last.to) outEl.textContent = t('page.book.walkOut', { date: endDate, hut: lastHut.name, to: tr.last.to, t: tr.last.t })
    else if (lastHut.way) outEl.textContent = t('page.book.wayDown', { date: endDate, hut: lastHut.name, from: lastHut.way.from, km: nf(lastHut.way.km) })
    else outEl.hidden = true
    const k = keep.filter((i) => booked.has(i)).length
    const progress = t('page.book.progress', { k: nf(k), n: nf(keep.length) })
    $('[data-book-progress]').textContent = progress
    const bar = $('[data-book-bar]')
    bar.setAttribute('aria-label', progress)
    bar.style.gridTemplateColumns = `repeat(${keep.length}, minmax(0, 1fr))`
    bar.innerHTML = keep.map((i) => `<span${booked.has(i) ? ' class="is-on"' : ''}></span>`).join('')
    const problems = list.querySelectorAll('.hp-bnight.is-problem').length
    $('[data-book-todo]').textContent =
      k === keep.length ? t('page.book.allBooked') : t(problems ? 'page.book.toBookFix' : 'page.book.toBook', { count: problems || keep.length - k, n: nf(keep.length - k) })
    if (avail && avail.generated) {
      const time = new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(avail.generated))
      $('[data-book-asof]').textContent = `${t('page.book.saved2')} ${t('page.trail.checked', { time })}`
    }
  }

  /* Add to calendar: one all-day event per night, with the booking link or the hut's
     number, as a .ics file made here (nothing is sent anywhere). */
  const ics = $('[data-ics]')
  ics.addEventListener('click', () => {
    const trip = read()
    if (!trip) return
    const start = parseISO(trip.start)
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    const d8 = (d) => toISO(d).replace(/-/g, '')
    const clean = (x) => String(x).replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')
    const ev = trip.keep.map((i, k) => {
      const n = trip.alts.get(i) || trip.tr.nights[i]
      const d = addDays(start, k)
      const what = n.url || (n.phone ? n.phone : '') || n.website || ''
      return ['BEGIN:VEVENT', `UID:${trip.start}-${k}-${i}@hutfinder.at`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d8(d)}`, `DTEND;VALUE=DATE:${d8(addDays(d, 1))}`,
        `SUMMARY:${clean(t('page.book.icsNight', { n: k + 1, hut: n.name }))}`, what ? `DESCRIPTION:${clean(what)}` : '', 'END:VEVENT'].filter(Boolean).join('\r\n')
    })
    const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Huettenfinder//Trip//EN', ...ev, 'END:VCALENDAR'].join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/calendar' }))
    a.download = `${t('page.book.icsFile')}.ics`
    document.body.appendChild(a)
    a.click()
    setTimeout(() => {
      URL.revokeObjectURL(a.href)
      a.remove()
    }, 1000)
  })

  // Ticking a night as booked changes only the address.
  list.addEventListener('change', (e) => {
    const box = e.target.closest('[data-booked]')
    if (!box) return
    const trip = read()
    if (!trip) return
    const i = Number(box.dataset.booked)
    if (box.checked) trip.booked.add(i)
    else trip.booked.delete(i)
    if (trip.booked.size) trip.p.set('booked', [...trip.booked].sort((a, b) => a - b).join(','))
    else trip.p.delete('booked')
    history.replaceState(null, '', `${location.pathname}#${trip.p.toString().replace(/%2C/g, ',')}`)
    draw()
    list.querySelector(`[data-booked="${i}"]`)?.focus()
  })
  const copy = $('[data-copy]')
  copy.addEventListener('click', () => {
    const label = copy.querySelector('span')
    const done = () => {
      label.textContent = t('page.book.copied')
      setTimeout(() => (label.textContent = t('page.book.copy')), 2000)
    }
    if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, () => {})
  })
  window.addEventListener('hashchange', draw)
  draw()
}

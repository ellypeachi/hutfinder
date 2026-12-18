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
      return { name: h.n, hr: h.hr, url: h.book, page: h.u ? `/${cfg.lang}/hut/${h.u}/` : null, phone: h.tel, email: h.em, website: h.w }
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
  if (/(^|[#&])huts=/.test(location.hash)) {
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

  function freeLine(n, rec, iso, trip) {
    if (n.village) return { html: esc(n.village), short: false }
    if (!n.hr) return { html: esc(t('page.trail.notOnline')), short: false }
    if (!avail) return { html: '', short: false }
    const last = lastNight()
    if (!rec) return { html: esc(t('page.trail.notOnline')), short: false }
    if (!last || iso > last) return { html: esc(t('page.trail.notYet')), short: false }
    const a = bedsOn(rec, iso)
    if (!a) return { html: esc(t('page.trail.closed')), short: true, msg: 'page.book.closedMsg', free: 0 }
    const all = totalOf(a)
    const k = trip.rooms.length ? trip.rooms.reduce((s, r) => s + a[Number(r)], 0) : all
    if (all <= 0) return { html: `${gauge(0, 11)} ${esc(t('avail.full'))}`, short: true, msg: 'page.book.fullMsg', free: 0 }
    if (k <= 0) return { html: `${gauge(0, 11)} ${esc(t('page.trail.noneInRooms'))}`, short: true, msg: 'page.book.fullMsg', free: 0 }
    const key = k < trip.people ? 'page.trail.only' : isWinterNight(rec, iso) ? 'page.trail.winterSpots' : 'page.trail.spots'
    return { html: `${gauge(k, 11)} ${esc(t(key, { count: k, n: nf(k) }))}`, short: k < trip.people, msg: 'page.book.short', free: k }
  }

  /* A night at a hut that isn't on hut-reservation.org (C2 on the canvas): Call and/or
     "Email the hut" (the email has the date and the group in it), what to ask for, its
     email address and website. */
  const longDate = (d) => new Intl.DateTimeFormat(cfg.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d)
  function contactHTML(n, date, peopleText) {
    const when = longDate(date)
    const ask = t('page.book.ask', { date: when, people: peopleText })
    const how = n.phone && n.email ? 'page.book.howBoth' : n.phone ? 'page.book.howCall' : n.email ? 'page.book.howEmail' : 'page.book.howWeb'
    const mail = n.email
      ? `mailto:${n.email}?subject=${encodeURIComponent(t('page.book.mailSubject', { date: when }))}&body=${encodeURIComponent(t('page.book.mailBody', { date: when, people: peopleText }))}`
      : null
    const btns =
      (n.phone ? `<a class="hp-btn hf-tap-min" href="tel:${esc(n.phone.replace(/\s/g, ''))}">${esc(t('page.book.call', { phone: n.phone }))}</a>` : '') +
      (mail ? `<a class="${n.phone ? 'hp-btn-line' : 'hp-btn'} hf-tap-min" href="${esc(mail)}">${esc(t('page.book.emailBtn'))}</a>` : '')
    const extra = [n.email ? `<span>${esc(t('page.book.emailLine', { email: n.email }))}</span>` : '', n.website ? `<a href="${esc(n.website)}" target="_blank" rel="noopener">${esc(t('page.book.websiteLink'))}</a>` : ''].filter(Boolean).join('')
    return (
      (btns ? `<div class="hp-book-btns">${btns}</div>` : '') +
      `<p class="hp-book-enter">${esc(t(how))} <b>${esc(ask)}</b></p>` +
      (extra ? `<p class="hp-book-contact">${extra}</p>` : '')
    )
  }

  function draw() {
    const trip = read()
    $('[data-book-empty]').hidden = !!trip
    $('[data-book-list]').hidden = !trip
    $('[data-copy]').hidden = !trip
    if (!trip) return
    const { tr, keep, booked, alts } = trip
    const start = parseISO(trip.start)
    const crumb = $('[data-book-crumb]')
    crumb.hidden = false
    crumb.innerHTML = `<a href="${esc(tr.path)}">${esc(tr.crumb || tr.name)}</a>`
    $('[data-book-h1]').textContent = t('page.book.h1', { name: tr.name })
    const peopleText = t('page.book.people', { count: trip.people, n: nf(trip.people) })
    $('[data-book-meta]').textContent = t('page.book.meta', {
      from: day(start),
      to: day(addDays(start, keep.length)),
      nights: t('date.nights', { count: keep.length, n: nf(keep.length) }),
      people: peopleText,
    })
    const roomsText = trip.rooms.map((r) => t(ROOM[Number(r)])).join(', ')
    list.innerHTML = keep
      .map((i, k) => {
        const n = alts.get(i) || tr.nights[i]
        const date = addDays(start, k)
        const iso = toISO(date)
        const rec = n.hr && avail && avail.huts ? avail.huts[n.hr] || null : null
        const f = freeLine(n, rec, iso, trip)
        const done = booked.has(i)
        const enter = [t('page.book.enterLine', { date: day(date), people: peopleText }), roomsText].filter(Boolean).join(' · ')
        return (
          `<li class="hp-night hp-booknight${done ? ' is-booked' : ''}${k === 0 ? ' is-first' : ''}${k === keep.length - 1 ? ' is-last' : ''}">` +
          `<span class="hp-num" aria-hidden="true">${nf(k + 1)}</span>` +
          `<div class="hp-night-text"><p class="hp-stage-n">${esc(t('page.book.night', { n: nf(k + 1), date: day(date) }))}</p>` +
          `<h3 class="hp-stage-name">${n.page ? `<a href="${esc(n.page)}">${esc(n.name)}</a>` : esc(n.name)}</h3>` +
          (f.html ? `<p class="hp-stop-free">${f.html}</p>` : '') +
          `</div>` +
          `<div class="hp-bookcard">` +
          (done
            ? `<p class="hp-booked-line">✓ ${esc(t('page.book.booked'))}</p>`
            : n.url
              ? `<a class="hp-btn" href="${esc(n.url)}" target="_blank" rel="noopener">${esc(t('page.book.bookOn'))}</a>` +
                `<p class="hp-book-enter"><b>${esc(t('page.book.enter'))}</b> ${esc(enter)}</p>`
              : n.village
                ? `<p class="hp-book-enter">${esc(t('page.book.village'))}</p>`
                : contactHTML(n, date, peopleText)) +
          (!done && f.short ? `<p class="hp-book-short">${esc(t(f.msg, { n: nf(f.free || 0), people: nf(trip.people) }))}</p>` : '') +
          (!done && f.short && n.url && n.phone ? `<a class="hp-btn-line hf-tap-min" href="tel:${esc(n.phone.replace(/\s/g, ''))}">${esc(t('page.book.call', { phone: n.phone }))}</a>` : '') +
          (!done && n.stay ? ` <a class="hp-btn-line hf-tap-min" href="${esc(n.stay)}" target="_blank" rel="noopener">${esc(t('page.book.stay'))}</a>` : '') +
          `<label class="hp-bookmark"><input type="checkbox" data-booked="${i}"${done ? ' checked' : ''}> ${esc(t('page.book.mark'))}</label>` +
          `</div></li>`
        )
      })
      .join('')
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
    $('[data-book-progress]').textContent = t('page.book.progress', { k: nf(keep.filter((i) => booked.has(i)).length), n: nf(keep.length) })
    if (avail && avail.generated) {
      const time = new Intl.DateTimeFormat(cfg.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(avail.generated))
      $('[data-book-asof]').textContent = `${t('page.book.saved')} ${t('page.trail.checked', { time })}`
    }
  }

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
    const done = () => {
      copy.textContent = t('page.book.copied')
      setTimeout(() => (copy.textContent = t('page.book.copy')), 2000)
    }
    if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, () => {})
  })
  window.addEventListener('hashchange', draw)
  draw()
}

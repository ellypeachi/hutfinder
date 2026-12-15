// The map on a hut page: the hut and the huts nearby, on the same tiles as the
// app (basemap.at inside Austria, OpenStreetMap under it; privacy/index.html
// names both). Loaded by src/hutpage.js when the map comes near the screen.
import 'leaflet/dist/leaflet.css'
import './map.css'
import L from 'leaflet'
import { AustriaTiles } from './AustriaTiles.js'

const AT_BOUNDS = [
  [46.35877, 8.782379],
  [49.037872, 17.189532],
]
const WORLD_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const WORLD_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
const AUSTRIA_URL = 'https://mapsneu.wien.gv.at/basemap/geolandbasemap/normal/google3857/{z}/{y}/{x}.png'
// The same map as 512px tiles for high-DPI screens; see AustriaTiles.js.
const AUSTRIA_SHARP_URL = 'https://mapsneu.wien.gv.at/basemap/bmaphidpi/normal/google3857/{z}/{y}/{x}.jpeg'
// Required by basemap.at's CC BY licence.
const AUSTRIA_ATTR = 'Datenquelle: <a href="https://basemap.at" target="_blank" rel="noopener">basemap.at</a>'

const token = (name, fallback) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

export function init(box) {
  const data = JSON.parse(box.querySelector('script[type="application/json"]').textContent)
  const el = box.querySelector('.hp-map')
  const pin = token('--map-pin', '#35648F')
  const muted = token('--map-pin-muted', '#9C8B7D')
  const ink = token('--ink', '#3A2A20')

  /* On the page the map stays still under a scrolling finger or wheel, so it
     never traps the scroll; expanded, it moves like any map. */
  const map = L.map(el, {
    preferCanvas: true,
    zoomControl: false,
    scrollWheelZoom: false,
    dragging: !L.Browser.mobile,
    attributionControl: true,
  })
  L.tileLayer(WORLD_URL, { attribution: WORLD_ATTR, maxZoom: 19 }).addTo(map)
  const austriaOptions = { attribution: AUSTRIA_ATTR, maxZoom: 19, bounds: AT_BOUNDS }
  const austria = L.Browser.retina
    ? new AustriaTiles(AUSTRIA_SHARP_URL, AUSTRIA_URL, austriaOptions)
    : L.tileLayer(AUSTRIA_URL, austriaOptions)
  austria.addTo(map)
  // A trail page has A2's + and − at the top right.
  L.control.zoom({ position: data.trail ? 'topright' : 'bottomright' }).addTo(map)

  // A trail page (/en/hikes/<slug>/): its huts, numbered by stage, with no hut of its own.
  const all = data.trail ? [...data.trail] : [data.self, ...data.near]
  let placeNames = null
  if (data.trail) {
    // The trail itself, from OpenStreetMap's route (data/trail_geo.json), under the pins:
    // as A2, a solid blue line on a white edge, so it stands off the map's own paths.
    const pts = data.line ? decodeLine(data.line) : []
    if (pts.length) {
      const line = { interactive: false, lineJoin: 'round', lineCap: 'round' }
      L.polyline(pts, { ...line, color: '#fff', weight: 9, opacity: 1 }).addTo(map)
      L.polyline(pts, { ...line, color: pin, weight: 4.5, opacity: 1 }).addTo(map)
      all.push(...pts.filter((_, i) => i % 20 === 0).map(([lat, lng]) => ({ lat, lng })))
    }
    const pins = data.trail.map((h) => {
      const m = L.marker([h.lat, h.lng], {
        icon: L.divIcon({ className: 'hp-trailpin', html: String(h.n), iconSize: [24, 24] }),
        keyboard: false,
      }).addTo(map)
      return { h, m }
    })

    /* As A2, a hut's card on the map: hover a pin (tap on a phone) for its photo, the
       night and date, height and club, and the walk there; a click keeps it open, with
       the hut page. The night, date and walk come from the planner (src/trailpage.js),
       which also marks the nights that don't work, the huts taken out, and the
       walks on past a full hut it suggests, as a dotted line. */
    const tip = document.createElement('div')
    tip.className = 'hp-maptip'
    tip.hidden = true
    map.getContainer().appendChild(tip)
    L.DomEvent.disableClickPropagation(tip)
    let tipAt = -1
    let pinned = false
    const place = () => {
      if (tipAt === -1) return
      const m = typeof tipAt === 'string' ? altPins[Number(tipAt.slice(1))] : pins[tipAt].m
      const p = map.latLngToContainerPoint(m.getLatLng())
      const size = map.getSize()
      const w = tip.offsetWidth
      const h = tip.offsetHeight
      const x = Math.min(size.x - w - 8, Math.max(8, p.x - w / 2))
      const y = p.y - h - 18 >= 8 ? p.y - h - 18 : p.y + 18
      tip.style.left = `${x}px`
      tip.style.top = `${y}px`
    }
    /* A hut off the trail the planner suggests, on the map only while it does: an open pin
       with a dashed ring, or, once it's picked for a night, a pin with the night's number. */
    const altIcon = (n) => L.divIcon(n ? { className: 'hp-trailpin', html: escapeHtml(n), iconSize: [24, 24] } : { className: 'hp-trailpin is-alt', html: '', iconSize: [18, 18] })
    const altShown = []
    // Their names are placed with the trail's (placeNames, below), so none covers another.
    const altPins = (data.alts || []).map((h) => L.marker([h.lat, h.lng], { icon: altIcon(''), keyboard: false }))
    const showTip = (i, keep) => {
      const alt = typeof i === 'string'
      const h = alt ? data.alts[Number(i.slice(1))] : data.trail[i]
      const nt = alt ? ((window.hpTrip && window.hpTrip.altHuts) || []).find((a) => `a${a.ai}` === i) || {} : (window.hpTrip && window.hpTrip.nights[i]) || {}
      tip.innerHTML =
        (h.img ? `<img src="${escapeHtml(h.img)}" alt="" width="72" height="54">` : '') +
        `<div>${nt.label ? `<p class="hp-maptip-k">${escapeHtml(nt.label)}</p>` : ''}<p class="hp-maptip-n">${escapeHtml(h.name)}</p>` +
        (h.meta ? `<p class="hp-maptip-m">${escapeHtml(h.meta)}</p>` : '') +
        (nt.walk ? `<p>${escapeHtml(nt.walk)}</p>` : '') +
        (keep && h.url ? `<a href="${escapeHtml(h.url)}">${escapeHtml(data.hutPage)}&nbsp;›</a>` : '') +
        `</div>`
      tip.hidden = false
      tipAt = i
      pinned = !!keep
      place()
    }
    const hideTip = () => {
      tip.hidden = true
      tipAt = -1
      pinned = false
    }
    /* Hover shows the card where there's a mouse; a click or tap keeps it open. On a touch
       screen there's no hover: a phone that saw the card appear on its pretend hover would
       drop the tap, so there the tap alone opens it. A hut's name label opens it too, as
       it's the bigger thing to tap. */
    const hover = window.matchMedia('(hover: hover)').matches
    const toggle = (i) => (pinned && tipAt === i ? hideTip() : showTip(i, true))
    const wire = (m, i) => {
      if (hover) {
        m.on('mouseover', () => !pinned && showTip(i))
        m.on('mouseout', () => !pinned && hideTip())
      }
      m.on('click', () => toggle(i))
    }
    pins.forEach(({ m }, i) => wire(m, i))
    altPins.forEach((m, ai) => wire(m, `a${ai}`))
    const tapName = (m, i) => {
      const el = m.getTooltip() && m.getTooltip().getElement()
      if (!el || el.dataset.tap) return
      el.dataset.tap = '1'
      L.DomEvent.disableClickPropagation(el)
      L.DomEvent.on(el, 'click', () => toggle(i))
    }
    map.on('click', hideTip)
    map.on('move zoom', place)

    // The planner's marks: nights that don't work, huts taken out, walks on past suggested.
    const nearest = (h) => {
      let best = 0
      let bd = Infinity
      pts.forEach(([la, ln], k) => {
        const dd = (la - h.lat) ** 2 + ((ln - h.lng) * Math.cos((la * Math.PI) / 180)) ** 2
        if (dd < bd) {
          bd = dd
          best = k
        }
      })
      return best
    }
    const onLine = data.trail.map((h) => (pts.length ? nearest(h) : -1))
    const alts = L.layerGroup().addTo(map)
    const mark = () => {
      const s = window.hpTrip
      if (!s) return
      pins.forEach(({ m }, i) => {
        const el = m.getElement()
        const nt = s.nights[i] || {}
        if (!el) return
        el.classList.toggle('is-bad', !!nt.bad)
        el.classList.toggle('is-out', !!nt.out)
        el.textContent = nt.bad ? '!' : String(data.trail[i].n)
      })
      alts.clearLayers()
      for (const [a, b] of s.alts || []) {
        if (onLine[a] < 0 || onLine[b] < 0) continue
        const seg = pts.slice(Math.min(onLine[a], onLine[b]), Math.max(onLine[a], onLine[b]) + 1)
        L.polyline(seg, { interactive: false, color: '#fff', weight: 8, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(alts)
        L.polyline(seg, { interactive: false, color: '#A5560E', weight: 4, dashArray: '1 8', lineCap: 'round', lineJoin: 'round' }).addTo(alts)
      }
      const shown = new Map((s.altHuts || []).map((a) => [a.ai, a]))
      altPins.forEach((m, ai) => {
        const a = shown.get(ai)
        if (!a) return m.remove()
        const n = a.bad ? '!' : a.n || ''
        if (altShown[ai] !== n) {
          m.setIcon(altIcon(n))
          altShown[ai] = n
        }
        m.addTo(map)
        m.getElement()?.classList.toggle('is-bad', !!a.bad)
      })
      if (placeNames) placeNames()
      if (tipAt !== -1) showTip(tipAt, pinned)
    }
    document.addEventListener('hp-trip', mark)
    mark()
    /* Huts a short walk apart sit close on the map: each name goes on the
       first side of its pin (right, left, below, above) where it covers no
       other pin or name, worked out again at every zoom. Where the full name
       fits nowhere, it goes without "Hütte" (Sulzenau, Nürnberger); where that
       fits nowhere either, the pin keeps its number and shows the name on
       hover or tap, as the list beside the map has it by the same number. */
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = '12px Figtree, system-ui, sans-serif'
    const shortName = (name) => name.replace(/[- ]?[Hh]ütte$/, '')
    placeNames = () => {
      const pt = (m) => map.latLngToContainerPoint(m.getLatLng())
      // The trail's pins and the huts off it that are on the map now.
      const alts = altPins.map((m, ai) => [m, ai]).filter(([m]) => map.hasLayer(m))
      const taken = [...pins.map(({ m }) => m), ...alts.map(([m]) => m)].map((m) => {
        const p = pt(m)
        return [p.x - 13, p.y - 13, p.x + 13, p.y + 13]
      })
      // Inside the map, clear of the zoom buttons (top right) and the credits along the foot.
      const size = map.getSize()
      taken.push([size.x - 56, 0, size.x, 92])
      const inside = (r) => r[0] >= 4 && r[1] >= 4 && r[2] <= size.x - 4 && r[3] <= size.y - 24
      // A pixel's touch is no clash.
      const clear = (r) => inside(r) && !taken.some((b) => r[0] < b[2] - 1 && r[2] > b[0] + 1 && r[1] < b[3] - 1 && r[3] > b[1] + 1)
      const sides = (p, w) => {
        const hh = 24
        return [
          ['right', [12, 0], [p.x + 14, p.y - hh / 2, p.x + 14 + w, p.y + hh / 2]],
          ['left', [-12, 0], [p.x - 14 - w, p.y - hh / 2, p.x - 14, p.y + hh / 2]],
          ['bottom', [0, 12], [p.x - w / 2, p.y + 14, p.x + w / 2, p.y + 14 + hh]],
          ['top', [0, -12], [p.x - w / 2, p.y - 14 - hh, p.x + w / 2, p.y - 14]],
        ]
      }
      const name = (m, h, key) => {
        const p = pt(m)
        let label = h.name
        let pick = sides(p, ctx.measureText(label).width + 16).find((sd) => clear(sd[2]))
        if (!pick && shortName(h.name) !== h.name) {
          label = shortName(h.name)
          pick = sides(p, ctx.measureText(label).width + 16).find((sd) => clear(sd[2]))
        }
        m.unbindTooltip()
        if (!pick) {
          m.bindTooltip(escapeHtml(h.name), { direction: 'top', offset: [0, -12] })
          return
        }
        const [direction, offset, box] = pick
        taken.push(box)
        // As A2: the name on a small white label.
        m.bindTooltip(escapeHtml(label), { permanent: true, direction, offset, className: 'hp-traillabel' })
        tapName(m, key)
      }
      pins.forEach(({ h, m }, i) => name(m, h, i))
      alts.forEach(([m, ai]) => name(m, data.alts[ai], `a${ai}`))
    }
    map.on('zoomend', placeNames)
  }
  for (const h of data.trail ? [] : data.near) {
    const m = L.circleMarker([h.lat, h.lng], {
      radius: h.bookable ? 6 : 5,
      color: '#fff',
      weight: 1,
      fillColor: h.bookable ? pin : muted,
      fillOpacity: 1,
    })
      .bindTooltip(h.name, { permanent: true, direction: 'right', offset: [6, 0] })
      .addTo(map)
    if (h.url) m.on('click', () => (location.href = h.url))
  }
  if (data.self) {
    L.circleMarker([data.self.lat, data.self.lng], {
      radius: 22,
      stroke: false,
      fillColor: pin,
      fillOpacity: 0.25,
      interactive: false,
    }).addTo(map)
    L.circleMarker([data.self.lat, data.self.lng], {
      radius: 8,
      color: '#fff',
      weight: 2,
      fillColor: pin,
      fillOpacity: 1,
    })
      .bindTooltip(`<b style="color:${ink}">${escapeHtml(data.self.name)}</b>`, {
        permanent: true,
        direction: 'right',
        offset: [10, 0],
      })
      .addTo(map)
  }

  // Room on the right for the names, which sit to the right of their pins.
  // A trail's names go on any side, so it gets the same room all round.
  const fit = () =>
    map.fitBounds(
      L.latLngBounds(all.map((h) => [h.lat, h.lng])),
      data.trail ? { padding: [48, 48], maxZoom: 13 } : { paddingTopLeft: [40, 56], paddingBottomRight: [150, 40], maxZoom: 13 },
    )
  fit()
  if (placeNames) placeNames()

  /* Expand: the same map, full screen. Everything else on the page goes
     inert while it is open, Escape closes it, and focus returns to the
     button that opened it. */
  const close = box.querySelector('.hp-map-close')
  let opener = null
  let inerted = []
  const setOpen = (open) => {
    box.classList.toggle('is-open', open)
    // Lifts the map's column above the page while open (a trail page's map column is sticky).
    document.documentElement.classList.toggle('hp-map-open', open)
    close.hidden = !open
    if (open) {
      inerted = []
      for (let n = box; n && n !== document.body; n = n.parentElement) {
        for (const sib of n.parentElement.children) {
          if (sib !== n && !sib.inert) {
            sib.inert = true
            inerted.push(sib)
          }
        }
      }
      map.scrollWheelZoom.enable()
      map.dragging.enable()
      document.documentElement.style.overflow = 'hidden'
    } else {
      inerted.forEach((n) => (n.inert = false))
      map.scrollWheelZoom.disable()
      if (L.Browser.mobile) map.dragging.disable()
      document.documentElement.style.overflow = ''
    }
    map.invalidateSize()
    fit()
    if (placeNames) placeNames()
  }
  close.addEventListener('click', () => {
    setOpen(false)
    opener?.focus()
  })
  const FOCUSABLE = 'a[href], button:not([disabled]):not([hidden]), [tabindex]:not([tabindex="-1"])'
  document.addEventListener('keydown', (e) => {
    if (!box.classList.contains('is-open')) return
    if (e.key === 'Escape') {
      setOpen(false)
      opener?.focus()
    } else if (e.key === 'Tab') {
      // Tab cycles inside the open map instead of leaving for the browser bar.
      const items = [...box.querySelectorAll(FOCUSABLE)]
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  })

  return {
    open(from) {
      opener = from
      setOpen(true)
      close.focus()
    },
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

// An encoded polyline (precision 5) as [lat, lng] points.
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

/* Plan a trip's map (/en/plan/, B3 on the design canvas), on the same tiles
   as the app and the hut pages (basemap.at inside Austria, OpenStreetMap
   under it; privacy/index.html names both). It draws what src/planpage.js
   says (window.hpPlan, the 'hp-plan' event): the trip as a solid blue line
   with numbered pins, and from the last night's hut a dashed line to each
   hut a day's walk away, an open pin at its end. Hover a pin (tap on a
   phone) for the hut's card; on a hut that could be the next night the card
   has "Add night N". Drag to move, + and − to zoom, "Show whole trip" to
   fit it again. Loaded by src/hutpage.js. */
import 'leaflet/dist/leaflet.css'
import './map.css'
import L from 'leaflet'
import { AustriaTiles } from './AustriaTiles.js'

const AT_BOUNDS = [
  [46.35877, 8.782379],
  [49.037872, 17.189532],
]
const WORLD_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const WORLD_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
const AUSTRIA_URL = 'https://mapsneu.wien.gv.at/basemap/geolandbasemap/normal/google3857/{z}/{y}/{x}.png'
const AUSTRIA_SHARP_URL = 'https://mapsneu.wien.gv.at/basemap/bmaphidpi/normal/google3857/{z}/{y}/{x}.jpeg'
const AUSTRIA_ATTR = 'Datenquelle: <a href="https://basemap.at" target="_blank" rel="noopener">basemap.at</a>'

const token = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const shortName = (name) => name.replace(/[- ]?[Hh]ütte$/, '')

export function init(box) {
  const data = JSON.parse(box.querySelector('script[type="application/json"]').textContent)
  const el = box.querySelector('.hp-map')
  const pin = token('--map-pin', '#35648F')
  const map = L.map(el, { preferCanvas: false, zoomControl: false, scrollWheelZoom: false, dragging: true, attributionControl: true })
  L.tileLayer(WORLD_URL, { attribution: WORLD_ATTR, maxZoom: 19 }).addTo(map)
  const austriaOptions = { attribution: AUSTRIA_ATTR, maxZoom: 19, bounds: AT_BOUNDS }
  ;(L.Browser.retina ? new AustriaTiles(AUSTRIA_SHARP_URL, AUSTRIA_URL, austriaOptions) : L.tileLayer(AUSTRIA_URL, austriaOptions)).addTo(map)
  L.control.zoom({ position: 'topright' }).addTo(map)
  map.setView([47.25, 12.4], 8)

  const dashes = L.layerGroup().addTo(map)
  const lines = L.layerGroup().addTo(map)
  const pins = L.layerGroup().addTo(map)
  let marks = [] // { id, m, kind: 'night'|'opt', i }
  let dashOf = new Map()
  let fitKey = ''

  /* The card: the hut's photo, height and club, the night and the walk there, its
     free spots; for a hut that could be the next night, "Add night N". */
  const tip = document.createElement('div')
  tip.className = 'hp-maptip'
  tip.hidden = true
  map.getContainer().appendChild(tip)
  L.DomEvent.disableClickPropagation(tip)
  L.DomEvent.disableScrollPropagation(tip)
  let tipAt = null
  let pinned = false
  const place = () => {
    if (!tipAt) return
    const p = map.latLngToContainerPoint(tipAt.m.getLatLng())
    const size = map.getSize()
    const x = Math.min(size.x - tip.offsetWidth - 8, Math.max(8, p.x - tip.offsetWidth / 2))
    const y = p.y - tip.offsetHeight - 18 >= 8 ? p.y - tip.offsetHeight - 18 : p.y + 18
    tip.style.left = `${x}px`
    tip.style.top = `${y}px`
  }
  const showTip = (mk, keep) => {
    const s = window.hpPlan
    const h = s.huts[mk.id]
    const info = mk.kind === 'night' ? s.nights[mk.i] : s.opts[mk.i]
    const meta = [h.m != null ? s.elev(h) : '', h.c].filter(Boolean).join(' · ')
    tip.innerHTML =
      (h.ph ? `<img src="${esc(h.ph)}" alt="" width="72" height="54">` : '') +
      `<div>${info.label && mk.kind === 'night' ? `<p class="hp-maptip-k">${esc(info.label)}</p>` : ''}<p class="hp-maptip-n">${esc(h.n)}</p>` +
      (meta ? `<p class="hp-maptip-m">${esc(meta)}</p>` : '') +
      (info.walk ? `<p>${esc(info.walk)}</p>` : '') +
      (info.spots ? `<p>${esc(info.spots)}</p>` : '') +
      (mk.kind === 'opt' && info.add ? `<button type="button" class="hp-maptip-add hf-tap-min" data-add="${esc(mk.id)}">${esc(info.add)}</button>` : '') +
      (keep && h.u ? `<a href="/${esc(data.lang)}/hut/${esc(h.u)}/">${esc(data.hutPage)}&nbsp;›</a>` : '') +
      `</div>`
    tip.hidden = false
    tipAt = mk
    pinned = !!keep
    place()
  }
  const hideTip = () => {
    tip.hidden = true
    tipAt = null
    pinned = false
  }
  const hover = window.matchMedia('(hover: hover)').matches
  const wire = (mk) => {
    if (hover) {
      mk.m.on('mouseover', () => {
        if (!pinned) showTip(mk)
        if (mk.kind === 'opt') emph(mk.id)
      })
      mk.m.on('mouseout', () => {
        if (!pinned) hideTip()
        if (mk.kind === 'opt') emph(null)
      })
    }
    mk.m.on('click', () => (pinned && tipAt === mk ? hideTip() : showTip(mk, true)))
  }
  map.on('click', hideTip)
  map.on('move zoom', place)

  // A dashed way to the next night, drawn stronger while its hut is hovered here or in the list.
  const emph = (id) => {
    for (const [k, ls] of dashOf) ls[1].setStyle({ weight: k === id ? 4.5 : 3, opacity: id == null || k === id ? 1 : 0.55 })
  }
  document.addEventListener('hp-plan-hover', (e) => emph(e.detail))

  const casing = { interactive: false, lineJoin: 'round', lineCap: 'round' }
  function draw() {
    const s = window.hpPlan
    if (!s) return
    lines.clearLayers()
    dashes.clearLayers()
    pins.clearLayers()
    dashOf = new Map()
    marks = []
    const pts = []
    // Drawn in this order, so the trip's line lies over a dashed way that runs along it.
    for (const o of s.opts) {
      const a = L.polyline(o.pts, { ...casing, color: '#fff', weight: 7, opacity: 0.9 }).addTo(dashes)
      const b = L.polyline(o.pts, { ...casing, color: o.bad ? '#8C7C68' : pin, weight: 3, dashArray: '6 7' }).addTo(dashes)
      dashOf.set(o.id, [a, b])
      pts.push(...o.pts.filter((_, i) => i % 10 === 0))
    }
    for (const seg of s.route) {
      L.polyline(seg, { ...casing, color: '#fff', weight: 9 }).addTo(lines)
      L.polyline(seg, { ...casing, color: pin, weight: 4.5 }).addTo(lines)
      pts.push(...seg.filter((_, i) => i % 10 === 0))
    }
    // The option huts first, so a hut that is both (a rest day) shows its night's pin on top.
    const nightIds = new Set(s.nights.map((n) => n.id))
    s.opts.forEach((o, i) => {
      if (nightIds.has(o.id)) return
      const h = s.huts[o.id]
      const m = L.marker([h.la, h.lo], { icon: L.divIcon({ className: `hp-trailpin is-alt${o.bad ? ' is-out' : ''}`, html: '', iconSize: [18, 18] }), keyboard: false }).addTo(pins)
      marks.push({ id: o.id, m, kind: 'opt', i })
    })
    // A hut slept at twice (a rest day) gets one pin, with its first night's number.
    const seen = new Set()
    s.nights.forEach((n, i) => {
      if (seen.has(n.id)) return
      seen.add(n.id)
      const h = s.huts[n.id]
      const m = L.marker([h.la, h.lo], { icon: L.divIcon({ className: `hp-trailpin${n.bad ? ' is-bad' : ''}`, html: esc(n.bad ? '!' : n.n), iconSize: [24, 24] }), keyboard: false, zIndexOffset: 500 }).addTo(pins)
      marks.push({ id: n.id, m, kind: 'night', i })
      pts.push([h.la, h.lo])
    })
    marks.forEach(wire)
    // Fit again only when the huts change, not when the dates or the group do.
    const key = s.nights.map((n) => n.id).join(',') + '|' + s.opts.map((o) => o.id).join(',')
    if (key !== fitKey) {
      fitKey = key
      fit(pts)
    }
    placeNames()
    if (tipAt) {
      const again = marks.find((mk) => mk.id === tipAt.id && mk.kind === tipAt.kind)
      if (again) showTip(again, pinned)
      else hideTip()
    }
  }
  let lastPts = []
  const fit = (pts) => {
    lastPts = pts
    if (!pts.length) return
    map.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 13 })
  }
  document.querySelector('[data-fitall]')?.addEventListener('click', () => fit(lastPts))

  /* Names beside the pins, each on the first side where it covers no other pin or
     name; without "Hütte" where the full name fits nowhere; on hover or tap where
     neither fits (the list has every name). As on the trail page's map. */
  const ctx = document.createElement('canvas').getContext('2d')
  ctx.font = '12px Figtree, system-ui, sans-serif'
  function placeNames() {
    const s = window.hpPlan
    if (!s) return
    const pt = (m) => map.latLngToContainerPoint(m.getLatLng())
    const taken = marks.map(({ m }) => {
      const p = pt(m)
      return [p.x - 13, p.y - 13, p.x + 13, p.y + 13]
    })
    const size = map.getSize()
    taken.push([size.x - 56, 0, size.x, 92])
    const inside = (r) => r[0] >= 4 && r[1] >= 4 && r[2] <= size.x - 4 && r[3] <= size.y - 24
    const clear = (r) => inside(r) && !taken.some((b) => r[0] < b[2] - 1 && r[2] > b[0] + 1 && r[1] < b[3] - 1 && r[3] > b[1] + 1)
    const sides = (p, w) => [
      ['right', [12, 0], [p.x + 14, p.y - 12, p.x + 14 + w, p.y + 12]],
      ['left', [-12, 0], [p.x - 14 - w, p.y - 12, p.x - 14, p.y + 12]],
      ['bottom', [0, 12], [p.x - w / 2, p.y + 14, p.x + w / 2, p.y + 38]],
      ['top', [0, -12], [p.x - w / 2, p.y - 38, p.x + w / 2, p.y - 14]],
    ]
    // The trip's huts get their names first.
    for (const mk of [...marks].sort((a, b) => (a.kind === 'night' ? 0 : 1) - (b.kind === 'night' ? 0 : 1))) {
      const h = s.huts[mk.id]
      const p = pt(mk.m)
      let label = h.n
      let pick = sides(p, ctx.measureText(label).width + 16).find((sd) => clear(sd[2]))
      if (!pick && shortName(h.n) !== h.n) {
        label = shortName(h.n)
        pick = sides(p, ctx.measureText(label).width + 16).find((sd) => clear(sd[2]))
      }
      mk.m.unbindTooltip()
      if (!pick) {
        if (hover) mk.m.bindTooltip(esc(h.n), { direction: 'top', offset: [0, -12] })
        continue
      }
      const [direction, offset, r] = pick
      taken.push(r)
      mk.m.bindTooltip(esc(label), { permanent: true, direction, offset, className: `hp-traillabel${mk.kind === 'opt' ? ' is-opt' : ''}` })
      const tel = mk.m.getTooltip().getElement()
      if (tel && !tel.dataset.tap) {
        tel.dataset.tap = '1'
        L.DomEvent.disableClickPropagation(tel)
        L.DomEvent.on(tel, 'click', () => (pinned && tipAt === mk ? hideTip() : showTip(mk, true)))
      }
    }
  }
  map.on('zoomend', placeNames)
  document.addEventListener('hp-plan', draw)
  draw()
  return { map }
}

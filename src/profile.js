/* The trail page's "Rough elevation profile", drawn as A2 on the design
   canvas: day by day, 17px a kilometre and at least 132px a day, so the
   climbs aren't squeezed and each day's date and walking time stay
   readable. The night's number and the hut's short name sit where the day
   ends; the passes the day crosses are named with their height ("▲ Peiljoch
   2,672 m", data/trails.json), and a day without one gets its high point
   when it climbs well above both ends. "date · time" sits under each day.
   A day that isn't on the trail's line (the way up from the valley) has no
   curve. Wider than its box, it scrolls sideways, as in A2.

   Shared by scripts/build_hut_pages.mjs, which draws it with stage numbers
   for a 776px box so the page has it without JavaScript, and
   src/trailpage.js, which draws it again for the real box with the dates
   and the nights taken out. Heights are EU-DEM every 100 m along the
   OpenStreetMap route (data/trail_geo.json), smoothed over 500 m: rough, as
   the title says. Pure: no DOM. */

const PX0 = 56 // left of the plot: the height labels end at 50
const PR = 28 // right of the plot
const PY0 = 24 // top of the plot
const PY1 = 150 // foot of the plot
const HT = 200 // the whole drawing
const MINW = 132
const PXKM = 17

// "Neue Regensburger Hütte" → "Neue Regensburger", "Sulzenauhütte" → "Sulzenau".
export const shortName = (name) => name.replace(/[- ]?[Hh]ütte$/, '')

const escHTML = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const px = (v) => +v.toFixed(1)

/* Where each day starts and ends, in px, and the drawing's width: PXKM a
   kilometre, at least MINW a day, stretched to fill a wider box. */
export function layout(days, boxW = 776) {
  const ws = days.map((d) => Math.max(MINW, d.from == null ? 0 : ((d.to - d.from) / 1000) * PXKM))
  const total = ws.reduce((a, b) => a + b, 0)
  const f = Math.max(1, (boxW - PX0 - PR) / total)
  const xs = []
  let x = PX0
  for (const w of ws) {
    xs.push([x, x + w * f])
    x += w * f
  }
  return { W: Math.ceil(x + PR), xs }
}

/* geo: { heights, step, passes: [{ name, h, at }] }.
   days: [{ from, to, endH, n, name, label, note, start }]: metres along the line
   (from null: not on the line; endH: the height it ends at, for a hut off the line), the night's number, the hut's short name,
   the line under the day ("Mon 12 Jul · 2:00 h") and a quieter one under
   it, and on the first day whether it starts at the line's start (a ring).
   fmt: { m(v) → "2,500 m" }. */
export function profileHTML(geo, days, fmt, boxW) {
  const hs = geo.heights
  const step = geo.step
  // Over seven samples (700 m): the DEM's metre-by-metre wiggle isn't the walk.
  const sm = hs.map((_, i) => {
    let sum = 0
    let c = 0
    for (let j = Math.max(0, i - 3); j <= Math.min(hs.length - 1, i + 3); j++, c++) sum += hs[j]
    return sum / c
  })
  const hAt = (m) => {
    const f = Math.min(sm.length - 1, Math.max(0, m / step))
    const i = Math.min(sm.length - 2, Math.floor(f))
    return sm[i] + (sm[i + 1] - sm[i]) * (f - i)
  }
  const { W, xs } = layout(days, boxW)

  const segs = days.map((d, k) => {
    const [a, b] = xs[k]
    const end = d.endH != null ? d.endH : hAt(d.to)
    if (d.from == null) return { a, b, pts: null, end, peaks: [] }
    const N = Math.max(24, Math.round((b - a) / 3))
    const pts = []
    for (let j = 0; j <= N; j++) pts.push([a + ((b - a) * j) / N, hAt(d.from + ((d.to - d.from) * j) / N)])
    // Marked at the smoothed curve's top, labelled with the highest sample there.
    let top = -Infinity
    for (let m = d.from; m <= d.to; m += step) top = Math.max(top, hs[Math.min(hs.length - 1, Math.round(m / step))])
    let pk = pts[0]
    for (const q of pts) if (q[1] > pk[1]) pk = q
    const start = pts[0][1]
    const xAt = (m) => a + ((b - a) * (m - d.from)) / (d.to - d.from)
    // The named passes on this day, or else its high point.
    const named = (geo.passes || []).filter((ps) => ps.at > d.from && ps.at < d.to).map((ps) => ({ x: xAt(ps.at), y: hAt(ps.at), h: ps.h, name: ps.name }))
    const peaks = named.length ? named : top - Math.max(start, end) >= 150 ? [{ x: pk[0], y: pk[1], h: Math.round(top / 10) * 10 }] : []
    return { a, b, pts, end, start, peaks }
  })
  // A label that would touch the one before it goes a line higher; with no room there either, it's left out.
  const labels = []
  const ends = [-Infinity, -Infinity]
  for (const l of segs.flatMap((s) => s.peaks).sort((p, q) => p.x - q.x)) {
    const half = ((l.name ? l.name.length + 9 : 9) * 6 + 4) / 2
    const row = l.x - half > ends[0] + 6 ? 0 : l.x - half > ends[1] + 6 ? 1 : -1
    if (row < 0) continue
    ends[row] = l.x + half
    labels.push({ ...l, row })
  }

  const all = segs.flatMap((s) => (s.pts ? s.pts.map((p) => p[1]) : [s.end]))
  const lo = Math.floor((Math.min(...all) - 300) / 500) * 500
  const hi = Math.max(lo + 1000, Math.ceil((Math.max(...all) + 50) / 500) * 500)
  const y = (h) => PY1 - ((h - lo) / (hi - lo)) * (PY1 - PY0)
  const ticks = []
  for (let v = lo; v <= hi; v += 500) ticks.push(v)

  const run = (pts) => pts.map((p) => `${px(p[0])},${px(y(p[1]))}`).join(' ')
  const last = days.length - 1
  const right = xs[last][1]
  const mark = (x, h, num, name, cls) =>
    `<span class="hp-pf-hut${cls}" style="left:${px(x)}px;top:${px(y(h))}px">` +
    (num ? `<span class="hp-pf-num">${escHTML(num)}</span>` : '<span class="hp-pf-dot"></span>') +
    (name ? `<span class="hp-pf-name">${escHTML(name)}</span>` : '') +
    `</span>`

  return (
    `<div class="hp-pf-draw" style="width:${W}px">` +
    `<svg class="hp-pf-svg" width="${W}" height="${HT}" viewBox="0 0 ${W} ${HT}" focusable="false">` +
    ticks.map((v) => `<polyline points="${PX0},${px(y(v))} ${px(right)},${px(y(v))}" class="hp-pf-grid"/>`).join('') +
    segs.map((s) => (s.pts ? `<polygon points="${run(s.pts)} ${px(s.b)},${PY1} ${px(s.a)},${PY1}" class="hp-pf-area"/>` : '')).join('') +
    segs.map((s) => (s.pts ? `<polyline points="${run(s.pts)}" class="hp-pf-line"/>` : '')).join('') +
    `</svg>` +
    ticks.map((v) => `<span class="hp-pf-y" style="top:${px(y(v))}px">${escHTML(fmt.m(v))}</span>`).join('') +
    labels.map((l) => `<span class="hp-pf-peak" style="left:${px(l.x)}px;top:${px(y(l.y) - l.row * 15)}px">▲ ${l.name ? `${escHTML(l.name)} ` : ''}${escHTML(fmt.m(l.h))}</span>`).join('') +
    (days[0] && days[0].start && segs[0].pts ? mark(segs[0].a, segs[0].start, '', '', ' is-first') : '') +
    days.map((d, k) => mark(segs[k].b, segs[k].end, d.n, d.name, k === last ? ' is-last' : '')).join('') +
    days
      .map(
        (d, k) =>
          `<span class="hp-pf-day" style="left:${px((xs[k][0] + xs[k][1]) / 2)}px"><b>${escHTML(d.label)}</b>` +
          (d.note ? `<br><span>${escHTML(d.note)}</span>` : '') +
          `</span>`,
      )
      .join('') +
    `<span class="hp-pf-cross" hidden></span><span class="hp-pf-tip" hidden></span>` +
    `</div>`
  )
}

/* The point under the pointer, from its x in the drawing: metres along the
   line and the height there, or null where there's no curve. */
export function profileAt(geo, days, boxW, x) {
  const { xs } = layout(days, boxW)
  const k = xs.findIndex(([a, b]) => x >= a && x <= b)
  const d = days[k]
  if (!d || d.from == null) return null
  const m = d.from + ((d.to - d.from) * (x - xs[k][0])) / (xs[k][1] - xs[k][0])
  const hs = geo.heights
  const q = Math.min(hs.length - 1.001, m / geo.step)
  const i = Math.floor(q)
  return { m, h: hs[i] + (hs[i + 1] - hs[i]) * (q - i) }
}

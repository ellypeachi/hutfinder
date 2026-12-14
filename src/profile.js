/* The trail page's rough elevation profile, day by day as A2 on the design
   canvas: one slot per night, holding the walk that ends at that night's
   hut. Slots are close to equal, a little wider for longer walks, so every
   day keeps room for its date and time. The hut's number and short name sit
   where the day ends, a day's high point is marked when it climbs well above
   both ends, and the date (or stage) and walking time sit under each slot. A
   day that isn't on the trail's line (the way up from the valley) has no
   curve.

   Shared by scripts/build_hut_pages.mjs, which draws it with stage numbers
   so the page has it without JavaScript, and src/trailpage.js, which draws it
   again with the dates and the nights taken out. Heights are EU-DEM every
   100 m along the OpenStreetMap route (data/trail_geo.json), lightly smoothed:
   rough, as the title says. The curve is an SVG stretched to the box; every
   word and number is HTML on top, so nothing stretches. Pure: no DOM. */

const W = 1000
const H = 200

// "Neue Regensburger Hütte" → "Neue Regensburger", "Sulzenauhütte" → "Sulzenau".
export const shortName = (name) => name.replace(/[- ]?[Hh]ütte$/, '')

const escHTML = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const pc = (v, of) => `${+((v / of) * 100).toFixed(2)}%`
const px = (v) => +v.toFixed(1)

/* Where each day's slot starts and ends, as fractions of the width: 80% shared
   equally, 20% by distance, so the shortest day still has room for its date. */
export function slots(days) {
  const lens = days.map((d) => (d.from == null ? 0 : Math.max(0, d.to - d.from)))
  const total = lens.reduce((a, b) => a + b, 0) || 1
  const n = days.length
  const out = []
  let acc = 0
  for (const l of lens) {
    const w = 0.8 / n + (0.2 * l) / total
    out.push([acc, acc + w])
    acc += w
  }
  return out.map(([a, b]) => [a / acc, b / acc])
}

/* geo: { heights, step }.
   days: [{ from, to, n, name, day, time, start }]: metres along the line
   (from null: not on the line), the night's number, the hut's short name,
   the label's two lines, and on the first day the place it starts from
   (marked with a ring).
   fmt: { m(v) → "2,500 m", notShown }. */
export function profileHTML(geo, days, fmt) {
  const hs = geo.heights
  const step = geo.step
  // Over five samples (500 m): the DEM's metre-by-metre wiggle isn't the walk.
  const sm = hs.map((_, i) => {
    let sum = 0
    let c = 0
    for (let j = Math.max(0, i - 2); j <= Math.min(hs.length - 1, i + 2); j++, c++) sum += hs[j]
    return sum / c
  })
  const hAt = (arr, m) => {
    const f = Math.min(arr.length - 1, Math.max(0, m / step))
    const i = Math.min(arr.length - 2, Math.floor(f))
    return arr[i] + (arr[i + 1] - arr[i]) * (f - i)
  }
  const sl = slots(days)

  const segs = days.map((d, k) => {
    const [a, b] = sl[k].map((f) => f * W)
    const end = hAt(sm, d.to)
    if (d.from == null) return { a, b, pts: null, end }
    const N = 60
    const pts = []
    for (let j = 0; j <= N; j++) pts.push([a + ((b - a) * j) / N, hAt(sm, d.from + ((d.to - d.from) * j) / N)])
    // The day's highest sample, unsmoothed, for its label.
    let top = -Infinity
    for (let m = d.from; m <= d.to; m += step) top = Math.max(top, hs[Math.min(hs.length - 1, Math.round(m / step))])
    const start = pts[0][1]
    // Drawn at the smoothed curve's top, labelled with the highest sample there.
    let pk = pts[0]
    for (const q of pts) if (q[1] > pk[1]) pk = q
    const peak = top - Math.max(start, end) >= 150 ? { x: pk[0], y: pk[1], h: top } : null
    return { a, b, pts, end, start, peak }
  })

  const all = segs.flatMap((s) => (s.pts ? s.pts.map((p) => p[1]) : [s.end]))
  // Room under the lowest hut for its name, as A2 (1,500 to 3,000 m on the Stubaier).
  const lo = Math.floor((Math.min(...all) - 300) / 500) * 500
  const hi = Math.ceil((Math.max(...all) + 50) / 500) * 500
  const y = (h) => H - ((h - lo) / (hi - lo)) * H
  const ticks = []
  for (let v = lo; v <= hi; v += 500) ticks.push(v)

  const run = (pts) => pts.map((p) => `${px(p[0])} ${px(y(p[1]))}`).join('L')
  const line = segs.map((s) => (s.pts ? `M${run(s.pts)}` : '')).join('')
  const area = segs.map((s) => (s.pts ? `M${px(s.a)} ${H}L${run(s.pts)}L${px(s.b)} ${H}Z` : '')).join('')

  // A day's high point, kept inside its slot so neighbours' labels don't meet.
  const peak = (s) => {
    const x = Math.min(s.b - 34, Math.max(s.a + 34, s.peak.x))
    return `<span class="hp-pf-peak" style="left:${pc(x, W)};top:${pc(y(s.peak.y), H)}">▲ ${escHTML(fmt.m(Math.round(s.peak.h / 10) * 10))}</span>`
  }
  const pin = (x, h, num, name, cls) =>
    `<span class="hp-pf-hut${cls}" style="left:${pc(x, W)};top:${pc(y(h), H)}">` +
    (num ? `<span class="hp-pf-num">${escHTML(num)}</span>` : '<span class="hp-pf-dot"></span>') +
    (name ? `<span class="hp-pf-name">${escHTML(name)}</span>` : '') +
    `</span>`
  const last = days.length - 1

  return (
    `<div class="hp-pf-plot">` +
    `<svg class="hp-pf-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" focusable="false">` +
    ticks.map((v) => `<line x1="0" x2="${W}" y1="${px(y(v))}" y2="${px(y(v))}" class="hp-pf-grid"/>`).join('') +
    segs.slice(1).map((s) => `<line x1="${px(s.a)}" x2="${px(s.a)}" y1="0" y2="${H}" class="hp-pf-day-edge"/>`).join('') +
    `<path d="${area}" class="hp-pf-area"/><path d="${line}" class="hp-pf-line"/></svg>` +
    ticks.map((v) => `<span class="hp-pf-y" style="top:${pc(y(v), H)}">${escHTML(fmt.m(v))}</span>`).join('') +
    segs.map((s) => (s.peak ? peak(s) : '')).join('') +
    // Where the first day starts (Kreuzjoch): a ring, unnamed, as there's no room beside the first hut's name.
    (days[0] && days[0].start && segs[0].pts ? pin(0, segs[0].start, '', '', ' is-first') : '') +
    days.map((d, k) => pin(segs[k].b, segs[k].end, d.n, d.name, k === last ? ' is-last' : '')).join('') +
    `<span class="hp-pf-cross" hidden></span><span class="hp-pf-tip" hidden></span>` +
    `</div>` +
    `<div class="hp-pf-days">` +
    days
      .map(
        (d, k) =>
          `<span class="hp-pf-day" style="left:${pc(((sl[k][0] + sl[k][1]) / 2) * W, W)};width:${pc((sl[k][1] - sl[k][0]) * W, W)}">` +
          `<b>${escHTML(d.day)}</b>${d.time ? `<span>${escHTML(d.time)}</span>` : ''}${d.from == null ? `<span>${escHTML(fmt.notShown)}</span>` : ''}</span>`,
      )
      .join('') +
    `</div>`
  )
}

/* The point under the pointer, from a fraction of the plot's width: metres
   along the line and the height there, or null on a day with no curve. */
export function profileAt(geo, days, f) {
  const sl = slots(days)
  const k = Math.max(0, sl.findIndex(([, b]) => f <= b))
  const d = days[k]
  if (!d || d.from == null) return null
  const g = Math.min(1, Math.max(0, (f - sl[k][0]) / (sl[k][1] - sl[k][0])))
  const m = d.from + (d.to - d.from) * g
  const hs = geo.heights
  const q = Math.min(hs.length - 1.001, m / geo.step)
  const i = Math.floor(q)
  return { m, h: hs[i] + (hs[i + 1] - hs[i]) * (q - i) }
}

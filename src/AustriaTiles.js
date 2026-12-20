import L from "leaflet";
import outline from "./austriaOutline.json";

/* --------------------------------------------------------------------------
   Sharp basemap.at tiles for high-DPI screens.

   basemap.at's 512px "HiDPI" tiles are JPEGs, so outside Austria they are
   opaque white and would hide the OpenStreetMap layer underneath. So only
   tiles wholly inside Austria use them; every tile that touches the border is
   the standard 256px tile, whose transparent PNG follows the real border.

   austriaOutline.json only decides which tiles are safely "inside". It is
   Austria's border from OpenStreetMap, simplified to within 0.01 degrees
   (about 1 km), so a tile counts as inside only if it stays MARGIN clear of the
   outline.
   -------------------------------------------------------------------------- */

const MARGIN = 0.012;

const SEGMENTS = [];
for (const ring of outline) {
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    SEGMENTS.push([x1, y1, x2, y2]);
  }
}

/* Liang–Barsky: does the segment touch the rectangle? */
function segmentTouches([x1, y1, x2, y2], w, s, e, n) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-dx, x1 - w) && clip(dx, e - x1) && clip(-dy, y1 - s) && clip(dy, n - y1);
}

function insideAustria(lng, lat) {
  return outline.some((ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  });
}

function isWellInside({ x, y, z }) {
  const n = 2 ** z;
  const lng = (tx) => (tx / n) * 360 - 180;
  const lat = (ty) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  const w = lng(x) - MARGIN;
  const e = lng(x + 1) + MARGIN;
  const nn = lat(y) + MARGIN;
  const s = lat(y + 1) - MARGIN;
  if (SEGMENTS.some((seg) => segmentTouches(seg, w, s, e, nn))) return false;
  return insideAustria((w + e) / 2, (s + nn) / 2);
}

/* sharpUrl: the 512px JPEG tiles, for tiles wholly inside Austria. stencilUrl: the standard transparent
   PNGs, for every tile that touches the border. Both use the same {z}/{y}/{x}.

   Border tiles used to be the sharp tile cut out with the standard one (a canvas, two downloads). Where the
   standard tile has a label just outside Austria and the sharp one has nothing but its white background, the
   cut-out left the label as a white ghost (Elly, 21 Dec: "Wörthersee" in white over Slovenia), and the
   canvas work slowed zooming near the border. Now they are the standard tile, as before 21 Nov. */
export const AustriaTiles = L.TileLayer.extend({
  initialize(sharpUrl, stencilUrl, options) {
    L.TileLayer.prototype.initialize.call(this, sharpUrl, options);
    this._stencilUrl = stencilUrl;
  },

  getTileUrl(coords) {
    if (isWellInside(coords)) return L.TileLayer.prototype.getTileUrl.call(this, coords);
    return L.Util.template(this._stencilUrl, coords);
  },
});

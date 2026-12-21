import L from "leaflet";
import outline from "./austriaOutline.json";
import { cutBorderTile } from "./tileMask.js";

/* --------------------------------------------------------------------------
   Sharp basemap.at tiles for high-DPI screens.

   basemap.at's 512px "HiDPI" tiles are JPEGs, so outside Austria they are
   opaque white and would hide the OpenStreetMap layer underneath. This layer
   cuts them to the border, in one of two ways:

     inside   the tile is wholly inside Austria: the sharp tile is used as it is.
     any other  the sharp tile is drawn on a canvas and cut to the map that the
              standard 256px tile draws (its transparent PNG follows the real
              border), keeping the sharp tile's labels whole where they run over
              the border: tileMask.js.

   austriaOutline.json only decides which tiles are safely "inside". It is
   Austria's border from OpenStreetMap, simplified to within 0.01 degrees
   (about 1 km), so a tile counts as inside only if it stays MARGIN clear of the
   outline. The rough outline never decides where the cut is.

   There is no "wholly outside, draw nothing" case on purpose: basemap.at draws
   a little beyond the border (all of Liechtenstein, strips along the edge),
   and the transparent PNG keeps all of it, as the plain layer always did.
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

/* Border tiles are cut on a worker (tileMaskWorker.js); without one, here. */
let worker;
const jobs = new Map();
let nextJob = 0;
function getWorker() {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL("./tileMaskWorker.js", import.meta.url), { type: "module" });
      worker.onmessage = (e) => {
        const job = jobs.get(e.data.id);
        jobs.delete(e.data.id);
        if (job) job(new Uint8ClampedArray(e.data.rgba));
      };
      worker.onerror = () => {
        worker = null;
        for (const [id, job] of jobs) { jobs.delete(id); job(null); }
      };
    } catch {
      worker = null;
    }
  }
  return worker;
}
function cut(rgba, stencil, size) {
  const w = getWorker();
  if (!w) return Promise.resolve(cutBorderTile(rgba, stencil, size));
  return new Promise((resolve) => {
    const id = nextJob++;
    jobs.set(id, (out) => resolve(out || cutBorderTile(rgba, stencil, size)));
    w.postMessage({ id, rgba: rgba.buffer, stencil: stencil.buffer, size }, [rgba.buffer, stencil.buffer]);
  });
}

/* sharpUrl: the 512px JPEG tiles. stencilUrl: the standard transparent PNGs.
   Both use the same {z}/{y}/{x}, so the same coordinates fetch both. */
export const AustriaTiles = L.TileLayer.extend({
  initialize(sharpUrl, stencilUrl, options) {
    L.TileLayer.prototype.initialize.call(this, sharpUrl, options);
    this._stencilUrl = stencilUrl;
  },

  createTile(coords, done) {
    if (isWellInside(coords)) return L.TileLayer.prototype.createTile.call(this, coords, done);

    const size = this.getTileSize().x * 2;
    const tile = document.createElement("canvas");
    tile.width = size;
    tile.height = size;
    tile.setAttribute("role", "presentation");
    const ctx = tile.getContext("2d", { willReadFrequently: true });

    // Read with CORS (basemap.at allows it), so the pixels can be cut.
    const sharp = new Image();
    const stencil = new Image();
    sharp.crossOrigin = "anonymous";
    stencil.crossOrigin = "anonymous";
    let waiting = 2;
    const ok = { sharp: false, stencil: false };
    const settle = (which, loaded) => () => {
      ok[which] = loaded;
      if (--waiting) return;
      if (!ok.sharp && !ok.stencil) return done(new Error("tile failed"), tile);
      // Without the sharp tile, or if its pixels can't be read: the standard tile, as it is.
      const plain = () => {
        ctx.clearRect(0, 0, size, size);
        if (ok.stencil) ctx.drawImage(stencil, 0, 0, size, size);
        done(null, tile);
      };
      if (!ok.sharp) return plain();
      let rgba;
      // No standard tile: no Austria here, only labels running on from the next tile.
      const mask = new Uint8Array(size * size);
      try {
        if (ok.stencil) {
          ctx.drawImage(stencil, 0, 0, size, size);
          const st = ctx.getImageData(0, 0, size, size).data;
          for (let i = 0; i < mask.length; i++) mask[i] = st[i * 4 + 3];
          ctx.clearRect(0, 0, size, size);
        }
        ctx.drawImage(sharp, 0, 0, size, size);
        rgba = ctx.getImageData(0, 0, size, size).data;
      } catch {
        return plain();
      }
      cut(rgba, mask, size).then((out) => {
        ctx.putImageData(new ImageData(out, size, size), 0, 0);
        done(null, tile);
      });
    };
    sharp.onload = settle("sharp", true);
    sharp.onerror = settle("sharp", false);
    stencil.onload = settle("stencil", true);
    stencil.onerror = settle("stencil", false);
    sharp.src = this.getTileUrl(coords);
    stencil.src = L.Util.template(this._stencilUrl, coords);
    return tile;
  },
});

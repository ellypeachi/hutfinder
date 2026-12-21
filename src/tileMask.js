/* --------------------------------------------------------------------------
   Cutting a sharp basemap.at tile to Austria without cutting its labels.

   A border tile is basemap.at's 512px JPEG (sharp, but opaque white outside
   Austria) drawn over OpenStreetMap. Which of its pixels to keep:

     the map    where basemap.at's standard PNG of the same tile is solid. Its
                thin label strokes just over the border drop out (an "opening":
                shrink the solid area by R_OPEN, then grow it back), so they no
                longer cut white ghosts out of the sharp tile (Elly, 21 Dec:
                "Wörthersee" in white over Slovenia).
     labels     the sharp tile's own lettering outside the map (its dark pixels:
                beyond Austria the sharp tile is plain white apart from labels
                that spill over), grown by R_HALO for its white outline, so a
                label that runs over the border stays whole: "Klagenfurt am
                Wörthersee", not "Klagenfurt am" with the rest cut off. Also in a
                tile with no Austria in it, where a label runs on from the next.

   Everything else is transparent, so OpenStreetMap shows there. Pure: the
   worker (tileMaskWorker.js) runs it off the main thread, AustriaTiles.js on
   it when there is no worker.
   -------------------------------------------------------------------------- */

const R_OPEN = 10;
const R_HALO = 4;
const SOLID = 200; // the standard tile's alpha from which a pixel counts as map
const DARK = 175; // lettering: luminance under this (white outlines and paper are above)

/* Within r of each pixel (a square, clipped to the tile): all set (erode) or any set (dilate). */
function box(a, size, r, all) {
  const w1 = size + 1;
  const sum = new Uint32Array(w1 * w1);
  for (let y = 0; y < size; y++) {
    let row = 0;
    for (let x = 0; x < size; x++) {
      row += a[y * size + x];
      sum[(y + 1) * w1 + x + 1] = sum[y * w1 + x + 1] + row;
    }
  }
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(size, y + r + 1);
    for (let x = 0; x < size; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(size, x + r + 1);
      const s = sum[y1 * w1 + x1] - sum[y0 * w1 + x1] - sum[y1 * w1 + x0] + sum[y0 * w1 + x0];
      out[y * size + x] = all ? (s === (x1 - x0) * (y1 - y0) ? 1 : 0) : s > 0 ? 1 : 0;
    }
  }
  return out;
}

/* rgba: the sharp tile's pixels (size × size × 4), changed in place and returned.
   stencil: the standard tile's alpha, drawn at the same size (size × size); all 0 when there is none. */
export function cutBorderTile(rgba, stencil, size) {
  const n = size * size;
  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i++) solid[i] = stencil[i] > SOLID ? 1 : 0;
  const map = box(box(solid, size, R_OPEN, true), size, R_OPEN, false);
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (map[i]) continue;
    const j = i * 4;
    if (0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2] < DARK) ink[i] = 1;
  }
  const label = box(ink, size, R_HALO, false);
  for (let i = 0; i < n; i++) rgba[i * 4 + 3] = map[i] || label[i] ? 255 : 0;
  return rgba;
}

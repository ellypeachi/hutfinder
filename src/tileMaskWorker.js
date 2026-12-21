/* Runs cutBorderTile (tileMask.js) off the main thread, so zooming and panning stay smooth while
   border tiles come in. Gets the sharp tile's pixels and the standard tile's alpha, sends the pixels back. */
import { cutBorderTile } from './tileMask.js'

self.onmessage = (e) => {
  const { id, rgba, stencil, size } = e.data
  const out = cutBorderTile(new Uint8ClampedArray(rgba), new Uint8Array(stencil), size)
  self.postMessage({ id, rgba: out.buffer }, [out.buffer])
}

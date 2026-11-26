// Pure: a BMP (what `sips` writes) as terminal cells, two pixels per cell.

export type Bitmap = { width: number; height: number; rgb: Uint32Array }

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += ABC[(n >> 18) & 63]
    out += ABC[(n >> 12) & 63]
    out += b === undefined ? '=' : ABC[(n >> 6) & 63]
    out += c === undefined ? '=' : ABC[n & 63]
  }
  return out
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let o = 0
  for (let i = 0; i < clean.length; i += 4) {
    const n =
      (ABC.indexOf(clean[i] as string) << 18) |
      (ABC.indexOf(clean[i + 1] ?? 'A') << 12) |
      ((i + 2 < clean.length ? ABC.indexOf(clean[i + 2] as string) : 0) << 6) |
      (i + 3 < clean.length ? ABC.indexOf(clean[i + 3] as string) : 0)
    if (o < out.length) out[o++] = (n >> 16) & 255
    if (o < out.length && i + 2 < clean.length) out[o++] = (n >> 8) & 255
    if (o < out.length && i + 3 < clean.length) out[o++] = n & 255
  }
  return out.subarray(0, o)
}

/** A 24- or 32-bit uncompressed BMP, either row order. Throws on anything else. */
export function parseBmp(bytes: Uint8Array): Bitmap {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint16(0, true) !== 0x4d42) throw new Error('not a BMP')
  const offset = view.getUint32(10, true)
  const width = view.getInt32(18, true)
  const rawHeight = view.getInt32(22, true)
  const bpp = view.getUint16(28, true)
  const compression = view.getUint32(30, true)
  if ((bpp !== 24 && bpp !== 32) || (compression !== 0 && compression !== 3)) throw new Error(`unsupported BMP (${bpp} bit, compression ${compression})`)
  const height = Math.abs(rawHeight)
  const isTopDown = rawHeight < 0
  const stride = Math.floor((bpp * width + 31) / 32) * 4
  const step = bpp / 8
  const rgb = new Uint32Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = offset + (isTopDown ? y : height - 1 - y) * stride
    for (let x = 0; x < width; x++) {
      const p = row + x * step
      const b = bytes[p] as number
      const g = bytes[p + 1] as number
      const r = bytes[p + 2] as number
      rgb[y * width + x] = (r << 16) | (g << 8) | b
    }
  }
  return { width, height, rgb }
}

const UPPER = 0x2580 // ▀: foreground is the top pixel, background the bottom one

/** Raster cells (base64) for a bitmap: `width` columns, `ceil(height / 2)` rows, at most 256. */
export function toCells(img: Bitmap): { columns: number; rows: number; cells: string } {
  const rows = Math.min(256, Math.ceil(img.height / 2))
  const words = new Uint32Array(img.width * rows * 3)
  let w = 0
  for (let cy = 0; cy < rows; cy++) {
    for (let x = 0; x < img.width; x++) {
      const top = img.rgb[cy * 2 * img.width + x] as number
      const bottomY = cy * 2 + 1
      const bottom = bottomY < img.height ? (img.rgb[bottomY * img.width + x] as number) : top
      words[w++] = UPPER
      words[w++] = top
      words[w++] = bottom
    }
  }
  return { columns: img.width, rows, cells: toBase64(new Uint8Array(words.buffer)) }
}

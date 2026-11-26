// The pixel crabs. To change a look, edit a sprite or a palette below (or ask
// Claude to: "make the designer crab wear headphones"). Each sprite is 10 x 8:
// one character per pixel, '.' transparent, any other character a colour from
// the palette. Rows 0-1 are the hat, rows 2-7 the crab.

export type Role = 'crab' | 'developer' | 'designer' | 'explorer' | 'planner' | 'reviewer'

const BODY = [
  '..w....w..',
  '..k....k..',
  'B.BBBBBB.B',
  'BBBBBBBBBB',
  '.BBBBBBBB.',
  'B.B.BB.B.B',
]

const HATS: Record<Role, [string, string]> = {
  crab: ['..........', '..........'],
  developer: ['...CCCC...', '..CCCCCCC.'], // a cap, peak to the right
  designer: ['...PPPP...', '..PPPPPP..'], // a beret
  explorer: ['...GGGG...', '.GGGGGGGG.'], // a wide-brimmed hat
  planner: ['.DDDDDDDD.', '....DD...D'], // a mortarboard and tassel
  reviewer: ['..Y.YY.Y..', '..YYYYYY..'], // a crown
}

const PALETTE: Record<string, number> = {
  B: 0xd97757, // crab
  w: 0xf5f1e8, // eye
  k: 0x1e1b16, // pupil
  C: 0x3b6fd9, // developer cap
  P: 0xd9478f, // designer beret
  G: 0x5c8a3a, // explorer hat
  D: 0x2e2e2e, // planner cap
  Y: 0xe0b03a, // reviewer crown
}

export const WIDTH = 10
export const HEIGHT = 8

/** Which crab a subagent gets, from its type and name. */
export function roleOf(type: string, name: string): Role {
  const t = `${type} ${name}`.toLowerCase()
  if (/design|frontend|ui\b|ux\b|brand|visual/.test(t)) return 'designer'
  if (/explore|search|research|fetch|scan/.test(t)) return 'explorer'
  if (/plan|architect/.test(t)) return 'planner'
  if (/review|audit|verify|check|test/.test(t)) return 'reviewer'
  if (/general|code|engineer|build|implement|fork/.test(t)) return 'developer'
  return 'crab'
}

export function sprite(role: Role): string[] {
  return [...HATS[role], ...BODY]
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`

/** An SVG of the sprite, for the desktop, phone and editor surfaces. */
export function svgOf(role: Role): string {
  const rects: string[] = []
  sprite(role).forEach((row, y) => {
    ;[...row].forEach((ch, x) => {
      const color = PALETTE[ch]
      if (color !== undefined) rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${hex(color)}"/>`)
    })
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" shape-rendering="crispEdges">${rects.join('')}</svg>`
}

const DEFAULT = 0x01000000
const UPPER = 0x2580 // ▀
const LOWER = 0x2584 // ▄

/** Raster cells for the terminal: two pixels per cell, with half blocks. */
export function rasterOf(role: Role): string {
  const rows = sprite(role)
  const words: number[] = []
  for (let y = 0; y < HEIGHT; y += 2) {
    for (let x = 0; x < WIDTH; x++) {
      const top = PALETTE[rows[y]?.[x] ?? '.']
      const bottom = PALETTE[rows[y + 1]?.[x] ?? '.']
      if (top === undefined && bottom === undefined) words.push(0x20, DEFAULT, DEFAULT)
      else if (top === undefined) words.push(LOWER, bottom as number, DEFAULT)
      else words.push(UPPER, top, bottom ?? DEFAULT)
    }
  }
  return base64(new Uint8Array(Uint32Array.from(words).buffer))
}

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function base64(bytes: Uint8Array): string {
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

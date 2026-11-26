import { expect, test } from 'claude-code/testing'

import { fromBase64, parseBmp, toBase64, toCells } from '../hooks/pixels'
import { htmlToMarkdown, parseTarget } from '../hooks/reader'

/** A 24-bit bottom-up BMP, as sips writes some: 2 x 2, red green / blue white. */
function bmp(): Uint8Array {
  const stride = 8 // 2 px * 3 bytes = 6, padded to 8
  const bytes = new Uint8Array(54 + stride * 2)
  const v = new DataView(bytes.buffer)
  v.setUint16(0, 0x4d42, true)
  v.setUint32(10, 54, true)
  v.setInt32(18, 2, true)
  v.setInt32(22, 2, true) // positive: bottom row first
  v.setUint16(28, 24, true)
  // bottom row: blue, white (BGR)
  bytes.set([255, 0, 0, 255, 255, 255], 54)
  // top row: red, green
  bytes.set([0, 0, 255, 0, 255, 0], 54 + stride)
  return bytes
}

test('a BMP becomes half-block cells, top pixel over bottom', async () => {
  const img = parseBmp(bmp())
  expect([...img.rgb].map(c => c.toString(16).padStart(6, '0'))).toEqual(['ff0000', '00ff00', '0000ff', 'ffffff'])
  const { columns, rows, cells } = toCells(img)
  expect([columns, rows]).toEqual([2, 1])
  const words = new Uint32Array(fromBase64(cells).buffer.slice(0))
  expect([...words]).toEqual([0x2580, 0xff0000, 0x0000ff, 0x2580, 0x00ff00, 0xffffff])
})

test('base64 both ways', async () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253])
  expect([...fromBase64(toBase64(bytes))]).toEqual([...bytes])
  expect(toBase64(new Uint8Array([77, 97, 110]))).toBe('TWFu')
})

test('what was typed becomes what to open', async () => {
  expect(parseTarget('localhost:3000/pricing', '/repo')).toEqual({ kind: 'url', url: 'http://localhost:3000/pricing' })
  expect(parseTarget('pr 12', '/repo')).toEqual({ kind: 'pr', number: '12' })
  expect(parseTarget('#7', '/repo')).toEqual({ kind: 'pr', number: '7' })
  expect(parseTarget('./out/index.html', '/repo')).toEqual({ kind: 'url', url: 'file:///repo/out/index.html' })
  expect(parseTarget('/tmp/a.html', '/repo')).toEqual({ kind: 'url', url: 'file:///tmp/a.html' })
  expect(parseTarget('example.com', '/repo')).toEqual({ kind: 'url', url: 'https://example.com' })
  expect(parseTarget('https://x.dev/a', '/repo')).toEqual({ kind: 'url', url: 'https://x.dev/a' })
})

test('the reader view keeps headings, links, lists and code, and drops scripts', async () => {
  const { title, markdown } = htmlToMarkdown(
    '<html><head><title>T &amp; co</title><script>evil()</script></head><body><h2>Plans</h2><p>See <a href="/pricing">prices</a> &mdash; now.</p><ul><li>A</li><li>B</li></ul><pre>x  y</pre></body></html>',
    'https://example.com/blog/post',
  )
  expect(title).toBe('T & co')
  expect(markdown).toBe('## Plans\n\nSee [prices](https://example.com/pricing) — now.\n\n- A\n- B\n\n```\nx  y\n```')
  expect(markdown).not.toContain('evil')
})

const PANE = {
  plugin: 'terminal-browser',
  component: 'Pane',
  requestId: 'terminal-browser',
  props: { title: 'Browser', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('/browse renders a page as pixels in a terminal and as text on desktop', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('command.register', () => ({ value: { command: 'browse' } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 1 }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('env.get', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', (_, e) => ({ value: { base64: String((e as { path: string }).path).endsWith('.bmp') ? toBase64(bmp()) : 'iVBORw0KGgo=' } }) as never)
  on('process.run', (_, e) => {
    const argv = (e as { argv: string[] }).argv
    const stdout = argv[0] === 'mktemp' ? '/tmp/tb\n' : argv.includes('--dump-dom') ? '<title>Local app</title><h1>Pricing</h1><a href="/x">x</a>' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  const out = await $.command.run({ command: 'browse', args: 'localhost:3000', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as never)
  expect((out as { text?: string }).text).toBe('Opened Local app.')

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' } as never)
  expect(await term.find({ type: 'Raster' } as never)).toBeDefined()
  await term.press({ key: 'mode-text' })
  expect((await term.find({ type: 'Markdown' } as never)) !== undefined).toBe(true)
  await term.unmount()

  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  expect(await desk.find({ type: 'Markdown' } as never)).toBeDefined()
  await desk.unmount()
})

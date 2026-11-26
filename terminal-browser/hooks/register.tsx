import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Mode, Page } from '../types'
import { fromBase64, parseBmp, toCells } from './pixels'
import { htmlToMarkdown, parseTarget } from './reader'

const page = atom({ plugin: 'terminal-browser', key: 'page' } as const, null as Page | null, { shape: 'page-1' })
const mode = atom({ plugin: 'terminal-browser', key: 'mode' } as const, 'pixels' as Mode)
const history = atom({ plugin: 'terminal-browser', key: 'history' } as const, [] as string[])
const loading = atom({ plugin: 'terminal-browser', key: 'loading' } as const, null as string | null)
const failure = atom({ plugin: 'terminal-browser', key: 'error' } as const, null as string | null)

const PANE = 'terminal-browser'
const TOOL = 'open_page'
const WINDOW = { width: 1280, height: 1600 }
const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const FLAGS = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio']

/** Width the pane last drew at: the pixels are made to fit it. */
let columns = 80
let workDir: string | null = null

async function scratch($: EngineInterface): Promise<string> {
  if (workDir !== null && (await $.fs.exists(workDir))) return workDir
  // A template both BSD (macOS) and GNU (Linux) mktemp take.
  const tmp = ((await $.env.get('TMPDIR')) ?? '/tmp').replace(/\/+$/, '')
  const r = await $.process.run(['mktemp', '-d', `${tmp}/terminal-browser.XXXXXX`])
  if (r.exitCode !== 0) throw new Error(`mktemp failed: ${r.stderr.trim()}`)
  workDir = r.stdout.trim()
  return workDir
}

/** Runs a command; false where it is missing or fails. */
async function tryRun($: EngineInterface, argv: string[]): Promise<boolean> {
  try {
    return (await $.process.run(argv, { timeoutMs: 30_000 })).exitCode === 0
  } catch {
    return false
  }
}

/** The screenshot as a 24-bit BMP `width` pixels wide: sips (macOS), else ffmpeg, else ImageMagick. */
async function toBmp($: EngineInterface, png: string, bmp: string, width: number): Promise<boolean> {
  return (
    (await tryRun($, ['sips', '-s', 'format', 'bmp', '--resampleWidth', String(width), png, '--out', bmp])) ||
    (await tryRun($, ['ffmpeg', '-y', '-loglevel', 'error', '-i', png, '-vf', `scale=${width}:-2`, '-pix_fmt', 'bgr24', bmp])) ||
    (await tryRun($, ['magick', png, '-resize', `${width}x`, `BMP3:${bmp}`])) ||
    (await tryRun($, ['convert', png, '-resize', `${width}x`, `BMP3:${bmp}`]))
  )
}

/** A smaller PNG for the Image view, the same tools in turn; false keeps the full screenshot. */
async function toSmallPng($: EngineInterface, png: string, out: string): Promise<boolean> {
  return (
    (await tryRun($, ['sips', '--resampleWidth', '900', png, '--out', out])) ||
    (await tryRun($, ['ffmpeg', '-y', '-loglevel', 'error', '-i', png, '-vf', 'scale=900:-2', out])) ||
    (await tryRun($, ['magick', png, '-resize', '900x', out])) ||
    (await tryRun($, ['convert', png, '-resize', '900x', out]))
  )
}

async function chrome($: EngineInterface): Promise<string | null> {
  for (const path of CHROMES) if (await $.fs.exists(path)) return path
  return null
}

async function readBase64($: EngineInterface, path: string): Promise<string> {
  const bytes = await $.fs.read(path, { as: 'bytes' })
  return bytes.base64
}

/** Loads what was typed into the pane: renders it, reads it, keeps it as the page. */
async function load($: EngineInterface, input: string, remember = true): Promise<Page | null> {
  const typed = input.trim()
  if (typed === '') return null
  await update($, loading, () => typed)
  await update($, failure, () => null)

  try {
    const target = parseTarget(typed, await $.session.cwd())
    const at = await $.clock.now()
    let next: Page

    if (target.kind === 'pr') {
      const r = await $.process.run(['gh', 'pr', 'view', target.number, '--comments'], { timeoutMs: 30_000 })
      if (r.exitCode !== 0) throw new Error(r.stderr.trim() || `gh pr view ${target.number} failed`)
      next = { input: typed, url: `gh pr view ${target.number}`, title: `PR #${target.number}`, markdown: r.stdout, at }
      await update($, mode, () => 'text')
    } else {
      const browser = await chrome($)
      if (browser === null) {
        if (!target.url.startsWith('http')) throw new Error('No Chrome, Chromium, Edge or Brave found to render this page.')
        const res = await $.http.fetch(target.url)
        const { title, markdown } = htmlToMarkdown(res.text, target.url)
        next = { input: typed, url: target.url, title, markdown, note: 'No Chrome-based browser found: text only.', at }
      } else {
        const dir = await scratch($)
        const width = Math.max(20, Math.min(200, columns))
        const [shot, dom] = await Promise.all([
          $.process.run([browser, ...FLAGS, `--user-data-dir=${dir}/shot-profile`, `--window-size=${WINDOW.width},${WINDOW.height}`, `--screenshot=${dir}/shot.png`, target.url], { timeoutMs: 60_000 }),
          $.process.run([browser, ...FLAGS, `--user-data-dir=${dir}/dom-profile`, '--virtual-time-budget=4000', '--dump-dom', target.url], { timeoutMs: 60_000 }),
        ])
        const { title, markdown } = htmlToMarkdown(dom.stdout, target.url)
        next = { input: typed, url: target.url, title, markdown, at }

        if (shot.exitCode === 0 && (await $.fs.exists(`${dir}/shot.png`))) {
          if (await toBmp($, `${dir}/shot.png`, `${dir}/shot.bmp`, width)) {
            try {
              next.raster = toCells(parseBmp(fromBase64(await readBase64($, `${dir}/shot.bmp`))))
            } catch (err) {
              next.note = `No pixels: ${String(err)}`
            }
          } else {
            next.note = 'No pixels: install ffmpeg or ImageMagick (macOS has sips built in). Image and Text still work.'
          }
          const small = (await toSmallPng($, `${dir}/shot.png`, `${dir}/small.png`)) ? `${dir}/small.png` : `${dir}/shot.png`
          next.png = { base64: await readBase64($, small), aspect: WINDOW.height / WINDOW.width }
        } else {
          next.note = 'The browser made no screenshot: text only.'
        }
      }
    }

    await update($, page, () => next)
    if (remember) await update($, history, h => [...h.filter(x => x !== typed), typed].slice(-30))
    return next
  } catch (err) {
    await update($, failure, () => (err instanceof Error ? err.message : String(err)))
    return null
  } finally {
    await update($, loading, () => null)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'browse',
      description: 'Open a page in the terminal browser pane (terminal-browser mod)',
      argumentHint: '[url | localhost:3000 | ./page.html | pr 12]',
    })
    // The desktop app has its own browser pane, so the model only gets this tool in a terminal.
    if (e.surface === 'terminal') {
      await $.tool.register({
        name: TOOL,
        description:
          "Show a web page to the person in the browser pane beside this terminal chat (headless Chrome, drawn as terminal pixels or as readable text). Use it after building or changing a page so they can look without leaving the terminal: a URL, localhost:PORT, or a local .html path. Returns the page's title and the start of its text.",
        inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'URL, host:port, or file path' } }, required: ['url'] },
        isDeferred: false,
      })
    }
    return next(e)
  })

  on('command.run', { command: 'browse' }, async ($, e) => {
    await $.ui.open({ id: PANE, title: 'Browser' })
    if (e.args.trim() === '') return { text: 'Browser pane opened: type a URL at its top.', isTextDisplayOnly: true }
    const loaded = await load($, e.args)
    return {
      text: loaded === null ? `Could not open ${e.args.trim()}: ${(await read($, failure)) ?? 'unknown error'}` : `Opened ${loaded.title || loaded.url}.`,
      isTextDisplayOnly: true,
    }
  })

  // Served at tool.call (older builds have no tool.run): answering here is the tool's body.
  on('tool.call', { tool: 'mcp__terminal-browser__open_page' } as never, async ($, e) => {
    const url = String((e as unknown as { url?: unknown }).url ?? '')
    await $.ui.open({ id: PANE, title: 'Browser' })
    const loaded = await load($, url)
    if (loaded === null) return { deny: `Could not open ${url}: ${(await read($, failure)) ?? 'unknown error'}` }
    const head = loaded.markdown.slice(0, 1500)
    return { result: `Shown in the browser pane: ${loaded.title || loaded.url}\n\n${head}` } as never
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    columns = Math.max(20, Math.min(200, e.props.bodyColumns))
    const { Box, Button, Input, Link, Markdown, Text } = $.ui.resolve(e)
    const current = await read($, page)
    const shown = await read($, mode)
    const busy = await read($, loading)
    const err = await read($, failure)
    const past = await read($, history)

    const modeButton = (m: Mode, label: string) => (
      <Button key={`mode-${m}`} label={label} {...(shown === m ? { variant: 'primary' as const } : { plain: true as const })} onPress={() => update($, mode, () => m)} />
    )

    const toolbar = (
      <Box flexDirection="column">
        <Input
          key="url"
          label="Go to"
          placeholder="https://…, localhost:3000, ./page.html, pr 12"
          value={current?.input ?? ''}
          submitLabel="Go"
          onSubmit={value => {
            void load($, value)
          }}
        />
        <Box flexDirection="row" columnGap={1} flexWrap="wrap" alignItems="center">
          <Button
            key="back"
            label="◀ Back"
            plain
            onPress={async () => {
              const h = await read($, history)
              const prev = h[h.length - 2]
              if (prev === undefined) return
              await update($, history, x => x.slice(0, -1))
              await load($, prev, false)
            }}
          />
          <Button key="reload" label="⟳ Reload" plain onPress={() => (current === null ? undefined : load($, current.input, false).then(() => undefined))} />
          {modeButton('pixels', 'Pixels')}
          {modeButton('image', 'Image')}
          {modeButton('text', 'Text')}
          {current !== null && /^https?:/.test(current.url) ? <Link href={current.url}>Open in browser</Link> : null}
        </Box>
      </Box>
    )

    let body
    if (busy !== null) {
      body = <Text dimColor>Loading {busy}…</Text>
    } else if (err !== null) {
      body = <Text color="error">{err}</Text>
    } else if (current === null) {
      body = (
        <Text dimColor>
          Type an address above. Pixels draws the page in any truecolor terminal, Image draws it sharp in kitty, Ghostty or iTerm2, and Text
          is a reader view with links you can click. {past.length > 0 ? `Recent: ${past.slice(-3).join(', ')}` : ''}
        </Text>
      )
    } else {
      const title = (
        <Text bold wrap="truncate-end">
          {current.title || current.url}
          <Text dimColor> {current.url}</Text>
        </Text>
      )
      const reader = (
        <Markdown
          key="page"
          text={current.markdown || '*(no text on this page)*'}
          onLinkPress={link => {
            void load($, link.href)
          }}
        />
      )
      if (e.surface === 'terminal' && shown === 'pixels' && current.raster !== undefined) {
        const { Raster } = $.ui.resolve(e)
        body = (
          <Box flexDirection="column">
            {title}
            <Raster key="shot" columns={current.raster.columns} rows={current.raster.rows} cells={current.raster.cells} />
          </Box>
        )
      } else if (e.surface === 'terminal' && shown === 'image' && current.png !== undefined) {
        const { Image } = $.ui.resolve(e)
        body = (
          <Box flexDirection="column">
            {title}
            <Image key="shot-image" source={{ png: current.png.base64 }} columns={columns} rows={Math.min(200, Math.round((columns * current.png.aspect) / 2))} alt={`Screenshot of ${current.title || current.url}`} />
          </Box>
        )
      } else {
        body = (
          <Box flexDirection="column">
            {title}
            {shown !== 'text' && e.surface !== 'terminal' ? <Text dimColor>Pixels and Image draw in a terminal; this is the reader view.</Text> : null}
            {reader}
          </Box>
        )
      }
      if (current.note !== undefined) body = <Box flexDirection="column">{body}<Text dimColor>{current.note}</Text></Box>
    }

    return (
      <Box flexDirection="column" rowGap={1}>
        {toolbar}
        {body}
      </Box>
    )
  })
}

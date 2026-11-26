// Pure: what to open from what was typed, and a page's HTML as readable Markdown.

export type Target = { kind: 'url'; url: string } | { kind: 'pr'; number: string }

/** "localhost:3000", "./out/index.html", "pr 12", "#12", "github.com/x/y" ... */
export function parseTarget(input: string, cwd: string): Target {
  const t = input.trim()
  const pr = /^(?:pr\s*#?|#)(\d+)$/i.exec(t)
  if (pr !== null) return { kind: 'pr', number: pr[1] as string }
  if (/^(https?|file):\/\//i.test(t)) return { kind: 'url', url: t }
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(t)) return { kind: 'url', url: `http://${t}` }
  if (t.startsWith('/') || t.startsWith('./') || t.startsWith('../') || /\.html?$/i.test(t)) {
    const abs = t.startsWith('/') ? t : `${cwd}/${t.replace(/^\.\//, '')}`
    return { kind: 'url', url: `file://${abs}` }
  }
  return { kind: 'url', url: `https://${t}` }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', copy: '©', middot: '·', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

export const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all
    }
    return ENTITIES[code.toLowerCase()] ?? all
  })

function absolute(href: string, base: string): string | null {
  try {
    const u = new URL(href, base)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:' ? u.href : null
  } catch {
    return null
  }
}

const MAX = 60_000

/** A reader view: headings, paragraphs, lists, links, code. Scripts, styles and SVG dropped. */
export function htmlToMarkdown(html: string, base: string): { title: string; markdown: string } {
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? '').replace(/\s+/g, ' ')
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|head|iframe)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(nav|footer)\b[^>]*>/gi, '\n')

  const pres: string[] = []
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, body: string) => {
    pres.push(decode(body.replace(/<[^>]+>/g, '')))
    return `\n\u0000PRE${pres.length - 1}\u0000\n`
  })

  s = s
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n: string, body: string) => `\n\n${'#'.repeat(Number(n))} ${body.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, body: string) => {
      const text = body.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
      const url = absolute(decode(href), base)
      return url === null || text === '' ? text : `[${text.replace(/[[\]]/g, '')}](${url})`
    })
    .replace(/<img\b[^>]*alt\s*=\s*["']([^"']*)["'][^>]*>/gi, (_, alt: string) => (alt.trim() === '' ? '' : ` [image: ${alt.trim()}] `))
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|main|header|ul|ol|table|tr|blockquote|form|aside|dl|dt|dd|figure|figcaption)\b[^>]*>/gi, '\n\n')
    .replace(/<\/?(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '')

  s = decode(s)
    .split('\n')
    .map(line => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\u0000PRE(\d+)\u0000/g, (_, i: string) => `\`\`\`\n${(pres[Number(i)] ?? '').replace(/\n+$/, '')}\n\`\`\``)
    .trim()

  return { title, markdown: s.length > MAX ? `${s.slice(0, MAX)}\n\n*(page cut at ${MAX} characters)*` : s }
}

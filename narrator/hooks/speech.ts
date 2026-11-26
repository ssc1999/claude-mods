// Pure: what a written reply sounds like out loud.

export type Mode = 'brief' | 'full' | 'off'

const ES = /\b(que|de|el|la|los|las|es|está|están|para|con|una|por|pero|ya|también|sí|cuando|porque|hecho|ahora)\b/gi
const EN = /\b(the|and|is|are|to|of|for|with|you|your|it|this|that|now|done|when|but)\b/gi

/** Spanish or English, by which common words the text uses more. */
export function languageOf(text: string): 'es' | 'en' {
  const es = text.match(ES)?.length ?? 0
  const en = text.match(EN)?.length ?? 0
  return es >= en ? 'es' : 'en'
}

/** Markdown as plain speech: no code, tables, links, paths or list marks. */
export function speakable(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/`([^`]+)`/g, (_, code: string) => (/[/\\]/.test(code) ? code.split(/[/\\]/).filter(Boolean).pop() ?? '' : code))
    .replace(/(?:~|\.{1,2})?\/(?:[\w.@-]+\/)+([\w.@-]+)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*|__|\*|_/g, '')
    .replace(/[•·→←▶◀✓✔✘●◆]/g, ' ')
    .replace(/\s*\n\s*\n\s*/g, '. ')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/(\.\s*){2,}/g, '. ')
    .replace(/:\s*\./g, '.')
    .trim()
}

/** The instructions for turning a reply into what would be said out loud. */
export const BRIEF_SYSTEM = [
  "You turn a coding assistant's written reply into what it would say out loud to the person, as in a conversation.",
  'Answer in the same language as the reply. Speak naturally, in second person, in 1 to 4 short sentences (at most about 70 words).',
  'Say the outcome first, then what changed or what the person needs to do or decide.',
  'No code, file paths, URLs, markdown, lists, emoji or version numbers unless the point depends on them.',
  'If the reply asks the person something, end with that question. Output only the words to speak.',
].join(' ')

/** Voices to prefer per language, best first (macOS names; any match by prefix). */
const PREFERRED: Record<'es' | 'en', string[]> = {
  es: ['Mónica', 'Jorge', 'Marisol', 'Paulina', 'Flo (Spanish (Spain))', 'Eddy (Spanish (Spain))'],
  en: ['Samantha', 'Ava', 'Daniel', 'Flo (English (US))', 'Eddy (English (US))'],
}

/** `say -v ?` lines: "Name   xx_YY   # sample". */
export function parseVoices(listing: string): { name: string; locale: string }[] {
  const out: { name: string; locale: string }[] = []
  for (const line of listing.split('\n')) {
    // Long names leave a single space before the locale: "Eddy (Spanish (Spain)) es_ES    #".
    const m = /^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/.exec(line)
    if (m !== null) out.push({ name: (m[1] as string).trim(), locale: m[2] as string })
  }
  return out
}

/** The voice to use: the person's choice, else the best installed for the language, else the default. */
export function pickVoice(lang: 'es' | 'en', installed: { name: string; locale: string }[], chosen?: string): string | undefined {
  if (chosen !== undefined && chosen !== '') return chosen
  const names = installed.filter(v => v.locale.startsWith(lang)).map(v => v.name)
  for (const want of PREFERRED[lang]) {
    const hit = names.find(n => n === want || n.startsWith(`${want} `))
    if (hit !== undefined) return hit
  }
  return names[0]
}

/** How the OpenAI voice should sound, in the reply's language. */
export function toneFor(lang: 'es' | 'en'): string {
  return lang === 'es'
    ? 'Habla en español de España, con un tono cercano, cálido y conversacional, como un compañero que te cuenta en qué ha quedado el trabajo. Ritmo natural y relajado, sin sonar a locutor ni a anuncio.'
    : 'Speak in a warm, relaxed, conversational tone, like a colleague telling you how the work went. Natural pace, never like an announcer or an ad.'
}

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

/**
 * The audio of an OpenAI `/audio/speech` reply with `stream_format: "sse"`:
 * every event's base64 `audio` chunk, decoded and joined, as one base64 string.
 * Chunks are decoded one by one, since each is padded on its own.
 */
export function audioFromSse(body: string): string {
  const parts: Uint8Array[] = []
  for (const line of body.split('\n')) {
    const data = line.startsWith('data:') ? line.slice(5).trim() : ''
    if (data === '' || data === '[DONE]') continue
    try {
      const event = JSON.parse(data) as { type?: string; audio?: unknown }
      if (typeof event.audio === 'string' && event.audio !== '' && (event.type ?? '').endsWith('delta')) parts.push(fromBase64(event.audio))
    } catch {
      // not JSON: skip
    }
  }
  const total = parts.reduce((n, p) => n + p.length, 0)
  const joined = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    joined.set(p, at)
    at += p.length
  }
  return toBase64(joined)
}

/** The message of an OpenAI error body, else the status. */
export function openAiError(status: number, body: string): string {
  try {
    const message = (JSON.parse(body) as { error?: { message?: string } }).error?.message
    if (typeof message === 'string' && message !== '') return `OpenAI ${status}: ${message}`
  } catch {
    // not JSON
  }
  return `OpenAI ${status}`
}

export type NarrateCommand =
  | { kind: 'mode'; mode: Mode }
  | { kind: 'voice'; voice: string }
  | { kind: 'stop' }
  | { kind: 'test' }
  | { kind: 'status' }

/** `/narrate` arguments, in English or Spanish. */
export function parseNarrate(args: string): NarrateCommand {
  const a = args.trim()
  const lower = a.toLowerCase()
  if (lower === '' || lower === 'status' || lower === 'estado') return { kind: 'status' }
  if (['on', 'brief', 'breve', 'si', 'sí'].includes(lower)) return { kind: 'mode', mode: 'brief' }
  if (['full', 'todo', 'completo'].includes(lower)) return { kind: 'mode', mode: 'full' }
  if (['off', 'no', 'apagar'].includes(lower)) return { kind: 'mode', mode: 'off' }
  if (['stop', 'para', 'calla'].includes(lower)) return { kind: 'stop' }
  if (['test', 'prueba'].includes(lower)) return { kind: 'test' }
  const voice = /^(?:voice|voz)\s+(.+)$/i.exec(a)
  if (voice !== null) return { kind: 'voice', voice: (voice[1] as string).trim() }
  return { kind: 'status' }
}

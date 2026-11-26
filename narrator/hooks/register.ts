import type { EngineInterface, Register } from 'claude-code'

import { BRIEF_SYSTEM, type Mode, languageOf, parseNarrate, parseVoices, pickVoice, speakable } from './speech'

/** Spoken as is when the plain text is this short; longer replies are retold. */
const SHORT = 280
const SAMPLE_ES = 'Hola, soy tu narrador. Cuando termine una respuesta te la contaré en voz alta, en corto. Si escribes, me callo.'

let voices: { name: string; locale: string }[] = []
let current: AbortController | null = null
let hasWarned = false

async function settings($: EngineInterface): Promise<{ mode: Mode; voice: string | undefined }> {
  const mode = await $.store.get('mode')
  const voice = await $.store.get('voice')
  return {
    mode: mode === 'full' || mode === 'off' ? mode : 'brief',
    voice: typeof voice === 'string' && voice !== '' ? voice : undefined,
  }
}

/** The first sentences of a text, up to about `max` characters. */
function opening(text: string, max = 320): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '))
  return end > 80 ? cut.slice(0, end + 1) : `${cut}…`
}

/** Says a reply out loud: retold in a few spoken sentences, or read whole in full mode. */
async function narrate($: EngineInterface, answer: string, force?: Mode): Promise<void> {
  const { mode: stored, voice: chosen } = await settings($)
  const mode = force ?? stored
  if (mode === 'off' || answer.trim() === '') return

  current?.abort('replaced')
  const stop = new AbortController()
  current = stop

  let text = speakable(answer)
  if (mode === 'brief' && text.length > SHORT) {
    try {
      const r = await $.model.complete(
        { model: 'haiku', system: BRIEF_SYSTEM, prompt: answer.slice(0, 8000), maxTokens: 300, timeoutMs: 20_000 },
        { signal: stop.signal },
      )
      text = r.isAnswered && r.text.trim() !== '' ? speakable(r.text) : opening(text)
    } catch {
      text = opening(text)
    }
  }
  if (stop.signal.aborted || text === '') return

  const voice = pickVoice(languageOf(text), voices, chosen)
  $.ui.status('🔊 speaking · type to interrupt')
  try {
    await $.audio.speak(text.slice(0, 4000), { ...(voice === undefined ? {} : { voice }), signal: stop.signal })
  } catch (err) {
    if (!stop.signal.aborted && !hasWarned) {
      hasWarned = true
      $.ui.toast(`Narrator can't speak here: ${err instanceof Error ? err.message : String(err)}`)
    }
  } finally {
    if (current === stop) {
      current = null
      $.ui.status(undefined)
    }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'narrate',
      description: 'Narrate replies out loud (narrator mod): on/brief, full, off, stop, test, voice <name>',
      argumentHint: '[on | full | off | stop | test | voice <name>]',
      immediate: true,
    })
    try {
      const r = await $.process.run(['say', '-v', '?'], { timeoutMs: 10_000 })
      if (r.exitCode === 0) voices = parseVoices(r.stdout)
    } catch {
      voices = [] // no `say` (Linux): the platform's default voice
    }
    return next(e)
  })

  // Talking over it: a new prompt cuts the narration off.
  on('prompt.submit', async ($, e, next) => {
    if (e.command === undefined && e.isMeta !== true) current?.abort('interrupted')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined && e.reason === 'answer') {
      void narrate($, e.answer).catch(() => undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'narrate' }, async ($, e) => {
    const cmd = parseNarrate(e.args)
    const { mode, voice } = await settings($)

    if (cmd.kind === 'mode') {
      await $.store.set('mode', cmd.mode)
      if (cmd.mode === 'off') current?.abort('off')
      const said = cmd.mode === 'off' ? 'off' : cmd.mode === 'full' ? 'on, reading whole replies' : 'on, short spoken version of each reply'
      return { text: `Narrator ${said}.`, isTextDisplayOnly: true }
    }
    if (cmd.kind === 'voice') {
      await $.store.set('voice', cmd.voice === 'auto' ? '' : cmd.voice)
      void narrate($, SAMPLE_ES, 'full').catch(() => undefined)
      return { text: cmd.voice === 'auto' ? 'Narrator voice: automatic.' : `Narrator voice: ${cmd.voice}.`, isTextDisplayOnly: true }
    }
    if (cmd.kind === 'stop') {
      current?.abort('stopped')
      return { text: 'Narration stopped.', isTextDisplayOnly: true }
    }
    if (cmd.kind === 'test') {
      void narrate($, SAMPLE_ES, 'full').catch(() => undefined)
      return { text: 'Narrator test playing.', isTextDisplayOnly: true }
    }
    const es = voices.filter(v => v.locale.startsWith('es')).map(v => v.name)
    return {
      text: [
        `Narrator: ${mode === 'off' ? 'off' : mode === 'full' ? 'on (full replies)' : 'on (short spoken version)'}.`,
        `Voice: ${voice ?? `automatic (${pickVoice('es', voices) ?? 'system default'} for Spanish, ${pickVoice('en', voices) ?? 'system default'} for English)`}.`,
        es.length > 0 ? `Spanish voices here: ${[...new Set(es)].join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      isTextDisplayOnly: true,
    }
  })
}

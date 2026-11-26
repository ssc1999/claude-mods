import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import {
  BRIEF_SYSTEM,
  type Mode,
  audioFromSse,
  languageOf,
  openAiError,
  parseNarrate,
  parseVoices,
  pickVoice,
  speakable,
  toneFor,
} from './speech'

/** Spoken as is when the plain text is this short; longer replies are retold. */
const SHORT = 280
const SAMPLE_ES = 'Hola, soy tu narrador. Cuando termine una respuesta te la contaré en voz alta, en corto. Si escribes, me callo.'
const OPENAI_SPEECH = 'https://api.openai.com/v1/audio/speech'

type Config = { key: string | undefined; voice: string; model: string }

let voices: { name: string; locale: string }[] = []
/** Whether `$.audio.play` has a player here: macOS (afplay) and Windows; a Linux terminal plays nothing. */
let canPlay = false
let current: AbortController | null = null
const warned = new Set<string>()

function warnOnce($: EngineInterface, key: string, text: string): void {
  if (warned.has(key)) return
  warned.add(key)
  $.ui.toast(text)
}

async function settings($: EngineInterface): Promise<{ mode: Mode; voice: string | undefined }> {
  const mode = await $.store.get('mode')
  const voice = await $.store.get('voice')
  return {
    mode: mode === 'full' || mode === 'off' ? mode : 'brief',
    voice: typeof voice === 'string' && voice !== '' ? voice : undefined,
  }
}

async function config($: EngineInterface, options: PluginOptions): Promise<Config> {
  const fromOptions = typeof options.openai_api_key === 'string' && options.openai_api_key.trim() !== '' ? options.openai_api_key.trim() : undefined
  const fromEnv = (await $.env.get('OPENAI_API_KEY'))?.trim()
  return {
    key: fromOptions ?? (fromEnv !== undefined && fromEnv !== '' ? fromEnv : undefined),
    voice: typeof options.voice === 'string' && options.voice !== '' ? options.voice : 'marin',
    model: typeof options.tts_model === 'string' && options.tts_model !== '' ? options.tts_model : 'gpt-4o-mini-tts',
  }
}

/** The OS name (`Darwin`, `Linux`, `Windows_NT`): `$.session.machine()`, which older builds lack, else `uname -s`. */
async function platform($: EngineInterface): Promise<string> {
  try {
    return (await $.session.machine()).sysname
  } catch {
    // older build: no session.machine
  }
  try {
    const r = await $.process.run(['uname', '-s'], { timeoutMs: 5_000 })
    if (r.exitCode === 0) return r.stdout.trim()
  } catch {
    // no uname (Windows)
  }
  return 'unknown'
}

/** The first sentences of a text, up to about `max` characters. */
function opening(text: string, max = 320): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '))
  return end > 80 ? cut.slice(0, end + 1) : `${cut}…`
}

/** Speaks with OpenAI's voice: true once played, false where it can't (then the system voice speaks). */
async function speakOpenAi($: EngineInterface, text: string, cfg: Config, stop: AbortController): Promise<boolean> {
  if (cfg.key === undefined || !canPlay) return false
  const lang = languageOf(text)
  const res = await $.http.fetch(OPENAI_SPEECH, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: cfg.model,
      voice: cfg.voice,
      input: text.slice(0, 4000),
      instructions: toneFor(lang),
      response_format: 'mp3',
      stream_format: 'sse',
    }),
  })
  if (!res.ok) {
    warnOnce($, `http-${res.status}`, `Narrator: ${openAiError(res.status, res.text)}. Using the Mac voice instead.`)
    return false
  }
  const audio = audioFromSse(res.text)
  if (audio === '') {
    warnOnce($, 'empty', 'Narrator: OpenAI sent no audio. Using the Mac voice instead.')
    return false
  }
  if (stop.signal.aborted) return true
  await $.audio.play({ base64: audio, mime: 'audio/mpeg' }, { signal: stop.signal })
  return true
}

/** Says a reply out loud: retold in a few spoken sentences, or read whole in full mode. */
async function narrate($: EngineInterface, options: PluginOptions, answer: string, force?: Mode): Promise<void> {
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

  $.ui.status('🔊 speaking · type to interrupt')
  try {
    let spoke = false
    try {
      spoke = await speakOpenAi($, text, await config($, options), stop)
    } catch (err) {
      if (stop.signal.aborted) return
      warnOnce($, 'openai', `Narrator: OpenAI voice failed (${err instanceof Error ? err.message : String(err)}). Using the Mac voice instead.`)
    }
    if (!spoke && !stop.signal.aborted) {
      const voice = pickVoice(languageOf(text), voices, chosen)
      await $.audio.speak(text.slice(0, 4000), { ...(voice === undefined ? {} : { voice }), signal: stop.signal })
    }
  } catch (err) {
    if (!stop.signal.aborted) warnOnce($, 'speak', `Narrator can't speak here: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (current === stop) {
      current = null
      $.ui.status(undefined)
    }
  }
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'narrate',
      description: 'Narrate replies out loud (narrator mod): on/brief, full, off, stop, test, voice <name>',
      argumentHint: '[on | full | off | stop | test | voice <name>]',
      immediate: true,
    })
    const sysname = await platform($)
    canPlay = sysname === 'Darwin' || sysname.startsWith('Windows')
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
      void narrate($, options, e.answer).catch(() => undefined)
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
      void narrate($, options, SAMPLE_ES, 'full').catch(() => undefined)
      return {
        text: `Mac fallback voice: ${cmd.voice === 'auto' ? 'automatic' : cmd.voice}. (The OpenAI voice is the plugin option "voice".)`,
        isTextDisplayOnly: true,
      }
    }
    if (cmd.kind === 'stop') {
      current?.abort('stopped')
      return { text: 'Narration stopped.', isTextDisplayOnly: true }
    }
    if (cmd.kind === 'test') {
      void narrate($, options, SAMPLE_ES, 'full').catch(() => undefined)
      return { text: 'Narrator test playing.', isTextDisplayOnly: true }
    }

    const cfg = await config($, options)
    const engine =
      cfg.key !== undefined && canPlay
        ? `OpenAI ${cfg.model}, voice ${cfg.voice}`
        : cfg.key === undefined
          ? 'Mac voice (no OpenAI key: run `claude plugin configure narrator@claude-mods` or set OPENAI_API_KEY)'
          : 'system voice (this machine has no audio player for the OpenAI voice)'
    return {
      text: [
        `Narrator: ${mode === 'off' ? 'off' : mode === 'full' ? 'on (full replies)' : 'on (short spoken version)'}.`,
        `Voice: ${engine}.`,
        `Fallback: ${voice ?? `${pickVoice('es', voices) ?? 'system default'} / ${pickVoice('en', voices) ?? 'system default'}`}.`,
      ].join(' '),
      isTextDisplayOnly: true,
    }
  })
}

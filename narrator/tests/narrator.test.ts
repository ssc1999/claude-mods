import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { audioFromSse, fromBase64, languageOf, openAiError, parseNarrate, parseVoices, pickVoice, speakable } from '../hooks/speech'

// The test runner has timers; the mod's types (no DOM, no Node) do not declare them.
declare const setTimeout: (fn: (...args: never[]) => void, ms: number) => unknown

test('markdown becomes plain speech', async () => {
  const md = [
    '**Hecho**: el widget está publicado en [GitHub](https://github.com/x/y).',
    '',
    '- Cambié `~/.claude/local-mods/file-tree/hooks/register.tsx`',
    '- Los tests pasan',
    '',
    '```bash',
    'claude plugin update file-tree',
    '```',
    '| a | b |',
    '|---|---|',
  ].join('\n')
  expect(speakable(md)).toBe('Hecho: el widget está publicado en GitHub. Cambié register.tsx Los tests pasan.')
})

test('the language is the one whose common words win', async () => {
  expect(languageOf('Hecho, el mod ya está instalado en la Raspberry y los tests pasan.')).toBe('es')
  expect(languageOf('Done, the mod is installed and the tests pass.')).toBe('en')
})

const SAY = [
  'Daniel              en_GB    # Hello! My name is Daniel.',
  'Eddy (Spanish (Spain)) es_ES    # ¡Hola! Me llamo Eddy.',
  'Mónica (Spanish (Spain)) es_ES    # ¡Hola! Me llamo Mónica.',
  'Paulina             es_MX    # ¡Hola! Me llamo Paulina.',
].join('\n')

test('voices: parsed from say, the best one per language, the person’s choice first', async () => {
  const voices = parseVoices(SAY)
  expect(voices.map(v => v.locale)).toEqual(['en_GB', 'es_ES', 'es_ES', 'es_MX'])
  expect(pickVoice('es', voices)).toBe('Mónica (Spanish (Spain))')
  expect(pickVoice('en', voices)).toBe('Daniel')
  expect(pickVoice('es', voices, 'Paulina')).toBe('Paulina')
  expect(pickVoice('es', [])).toBeUndefined()
})

test('/narrate arguments in English and Spanish', async () => {
  expect(parseNarrate('')).toEqual({ kind: 'status' })
  expect(parseNarrate('on')).toEqual({ kind: 'mode', mode: 'brief' })
  expect(parseNarrate('completo')).toEqual({ kind: 'mode', mode: 'full' })
  expect(parseNarrate('apagar')).toEqual({ kind: 'mode', mode: 'off' })
  expect(parseNarrate('calla')).toEqual({ kind: 'stop' })
  expect(parseNarrate('voz Paulina')).toEqual({ kind: 'voice', voice: 'Paulina' })
})

test('a finished turn is retold and spoken; a new prompt cuts it off', async ($, on) => {
  const spoken: string[] = []
  let completed = 0
  on('store.get', () => ({ value: undefined }))
  on('env.get', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1 }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', () => {
    completed++
    return { value: { isAnswered: true, text: 'Listo: el widget ya está en la Raspberry. ¿Lo pruebas?', usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  on('audio.speak', (_, e) => {
    spoken.push((e as { text: string }).text)
    return { value: { via: 'system' } }
  })

  const long = `He publicado el widget. ${'Detalle técnico largo sobre los cambios. '.repeat(12)}`
  await $.turn.complete({ answer: long, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  await new Promise(r => setTimeout(r, 50))

  expect(completed).toBe(1)
  expect(spoken).toEqual(['Listo: el widget ya está en la Raspberry. ¿Lo pruebas?'])

  await $.turn.complete({ answer: 'Hecho.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  await new Promise(r => setTimeout(r, 50))
  expect(completed).toBe(1) // short replies are spoken as written
  expect(spoken.at(-1)).toBe('Hecho.')
})

test('SSE audio chunks are decoded one by one and joined', async () => {
  // Two chunks, each padded on its own: "Hi" and "!!!"
  const body = [
    'data: {"type":"speech.audio.delta","audio":"SGk="}',
    '',
    'data: {"type":"speech.audio.delta","audio":"ISEh"}',
    '',
    'data: {"type":"speech.audio.done","usage":{"input_tokens":5}}',
  ].join('\n')
  expect([...fromBase64(audioFromSse(body))].map(c => String.fromCharCode(c)).join('')).toBe('Hi!!!')
  expect(openAiError(401, '{"error":{"message":"Incorrect API key provided"}}')).toBe('OpenAI 401: Incorrect API key provided')
  expect(openAiError(500, 'oops')).toBe('OpenAI 500')
})

const SSE = 'data: {"type":"speech.audio.delta","audio":"SUQz"}\n\ndata: {"type":"speech.audio.done"}\n'

function macEngine(on: Parameters<TestBody>[1], calls: { fetch: string[]; played: string[]; spoken: string[] }, fetchOk = true) {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'narrate' } }) as never)
  // No session.machine stand-in: older builds have no such event, so the mod's
  // `uname -s` fallback answers, which works on every build.
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: (e as { argv: string[] }).argv[0] === 'uname' ? 'Darwin\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('store.get', () => ({ value: undefined }))
  on('env.get', () => ({ value: undefined }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('http.fetch', (_, e) => {
    calls.fetch.push(JSON.stringify(e))
    return { value: fetchOk ? { status: 200, ok: true, headers: {}, text: SSE } : { status: 401, ok: false, headers: {}, text: '{"error":{"message":"bad key"}}' } }
  })
  on('audio.play', (_, e) => {
    calls.played.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  on('audio.speak', (_, e) => {
    calls.spoken.push((e as { text: string }).text)
    return { value: { via: 'system' } }
  })
}

test('with a key on a Mac, the OpenAI voice speaks in the reply’s tone', { options: { openai_api_key: 'sk-test', voice: 'coral' } }, async ($, on) => {
  const calls = { fetch: [] as string[], played: [] as string[], spoken: [] as string[] }
  macEngine(on, calls)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.complete({ answer: 'Hecho, ya está en la Raspberry.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  await new Promise(r => setTimeout(r, 50))

  expect(calls.fetch.length).toBe(1)
  expect(calls.fetch[0]).toContain('api.openai.com/v1/audio/speech')
  expect(calls.fetch[0]).toContain('\\"voice\\":\\"coral\\"')
  expect(calls.fetch[0]).toContain('\\"stream_format\\":\\"sse\\"')
  expect(calls.fetch[0]).toContain('español de España')
  expect(calls.played[0]).toContain('"base64":"SUQz"')
  expect(calls.played[0]).toContain('audio/mpeg')
  expect(calls.spoken).toEqual([])
})

test('a refused key falls back to the Mac voice', { options: { openai_api_key: 'sk-bad' } }, async ($, on) => {
  const calls = { fetch: [] as string[], played: [] as string[], spoken: [] as string[] }
  macEngine(on, calls, false)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.complete({ answer: 'Hecho.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  await new Promise(r => setTimeout(r, 50))

  expect(calls.played).toEqual([])
  expect(calls.spoken).toEqual(['Hecho.'])
})

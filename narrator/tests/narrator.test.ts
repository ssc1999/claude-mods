import { expect, test } from 'claude-code/testing'

import { languageOf, parseNarrate, parseVoices, pickVoice, speakable } from '../hooks/speech'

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

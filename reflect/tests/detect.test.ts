import { expect, test } from 'claude-code/testing'

import { isCorrection } from '../hooks/detect'

test('corrections are caught, in English and Spanish', async () => {
  for (const text of [
    'no, use the existing cache instead',
    "Don't add comments to every line",
    'I wish we had done it with a migration',
    "that's not what I asked for",
    'this does not look good, the band is too tall',
    'from now on reply in Spanish',
    'Eso no. Usa el componente que ya existe',
    'te dije que no repitas la consulta',
    'a partir de ahora escribe los tests primero',
    'nunca uses var en este proyecto',
    'en vez de un modal pon una banda',
    'mal, el puerto es el 8080',
  ]) {
    expect({ text, hit: isCorrection(text) }).toEqual({ text, hit: true })
  }
})

test('ordinary prompts are not', async () => {
  for (const text of [
    'Build the top 4',
    'no problem, thanks!',
    'No worries',
    'Now add a test for the parser',
    'transcribe this video and tell me which mods you could build',
    'what does the scoring step do?',
    '/compact',
    'notice how the map renders',
    'nonetheless, ship it',
    'monday deploy please',
  ]) {
    expect({ text, hit: isCorrection(text) }).toEqual({ text, hit: false })
  }
})

// Does a message read like a correction of what Claude just did?
// English and Spanish. A false hit costs one click on "Dismiss", a miss costs
// nothing, so it errs towards asking.

const L = '(?<![\\p{L}\\p{N}])' // word start, accents included
const R = '(?![\\p{L}\\p{N}])' // word end

const OPENERS = [
  'no',
  'nope',
  'nah',
  'wrong',
  "don'?t",
  'do not',
  'never',
  'not like that',
  "that'?s (?:not|wrong)",
  'this is wrong',
  'eso no',
  'así no',
  'mal',
  'nunca',
  'no hagas',
  'deja de',
  'tampoco',
  'incorrecto',
]

const ANYWHERE = [
  'i (?:wish|wanted|asked(?: you)?|said|told you)',
  'why did you',
  "you (?:should(?:n'?t)? have|forgot|missed|ignored)",
  'from now on',
  'next time',
  'going forward',
  'always (?:use|do|ask|check)',
  'never (?:use|do|add|write)',
  'instead of',
  "(?:this|that|it) (?:doesn'?t|does not) look (?:good|right)",
  "that'?s not what",
  'stop (?:doing|using|adding)',
  'te (?:dije|he dicho|pedí|pedi)',
  'por qué (?:has|hiciste|pusiste)',
  'a partir de ahora',
  'la próxima vez',
  'la proxima vez',
  'siempre (?:usa|haz|pon|pregunta)',
  'nunca (?:uses|hagas|pongas|añadas)',
  'en (?:vez|lugar) de',
  'no me gusta',
  'no es (?:eso|así|lo que)',
  'otra vez',
]

const NOT_FEEDBACK = new RegExp(`^\\s*(?:no (?:problem|worries|rush|hay prisa|pasa nada)|no,? (?:thanks|gracias))${R}`, 'iu')
const OPENER = new RegExp(`^\\s*(?:${OPENERS.join('|')})${R}`, 'iu')
const PHRASE = new RegExp(`${L}(?:${ANYWHERE.join('|')})${R}`, 'iu')

export function isCorrection(text: string): boolean {
  const head = text.slice(0, 400)
  if (head.trim().length < 2 || head.trimStart().startsWith('/')) return false
  if (NOT_FEEDBACK.test(head)) return false
  return OPENER.test(head) || PHRASE.test(head)
}

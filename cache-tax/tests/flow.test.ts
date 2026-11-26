import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const T0 = 1_700_000_000_000
const USAGE = {
  input_tokens: 10,
  output_tokens: 50,
  cache_read_input_tokens: 80_000,
  cache_creation_input_tokens: 2_000,
  ephemeral_5m_input_tokens: 0,
  ephemeral_1h_input_tokens: 2_000,
  model: 'claude-opus-5-5',
}

type On = Parameters<TestBody>[1]

function engine(on: On, now: { t: number }, answer: string, asked: string[], sent: string[]) {
  on('clock.now', () => ({ value: now.t }))
  on('session.usage', () => ({ value: { startedAt: T0, context: { tokens: 80_000, window: 200_000 }, rateLimits: [] } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asked.push(e.questions[0]?.question ?? '')
    return { result: { questions: [], answers: { [e.questions[0]?.question ?? '']: answer } } } as never
  })
}

async function oneTurn($: Parameters<TestBody>[0]) {
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE } as never)
}

test('a warm cache sends without asking', async ($, on) => {
  const now = { t: T0 }
  const asked: string[] = []
  const sent: string[] = []
  engine(on, now, 'Cancel', asked, sent)
  await oneTurn($)

  now.t = T0 + 30 * 60_000
  await $.prompt.submit({ text: 'next step', wait: false, origin: { kind: 'composer' } })

  expect(asked).toEqual([])
  expect(sent).toEqual(['next step'])
})

test('a cold cache asks first, and Cancel holds the message back', async ($, on) => {
  const now = { t: T0 }
  const asked: string[] = []
  const sent: string[] = []
  engine(on, now, 'Cancel', asked, sent)
  await oneTurn($)

  now.t = T0 + 75 * 60_000
  const r = await $.prompt.submit({ text: 'back from lunch', wait: false, origin: { kind: 'composer' } })

  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('went cold 15m ago')
  expect(asked[0]).toContain('80k tokens')
  expect(asked[0]).toContain('20x')
  expect(sent).toEqual([])
  expect('drop' in r && r.drop).toContain('not sent')
})

test('a cold cache with "Send it" goes through', async ($, on) => {
  const now = { t: T0 }
  const asked: string[] = []
  const sent: string[] = []
  engine(on, now, 'Send it', asked, sent)
  await oneTurn($)

  now.t = T0 + 75 * 60_000
  await $.prompt.submit({ text: 'back from lunch', wait: false, origin: { kind: 'composer' } })

  expect(asked.length).toBe(1)
  expect(sent).toEqual(['back from lunch'])
})

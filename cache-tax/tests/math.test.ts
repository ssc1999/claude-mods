import { expect, test } from 'claude-code/testing'

import { coldMultiplier, FIVE_MIN, isCold, ONE_HOUR, parseKeepWarm, shouldPing, statusText, ttlFrom } from '../hooks/math'

const T0 = 1_700_000_000_000

test('the lifetime comes from what the turn wrote', async () => {
  const base = { cache_read_input_tokens: 1, cache_creation_input_tokens: 1 }
  expect(ttlFrom({ ...base, ephemeral_1h_input_tokens: 500, ephemeral_5m_input_tokens: 0 }, FIVE_MIN)).toBe(ONE_HOUR)
  expect(ttlFrom({ ...base, ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 500 }, ONE_HOUR)).toBe(FIVE_MIN)
  expect(ttlFrom({ ...base }, ONE_HOUR)).toBe(ONE_HOUR)
  expect(ttlFrom(undefined, FIVE_MIN)).toBe(FIVE_MIN)
})

test('a cold message costs 20x on a 1h cache and 12.5x on a 5m one', async () => {
  expect(coldMultiplier(ONE_HOUR)).toBe(20)
  expect(coldMultiplier(FIVE_MIN)).toBe(12.5)
})

test('cold means past the lifetime', async () => {
  expect(isCold(null, ONE_HOUR, T0)).toBe(false)
  expect(isCold(T0, ONE_HOUR, T0 + 59 * 60_000)).toBe(false)
  expect(isCold(T0, ONE_HOUR, T0 + 61 * 60_000)).toBe(true)
})

test('a ping goes out in the last five minutes, only when idle and still warm', async () => {
  const clock = { lastWarmAt: T0, ttlMs: ONE_HOUR, isBusy: false }
  const until = T0 + 4 * ONE_HOUR
  expect(shouldPing(clock, until, T0 + 50 * 60_000)).toBe(false)
  expect(shouldPing(clock, until, T0 + 56 * 60_000)).toBe(true)
  expect(shouldPing(clock, until, T0 + 61 * 60_000)).toBe(false)
  expect(shouldPing({ ...clock, isBusy: true }, until, T0 + 56 * 60_000)).toBe(false)
  expect(shouldPing(clock, null, T0 + 56 * 60_000)).toBe(false)
  expect(shouldPing({ ...clock, ttlMs: FIVE_MIN }, until, T0 + 4 * 60_000 + 30_000)).toBe(true)
})

test('the status line says time left or what a cold message re-reads', async () => {
  const clock = { lastWarmAt: T0, ttlMs: ONE_HOUR }
  expect(statusText({ lastWarmAt: null, ttlMs: ONE_HOUR }, null, 50_000, T0)).toBeUndefined()
  expect(statusText(clock, null, 50_000, T0 + 20 * 60_000)).toBe('cache warm 40m')
  expect(statusText(clock, null, 123_456, T0 + 2 * ONE_HOUR)).toBe('cache cold · next msg re-reads 123k')
  expect(statusText(clock, T0 + 2 * ONE_HOUR, 1, T0 + 30 * 60_000)).toBe('cache warm 30m · keepwarm 1h 30m')
})

test('/keepwarm arguments', async () => {
  expect(parseKeepWarm('')).toEqual({ hours: 2 })
  expect(parseKeepWarm('3h')).toEqual({ hours: 3 })
  expect(parseKeepWarm('24')).toEqual({ hours: 8 })
  expect(parseKeepWarm('off')).toBe('off')
  expect(parseKeepWarm('status')).toBe('status')
})

// Pure arithmetic about the prompt cache, so the tests can call it directly.
//
// Anthropic's list rates, as multiples of the base input price: a 5-minute
// cache write costs 1.25x, a 1-hour write 2x, a cache read 0.1x. A message
// after the cache lapsed re-writes the whole conversation instead of reading it.

export const FIVE_MIN = 5 * 60_000
export const ONE_HOUR = 60 * 60_000

/** Below this many context tokens a cold message costs too little to stop for. */
export const MIN_TOKENS = 20_000

export type CacheUsage = {
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  ephemeral_5m_input_tokens?: number
  ephemeral_1h_input_tokens?: number
}

/** The entry lifetime a turn's usage shows, or `previous` when it shows none. */
export function ttlFrom(usage: CacheUsage | undefined, previous: number): number {
  if (usage === undefined) return previous
  if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) return ONE_HOUR
  if ((usage.ephemeral_5m_input_tokens ?? 0) > 0) return FIVE_MIN
  return previous
}

/** How many warm messages one cold message costs, in input tokens. */
export const coldMultiplier = (ttlMs: number): number => (ttlMs >= ONE_HOUR ? 2 : 1.25) / 0.1

/** Is the cache past its lifetime at `now`? */
export const isCold = (lastWarmAt: number | null, ttlMs: number, now: number): boolean =>
  lastWarmAt !== null && now - lastWarmAt > ttlMs

/** How long before expiry a keep-warm ping goes out. */
export const pingLead = (ttlMs: number): number => Math.min(5 * 60_000, Math.round(ttlMs / 5))

/** Time to ping: still warm, inside the lead window, keepwarm on, nothing running. */
export function shouldPing(
  clock: { lastWarmAt: number | null; ttlMs: number; isBusy: boolean },
  until: number | null,
  now: number,
): boolean {
  if (until === null || now >= until || clock.isBusy || clock.lastWarmAt === null) return false
  const age = now - clock.lastWarmAt
  return age < clock.ttlMs && age >= clock.ttlMs - pingLead(clock.ttlMs)
}

export const kTokens = (n: number): string => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`)

export const minutes = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 > 0 ? ` ${m % 60}m` : ''}` : `${m}m`
}

/** The status line: time left, or what a cold message would cost. */
export function statusText(
  clock: { lastWarmAt: number | null; ttlMs: number },
  keepWarmUntil: number | null,
  tokens: number | undefined,
  now: number,
): string | undefined {
  if (clock.lastWarmAt === null) return undefined
  const keep = keepWarmUntil !== null && now < keepWarmUntil ? ` · keepwarm ${minutes(keepWarmUntil - now)}` : ''
  if (isCold(clock.lastWarmAt, clock.ttlMs, now)) {
    return `cache cold${tokens !== undefined ? ` · next msg re-reads ${kTokens(tokens)}` : ''}${keep}`
  }
  return `cache warm ${minutes(clock.ttlMs - (now - clock.lastWarmAt))}${keep}`
}

/** `/keepwarm` arguments: hours on (default 2, at most 8), or off. */
export function parseKeepWarm(args: string): { hours: number } | 'off' | 'status' {
  const a = args.trim().toLowerCase()
  if (a === 'off' || a === 'stop' || a === '0') return 'off'
  if (a === 'status' || a === '?') return 'status'
  if (a === '') return { hours: 2 }
  const n = Number.parseFloat(a.replace(/h(ours?)?$/, ''))
  return Number.isFinite(n) && n > 0 ? { hours: Math.min(8, n) } : { hours: 2 }
}

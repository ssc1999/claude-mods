export type CacheClock = {
  /** When the main thread's cache was last written or read, ms since the epoch. */
  lastWarmAt: number | null
  /** How long an entry lives, read from the last turn's cache writes. */
  ttlMs: number
  /** True while a main-thread turn runs (its requests keep the cache warm). */
  isBusy: boolean
}

export type KeepWarm = {
  /** Keep pinging until this time, ms since the epoch; null when off. */
  until: number | null
  /** Pings sent since it was turned on. */
  pings: number
}

declare module 'claude-code' {
  interface PluginState {
    'cache-tax': { clock: CacheClock; keepWarm: KeepWarm }
  }
}

export type Correction = {
  /** The person's message, cut to 600 characters. */
  text: string
  /** When it was sent, ms since the epoch. */
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    reflect: { pending: Correction | null }
  }
}

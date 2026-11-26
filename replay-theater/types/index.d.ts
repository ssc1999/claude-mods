export type EditStep = {
  /** Absolute path. */
  path: string
  tool: string
  /** First changed line in the file before the edit, 1-based. */
  startLine: number
  /** Unified-diff hunks (from the first @@ line). */
  diff: string
  added: number
  removed: number
  /** A note under the diff, e.g. "every occurrence was replaced". */
  note?: string
}

declare module 'claude-code' {
  interface PluginState {
    'replay-theater': {
      /** Edits of the turn now running. */
      current: Shaped<EditStep[]>
      /** Edits of the last finished turn: what the replay shows. */
      last: Shaped<EditStep[]>
      index: number
      isPlaying: boolean
      isBandHidden: boolean
    }
  }
}

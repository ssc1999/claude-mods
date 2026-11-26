export type FileMark = {
  /** Absolute path. */
  path: string
  reads: number
  isEdited: boolean
  isCommitted: boolean
  /** A tool is reading or writing it right now. */
  isActive: boolean
  /** Last touched, ms since the epoch. */
  lastAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'file-tree': { files: Shaped<FileMark[]>; hasAutoOpened: boolean }
  }
}

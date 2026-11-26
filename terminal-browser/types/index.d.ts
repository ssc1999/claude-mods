export type Mode = 'pixels' | 'image' | 'text'

export type Page = {
  /** What was asked for, as typed. */
  input: string
  /** What was loaded: a URL, or "gh pr view N". */
  url: string
  title: string
  /** The page as Markdown (reader view). */
  markdown: string
  /** Terminal pixels: Raster cells, base64, with their size. */
  raster?: { columns: number; rows: number; cells: string }
  /** A downscaled PNG for terminals that draw images, base64, with its aspect (height / width). */
  png?: { base64: string; aspect: number }
  /** Why something is missing, shown under the page. */
  note?: string
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'terminal-browser': {
      page: Shaped<Page | null>
      mode: Mode
      history: string[]
      loading: string | null
      error: string | null
    }
  }
}

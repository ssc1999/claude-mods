import type { Register, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

// Denzify "Ink": warm paper #f2f0e3 and near-black
// ink #2E2E2E by day, the email-night ground #16140f after dark, and one
// accent, Iris #5348C7. Semantics keep their meaning: red, green, amber.
// text-muted is darkened from the brand's #8a8474, which is a caption colour
// that falls under 4.5:1 on paper.
const { theme, problems } = makeColors({
  label: 'Ink',
  roles: { accent: '#5348C7', danger: '#cf3a4e', success: '#0e8f66', warning: '#b45309', pro: '#7a5cc7' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#f2f0e3',
        'surface-1': '#f7f5ec',
        'surface-2': '#fbfaf3',
        'text-primary': '#2e2e2e',
        'text-secondary': '#5c574a',
        'text-muted': '#6b6657',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#16140f',
        'surface-1': '#1c1a14',
        'surface-2': '#221f18',
        'surface-3': '#27241c',
        'text-primary': '#f3f1e6',
        'text-secondary': '#cfcab8',
        'text-muted': '#a8a290',
      },
    },
  },
})

const COLORS: ThemeSetArgs = { colors: theme }

// Ink sets headlines in a serif (Newsreader); the app takes generic families.
const STYLED: ThemeSetArgs = {
  colors: theme,
  style: {
    Heading: { fontFamily: ['serif'], fontWeight: 'semibold' },
    UserMessage: { backgroundColor: 'surface-2', radius: 10, paddingX: 14, paddingY: 10 },
    ToolUse: { fontFamily: ['mono'] },
  },
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))
    if (unpainted !== undefined) $.ui.toast(unpainted)

    let set
    try {
      set = await $.theme.set(STYLED)
    } catch (error) {
      $.ui.log(`ink-skin: style refused, colours only: ${String(error)}`)
      set = await $.theme.set(COLORS)
    }
    if (!set.isDrawn) $.ui.status(set.reason)

    return next(e)
  })
}

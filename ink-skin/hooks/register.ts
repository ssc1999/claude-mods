import type { Register, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

// "Grafito": cool steel graphite after dark, cool light gray by day, sky blue
// as the one accent. Claude's own look is warm (cream by day, warm near-black
// by night), so the first Ink palette sat a few percent from it and read as
// the default. A cool blue-gray reads as clearly different.
// Semantics keep their meaning: red, green, amber.
const { theme, problems } = makeColors({
  label: 'Grafito',
  roles: { accent: '#4c9be8', danger: '#e5534b', success: '#3fae6a', warning: '#d29922', pro: '#a371f7' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#e3e7ec',
        'surface-1': '#ecf0f3',
        'surface-2': '#f6f8fa',
        'text-primary': '#151a21',
        'text-secondary': '#3f4956',
        'text-muted': '#56606d',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#0f1318',
        'surface-1': '#151a21',
        'surface-2': '#1a2029',
        'surface-3': '#1f2630',
        'text-primary': '#e8edf3',
        'text-secondary': '#bcc6d1',
        'text-muted': '#95a1ae',
      },
    },
  },
})

const COLORS: ThemeSetArgs = { colors: theme }

// White on #2766a8 is 5.9:1, so the bubble holds in both modes.
const STYLED: ThemeSetArgs = {
  colors: theme,
  style: {
    Heading: { fontWeight: 'semibold' },
    UserMessage: {
      backgroundColor: '#2766a8',
      color: '#ffffff',
      radius: 14,
      paddingX: 14,
      paddingY: 10,
    },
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

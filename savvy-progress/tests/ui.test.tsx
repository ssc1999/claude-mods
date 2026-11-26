import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]

const BAND = {
  plugin: 'savvy-progress',
  component: 'AbovePrompt',
  requestId: 'savvy-progress',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 6, bodyColumns: 100, scroll: { offset: 0, bodyRows: 6 } },
} as const

const PANE = {
  plugin: 'savvy-progress',
  component: 'Pane',
  requestId: 'savvy-agents',
  props: { title: 'Agents', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

function engine(on: On) {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('clock.now', () => ({ value: 1_000_000 }))
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
}

test('the band shows the plan as a progress bar', async ($, on) => {
  engine(on)
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Parse', status: 'completed', activeForm: 'Parsing' },
      { content: 'Render', status: 'in_progress', activeForm: 'Rendering' },
    ],
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    expect((await ui.find({ type: 'Text', text: /Render/ }))?.text).toContain('Render')
    expect((await ui.find({ type: 'Text', text: /1\/2/ }))?.text).toContain('1/2')
    await ui.unmount()
  }
})

test('the panel draws a crab per agent on terminal and desktop', async ($, on) => {
  engine(on)
  on('state.get', (_, e) =>
    (e as { key: string }).key === 'agents'
      ? {
          value: {
            value: { shape: 'agents-1', value: [{ id: 'a1', name: 'find callers', type: 'Explore', model: 'haiku', status: 'running', tokens: 12_345, usd: 0.04, startTime: 990_000 }] },
            version: 1,
          },
        }
      : ({ value: undefined } as never),
  )

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    expect((await ui.find({ type: 'Text', text: /find callers/ }))?.text).toBe('find callers')
    expect(await ui.find({ type: surface === 'terminal' ? 'Raster' : 'Svg' } as never)).toBeDefined()
    await ui.unmount()
  }
})

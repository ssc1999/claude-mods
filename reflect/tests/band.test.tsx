import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const BAND = {
  plugin: 'reflect',
  component: 'AbovePrompt',
  requestId: 'reflect',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 6 },
  },
} as const

function engineBand(on: Parameters<TestBody>[1]) {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
}

test('a correction raises the band, and Save sends Claude the rule to write', async ($, on) => {
  engineBand(on)
  const submitted: string[] = []
  on('session.turns', () => ({ value: 3 }))
  on('clock.now', () => ({ value: 1_000 }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })

  await $.prompt.submit({ text: "no, don't use tabs for indentation", wait: false, origin: { kind: 'composer' } })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    expect((await ui.find({ type: 'Text', text: /tabs for/ }))?.text).toContain('tabs for')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  await ui.press({ key: 'memory' })
  await ui.unmount()

  const sent = submitted.at(-1) ?? ''
  expect(sent).toContain('[Reflect]')
  expect(sent).toContain('feedback memory')
  expect(sent).toContain("> no, don't use tabs for indentation")

  const after = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await after.find({ type: 'Text', text: /tabs for/ })).toBeUndefined()
  await after.unmount()
})

test('an ordinary prompt raises nothing', async ($, on) => {
  engineBand(on)
  on('session.turns', () => ({ value: 3 }))
  on('clock.now', () => ({ value: 1_000 }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.prompt.submit({ text: 'Build the top 4', wait: false, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await ui.find({ type: 'Button', key: 'memory' } as never)).toBeUndefined()
  await ui.unmount()
})

import { expect, test } from 'claude-code/testing'

import { editDiff, hunks, lineOps, writeDiff } from '../hooks/diff'

test('an Edit becomes one hunk at its line in the file', async () => {
  const before = 'a\nb\nc\nd\n'
  const d = editDiff(before, 'c\n', 'C1\nC2\n', false)
  expect(d.startLine).toBe(3)
  expect(d.diff).toBe('@@ -3,1 +3,2 @@\n-c\n+C1\n+C2')
  expect([d.added, d.removed]).toEqual([2, 1])
})

test('replace_all says how many it replaced', async () => {
  const d = editDiff('x y x y x', 'x', 'z', true)
  expect(d.note).toBe('Replaced all 3 occurrences; the first is shown.')
})

test('a Write diffs the whole file, keeping only nearby context', async () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
  const after = before.replace('line 10', 'LINE TEN')
  const d = writeDiff(before, after)
  expect(d.startLine).toBe(10)
  expect(d.diff.split('\n')[0]).toBe('@@ -7,7 +7,7 @@')
  expect(d.diff).toContain('-line 10\n+LINE TEN')
  expect(d.diff).not.toContain('line 1\n')
})

test('a new file is all added lines', async () => {
  const d = writeDiff(null, 'one\ntwo\n')
  expect(d.diff).toBe('@@ -0,0 +1,2 @@\n+one\n+two')
  expect(d.note).toBe('New file.')
})

test('two far-apart changes make two hunks', async () => {
  const a = Array.from({ length: 30 }, (_, i) => `l${i}`)
  const b = a.map((l, i) => (i === 2 || i === 25 ? `${l}!` : l))
  expect(hunks(lineOps(a, b), 1).match(/^@@/gm)?.length).toBe(2)
})

const PANE = {
  plugin: 'replay-theater',
  component: 'Pane',
  requestId: 'replay-theater',
  props: { title: 'Replay', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('a turn of edits replays step by step, on terminal and desktop', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('fs.stat', () => ({ value: { size: 10, isFile: true } }) as never)
  on('fs.read', () => ({ value: 'a\nb\nc\n' }))
  on('session.root', () => ({ value: '/repo' }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)

  await $.turn.start({ text: 'edit', turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts', old_string: 'b\n', new_string: 'B\n' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/b.ts', old_string: 'c\n', new_string: 'C\n' })
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    expect((await ui.find({ type: 'Text', text: /^1\/2$/ }))?.text).toBe('1/2')
    expect((await ui.find({ type: 'Text', text: /a\.ts/ }))?.text).toContain('src/a.ts:2')
    await ui.press({ key: 'next' })
    expect((await ui.find({ type: 'Text', text: /^2\/2$/ }))?.text).toBe('2/2')
    await ui.press({ key: 'prev' })
    await ui.unmount()
  }
})

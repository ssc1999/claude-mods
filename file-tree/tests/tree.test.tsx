import { expect, test } from 'claude-code/testing'

import type { FileMark } from '../types'
import { glance, isCommit, sections, shown, splitPath, touched } from '../hooks/tree'

const m = (path: string, extra: Partial<FileMark> = {}): FileMark => ({
  path,
  reads: 1,
  isEdited: false,
  isCommitted: false,
  isActive: false,
  lastAt: 0,
  ...extra,
})

test('paths show relative to the project, else with ~, split into name and folder', async () => {
  expect(shown('/repo/src/a.ts', '/repo', '/home/me')).toBe('src/a.ts')
  expect(shown('/home/me/notes.md', '/repo', '/home/me')).toBe('~/notes.md')
  expect(shown('/etc/hosts', '/repo', '/home/me')).toBe('/etc/hosts')
  expect(splitPath('web/src/app/page.tsx')).toEqual({ name: 'page.tsx', folder: 'web/src/app' })
  expect(splitPath('README.md')).toEqual({ name: 'README.md', folder: '' })
})

test('files group as editing, changes, committed, read, newest first', async () => {
  const list = [
    m('/r/a.ts', { lastAt: 1 }),
    m('/r/b.ts', { isEdited: true, lastAt: 2 }),
    m('/r/c.ts', { isEdited: true, lastAt: 5 }),
    m('/r/d.ts', { isEdited: true, isCommitted: true, lastAt: 3 }),
    m('/r/e.ts', { isActive: true, lastAt: 4 }),
  ]
  expect(sections(list).map(s => [s.title, s.marks.map(x => x.path)])).toEqual([
    ['Editing', ['/r/e.ts']],
    ['Changes', ['/r/c.ts', '/r/b.ts']],
    ['Committed', ['/r/d.ts']],
    ['Read', ['/r/a.ts']],
  ])
  const g = glance(list, 3)
  expect(g.shown.map(x => x.path)).toEqual(['/r/e.ts', '/r/c.ts', '/r/b.ts'])
  expect(g.more).toBe(2)
})

test('which tools touch which file', async () => {
  expect(touched('Read', { file_path: '/a' })).toEqual({ path: '/a', isWrite: false })
  expect(touched('Edit', { file_path: '/a', old_string: 'x', new_string: 'y' })).toEqual({ path: '/a', isWrite: true })
  expect(touched('NotebookEdit', { notebook_path: '/n.ipynb' })).toEqual({ path: '/n.ipynb', isWrite: true })
  expect(touched('Bash', { command: 'ls' })).toBeNull()
  expect(isCommit('git add -A && git commit -m "x"')).toBe(true)
  expect(isCommit('git -C repo commit --amend')).toBe(true)
  expect(isCommit('git log --grep commit')).toBe(false)
})

const PANE = {
  plugin: 'file-tree',
  component: 'Pane',
  requestId: 'file-tree',
  props: { title: 'Files', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('an edit opens the widget; widget glances, the panel lists by section', async ($, on) => {
  const opened: unknown[] = []
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('clock.now', () => ({ value: 1 }))
  on('session.root', () => ({ value: '/repo' }))
  on('env.get', () => ({ value: '/home/me' }))
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)

  await $.tool.call({ tool: 'Read', file_path: '/repo/src/a.ts' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/lib/b.ts', old_string: 'x', new_string: 'y' })
  // One open, as a widget where this build passes `placement` on (older builds drop it).
  expect(opened.length).toBe(1)
  expect(['widget', undefined]).toContain((opened[0] as { placement?: string }).placement)

  const widget = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget', anchoredEdges: ['top', 'right'] } } as never)
  expect((await widget.find({ type: 'Text', text: /changed/ }))?.text).toBe('1 changed · 1 read')
  expect((await widget.find({ type: 'Text', text: /^b\.ts$/ }))?.text).toBe('b.ts')
  expect(await widget.find({ type: 'Button', key: 'close' } as never)).toBeUndefined()
  await widget.unmount()

  for (const surface of ['terminal', 'desktop'] as const) {
    const panel = await $.ui.mount({ ...PANE, surface } as never)
    expect((await panel.find({ type: 'Text', text: /^CHANGES/ }))?.text).toBe('CHANGES 1')
    expect((await panel.find({ type: 'Text', text: /^src\/lib$/ }))?.text).toBe('src/lib')
    expect(await panel.find({ type: 'Button', key: 'close' } as never)).toBeDefined()
    await panel.unmount()
  }
})

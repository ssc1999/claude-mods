import { expect, test } from 'claude-code/testing'

import type { FileMark } from '../types'
import { isCommit, rows, shown, touched } from '../hooks/tree'

const m = (path: string, extra: Partial<FileMark> = {}): FileMark => ({
  path,
  reads: 1,
  isEdited: false,
  isCommitted: false,
  isActive: false,
  lastAt: 0,
  ...extra,
})

test('paths show relative to the project, else with ~', async () => {
  expect(shown('/repo/src/a.ts', '/repo', '/home/me')).toBe('src/a.ts')
  expect(shown('/home/me/notes.md', '/repo', '/home/me')).toBe('~/notes.md')
  expect(shown('/etc/hosts', '/repo', '/home/me')).toBe('/etc/hosts')
})

test('the tree puts folders first and joins lone folder chains', async () => {
  const out = rows([m('/repo/web/src/app/page.tsx'), m('/repo/web/src/lib/utils.ts'), m('/repo/README.md')], '/repo', '/home/me')
  expect(out.map(r => `${'  '.repeat(r.depth)}${r.name}`)).toEqual([
    'web/src/',
    '  app/',
    '    page.tsx',
    '  lib/',
    '    utils.ts',
    'README.md',
  ])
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

test('a read and an edit show in the pane, on terminal and desktop', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('clock.now', () => ({ value: 1 }))
  on('session.root', () => ({ value: '/repo' }))
  on('env.get', () => ({ value: '/home/me' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)

  await $.tool.call({ tool: 'Read', file_path: '/repo/src/a.ts' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/b.ts', old_string: 'x', new_string: 'y' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    expect((await ui.find({ type: 'Text', text: /1 read/ }))?.text).toContain('1 edited')
    expect((await ui.find({ type: 'Text', text: /b\.ts/ }))?.text).toContain('●')
    await ui.unmount()
  }
})

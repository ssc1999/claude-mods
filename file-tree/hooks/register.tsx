import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FileMark } from '../types'
import { isCommit, rows, touched } from './tree'

const files = atom({ plugin: 'file-tree', key: 'files' } as const, [] as FileMark[], { shape: 'files-1' })
const hasAutoOpened = atom({ plugin: 'file-tree', key: 'hasAutoOpened' } as const, false)

const PANE = 'file-tree'
const MAX_FILES = 300

const mark = (list: FileMark[], path: string, change: (m: FileMark) => FileMark, at: number): FileMark[] => {
  const old = list.find(m => m.path === path) ?? { path, reads: 0, isEdited: false, isCommitted: false, isActive: false, lastAt: at }
  return [...list.filter(m => m.path !== path), change({ ...old, lastAt: at })].slice(-MAX_FILES)
}

const dirOf = (path: string) => path.slice(0, Math.max(1, path.lastIndexOf('/')))

/** Edited files whose changes git no longer shows are committed. */
async function refresh($: EngineInterface): Promise<void> {
  const edited = (await read($, files)).filter(m => m.isEdited)
  const states = new Map<string, boolean>()
  for (const m of edited.slice(-60)) {
    const r = await $.process.run(['git', '-C', dirOf(m.path), 'status', '--porcelain', '--', m.path], { timeoutMs: 10_000 })
    if (r.exitCode === 0) states.set(m.path, r.stdout.trim() === '')
  }
  if (states.size > 0) {
    await update($, files, list => list.map(m => (states.has(m.path) ? { ...m, isCommitted: states.get(m.path) as boolean } : m)))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'filetree', description: 'Show the files Claude has touched (file-tree mod)' })
    return next(e)
  })

  on('command.run', { command: 'filetree' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Files' })
    return { text: 'File tree opened.', isTextDisplayOnly: true }
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)

    if (tool === 'Bash') {
      const ran = await next(e)
      const command = (e as unknown as { command?: string }).command ?? ''
      if (isCommit(command) && !('deny' in ran && ran.deny !== undefined) && ran.isError !== true) await refresh($)
      return ran
    }

    const hit = touched(tool, e as unknown as Record<string, unknown>)
    if (hit === null) return next(e)

    if (hit.isWrite && !(await read($, hasAutoOpened))) {
      await update($, hasAutoOpened, () => true)
      void $.ui.open({ id: PANE, title: 'Files' })
    }

    const start = await $.clock.now()
    await update($, files, list => mark(list, hit.path, m => ({ ...m, isActive: true }), start))
    let ran
    try {
      ran = await next(e)
    } finally {
      const end = await $.clock.now()
      const isOk = ran !== undefined && !('deny' in ran && ran.deny !== undefined) && ran.isError !== true
      await update($, files, list =>
        mark(
          list,
          hit.path,
          m => ({
            ...m,
            isActive: false,
            reads: m.reads + (isOk && !hit.isWrite ? 1 : 0),
            ...(isOk && hit.isWrite ? { isEdited: true, isCommitted: false } : {}),
          }),
          end,
        ).filter(m => m.reads > 0 || m.isEdited || m.isActive),
      )
    }
    return ran
  }).catch(($, e, next) => next(e)) // never in the way of the tool: replays what it ran

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await refresh($)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const list = await read($, files)
    const root = await $.session.root()
    const home = (await $.env.get('HOME')) ?? ''

    if (list.length === 0) {
      return <Text dimColor>No files touched yet. Files Claude reads or edits show up here.</Text>
    }

    const edited = list.filter(m => m.isEdited && !m.isCommitted).length
    const committed = list.filter(m => m.isCommitted).length
    const readOnly = list.length - edited - committed

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1} alignItems="center">
          <Text dimColor>
            {readOnly} read · <Text color="warning">{edited} edited</Text> · <Text color="success">{committed} committed</Text>
          </Text>
          <Button key="clear" label="Clear" plain onPress={() => update($, files, () => [])} />
        </Box>
        {rows(list, root, home).map((row, i) => {
          const pad = '  '.repeat(row.depth)
          if (row.isDir || row.mark === undefined) {
            return (
              <Text key={`d${i}`} dimColor wrap="truncate-end">
                {pad}
                {row.name}
              </Text>
            )
          }
          const m = row.mark
          const [icon, color] = m.isActive
            ? (['◆', 'claude'] as const)
            : m.isCommitted
              ? (['✓', 'success'] as const)
              : m.isEdited
                ? (['●', 'warning'] as const)
                : (['·', 'subtle'] as const)
          return (
            <Text key={`f${i}`} wrap="truncate-end">
              {pad}
              <Text color={color}>{icon} </Text>
              <Text color={m.isActive ? 'claude' : m.isEdited || m.isCommitted ? color : 'text'} bold={m.isActive} dimColor={!m.isActive && !m.isEdited && !m.isCommitted}>
                {row.name}
              </Text>
              {m.reads > 1 ? <Text dimColor> ×{m.reads}</Text> : null}
            </Text>
          )
        })}
      </Box>
    )
  })
}

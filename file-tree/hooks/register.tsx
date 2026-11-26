import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FileMark } from '../types'
import { type Status, counts, glance, isCommit, sections, shown, splitPath, statusOf, touched } from './tree'

const files = atom({ plugin: 'file-tree', key: 'files' } as const, [] as FileMark[], { shape: 'files-1' })
const hasAutoOpened = atom({ plugin: 'file-tree', key: 'hasAutoOpened' } as const, false)

const PANE = 'file-tree'
const MAX_FILES = 300
const GLANCE_ROWS = 6

const COLOR: Record<Status, 'claude' | 'warning' | 'success' | 'inactive'> = {
  editing: 'claude',
  changed: 'warning',
  committed: 'success',
  read: 'inactive',
}

const mark = (list: FileMark[], path: string, change: (m: FileMark) => FileMark, at: number): FileMark[] => {
  const old = list.find(m => m.path === path) ?? { path, reads: 0, isEdited: false, isCommitted: false, isActive: false, lastAt: at }
  return [...list.filter(m => m.path !== path), change({ ...old, lastAt: at })].slice(-MAX_FILES)
}

const dirOf = (path: string) => path.slice(0, Math.max(1, path.lastIndexOf('/')))

/** "3 changed · 1 committed · 8 read", zeros left out. */
function summary(marks: FileMark[]): string {
  const c = counts(marks)
  const parts = [
    c.editing > 0 ? `${c.editing} editing` : '',
    c.changed > 0 ? `${c.changed} changed` : '',
    c.committed > 0 ? `${c.committed} committed` : '',
    c.read > 0 ? `${c.read} read` : '',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'Nothing yet'
}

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
    await $.command.register({
      name: 'filetree',
      description: 'Files Claude has touched, as a floating widget (file-tree mod); /filetree full for the side panel',
      argumentHint: '[full]',
    })
    return next(e)
  })

  on('command.run', { command: 'filetree' }, async ($, e) => {
    const isFull = e.args.trim().toLowerCase() === 'full'
    await $.ui.open(isFull ? { id: PANE, title: 'Files' } : { id: PANE, title: 'Files', placement: 'widget' })
    return { text: isFull ? 'Files panel opened.' : 'Files widget opened. Drag it to the corner you like.', isTextDisplayOnly: true }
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
      void $.ui.open({ id: PANE, title: 'Files', placement: 'widget' })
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

    /** One file: a status dot, the name, its folder in the secondary colour. */
    const row = (m: FileMark, isCompact: boolean) => {
      const status = statusOf(m)
      const { name, folder } = splitPath(shown(m.path, root, home))
      const badge = status === 'changed' ? 'M' : status === 'committed' ? '✓' : status === 'editing' ? '…' : m.reads > 1 ? `×${m.reads}` : ''
      return (
        <Box key={m.path} flexDirection="row" columnGap={1} alignItems="center">
          <Text color={COLOR[status]} size="caption">
            ●
          </Text>
          <Box flexDirection={isCompact ? 'row' : 'column'} columnGap={1} flexGrow={1} flexShrink={1}>
            <Text size={isCompact ? 'footnote' : 'body'} weight={status === 'editing' ? 'semibold' : 'medium'} wrap="truncate-end">
              {name}
            </Text>
            {folder !== '' ? (
              <Text size="caption" dimColor wrap="truncate-middle">
                {folder}
              </Text>
            ) : null}
          </Box>
          {badge !== '' ? (
            <Text size="caption" tabular color={status === 'read' ? 'inactive' : COLOR[status]}>
              {badge}
            </Text>
          ) : null}
        </Box>
      )
    }

    // The widget: a glance, no controls (clicks may not reach it).
    if (e.props.placement === 'widget') {
      const { shown: rows, more } = glance(list, GLANCE_ROWS)
      return (
        <Box flexDirection="column" rowGap={1}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap={1}>
            <Text size="footnote" weight="semibold">
              Files
            </Text>
            <Text size="caption" dimColor tabular wrap="truncate-end">
              {summary(list)}
            </Text>
          </Box>
          {rows.length === 0 ? (
            <Text size="caption" dimColor>
              Files Claude reads or edits appear here.
            </Text>
          ) : (
            <Box flexDirection="column">{rows.map(m => row(m, true))}</Box>
          )}
          {more > 0 ? (
            <Text size="caption" dimColor>
              {more} more
            </Text>
          ) : null}
        </Box>
      )
    }

    // Expanded: a grouped list, like a source-control navigator.
    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap={1}>
          <Box flexDirection="column">
            <Text size="heading" weight="semibold">
              Files
            </Text>
            <Text size="caption" dimColor tabular>
              {summary(list)}
            </Text>
          </Box>
          <Box flexDirection="row" columnGap={1}>
            {list.length > 0 ? <Button key="clear" label="Clear" plain onPress={() => update($, files, () => [])} /> : null}
            <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
          </Box>
        </Box>
        {list.length === 0 ? (
          <Text size="footnote" dimColor>
            Files Claude reads or edits appear here, newest first.
          </Text>
        ) : (
          sections(list).map(section => (
            <Box key={section.status} flexDirection="column">
              <Text size="caption" weight="semibold" dimColor>
                {section.title.toUpperCase()} {section.marks.length}
              </Text>
              {section.marks.map(m => row(m, false))}
            </Box>
          ))
        )}
      </Box>
    )
  })
}

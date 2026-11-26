import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { EditStep } from '../types'
import { editDiff, writeDiff } from './diff'

const current = atom({ plugin: 'replay-theater', key: 'current' } as const, [] as EditStep[], { shape: 'steps-1' })
const last = atom({ plugin: 'replay-theater', key: 'last' } as const, [] as EditStep[], { shape: 'steps-1' })
const index = atom({ plugin: 'replay-theater', key: 'index' } as const, 0)
const isPlaying = atom({ plugin: 'replay-theater', key: 'isPlaying' } as const, false)
const isBandHidden = atom({ plugin: 'replay-theater', key: 'isBandHidden' } as const, false)

const PANE = 'replay-theater'
const STEP_MS = 2500
/** Files larger than this are not read before a Write (the diff becomes "new content"). */
const MAX_READ = 2 * 1024 * 1024

const base = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'replay', description: "Replay the last turn's file edits (replay-theater mod)" })

    // Autoplay: one step per tick while playing, stopping at the end.
    $.clock.every(STEP_MS, () => {
      void (async () => {
        if (!(await read($, isPlaying))) return
        const total = (await read($, last)).length
        const at = await read($, index)
        if (at + 1 >= total) await update($, isPlaying, () => false)
        else await update($, index, i => i + 1)
      })().catch(() => undefined)
    })

    return next(e)
  })

  on('command.run', { command: 'replay' }, async $ => {
    const steps = await read($, last)
    if (steps.length === 0) return { text: 'Nothing to replay yet: no turn has edited a file.', isTextDisplayOnly: true }
    await update($, index, () => 0)
    await update($, isPlaying, () => false)
    await $.ui.open({ id: PANE, title: 'Replay' })
    return { text: `Replaying ${steps.length} edit${steps.length === 1 ? '' : 's'}.`, isTextDisplayOnly: true }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await update($, current, () => [])
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      const steps = await read($, current)
      if (steps.length > 0) {
        await update($, last, () => steps)
        await update($, index, () => 0)
        await update($, isPlaying, () => false)
        await update($, isBandHidden, () => false)
        await update($, current, () => [])
      }
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    if (tool !== 'Edit' && tool !== 'Write') return next(e)

    const input = e as unknown as { file_path: string; old_string?: string; new_string?: string; replace_all?: boolean; content?: string }
    let before: string | null = null
    try {
      const stat = await $.fs.stat(input.file_path)
      if (stat.size <= MAX_READ) before = await $.fs.read(input.file_path)
    } catch {
      before = null // a new file
    }

    const ran = await next(e)
    if (('deny' in ran && ran.deny !== undefined) || ran.isError === true) return ran

    const d =
      tool === 'Edit'
        ? editDiff(before, input.old_string ?? '', input.new_string ?? '', input.replace_all === true)
        : writeDiff(before, input.content ?? '')
    if (d.diff !== '') {
      const step: EditStep = { path: input.file_path, tool, ...d }
      await update($, current, list => [...list, step].slice(-200))
    }
    return ran
  }).catch(($, e, next) => next(e)) // never in the way of the tool: replays what it ran

  on('prompt.submit', async ($, e, next) => {
    await update($, isBandHidden, () => true)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const steps = await read($, last)
    if (steps.length === 0 || e.props.hasSurvey || e.props.isWorking || (await read($, isBandHidden))) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const files = new Set(steps.map(s => s.path)).size
    return (
      <Box flexDirection="row" columnGap={1} alignItems="center">
        <Text>
          <Text bold>Replay</Text>
          <Text dimColor>
            {' '}
            {steps.length} edit{steps.length === 1 ? '' : 's'} in {files} file{files === 1 ? '' : 's'}
          </Text>
        </Text>
        <Button
          key="replay"
          label="▶ Replay"
          variant="primary"
          onPress={async () => {
            await update($, index, () => 0)
            await update($, isPlaying, () => true)
            await update($, isBandHidden, () => true)
            await $.ui.open({ id: PANE, title: 'Replay' })
          }}
        />
        <Button key="dismiss" label="Dismiss" role="dismiss" onPress={() => update($, isBandHidden, () => true)} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Code, Text } = $.ui.resolve(e)
    const steps = await read($, last)
    if (steps.length === 0) return <Text dimColor>Nothing to replay yet. After a turn that edits files, its edits play here.</Text>

    const at = Math.min(await read($, index), steps.length - 1)
    const playing = await read($, isPlaying)
    const step = steps[at] as EditStep
    const root = await $.session.root()
    const shown = step.path.startsWith(`${root}/`) ? step.path.slice(root.length + 1) : step.path

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
          <Button key="prev" label="◀" onPress={() => update($, index, i => Math.max(0, i - 1))} />
          <Button
            key="play"
            label={playing ? '❚❚ Pause' : '▶ Play'}
            variant="primary"
            onPress={async () => {
              if (!playing && at + 1 >= steps.length) await update($, index, () => 0)
              await update($, isPlaying, p => !p)
            }}
          />
          <Button key="next" label="▶" onPress={() => update($, index, i => Math.min(steps.length - 1, i + 1))} />
          <Text dimColor>
            {at + 1}/{steps.length}
          </Text>
        </Box>
        <Text wrap="truncate-end">
          <Text bold>{base(step.path)}</Text>
          <Text dimColor>
            {' '}
            {shown}:{step.startLine} · {step.tool}{' '}
          </Text>
          <Text color="diffAdded">+{step.added}</Text>
          <Text> </Text>
          <Text color="diffRemoved">-{step.removed}</Text>
        </Text>
        {step.note !== undefined && <Text dimColor>{step.note}</Text>}
        <Code source={step.diff} format="diff" path={step.path} />
      </Box>
    )
  })
}

import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { AgentRow, PlanStep } from '../types'
import { HEIGHT, rasterOf, roleOf, svgOf, WIDTH } from './mascots'
import { type PlanCall, fromTodos, planUpdated, summary, taskCreated, taskUpdated } from './plan'

const plan = atom({ plugin: 'savvy-progress', key: 'plan' } as const, [] as PlanStep[], { shape: 'plan-1' })
const agents = atom({ plugin: 'savvy-progress', key: 'agents' } as const, [] as AgentRow[], { shape: 'agents-1' })
const hasAutoOpened = atom({ plugin: 'savvy-progress', key: 'hasAutoOpened' } as const, false)

const PANE = 'savvy-agents'
const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
/** Finished agents stay on the panel this long. */
const KEEP_MS = 15 * 60_000

const kTokens = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`)
const elapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}
/** A bar of blocks, or a moving pattern when the end is unknown. */
const bar = (fraction: number | undefined, width: number, tick = 0) => {
  if (fraction === undefined) {
    const at = tick % width
    return Array.from({ length: width }, (_, i) => (Math.abs(i - at) <= 1 ? '▰' : '▱')).join('')
  }
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * width)
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`
}

const STATUS_WORD: Record<AgentRow['status'], string> = {
  pending: 'starting',
  running: 'working',
  completed: 'done',
  failed: 'failed',
  killed: 'stopped',
  paused: 'paused',
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'agents-panel', description: 'Show the live subagent panel (savvy-progress mod)' })

    const poll = async () => {
      const now = await $.clock.now()
      const before = await read($, agents)
      const listed = await $.agent.list()
      const seen = new Set<string>()
      const rows: AgentRow[] = listed.map(a => {
        seen.add(a.id)
        const old = before.find(r => r.id === a.id)
        const isRunning = a.taskStatus === 'running' || a.taskStatus === 'pending'
        return {
          id: a.id,
          name: a.name ?? (a.description || a.label),
          type: a.type,
          model: a.model ?? '',
          status: a.taskStatus,
          tokens: a.tokenCount,
          ...(a.cost === undefined ? {} : { usd: a.cost.usd }),
          startTime: a.startTime,
          ...(isRunning ? {} : { endTime: old?.endTime ?? now }),
        }
      })
      // Agents the engine no longer lists stay a while as finished.
      for (const old of before) {
        if (!seen.has(old.id)) rows.push({ ...old, status: old.status === 'running' ? 'completed' : old.status, endTime: old.endTime ?? now })
      }
      const kept = rows.filter(r => r.endTime === undefined || now - r.endTime < KEEP_MS).slice(-12)
      if (JSON.stringify(kept) !== JSON.stringify(before)) await update($, agents, () => kept)
    }

    $.clock.every(1500, () => {
      void poll().catch(() => undefined)
    })

    return next(e)
  })

  on('command.run', { command: 'agents-panel' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Agents' })
    return { text: 'Agents panel opened.', isTextDisplayOnly: true }
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    if (tool === 'Agent' && !(await read($, hasAutoOpened))) {
      await update($, hasAutoOpened, () => true)
      void $.ui.open({ id: PANE, title: 'Agents' })
    }

    const isPlanTool = tool === 'TodoWrite' || tool === 'TaskCreate' || tool === 'TaskUpdate' || tool === PLAN_TOOL
    if (!isPlanTool || e.agentId !== undefined) return next(e)

    const input = e as unknown as Record<string, unknown>
    const ran = await next(e)
    if ('deny' in ran && ran.deny !== undefined) return ran
    if (ran.isError === true) return ran

    if (tool === 'TodoWrite') {
      const todos = (input.todos ?? []) as { content: string; status: string }[]
      await update($, plan, () => fromTodos(todos))
    } else if (tool === 'TaskCreate') {
      await update($, plan, p => taskCreated(p, String(input.subject ?? ''), ran.text))
    } else if (tool === 'TaskUpdate') {
      const subject = typeof input.subject === 'string' ? input.subject : undefined
      const status = typeof input.status === 'string' ? input.status : undefined
      await update($, plan, p => taskUpdated(p, String(input.taskId ?? ''), status, subject))
    } else {
      await update($, plan, p => planUpdated(p, input as PlanCall))
    }
    return ran
  }).catch(($, e, next) => next(e)) // never in the way of the tool: replays what it ran

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const steps = await read($, plan)
    const running = (await read($, agents)).filter(a => a.status === 'running' || a.status === 'pending')
    const { done, total, current } = summary(steps)
    const isFinished = total > 0 && done === total
    const showPlan = total > 0 && (!isFinished || e.props.isWorking)

    if (e.props.hasSurvey || (!showPlan && running.length === 0)) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const width = Math.max(8, Math.min(30, e.props.bodyColumns - 50))
    return (
      <Box flexDirection="column">
        {showPlan && (
          <Text wrap="truncate-end">
            <Text color={isFinished ? 'success' : 'claude'}>{bar(done / total, width)}</Text>
            <Text bold>
              {' '}
              {done}/{total}{' '}
            </Text>
            <Text dimColor>{current ?? (isFinished ? 'All steps done' : 'Plan')}</Text>
          </Text>
        )}
        {running.length > 0 && (
          <Box flexDirection="row" columnGap={1} alignItems="center">
            <Text dimColor>
              {running.length} subagent{running.length === 1 ? '' : 's'} working
            </Text>
            <Button key="agents" label="Agents" onPress={() => $.ui.open({ id: PANE, title: 'Agents' }).then(() => undefined)} />
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const rows = await read($, agents)
    const now = await $.clock.now()
    const width = Math.max(20, e.props.bodyColumns)

    const mascot = (row: AgentRow) => {
      const role = roleOf(row.type, row.name)
      if (e.surface === 'terminal') {
        const { Raster } = $.ui.resolve(e)
        return <Raster key={`m-${row.id}`} columns={WIDTH} rows={HEIGHT / 2} cells={rasterOf(role)} />
      }
      const { Svg } = $.ui.resolve(e)
      return <Svg source={svgOf(role)} alt={`${role} crab`} width={40} height={32} />
    }

    const { Box, Text } = $.ui.resolve(e)
    const tick = Math.floor(now / 1500)
    if (rows.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No subagents yet. When Claude starts helpers, each one shows up here as a crab.</Text>
        </Box>
      )
    }

    const totalUsd = rows.reduce((sum, r) => sum + (r.usd ?? 0), 0)
    return (
      <Box flexDirection="column" rowGap={1}>
        <Text dimColor>
          {rows.length} agent{rows.length === 1 ? '' : 's'} · {kTokens(rows.reduce((s, r) => s + r.tokens, 0))} tokens
          {totalUsd > 0 ? ` · ≈$${totalUsd.toFixed(2)} est.` : ''}
        </Text>
        {rows.map(row => {
          const isRunning = row.status === 'running' || row.status === 'pending'
          const time = elapsed((row.endTime ?? now) - row.startTime)
          return (
            <Box key={row.id} flexDirection="row" columnGap={1}>
              {mascot(row)}
              <Box flexDirection="column" flexShrink={1} width={Math.max(10, width - WIDTH - 2)}>
                <Text bold wrap="truncate-end">
                  {row.name}
                </Text>
                <Text dimColor wrap="truncate-end">
                  {row.type}
                  {row.model !== '' ? ` · ${row.model}` : ''}
                </Text>
                <Text wrap="truncate-end">
                  <Text color={row.status === 'failed' || row.status === 'killed' ? 'error' : isRunning ? 'claude' : 'success'}>
                    {bar(isRunning ? undefined : 1, 12, tick)}
                  </Text>
                  <Text> {STATUS_WORD[row.status]}</Text>
                </Text>
                <Text dimColor wrap="truncate-end">
                  {kTokens(row.tokens)} tokens · {time}
                  {row.usd !== undefined ? ` · ≈$${row.usd.toFixed(2)} est.` : ''}
                </Text>
              </Box>
            </Box>
          )
        })}
      </Box>
    )
  })
}

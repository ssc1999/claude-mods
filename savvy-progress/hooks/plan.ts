// Pure reducers: Claude's task list, whichever tool keeps it, as one list of steps.

import type { PlanStep, StepStatus } from '../types'

const STATUSES = new Set<StepStatus>(['pending', 'in_progress', 'completed'])
const asStatus = (s: unknown): StepStatus => (STATUSES.has(s as StepStatus) ? (s as StepStatus) : 'pending')

/** TodoWrite: the whole list, every time. */
export function fromTodos(todos: readonly { content: string; status: string }[]): PlanStep[] {
  return todos.map((t, i) => ({ id: `todo-${i}`, content: t.content, status: asStatus(t.status) }))
}

/** TaskCreate: one more step, under the id the tool answered with. */
export function taskCreated(plan: PlanStep[], subject: string, resultText: string | undefined): PlanStep[] {
  const id = /#?(\d+)/.exec(resultText ?? '')?.[1] ?? String(plan.length + 1)
  return [...plan.filter(s => s.id !== id), { id, content: subject, status: 'pending' }]
}

/** TaskUpdate: a step's status or subject; `deleted` takes it off. */
export function taskUpdated(plan: PlanStep[], taskId: string, status?: string, subject?: string): PlanStep[] {
  if (status === 'deleted') return plan.filter(s => s.id !== taskId)
  return plan.map(s =>
    s.id === taskId ? { ...s, status: status === undefined ? s.status : asStatus(status), content: subject ?? s.content } : s,
  )
}

export type PlanCall = {
  items?: readonly { content?: unknown; status?: unknown }[]
  advance?: boolean
  done?: readonly number[]
  start?: number
}

/** The desktop app's update_plan: a whole list, or advance / done / start on it. */
export function planUpdated(plan: PlanStep[], call: PlanCall): PlanStep[] {
  let next = plan
  if (Array.isArray(call.items)) {
    next = call.items.map((item, i) => ({ id: `plan-${i}`, content: String(item.content ?? ''), status: asStatus(item.status) }))
  }
  if (call.advance === true) {
    const at = next.findIndex(s => s.status === 'in_progress')
    next = next.map((s, i) => (i === at ? { ...s, status: 'completed' } : s))
    const pending = next.findIndex((s, i) => s.status === 'pending' && i > at)
    next = next.map((s, i) => (i === pending ? { ...s, status: 'in_progress' } : s))
  }
  if (Array.isArray(call.done)) {
    const done = new Set(call.done.map(n => n - 1))
    next = next.map((s, i) => (done.has(i) ? { ...s, status: 'completed' } : s))
  }
  if (typeof call.start === 'number') {
    const at = call.start - 1
    next = next.map((s, i) => (i === at ? { ...s, status: 'in_progress' } : s))
  }
  return next
}

export function summary(plan: PlanStep[]): { done: number; total: number; current: string | undefined } {
  return {
    done: plan.filter(s => s.status === 'completed').length,
    total: plan.length,
    current: plan.find(s => s.status === 'in_progress')?.content,
  }
}

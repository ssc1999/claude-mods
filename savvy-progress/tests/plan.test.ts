import { expect, test } from 'claude-code/testing'

import { base64, rasterOf, roleOf, svgOf } from '../hooks/mascots'
import { fromTodos, planUpdated, summary, taskCreated, taskUpdated } from '../hooks/plan'

test('TodoWrite replaces the list', async () => {
  const p = fromTodos([
    { content: 'a', status: 'completed' },
    { content: 'b', status: 'in_progress' },
    { content: 'c', status: 'pending' },
  ])
  expect(summary(p)).toEqual({ done: 1, total: 3, current: 'b' })
})

test('TaskCreate and TaskUpdate keep the list by id', async () => {
  let p = taskCreated([], 'write parser', 'Task #1 created successfully')
  p = taskCreated(p, 'write tests', 'Task #2 created successfully')
  p = taskUpdated(p, '1', 'completed')
  p = taskUpdated(p, '2', 'in_progress')
  expect(summary(p)).toEqual({ done: 1, total: 2, current: 'write tests' })
  expect(summary(taskUpdated(p, '2', 'deleted')).total).toBe(1)
})

test('update_plan: items, advance, done and start', async () => {
  let p = planUpdated([], {
    items: [
      { content: 'one', status: 'in_progress' },
      { content: 'two', status: 'pending' },
      { content: 'three', status: 'pending' },
    ],
  })
  p = planUpdated(p, { advance: true })
  expect(summary(p)).toEqual({ done: 1, total: 3, current: 'two' })
  p = planUpdated(p, { done: [2], start: 3 })
  expect(summary(p)).toEqual({ done: 2, total: 3, current: 'three' })
  p = planUpdated(p, { advance: true })
  expect(summary(p)).toEqual({ done: 3, total: 3, current: undefined })
})

test('crabs: roles, svg and raster', async () => {
  expect(roleOf('Explore', 'find callers')).toBe('explorer')
  expect(roleOf('general-purpose', 'implement fix')).toBe('developer')
  expect(roleOf('frontend-design', 'x')).toBe('designer')
  expect(roleOf('Plan', 'x')).toBe('planner')
  expect(roleOf('x', 'review the diff')).toBe('reviewer')
  expect(svgOf('designer')).toContain('#d9478f')
  // 10 columns x 4 rows x 3 u32 = 480 bytes = 640 base64 chars
  expect(rasterOf('crab').length).toBe(640)
  expect(base64(new Uint8Array([77, 97, 110]))).toBe('TWFu')
  expect(base64(new Uint8Array([77]))).toBe('TQ==')
})

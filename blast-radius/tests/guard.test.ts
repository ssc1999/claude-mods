import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// Hooks here stand for the engine beneath the mod.
function engine(on: Parameters<TestBody>[1], answer: string, asked: string[], ran: string[]) {
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.root', () => ({ value: '/repo' }))
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: e.argv[0] === 'find' ? '/repo/build/a.js\n/repo/build/b.js\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asked.push(JSON.stringify(e))
    return { result: { questions: [], answers: { [e.questions[0]?.question ?? '']: answer } } } as never
  })
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    ran.push(e.command)
    return { result: { stdout: '', stderr: '', interrupted: false } } as never
  })
}

test('cancel stops rm -rf and says why', async ($, on) => {
  const asked: string[] = []
  const ran: string[] = []
  engine(on, 'Cancel', asked, ran)

  const r = await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })

  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('rm deletes 2 files')
  expect(asked[0]).toContain('build/a.js')
  expect(ran).toEqual([])
  expect('deny' in r && r.deny).toContain('cancelled')
})

test('"Run it" lets rm -rf through', async ($, on) => {
  const asked: string[] = []
  const ran: string[] = []
  engine(on, 'Run it', asked, ran)

  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })

  expect(asked.length).toBe(1)
  expect(ran).toEqual(['rm -rf build'])
})

test('a harmless command never asks', async ($, on) => {
  const asked: string[] = []
  const ran: string[] = []
  engine(on, 'Cancel', asked, ran)

  await $.tool.call({ tool: 'Bash', command: 'ls -la && git status' })

  expect(asked).toEqual([])
  expect(ran).toEqual(['ls -la && git status'])
})

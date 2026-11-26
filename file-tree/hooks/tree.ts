// Pure: which files Claude touched, grouped the way a source-control list
// groups them (editing now, changed, committed, read), newest first.

import type { FileMark } from '../types'

export type Status = 'editing' | 'changed' | 'committed' | 'read'

export type Section = { status: Status; title: string; marks: FileMark[] }

const TITLES: Record<Status, string> = {
  editing: 'Editing',
  changed: 'Changes',
  committed: 'Committed',
  read: 'Read',
}

const ORDER: Status[] = ['editing', 'changed', 'committed', 'read']

export function statusOf(m: FileMark): Status {
  if (m.isActive) return 'editing'
  if (m.isCommitted) return 'committed'
  if (m.isEdited) return 'changed'
  return 'read'
}

/** Non-empty sections in list order, each newest first. */
export function sections(marks: FileMark[]): Section[] {
  return ORDER.map(status => ({
    status,
    title: TITLES[status],
    marks: marks.filter(m => statusOf(m) === status).sort((a, b) => b.lastAt - a.lastAt),
  })).filter(s => s.marks.length > 0)
}

/** What a glance shows: what is being edited, then changes, then the rest, newest first. */
export function glance(marks: FileMark[], max: number): { shown: FileMark[]; more: number } {
  const ordered = sections(marks).flatMap(s => s.marks)
  return { shown: ordered.slice(0, max), more: Math.max(0, ordered.length - max) }
}

/** The path as shown: relative to the project root, else with ~ for home. */
export function shown(path: string, root: string, home: string): string {
  if (root !== '' && path.startsWith(`${root}/`)) return path.slice(root.length + 1)
  if (home !== '' && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`
  return path
}

/** A file's name and its folder, for a two-weight row. */
export function splitPath(rel: string): { name: string; folder: string } {
  const at = rel.lastIndexOf('/')
  return at < 0 ? { name: rel, folder: '' } : { name: rel.slice(at + 1), folder: rel.slice(0, at) }
}

/** The file a tool call touches, and whether it writes it. */
export function touched(tool: string, input: Record<string, unknown>): { path: string; isWrite: boolean } | null {
  const path = input.file_path ?? input.notebook_path
  if (typeof path !== 'string' || path === '') return null
  if (tool === 'Read') return { path, isWrite: false }
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') return { path, isWrite: true }
  return null
}

/** `git commit`, allowing `-C dir` / `-c k=v` before the subcommand. */
export const isCommit = (command: string): boolean => /\bgit(?:\s+-[Cc]\s+\S+)*\s+commit\b/.test(command)

export function counts(marks: FileMark[]): Record<Status, number> {
  const c: Record<Status, number> = { editing: 0, changed: 0, committed: 0, read: 0 }
  for (const m of marks) c[statusOf(m)]++
  return c
}

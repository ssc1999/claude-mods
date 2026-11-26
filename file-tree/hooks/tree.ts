// Pure: the touched files as indented tree rows, folders first, lone chains
// of folders joined ("src/app/api/").

import type { FileMark } from '../types'

export type Row = { depth: number; name: string; isDir: boolean; mark?: FileMark }

type Node = { dirs: Map<string, Node>; files: Map<string, FileMark> }

const node = (): Node => ({ dirs: new Map(), files: new Map() })

/** The path as shown: relative to the project root, else with ~ for home. */
export function shown(path: string, root: string, home: string): string {
  if (root !== '' && path.startsWith(`${root}/`)) return path.slice(root.length + 1)
  if (home !== '' && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`
  return path
}

export function rows(marks: FileMark[], root: string, home: string): Row[] {
  const top = node()
  for (const mark of marks) {
    const parts = shown(mark.path, root, home).split('/').filter(p => p !== '')
    const file = parts.pop()
    if (file === undefined) continue
    let at = top
    for (const dir of parts) {
      let child = at.dirs.get(dir)
      if (child === undefined) {
        child = node()
        at.dirs.set(dir, child)
      }
      at = child
    }
    at.files.set(file, mark)
  }

  const out: Row[] = []
  const walk = (at: Node, depth: number) => {
    for (const [name, child] of [...at.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      let label = `${name}/`
      let inner = child
      // Join a folder that holds only one folder and no files.
      while (inner.files.size === 0 && inner.dirs.size === 1) {
        const [[only, next]] = [...inner.dirs] as [[string, Node]]
        label += `${only}/`
        inner = next
      }
      out.push({ depth, name: label, isDir: true })
      walk(inner, depth + 1)
    }
    for (const [name, mark] of [...at.files].sort(([a], [b]) => a.localeCompare(b))) {
      out.push({ depth, name, isDir: false, mark })
    }
  }
  walk(top, 0)
  return out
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

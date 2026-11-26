// Pure: unified diffs of an edit, line by line (LCS over what differs).

type Op = { kind: ' ' | '-' | '+'; text: string }

/** Lines of a text; a trailing newline does not make an empty last line. */
export const linesOf = (text: string): string[] => {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Above this many cells the middle is shown as removed-then-added. */
const MAX_CELLS = 4_000_000

export function lineOps(a: string[], b: string[]): Op[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const head: Op[] = a.slice(0, start).map(text => ({ kind: ' ', text }))
  const tail: Op[] = a.slice(endA).map(text => ({ kind: ' ', text }))
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const n = midA.length
  const m = midB.length

  if (n * m > MAX_CELLS) {
    return [...head, ...midA.map(text => ({ kind: '-' as const, text })), ...midB.map(text => ({ kind: '+' as const, text })), ...tail]
  }

  // lcs[i][j]: LCS length of midA[i..] and midB[j..]
  const w = m + 1
  const lcs = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = midA[i] === midB[j] ? (lcs[(i + 1) * w + j + 1] as number) + 1 : Math.max(lcs[(i + 1) * w + j] as number, lcs[i * w + j + 1] as number)
    }
  }
  const mid: Op[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      mid.push({ kind: ' ', text: midA[i++] as string })
      j++
    } else if ((lcs[(i + 1) * w + j] as number) >= (lcs[i * w + j + 1] as number)) {
      mid.push({ kind: '-', text: midA[i++] as string })
    } else {
      mid.push({ kind: '+', text: midB[j++] as string })
    }
  }
  while (i < n) mid.push({ kind: '-', text: midA[i++] as string })
  while (j < m) mid.push({ kind: '+', text: midB[j++] as string })

  return [...head, ...mid, ...tail]
}

/** Unified-diff hunks of the ops, `context` lines around each change. */
export function hunks(ops: Op[], firstLine: number, context = 3): string {
  const changed = ops.map((op, k) => (op.kind === ' ' ? -1 : k)).filter(k => k >= 0)
  if (changed.length === 0) return ''

  // Group changes whose context windows touch.
  const groups: [number, number][] = []
  for (const k of changed) {
    const last = groups[groups.length - 1]
    if (last !== undefined && k - last[1] <= context * 2 + 1) last[1] = k
    else groups.push([k, k])
  }

  const out: string[] = []
  for (const [from, to] of groups) {
    const lo = Math.max(0, from - context)
    const hi = Math.min(ops.length - 1, to + context)
    // Line numbers before `lo`, on each side.
    let oldLine = firstLine
    let newLine = firstLine
    for (let k = 0; k < lo; k++) {
      const op = ops[k] as Op
      if (op.kind !== '+') oldLine++
      if (op.kind !== '-') newLine++
    }
    const slice = ops.slice(lo, hi + 1)
    const oldCount = slice.filter(op => op.kind !== '+').length
    const newCount = slice.filter(op => op.kind !== '-').length
    out.push(`@@ -${oldCount === 0 ? oldLine - 1 : oldLine},${oldCount} +${newCount === 0 ? newLine - 1 : newLine},${newCount} @@`)
    for (const op of slice) out.push(`${op.kind}${op.text}`)
  }
  return out.join('\n')
}

export type EditDiff = { diff: string; startLine: number; added: number; removed: number; note?: string }

const count = (ops: Op[]) => ({
  added: ops.filter(o => o.kind === '+').length,
  removed: ops.filter(o => o.kind === '-').length,
})

/** An Edit: old_string to new_string, placed where it stood in the file. */
export function editDiff(before: string | null, oldString: string, newString: string, replaceAll: boolean): EditDiff {
  const at = before === null ? -1 : before.indexOf(oldString)
  const startLine = at < 0 || before === null ? 1 : before.slice(0, at).split('\n').length
  const ops = lineOps(linesOf(oldString), linesOf(newString))
  const occurrences = replaceAll && before !== null && oldString !== '' ? before.split(oldString).length - 1 : 1
  return {
    diff: hunks(ops, startLine),
    startLine,
    ...count(ops),
    ...(occurrences > 1 ? { note: `Replaced all ${occurrences} occurrences; the first is shown.` } : {}),
  }
}

/** A Write: the whole file before (null when new) against what was written. */
export function writeDiff(before: string | null, content: string): EditDiff {
  const ops = lineOps(linesOf(before ?? ''), linesOf(content))
  const firstChange = ops.findIndex(op => op.kind !== ' ')
  let startLine = 1
  for (let k = 0; k < firstChange; k++) if ((ops[k] as Op).kind !== '+') startLine++
  return {
    diff: hunks(ops, 1),
    startLine,
    ...count(ops),
    ...(before === null ? { note: 'New file.' } : {}),
  }
}

// Pure parsing: which parts of a shell command can destroy work. No `$` here,
// so the tests can call it directly.

export type Action =
  | { kind: 'rm'; cwd: string | null; targets: string[]; isRecursive: boolean }
  | { kind: 'find-delete'; cwd: string | null; roots: string[]; dryRun: string[] }
  | { kind: 'git-reset-hard'; cwd: string | null; target: string | null }
  | { kind: 'git-clean'; cwd: string | null; flags: string[]; paths: string[] }
  | { kind: 'git-discard'; cwd: string | null; paths: string[] }
  | { kind: 'git-force-push'; cwd: string | null; args: string[] }
  | { kind: 'git-branch-delete'; cwd: string | null; branches: string[] }
  | { kind: 'git-stash-drop'; cwd: string | null; isClear: boolean }

/** Splits a command line into words per segment, honouring quotes. */
export function segments(command: string): string[][] {
  const out: string[][] = []
  let words: string[] = []
  let word = ''
  let hasWord = false
  let quote: '"' | "'" | null = null

  const endWord = () => {
    if (hasWord) words.push(word)
    word = ''
    hasWord = false
  }
  const endSegment = () => {
    endWord()
    if (words.length > 0) out.push(words)
    words = []
  }

  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string

    if (quote !== null) {
      if (c === quote) quote = null
      else if (c === '\\' && quote === '"' && i + 1 < command.length) word += command[++i]
      else word += c
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      hasWord = true
    } else if (c === '\\' && i + 1 < command.length) {
      word += command[++i]
      hasWord = true
    } else if (c === ';' || c === '\n' || c === '|' || c === '&' || c === '(' || c === ')') {
      endSegment()
    } else if (c === ' ' || c === '\t') {
      endWord()
    } else {
      word += c
      hasWord = true
    }
  }
  endSegment()

  return out
}

const WRAPPERS = new Set(['sudo', 'command', 'builtin', 'exec', 'nohup', 'time', 'xargs'])

/** Drops leading `VAR=x`, `sudo` and the like. */
function stripWrappers(words: string[]): string[] {
  let i = 0
  while (i < words.length) {
    const w = words[i] as string
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || WRAPPERS.has(w)) i++
    else if (w === 'env') i++
    else break
  }
  return words.slice(i)
}

function gitParts(words: string[]): { sub: string; rest: string[] } | null {
  if (words[0] !== 'git') return null
  let i = 1
  // git -C dir / -c k=v before the subcommand
  while (i < words.length && (words[i] as string).startsWith('-')) {
    const w = words[i] as string
    i += w === '-C' || w === '-c' || w === '--git-dir' || w === '--work-tree' ? 2 : 1
  }
  const sub = words[i]
  if (sub === undefined) return null
  return { sub, rest: words.slice(i + 1) }
}

function gitDir(words: string[]): string | null {
  const at = words.indexOf('-C')
  return at >= 0 ? (words[at + 1] ?? null) : null
}

const join = (cwd: string | null, dir: string): string =>
  dir.startsWith('/') || dir.startsWith('~') || cwd === null ? dir : `${cwd}/${dir}`

/** Every destructive action in the command, in order. Never throws. */
export function classify(command: string): Action[] {
  const actions: Action[] = []
  let cwd: string | null = null

  try {
    for (const raw of segments(command)) {
      const words = stripWrappers(raw)
      const head = words[0]
      if (head === undefined) continue

      if (head === 'cd') {
        const dir = words[1]
        cwd = dir === undefined ? '~' : join(cwd, dir)
        continue
      }

      if (head === 'rm') {
        const flags = words.slice(1).filter(w => w.startsWith('-') && w !== '--')
        const dashDash = words.indexOf('--')
        const targets = words
          .slice(1)
          .filter((w, i) => (dashDash >= 0 && i + 1 > dashDash) || !w.startsWith('-'))
          .filter(w => w !== '--')
        const isRecursive = flags.some(f => f === '--recursive' || (/^-[a-zA-Z]+$/.test(f) && /[rR]/.test(f)))
        const hasGlob = targets.some(t => /[*?[]/.test(t))
        if (isRecursive || hasGlob || targets.length >= 5) {
          actions.push({ kind: 'rm', cwd, targets, isRecursive })
        }
        continue
      }

      if (head === 'find' && (words.includes('-delete') || isExecRm(words))) {
        const roots: string[] = []
        for (const w of words.slice(1)) {
          if (w.startsWith('-') || w === '!' || w === '(') break
          roots.push(w)
        }
        actions.push({ kind: 'find-delete', cwd, roots: roots.length > 0 ? roots : ['.'], dryRun: findDryRun(words) })
        continue
      }

      const git = gitParts(words)
      if (git === null) continue
      const dir = gitDir(words) === null ? cwd : join(cwd, gitDir(words) as string)
      const { sub, rest } = git
      const opts = rest.filter(w => w.startsWith('-'))
      const args = rest.filter(w => !w.startsWith('-'))

      if (sub === 'reset' && opts.includes('--hard')) {
        actions.push({ kind: 'git-reset-hard', cwd: dir, target: args[0] ?? null })
      } else if (sub === 'clean' && opts.some(o => o === '--force' || /^-[a-zA-Z]*f/.test(o))) {
        const dd = rest.indexOf('--')
        actions.push({ kind: 'git-clean', cwd: dir, flags: opts, paths: dd >= 0 ? rest.slice(dd + 1) : args })
      } else if (sub === 'checkout' && (rest.includes('--') || args.includes('.'))) {
        const dd = rest.indexOf('--')
        actions.push({ kind: 'git-discard', cwd: dir, paths: dd >= 0 ? rest.slice(dd + 1) : args })
      } else if (sub === 'restore' && !(opts.includes('--staged') && !opts.includes('--worktree'))) {
        actions.push({ kind: 'git-discard', cwd: dir, paths: args.length > 0 ? args : ['.'] })
      } else if (
        sub === 'push' &&
        (opts.some(o => o === '-f' || o.startsWith('--force') || o === '--mirror' || o === '--delete' || /^-[a-zA-Z]*f/.test(o) || o === '-d') ||
          args.some(a => a.startsWith('+') || a.startsWith(':')))
      ) {
        actions.push({ kind: 'git-force-push', cwd: dir, args: rest })
      } else if (sub === 'branch' && (opts.includes('-D') || (opts.includes('--delete') && opts.includes('--force')))) {
        actions.push({ kind: 'git-branch-delete', cwd: dir, branches: args })
      } else if (sub === 'stash' && (args[0] === 'drop' || args[0] === 'clear')) {
        actions.push({ kind: 'git-stash-drop', cwd: dir, isClear: args[0] === 'clear' })
      }
    }
  } catch {
    return actions
  }

  return actions
}

/** The same find, printing what it would delete instead of deleting it. */
export function findDryRun(words: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string
    if (w === '-delete') {
      out.push('-print')
    } else if ((w === '-exec' || w === '-execdir' || w === '-ok') && words[i + 1] === 'rm') {
      while (i < words.length && words[i] !== ';' && words[i] !== '+' && words[i] !== '\\;') i++
      out.push('-print')
    } else {
      out.push(w)
    }
  }
  return out
}

function isExecRm(words: string[]): boolean {
  const at = words.findIndex(w => w === '-exec' || w === '-execdir' || w === '-ok')
  return at >= 0 && words[at + 1] === 'rm'
}

/** A literal path we can look at without running the shell. */
export const isLiteral = (target: string): boolean => !/[$`;|&<>(){}]/.test(target)

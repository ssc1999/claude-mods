import type { Register } from 'claude-code'

import { type Action, classify, isLiteral } from './analyze'

const SHOWN = 8
const RUN = 'Run it'
const CANCEL = 'Cancel'

type Stake = {
  /** One line: what this part of the command destroys. */
  summary: string
  /** Paths or commits, the first few of which the question lists. */
  items: string[]
  /** Something is at stake (false: nothing would be lost, no need to ask). */
  isAtStake: boolean
}

type Ctx = {
  base: string
  home: string
  root: string
  /** Runs argv (no shell) in cwd and answers its stdout lines. */
  run: (argv: string[], cwd: string) => Promise<string[]>
  exists: (path: string) => Promise<boolean>
}

const lines = (text: string): string[] => text.split('\n').map(l => l.trimEnd()).filter(l => l !== '')

function resolve(ctx: Ctx, dir: string | null, path = '.'): string {
  const expand = (p: string) => (p === '~' ? ctx.home : p.startsWith('~/') ? `${ctx.home}${p.slice(1)}` : p)
  const from = dir === null ? ctx.base : expand(dir).startsWith('/') ? expand(dir) : `${ctx.base}/${expand(dir)}`
  const p = expand(path)
  const joined = p.startsWith('/') ? p : p === '.' ? from : `${from}/${p}`
  // Normalise "a/./b", "a/b/../c" and trailing slashes.
  const parts: string[] = []
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `/${parts.join('/')}`
}

const short = (ctx: Ctx, path: string): string =>
  path.startsWith(`${ctx.base}/`) ? path.slice(ctx.base.length + 1) : path.startsWith(`${ctx.home}/`) ? `~${path.slice(ctx.home.length)}` : path

async function sizeRm(ctx: Ctx, a: Extract<Action, { kind: 'rm' }>): Promise<Stake> {
  const dir = resolve(ctx, a.cwd)
  const files: string[] = []
  const unsized: string[] = []
  const vital: string[] = []

  for (const target of a.targets) {
    if (!isLiteral(target)) {
      unsized.push(target)
      continue
    }
    const matches = /[*?[]/.test(target)
      ? await ctx.run(['/bin/sh', '-c', `for f in ${target}; do [ -e "$f" ] && printf '%s\\n' "$f"; done`], dir)
      : [target]

    for (const m of matches) {
      const abs = resolve(ctx, dir, m)
      if (abs === '/' || abs === ctx.home || abs === ctx.root || ctx.root.startsWith(`${abs}/`)) vital.push(abs)
      if (!(await ctx.exists(abs))) continue
      const found = a.isRecursive ? await ctx.run(['find', abs, '-type', 'f'], dir) : [abs]
      files.push(...found)
    }
  }

  const where = vital.length > 0 ? ` INCLUDING ${vital.map(v => short(ctx, v) || v).join(', ')} (the project or home folder itself)` : ''
  const unknown = unsized.length > 0 ? `; can't size ${unsized.join(' ')}` : ''
  return {
    summary: `rm deletes ${files.length} file${files.length === 1 ? '' : 's'}${where}${unknown}`,
    items: files.map(f => short(ctx, f)),
    isAtStake: files.length > 0 || vital.length > 0 || unsized.length > 0,
  }
}

async function size(ctx: Ctx, a: Action): Promise<Stake> {
  const dir = resolve(ctx, a.cwd)

  switch (a.kind) {
    case 'rm':
      return sizeRm(ctx, a)

    case 'find-delete': {
      const found = a.dryRun.every(isLiteral) ? await ctx.run(a.dryRun, dir) : []
      const sized = a.dryRun.every(isLiteral)
      return {
        summary: sized ? `find deletes ${found.length} path${found.length === 1 ? '' : 's'}` : `find deletes files under ${a.roots.join(' ')} (can't size it)`,
        items: found.map(f => short(ctx, resolve(ctx, a.cwd, f))),
        isAtStake: !sized || found.length > 0,
      }
    }

    case 'git-reset-hard': {
      const changed = await ctx.run(['git', 'status', '--porcelain', '--untracked-files=no'], dir)
      const dropped =
        a.target !== null && isLiteral(a.target)
          ? await ctx.run(['git', 'log', '--oneline', `${a.target}..HEAD`], dir)
          : []
      const parts = [`throws away uncommitted changes in ${changed.length} file${changed.length === 1 ? '' : 's'}`]
      if (dropped.length > 0) parts.push(`moves the branch off ${dropped.length} commit${dropped.length === 1 ? '' : 's'}`)
      return {
        summary: `git reset --hard ${parts.join(' and ')}`,
        items: [...changed.map(l => l.slice(3)), ...dropped.map(c => `commit ${c}`)],
        isAtStake: changed.length > 0 || dropped.length > 0,
      }
    }

    case 'git-clean': {
      const flags: string[] = []
      for (const f of a.flags) {
        if (f === '--force' || f === '--dry-run' || f === '--quiet' || f === '--interactive') continue
        const short = /^-[a-zA-Z]+$/.test(f) ? f.slice(1).replace(/[fniq]/g, '') : null
        if (short === null) flags.push(f)
        else if (short !== '') flags.push(`-${short}`)
      }
      const doomed = await ctx.run(['git', 'clean', '-n', ...flags, '--', ...a.paths.filter(isLiteral)], dir)
      const paths = doomed.map(l => l.replace(/^Would remove /, ''))
      return {
        summary: `git clean deletes ${paths.length} untracked path${paths.length === 1 ? '' : 's'} (never committed, so not recoverable from git)`,
        items: paths,
        isAtStake: paths.length > 0,
      }
    }

    case 'git-discard': {
      const changed = await ctx.run(['git', 'diff', '--name-only', '--', ...a.paths.filter(isLiteral)], dir)
      return {
        summary: `discards uncommitted edits in ${changed.length} file${changed.length === 1 ? '' : 's'}`,
        items: changed,
        isAtStake: changed.length > 0,
      }
    }

    case 'git-force-push': {
      const [branch = '?'] = await ctx.run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], dir)
      const named = a.args.filter(x => !x.startsWith('-'))
      const isMain = [branch, ...named].some(n => /(^|[:/+])(main|master)$/.test(n))
      return {
        summary: `git push ${a.args.join(' ')} rewrites or deletes history on the remote (current branch ${branch})${isMain ? '. This touches MAIN' : ''}`,
        items: [],
        isAtStake: true,
      }
    }

    case 'git-branch-delete': {
      const items: string[] = []
      for (const b of a.branches.filter(isLiteral)) {
        const only = await ctx.run(['git', 'log', '--oneline', b, '--not', `--exclude=refs/heads/${b}`, '--branches', '--remotes'], dir)
        items.push(...only.map(c => `${b}: ${c}`))
      }
      return {
        summary: `git branch -D loses ${items.length} commit${items.length === 1 ? '' : 's'} that no other branch or remote has`,
        items,
        isAtStake: items.length > 0,
      }
    }

    case 'git-stash-drop': {
      const stashes = await ctx.run(['git', 'stash', 'list'], dir)
      const gone = a.isClear ? stashes : stashes.slice(0, 1)
      return {
        summary: a.isClear ? `git stash clear deletes all ${stashes.length} stashes (shared with every worktree)` : 'git stash drop deletes a stash (shared with every worktree)',
        items: gone,
        isAtStake: gone.length > 0,
      }
    }
  }
}

function question(command: string, stakes: Stake[]): string {
  const cmd = command.length > 100 ? `${command.slice(0, 97)}...` : command
  const items = stakes.flatMap(s => s.items)
  const shown = items.slice(0, SHOWN).map(i => `  ${i}`)
  if (items.length > SHOWN) shown.push(`  ...and ${items.length - SHOWN} more`)
  return [`Blast radius: Claude wants to run \`${cmd}\``, '', ...stakes.map(s => `• ${s.summary}`), ...(shown.length > 0 ? ['', ...shown] : []), '', 'Run it?'].join('\n')
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const actions = classify(e.command)
    if (actions.length === 0) return next(e)

    const ctx: Ctx = {
      base: await $.session.cwd(),
      home: (await $.env.get('HOME')) ?? '/nonexistent-home',
      root: await $.session.root(),
      run: async (argv, cwd) => lines((await $.process.run(argv, { cwd, timeoutMs: 15_000 })).stdout),
      exists: path => $.fs.exists(path),
    }
    const stakes = (await Promise.all(actions.map(a => size(ctx, a)))).filter(s => s.isAtStake)
    if (stakes.length === 0) return next(e)

    let answer: string
    try {
      answer = await $.ui.ask(question(e.command, stakes), { header: 'Blast radius', options: [CANCEL, RUN] })
    } catch {
      return { deny: `${$.plugin.name}: nobody confirmed this destructive command, so it did not run. Ask the person to run it themselves.` }
    }

    if (answer === RUN) return next(e)
    const note = answer === CANCEL ? '' : ` They said: ${answer}`
    return { deny: `${$.plugin.name}: the person cancelled this command after seeing what it would delete.${note}` }
  }).catch(($, e, next) =>
    next.called
      ? next(e)
      : { deny: `${$.plugin.name}: could not size what this command would delete, so it did not run. Ask the person to run it themselves.` },
  )
}

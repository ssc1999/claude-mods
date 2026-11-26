import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { CacheClock, KeepWarm } from '../types'
import {
  coldMultiplier,
  isCold,
  kTokens,
  MIN_TOKENS,
  minutes,
  ONE_HOUR,
  parseKeepWarm,
  pingLead,
  shouldPing,
  statusText,
  ttlFrom,
} from './math'

const clock = atom({ plugin: 'cache-tax', key: 'clock' } as const, {
  lastWarmAt: null,
  ttlMs: ONE_HOUR,
  isBusy: false,
} as CacheClock)
const keepWarm = atom({ plugin: 'cache-tax', key: 'keepWarm' } as const, { until: null, pings: 0 } as KeepWarm)

/** Prompts a person sends themselves. */
const PERSON = new Set(['composer', 'bridge', 'sdk', 'unclassified'])
const SEND = 'Send it'
const CANCEL = 'Cancel'
const PING = 'Automatic keep-warm ping from the cache-tax mod, not a request from the person. Reply with exactly: ok'

export const register: Register = on => {
  let isPinging = false

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'keepwarm',
      description: 'Keep the prompt cache warm while you are away (cache-tax mod)',
      argumentHint: '[hours | off | status]',
      immediate: true,
    })

    const tick = async () => {
      const now = await $.clock.now()
      const keep = await read($, keepWarm)

      if (keep.until !== null && now >= keep.until) {
        await update($, keepWarm, k => ({ ...k, until: null }))
        $.ui.toast(`Keepwarm ended after ${keep.pings} ping${keep.pings === 1 ? '' : 's'}`)
      } else if (keep.until !== null && isCold((await read($, clock)).lastWarmAt, (await read($, clock)).ttlMs, now)) {
        await update($, keepWarm, k => ({ ...k, until: null }))
        $.ui.toast('Keepwarm stopped: the cache had already gone cold, and a ping would pay the full re-read.')
      }

      if (!isPinging && shouldPing(await read($, clock), (await read($, keepWarm)).until, now)) {
        isPinging = true
        try {
          const reply = await $.model.fork({ prompt: PING })
          if (reply.isAnswered) {
            const at = await $.clock.now()
            await update($, clock, c => ({ ...c, lastWarmAt: at }))
            await update($, keepWarm, k => ({ ...k, pings: k.pings + 1 }))
          } else {
            $.ui.log(`keepwarm ping got no reply: ${reply.reason}`)
          }
        } finally {
          isPinging = false
        }
      }

      const tokens = (await $.session.usage()).context.tokens
      $.ui.status(statusText(await read($, clock), (await read($, keepWarm)).until, tokens, await $.clock.now()))
    }

    $.clock.every(60_000, () => {
      void tick()
    })
    void tick()

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await update($, clock, c => ({ ...c, isBusy: true }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      const at = await $.clock.now()
      await update($, clock, c => ({
        isBusy: false,
        lastWarmAt: e.usage === undefined ? c.lastWarmAt : at,
        ttlMs: ttlFrom(e.usage, c.ttlMs),
      }))
      const c = await read($, clock)
      $.ui.status(statusText(c, (await read($, keepWarm)).until, (await $.session.usage()).context.tokens, at))
    }
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // No origin: the person's own prompt. A turnId: typed into a running turn, so warm.
    const kind = (e.origin as { kind: string } | undefined)?.kind ?? 'composer'
    if (e.command !== undefined || e.isMeta === true || e.turnId !== undefined || !PERSON.has(kind)) return next(e)

    const c = await read($, clock)
    const now = await $.clock.now()
    if (c.isBusy || c.lastWarmAt === null || !isCold(c.lastWarmAt, c.ttlMs, now)) return next(e)

    const tokens = (await $.session.usage()).context.tokens ?? 0
    if (tokens < MIN_TOKENS) return next(e)

    const coldFor = minutes(now - c.lastWarmAt - c.ttlMs)
    const question = [
      `The prompt cache went cold ${coldFor} ago (entries last ${minutes(c.ttlMs)}).`,
      `Sending now makes Claude re-read the whole conversation, about ${kTokens(tokens)} tokens, at cache-write price:`,
      `roughly ${Math.round(coldMultiplier(c.ttlMs))}x what this message would cost on a warm cache. On a subscription it comes out of your usage limits.`,
      '',
      'If this is a new topic, /clear costs nothing. Send it anyway?',
    ].join('\n')

    let answer: string
    try {
      answer = await $.ui.ask(question, { header: 'Cache tax', options: [SEND, CANCEL] })
    } catch {
      return next(e) // nobody to ask: never lose a prompt over a warning
    }
    if (answer !== CANCEL) return next(e)

    $.clock.after(400, () => {
      $.prompt.fill({ text: e.text }).catch(() => $.ui.toast(`Cache tax held back: ${e.text.slice(0, 300)}`))
    })
    return { drop: 'Cache tax: not sent. Your text is back in the prompt box.' }
  })

  on('command.run', { command: 'keepwarm' }, async ($, e) => {
    const parsed = parseKeepWarm(e.args)
    const now = await $.clock.now()
    const c = await read($, clock)

    if (parsed === 'off') {
      const k = await read($, keepWarm)
      await update($, keepWarm, () => ({ until: null, pings: 0 }))
      $.ui.status(statusText(c, null, (await $.session.usage()).context.tokens, now))
      return { text: `Keepwarm off (${k.pings} ping${k.pings === 1 ? '' : 's'} sent).`, isTextDisplayOnly: true }
    }

    if (parsed === 'status') {
      const k = await read($, keepWarm)
      const tokens = (await $.session.usage()).context.tokens
      const line = statusText(c, k.until, tokens, now) ?? 'no turn has run yet'
      return { text: `${line}. Keepwarm ${k.until === null ? 'off' : `on, ${k.pings} pings so far`}.`, isTextDisplayOnly: true }
    }

    const until = now + parsed.hours * 3_600_000
    await update($, keepWarm, () => ({ until, pings: 0 }))
    const tokens = (await $.session.usage()).context.tokens
    $.ui.status(statusText(c, until, tokens, now))

    const cold = isCold(c.lastWarmAt, c.ttlMs, now)
    return {
      text: [
        `Keepwarm on for ${minutes(parsed.hours * 3_600_000)}.`,
        `About ${minutes(pingLead(c.ttlMs))} before the cache would expire, a tiny side request re-reads the conversation from cache`,
        `(~${kTokens(tokens ?? 0)} tokens at the 0.1x read rate, one short reply) and adds nothing to this chat. /keepwarm off stops it.`,
        cold ? 'Note: the cache is already cold, so pings start after your next message warms it.' : '',
      ]
        .filter(Boolean)
        .join(' '),
      isTextDisplayOnly: true,
    }
  })
}

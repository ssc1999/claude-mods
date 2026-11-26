import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Correction } from '../types'
import { isCorrection } from './detect'

const pending = atom({ plugin: 'reflect', key: 'pending' } as const, null as Correction | null)

/** Prompts a person sends themselves: everything else (plugins, tasks, loops) is not feedback. */
const PERSON = new Set(['composer', 'bridge', 'sdk', 'unclassified'])

type Where = 'memory' | 'claude-md'

function instruction(where: Where, text: string): string {
  const quoted = text
    .split('\n')
    .map(l => `> ${l}`)
    .join('\n')
  const target =
    where === 'memory'
      ? 'as a feedback memory, following your memory instructions: check first for an existing memory that covers it and update that one rather than adding a duplicate, give it **Why:** and **How to apply:** lines, and add its pointer to MEMORY.md'
      : "as a short rule in this project's CLAUDE.md, in the section it fits and in the file's own style (one or two lines). Do not commit"
  return [
    '[Reflect] I corrected you in the message quoted below. Turn that correction into a lasting rule',
    `${target}.`,
    'Write the general rule behind the correction, not just this one instance. Then answer with one line naming the file you changed.',
    '',
    quoted,
  ].join('\n')
}

const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, Math.max(1, max - 1))}…` : flat
}

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    // No origin: the person's own prompt (PromptSubmitResult's rule).
    const kind = (e.origin as { kind: string } | undefined)?.kind ?? 'composer'
    if (e.command !== undefined || e.isMeta === true || !PERSON.has(kind)) return next(e)

    const isHit = isCorrection(e.text) && (await $.session.turns()) > 0
    const at = await $.clock.now()
    await update($, pending, () => (isHit ? { text: e.text.slice(0, 600), at } : null))

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const correction = await read($, pending)
    if (correction === null || e.props.hasSurvey) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const room = Math.max(16, e.props.bodyColumns - 62)

    const save = (where: Where) => async () => {
      await update($, pending, () => null)
      await $.prompt.submit({ text: instruction(where, correction.text) })
      $.ui.toast(where === 'memory' ? 'Reflect: Claude will save that as a memory rule' : 'Reflect: Claude will add that rule to CLAUDE.md')
    }

    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} alignItems="center">
        <Text>
          <Text bold>Reflect</Text>
          <Text dimColor> save "{oneLine(correction.text, room)}" as a rule?</Text>
        </Text>
        <Button key="memory" label="Save to memory" variant="primary" onPress={save('memory')} />
        <Button key="claude-md" label="Add to CLAUDE.md" onPress={save('claude-md')} />
        <Button key="dismiss" label="Dismiss" role="dismiss" onPress={() => update($, pending, () => null)} />
      </Box>
    )
  })
}

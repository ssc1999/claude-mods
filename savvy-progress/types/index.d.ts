export type StepStatus = 'pending' | 'in_progress' | 'completed'

export type PlanStep = { id: string; content: string; status: StepStatus }

export type AgentRow = {
  id: string
  name: string
  type: string
  model: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'killed' | 'paused'
  tokens: number
  /** Estimated US dollars at list price; absent where the host keeps no ledger. */
  usd?: number
  startTime: number
  /** When it stopped running, ms since the epoch. */
  endTime?: number
}

declare module 'claude-code' {
  interface PluginState {
    'savvy-progress': {
      plan: Shaped<PlanStep[]>
      agents: Shaped<AgentRow[]>
      hasAutoOpened: boolean
    }
  }
}

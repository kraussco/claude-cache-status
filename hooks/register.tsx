import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const TTL_SECONDS: Record<string, number> = { '5m': 300, '1h': 3600 }

// The cache state the bar needs: when the last response landed and the window's TTL.
export type CacheStats = {
  ttl: string
  lastAt: number | null
}

export const emptyStats = (ttl: string): CacheStats => ({ ttl, lastAt: null })

export const record = (s: CacheStats, at: number): CacheStats => ({ ...s, lastAt: at })

export const HANDOFF_ASK =
  'The prompt cache is about to expire. Write a handoff for a fresh session as ONE paste-ready prompt ' +
  'in a fenced block: goal, what is done, files touched, open decisions, and the exact next step.'

// Seconds left in the cache window and the window's length; null until a response has landed.
export const warmth = atom({ plugin: 'cache-status', key: 'warmth' } as const, null as { remaining: number; ttl: number } | null)

// Tokens in the context window as of the last response (uncached input + cache reads + cache writes).
export const contextTokens = atom({ plugin: 'cache-status', key: 'contextTokens' } as const, null as number | null)

// Token count as shown next to the cache bar: "104k", or the plain number under 1000.
export const tokenCount = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

// Reads the live context size, as the status line has it, so the count drops right after a /compact.
const refreshContext = async ($: EngineInterface) => {
  try {
    const { context } = await $.session.usage()
    await update($, contextTokens, () => context.tokens ?? null)
  } catch { /* keep the last value */ }
}

// Magma colormap, 40 evenly spaced stops from cold (dark) to warm (pale yellow).
export const MAGMA = [
  '#000004', '#03030f', '#07061c', '#0e0b2b', '#150e38', '#1e1149', '#271258', '#331067', '#3d0f71', '#491078',
  '#52137c', '#5d177f', '#671b80', '#721f81', '#7c2382', '#862781', '#912b81', '#9b2e7f', '#a6317d', '#b0357b',
  '#bc3978', '#c53c74', '#d0416f', '#d9466b', '#e34e65', '#ea5661', '#f1605d', '#f66c5c', '#f9785d', '#fb8560',
  '#fc9065', '#fe9d6c', '#fea973', '#feb67c', '#fec185', '#fecd90', '#fed89a', '#fde5a7', '#fcf0b2', '#fcfdbf',
]

export const warmthOf = (s: CacheStats, now: number): { remaining: number; ttl: number } | null => {
  if (s.lastAt === null) return null
  const ttl = TTL_SECONDS[s.ttl] ?? 3600
  return { remaining: Math.max(0, Math.round((s.lastAt + ttl * 1000 - now) / 1000)), ttl }
}

const draftHandoff = async ($: EngineInterface) => {
  const { text } = await $.prompt.read()
  if (text.includes(HANDOFF_ASK)) return
  await $.prompt.fill({ text: text ? `\n${HANDOFF_ASK}` : HANDOFF_ASK, mode: 'append' })
}

const tick = async ($: EngineInterface, stats: { current: CacheStats }) => {
  const remaining = warmthOf(stats.current, await $.clock.now())
  await update($, warmth, () => remaining)
  await refreshContext($)
}

export const register: Register = on => {
  const stats = { current: emptyStats('1h') }
  let ticking = false

  on('session.start', async ($, e, next) => {
    const env = await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')
    const forced5m = await $.env.get('FORCE_PROMPT_CACHING_5M')
    stats.current = emptyStats(forced5m === '1' ? '5m' : env === '5m' || env === '1h' ? env : '1h')
    if (!ticking) {
      ticking = true
      $.clock.every(30_000, () => tick($, stats))
    }
    await $.command.register({ name: 'handoff', description: 'Draft a handoff prompt for a fresh session' })
    return next(e)
  })

  on('command.run', { command: 'handoff' }, async ($, e, next) => {
    await draftHandoff($)
    return { text: 'Handoff prompt drafted in your input box — press Enter to send.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { Box, Text } = $.ui.resolve(e)
    const w = await read($, warmth)
    const tokens = await read($, contextTokens)
    // Each cell is a half block: its left half is one magma stop (foreground), its right half the next (background).
    // That gives twice the colour resolution of the cell count.
    const CELLS = 14
    const STOPS = CELLS * 2
    const at = (stop: number) => MAGMA[Math.round(stop * (MAGMA.length - 1) / (STOPS - 1))]
    // Magma covers the time still left, from the left edge; the expired part to the right is grey.
    const EXPIRED = '#4a4a4a'
    const fraction = w === null ? 0 : w.remaining / w.ttl
    const filled = (stop: number) => stop / (STOPS - 1) <= fraction
    const color = (stop: number) => (filled(stop) ? at(stop) : EXPIRED)
    const bar = Array.from({ length: CELLS }, (_, i) =>
      <Text color={color(2 * i)} backgroundColor={color(2 * i + 1)}>▌</Text>
    )
    const minutes = w === null ? '' : w.remaining >= 60 ? `${Math.floor(w.remaining / 60)}m` : w.remaining > 0 ? '<1m' : '0m'
    return (
      <Box>
        {bar}
        {minutes ? <Text dimColor> {minutes}</Text> : null}
        {tokens === null ? null : <Text dimColor> · {tokenCount(tokens)}</Text>}
      </Box>
    )
  })

  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (e.agentId === undefined && r.usage) {
      const now = await $.clock.now()
      stats.current = record(stats.current, now)
      await update($, warmth, () => warmthOf(stats.current, now))
      const u = r.usage
      const inContext = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      await update($, contextTokens, () => inContext)
    }
    return r
  })
}

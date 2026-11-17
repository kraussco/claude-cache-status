// Integration tests: run against the real engine with `claude plugin test .`
import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { HANDOFF_ASK } from './register'

const MIN = 60_000

// The engine's world beneath the mod: one desktop surface, a prompt box, and an in-memory `$.state`
// holding the cache window the bar reads (the tests inspect it through `flags`).
const world = (on: On, env: Record<string, string> = {}) => {
  const clock = mock.clock(on)
  mock.env(on, env)
  const flags: Record<string, unknown> = {}
  const seen = { box: '' }
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('state.get', ($, e) => ({ value: { value: flags[e.key], version: 1 } }))
  on('state.set', ($, e) => {
    flags[e.key] = e.value
    return { value: { isSet: true, version: 1 } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('prompt.read', () => ({ value: { text: seen.box, cursor: seen.box.length } }))
  on('prompt.fill', ($, e) => {
    seen.box = e.mode === 'replace' ? e.text : seen.box + e.text
    return { isFilled: true }
  })
  on('turn.step', async function* () {
    return {
      turnId: 't1', index: 0, answer: 'ok', toolUses: [], stopReason: 'end_turn',
      usage: { model: 'claude-opus-5-5', input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 80_000, output_tokens: 100 },
    }
  })
  return { clock, seen, flags }
}

const start = async ($: any) => {
  await $.session.start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 })) { /* drain */ }
}

test('warmth tracks the cache window: 1 when fresh, half at 30m, 0 when cold', async ($, on) => {
  const { clock, flags } = world(on)
  await start($)
  expect(flags.warmth).toEqual({ remaining: 3600, ttl: 3600 })
  expect(flags.contextTokens).toBe(80_010)
  await clock.advance(30 * MIN + 30_000)
  expect((flags.warmth as any).remaining).toBe(1770)
  await clock.advance(40 * MIN)
  expect((flags.warmth as any).remaining).toBe(0)
})

test('5m window: warmth counts down from 300 seconds', async ($, on) => {
  const { clock, flags } = world(on, { FORCE_PROMPT_CACHING_5M: '1' })
  await start($)
  expect(flags.warmth).toEqual({ remaining: 300, ttl: 300 })
  await clock.advance(3 * MIN)
  expect((flags.warmth as any).remaining).toBe(120)
})

test('/handoff appends to a draft and never duplicates', async ($, on) => {
  const { seen } = world(on)
  await start($)
  seen.box = 'my draft'
  const run = () => $.command.run({
    command: 'handoff', args: '',
    origin: { kind: 'user' },
    presentation: { isFullscreen: false },
  } as never)
  const r = await run()
  expect(r.text).toContain('Handoff prompt drafted')
  expect(seen.box).toBe(`my draft\n${HANDOFF_ASK}`)
  await run()
  expect(seen.box).toBe(`my draft\n${HANDOFF_ASK}`)
})

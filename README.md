# cache-status

A Claude Code mod that shows, in a row above the prompt, how much of the prompt-cache
window is left and how many tokens are in the context window.

```
▌▌▌▌▌▌▌▌▌▌▌▌▌▌ 42m · 104k
```

## What it shows

- **Cache bar**: 14 half-block cells (28 stops) of the magma colormap. The magma part is
  the time still left in the cache window, from the left; the expired part is grey.
- **Minutes left** until the cache goes cold (`<1m` in the last minute, `0m` once cold).
- **Context tokens**: tokens in the context window as of the last response (uncached input,
  cache reads and cache writes). Refreshed after each turn and every 30 seconds from
  `$.session.usage()`, so it drops soon after a `/compact`.

The cache window is timed from the last main-thread response; subagent turns are ignored.

`/handoff` drafts a paste-ready handoff prompt in your input box for a fresh session.

## TTL detection

Defaults to `1h`. Uses `5m` when `FORCE_PROMPT_CACHING_5M=1` or
`CLAUDE_CODE_PROMPT_CACHE_TTL=5m`.

## Install

Point Claude Code at the folder, either per session:

```bash
claude --plugin-dir /path/to/claude-cache-status
```

or for every session, in `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/claude-cache-status" } }
```

New sessions pick it up; running ones do not.

## Layout

```
.claude-plugin/plugin.json   plugin manifest (names the types contract)
hooks/hooks.json             registers the module
hooks/register.tsx           the mod: session.start, turn.step, the AbovePrompt row, a 30s tick
hooks/register.test.ts       integration tests on the real engine (mocked clock and state)
types/index.d.ts             the $.state values the mod keeps (warmth, contextTokens)
```

## Test

```bash
claude plugin validate .
claude plugin test .
```

## Origin

Forked from [alfredwesterveld/claude-cache-status](https://github.com/alfredwesterveld/claude-cache-status),
which has no license file.

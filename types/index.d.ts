// The mod's contract: the values it keeps in $.state, per session.
declare module 'claude-code' {
  interface PluginState {
    'cache-status': {
      // Seconds left in the cache window and the window's length; null before the first response.
      warmth: { remaining: number; ttl: number } | null
      // Tokens in the context window as of the last response; null before the first response.
      contextTokens: number | null
    }
  }
}

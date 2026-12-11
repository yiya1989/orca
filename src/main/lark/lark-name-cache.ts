// Lookups are per connection and never hold the authorization update queue open.
const MAX_LOOKUPS = 6
const NAME_TTL = 60_000
const MISSING_TTL = 30_000

export function createFeishuNameCache() {
  const cached = new Map<string, { name?: string; refreshAt: number }>()
  const pending = new Set<string>()
  let requested = new Set<string>()
  let stopped = false

  return {
    snapshot(
      ids: readonly string[],
      lookup: (id: string) => Promise<string | undefined>
    ): Record<string, string> {
      const now = Date.now()
      requested = new Set(ids)
      for (const chatId of cached.keys()) {
        if (!requested.has(chatId)) {
          cached.delete(chatId)
        }
      }
      const names: Record<string, string> = {}
      const due: string[] = []
      for (const chatId of requested) {
        const entry = cached.get(chatId)
        if (entry?.name) {
          names[chatId] = entry.name
        }
        if (!pending.has(chatId) && (entry?.refreshAt ?? 0) <= now) {
          due.push(chatId)
        }
      }
      // Prefer IDs that haven't been checked so a large list doesn't starve new entries.
      due.sort((a, b) => (cached.get(a)?.refreshAt ?? 0) - (cached.get(b)?.refreshAt ?? 0))
      if (!stopped) {
        for (const chatId of due.slice(0, MAX_LOOKUPS - pending.size)) {
          pending.add(chatId)
          void Promise.resolve()
            .then(() => lookup(chatId))
            .catch(() => undefined)
            .then((name) => {
              if (!stopped && requested.has(chatId)) {
                cached.set(chatId, {
                  name,
                  refreshAt: Date.now() + (name ? NAME_TTL : MISSING_TTL)
                })
              }
            })
            .finally(() => pending.delete(chatId))
        }
      }
      return names
    },
    stop() {
      stopped = true
      cached.clear()
      requested.clear()
    }
  }
}

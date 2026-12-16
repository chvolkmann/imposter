const KEY = 'imposter-last-lobby'
/** The server deletes lobbies after the same time without activity. */
const MAX_AGE_MS = 6 * 60 * 60 * 1000

export function rememberLobby(code: string) {
  localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }))
}

/** The code of the lobby this phone was in last, unless that was too long ago. */
export function lastLobby(): string | null {
  try {
    const { code, at } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { code?: string, at?: number }
    return code && at && Date.now() - at < MAX_AGE_MS ? normalizeCode(code) : null
  }
  catch {
    return null
  }
}

export function forgetLobby() {
  localStorage.removeItem(KEY)
}

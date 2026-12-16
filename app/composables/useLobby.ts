import type { LobbyAction, LobbyView } from '#shared/types/game'

type Status = 'loading' | 'join' | 'live' | 'missing' | 'removed'

/** The server pings every 15 seconds, so a longer silence means the connection is dead. */
const SILENCE_MS = 35_000
const RETRY_MS = 2_000

export function errorMessage(error: unknown) {
  const data = (error as { data?: { data?: { message?: string } } })?.data
  return data?.data?.message ?? 'Could not reach the game. Check your connection and try again.'
}

/** Keeps this phone in sync with a lobby and reconnects after sleep or lost signal. */
export function useLobby(code: string) {
  const status = ref<Status>('loading')
  const view = shallowRef<LobbyView | null>(null)
  const online = ref(true)
  const error = ref('')
  const busy = ref(false)
  /** Server clock minus phone clock, so every screen shows the same time left. */
  const clockOffset = ref(0)

  let source: EventSource | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function disconnect() {
    clearTimeout(retry)
    clearTimeout(watchdog)
    source?.close()
    source = null
  }

  function heard() {
    online.value = true
    clearTimeout(watchdog)
    watchdog = setTimeout(reconnect, SILENCE_MS)
  }

  function reconnect() {
    online.value = false
    connect()
  }

  /** Asks whether we belong to this lobby, then opens the live stream or shows the join form. */
  async function connect() {
    disconnect()
    try {
      const { member } = await $fetch<{ member: boolean }>(`/api/lobbies/${code}`)
      if (disposed) return
      if (!member) {
        status.value = 'join'
        return
      }
    }
    catch (e) {
      if (disposed) return
      if ((e as { statusCode?: number }).statusCode === 404) {
        status.value = 'missing'
      }
      else {
        online.value = false
        clearTimeout(retry)
        retry = setTimeout(connect, RETRY_MS)
      }
      return
    }

    disconnect()
    source = new EventSource(`/api/lobbies/${code}/events`)
    source.addEventListener('state', (e) => {
      const next: LobbyView = JSON.parse(e.data)
      clockOffset.value = next.serverNow - Date.now()
      view.value = next
      status.value = 'live'
      heard()
    })
    source.addEventListener('ping', heard)
    source.addEventListener('removed', () => {
      disconnect()
      status.value = 'removed'
    })
    source.onerror = () => {
      disconnect()
      online.value = false
      retry = setTimeout(connect, RETRY_MS)
    }
  }

  /** Resolves to whether the server accepted the action. */
  async function act(action: LobbyAction) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      await $fetch(`/api/lobbies/${code}/action`, { method: 'POST', body: action })
      return true
    }
    catch (e) {
      error.value = errorMessage(e)
      return false
    }
    finally {
      busy.value = false
    }
  }

  async function leave() {
    disconnect()
    await $fetch(`/api/lobbies/${code}/action`, { method: 'POST', body: { type: 'leave' } }).catch(() => {})
    await navigateTo('/')
  }

  // Phones suspend connections while locked, often without reporting an error.
  function onVisible() {
    if (document.visibilityState === 'visible' && status.value === 'live') connect()
  }

  onMounted(() => {
    connect()
    document.addEventListener('visibilitychange', onVisible)
  })
  onBeforeUnmount(() => {
    disposed = true
    disconnect()
    document.removeEventListener('visibilitychange', onVisible)
  })

  return { status, view, online, error, busy, clockOffset, connect, act, leave }
}

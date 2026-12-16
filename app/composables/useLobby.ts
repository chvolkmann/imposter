import type { RealtimeClient } from '@supabase/realtime-js'
import type { LobbyAction, LobbyResponse, LobbyView } from '#shared/types/game'

type Status = 'loading' | 'join' | 'live' | 'missing' | 'removed'

const RETRY_MS = 2_000
/** Without live updates, as in local development, phones have to ask more often. */
const POLL_MS = 1_500

export function errorMessage(error: unknown) {
  const data = (error as { data?: { data?: { message?: string } } })?.data
  return data?.data?.message ?? 'Could not reach the game. Check your connection and try again.'
}

/**
 * Keeps this phone in sync with a lobby. Supabase announces that something changed, and the phone then
 * asks our own server for its view. It also asks regularly, which shows that it is still there and
 * covers for missed announcements.
 */
export function useLobby(code: string) {
  const status = ref<Status>('loading')
  const view = shallowRef<LobbyView | null>(null)
  const online = ref(true)
  const error = ref('')
  const busy = ref(false)
  /** Server clock minus phone clock, so every screen shows the same time left. */
  const clockOffset = ref(0)
  let bestRoundTrip = Infinity

  let timer: ReturnType<typeof setTimeout> | undefined
  let refreshing = false
  let refreshAgain = false
  let disposed = false
  let live: LobbyResponse['live'] = null
  let realtime: RealtimeClient | null = null

  function show(next: LobbyView) {
    // Answers can overtake each other.
    if (view.value && next.version < view.value.version) return
    view.value = next
    status.value = 'live'
  }

  function schedule(delay: number) {
    clearTimeout(timer)
    if (!disposed) timer = setTimeout(refresh, delay)
  }

  function nextCheck() {
    const interval = live ? HEARTBEAT_MS : POLL_MS
    const endsAt = view.value?.round?.endsAt
    if (!endsAt) return interval
    // The round ends when somebody asks after its time is up, so ask right then.
    return Math.min(interval, Math.max(200, endsAt - (Date.now() + clockOffset.value) + 50))
  }

  async function refresh() {
    if (refreshing) {
      refreshAgain = true
      return
    }
    refreshing = true
    refreshAgain = false
    clearTimeout(timer)
    const askedAt = Date.now()
    try {
      const response = await $fetch<LobbyResponse>(`/api/lobbies/${code}`)
      if (disposed) return
      online.value = true
      if (response.view) {
        syncClock(response.view.serverNow, askedAt)
        show(response.view)
        listen(response.live)
      }
      else {
        status.value = status.value === 'live' ? 'removed' : 'join'
      }
    }
    catch (e) {
      if (disposed) return
      if ((e as { statusCode?: number }).statusCode === 404) {
        status.value = 'missing'
      }
      else {
        online.value = false
        if (status.value === 'loading') error.value = errorMessage(e)
      }
    }
    finally {
      refreshing = false
      if (status.value === 'live' || status.value === 'loading') {
        schedule(!online.value ? RETRY_MS : refreshAgain ? 0 : nextCheck())
      }
      else {
        stopListening()
      }
    }
  }

  /** The quickest answer says most precisely what time it is on the server. */
  function syncClock(serverNow: number, askedAt: number) {
    const roundTrip = Date.now() - askedAt
    if (roundTrip > bestRoundTrip) return
    bestRoundTrip = roundTrip
    clockOffset.value = serverNow - (askedAt + roundTrip / 2)
  }

  async function listen(config: LobbyResponse['live']) {
    if (!config || live) return
    live = config
    const { RealtimeClient } = await import('@supabase/realtime-js')
    if (disposed || status.value !== 'live') return
    realtime = new RealtimeClient(`${config.url.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: config.key } })
    realtime.channel(config.channel)
      .on('broadcast', { event: 'changed' }, refresh)
      // Something may have changed before we were listening.
      .subscribe((state) => { if (state === 'SUBSCRIBED') refresh() })
  }

  function stopListening() {
    realtime?.disconnect()
    realtime = null
    live = null
  }

  /** Resolves to whether the server accepted the action. */
  async function act(action: LobbyAction) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      const response = await $fetch<{ view: LobbyView | null }>(`/api/lobbies/${code}/action`, { method: 'POST', body: action })
      if (response.view) {
        show(response.view)
        if (!refreshing) schedule(nextCheck())
      }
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

  function dispose() {
    disposed = true
    clearTimeout(timer)
    stopListening()
  }

  async function leave() {
    dispose()
    await $fetch(`/api/lobbies/${code}/action`, { method: 'POST', body: { type: 'leave' } }).catch(() => {})
    await navigateTo('/')
  }

  // Phones pause everything while locked.
  function onVisible() {
    if (document.visibilityState === 'visible' && status.value === 'live') refresh()
  }

  onMounted(() => {
    refresh()
    document.addEventListener('visibilitychange', onVisible)
  })
  onBeforeUnmount(() => {
    dispose()
    document.removeEventListener('visibilitychange', onVisible)
  })

  return { status, view, online, error, busy, clockOffset, refresh, act, leave }
}

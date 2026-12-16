/** Keeps the screen on while `active`, where the browser allows it (needs HTTPS). */
export function useWakeLock(active: () => boolean) {
  let lock: WakeLockSentinel | null = null

  async function update() {
    if (active() && document.visibilityState === 'visible') {
      if (lock && !lock.released) return
      lock = await navigator.wakeLock?.request('screen').catch(() => null) ?? null
    }
    else {
      await lock?.release()
      lock = null
    }
  }

  watch(active, update)
  onMounted(() => {
    update()
    document.addEventListener('visibilitychange', update)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', update)
    lock?.release()
  })
}

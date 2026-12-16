import type { Ref } from 'vue'

/** The server's current time, ticking often enough for a seconds display. */
export function useServerNow(clockOffset: Ref<number>) {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval>
  onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 200) })
  onBeforeUnmount(() => clearInterval(timer))
  return computed(() => now.value + clockOffset.value)
}

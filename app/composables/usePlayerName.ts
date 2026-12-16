/** Remembers the player's name on this phone between games. */
export function usePlayerName() {
  const name = ref('')
  onMounted(() => { name.value = localStorage.getItem('imposter-name') ?? '' })
  const save = () => localStorage.setItem('imposter-name', name.value.trim())
  return { name, save }
}

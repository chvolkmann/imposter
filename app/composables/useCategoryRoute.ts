/**
 * The category screens have their own addresses, so the phone's back button works:
 * /lobby/CODE → /lobby/CODE/category → /lobby/CODE/category/ID
 *
 * Each history entry notes how many steps back the lobby and the list are. The buttons on screen then
 * go back instead of adding entries, which would make the back button return to the category screens.
 */
export function useCategoryRoute(code: string) {
  const router = useRouter()
  const lobbyPath = `/lobby/${code}`
  const listPath = `${lobbyPath}/category`
  const steps = () => history.state as { toLobby?: number, toList?: number }

  const isOpen = computed(() => router.currentRoute.value.params.screen === 'category')
  /** The category that is open, or null while the list is showing. */
  const openId = computed(() => isOpen.value ? String(router.currentRoute.value.params.category ?? '') || null : null)

  const openList = () => router.push({ path: listPath, state: { toLobby: 1 } })

  function openCategory(id: string, options: { replace?: boolean } = {}) {
    const { toLobby, toList } = steps()
    const path = `${listPath}/${id}`
    return options.replace
      ? router.replace({ path, state: { toLobby, toList } })
      : router.push({ path, state: { toLobby: toLobby && toLobby + 1, toList: 1 } })
  }

  // Without steps, the page was opened directly at this address.
  const back = (count: number | undefined, path: string) => count ? router.go(-count) : router.replace(path)
  const backToList = () => back(steps().toList, listPath)
  const backToLobby = () => back(steps().toLobby, lobbyPath)

  return { isOpen, openId, openList, openCategory, backToList, backToLobby }
}

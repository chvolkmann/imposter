import type { LobbyAction } from '#shared/types/game'

export default defineGameHandler(async (event) => {
  const action = await readBody<LobbyAction>(event)
  return { view: await useGame().act(codeParam(event), playerToken(event), action) }
})

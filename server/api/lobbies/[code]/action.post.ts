import type { LobbyAction } from '#shared/types/game'

export default defineGameHandler(async (event) => {
  const action = await readBody<LobbyAction>(event)
  game.act(codeParam(event), playerToken(event), action)
  return { ok: true }
})

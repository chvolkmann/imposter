import type { LobbyResponse } from '#shared/types/game'

export default defineGameHandler(async (event): Promise<LobbyResponse> => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const result = await useGame().view(codeParam(event), playerToken(event))
  if (!result) return { view: null, live: null }
  const realtime = realtimeConfig()
  return { view: result.view, live: realtime && { ...realtime, channel: result.channel } }
})

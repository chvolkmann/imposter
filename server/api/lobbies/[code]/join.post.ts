export default defineGameHandler(async (event) => {
  const body = await readBody<{ name?: unknown }>(event)
  const code = codeParam(event)
  // A double tap or a second tab must not create a second player.
  if (game.isMember(code, playerToken(event))) return { code }
  const { token } = game.join(code, body?.name)
  rememberPlayer(event, code, token)
  return { code }
})

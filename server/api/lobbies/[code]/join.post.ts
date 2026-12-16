export default defineGameHandler(async (event) => {
  const body = await readBody<{ name?: unknown }>(event)
  const code = codeParam(event)
  // No new token after a double tap or in a second tab: this browser is in the lobby already.
  const token = await useGame().join(code, playerToken(event), body?.name)
  if (token) rememberPlayer(event, code, token)
  return { code }
})

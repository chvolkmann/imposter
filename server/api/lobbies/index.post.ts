export default defineGameHandler(async (event) => {
  const body = await readBody<{ name?: unknown, category?: unknown }>(event)
  const { code, token } = game.create(body?.name, body?.category)
  rememberPlayer(event, code, token)
  return { code }
})

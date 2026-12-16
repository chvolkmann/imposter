export default defineGameHandler((event) => {
  const code = codeParam(event)
  return { code, member: game.isMember(code, playerToken(event)) }
})

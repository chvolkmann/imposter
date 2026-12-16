const PING_MS = 15_000

/** Server-sent events: pushes this player's view of the lobby whenever anything changes. */
export default defineGameHandler((event) => {
  const stream = createEventStream(event)
  // Not awaited: pushes only settle once the client reads them.
  const push = (name: string, data: string) => {
    stream.push({ event: name, data }).catch(() => {})
  }

  const disconnect = game.connect(codeParam(event), playerToken(event), {
    send: view => push('state', JSON.stringify(view)),
    end: () => push('removed', 'removed'),
  })
  // Keeps proxies from closing the stream and lets the client notice a dead connection.
  const ping = setInterval(() => push('ping', 'ping'), PING_MS)

  stream.onClosed(() => {
    clearInterval(ping)
    disconnect()
  })
  setResponseHeader(event, 'X-Accel-Buffering', 'no')
  return stream.send()
})

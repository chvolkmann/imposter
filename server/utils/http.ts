import type { H3Event } from 'h3'
import { GameError, GameStore } from './game'

/** All lobbies live in this process's memory, so run exactly one instance. */
export const game = new GameStore()
setInterval(() => game.sweep(), 10 * 60 * 1000).unref()

/** Turns GameErrors into HTTP errors the client can display. */
export function defineGameHandler<T>(handler: (event: H3Event) => T | Promise<T>) {
  return defineEventHandler(async (event) => {
    try {
      return await handler(event)
    }
    catch (error) {
      if (error instanceof GameError) {
        throw createError({ statusCode: error.status, data: { message: error.message } })
      }
      throw error
    }
  })
}

export function codeParam(event: H3Event) {
  return normalizeCode(getRouterParam(event, 'code') ?? '')
}

const cookieName = (code: string) => `imposter_${code}`

export function playerToken(event: H3Event) {
  return getCookie(event, cookieName(codeParam(event)))
}

export function rememberPlayer(event: H3Event, code: string, token: string) {
  setCookie(event, cookieName(code), token, {
    httpOnly: true,
    sameSite: 'lax',
    // Playing over plain http on a home network has to work too.
    secure: getRequestProtocol(event, { xForwardedProto: true }) === 'https',
    maxAge: 60 * 60 * 24,
    path: '/',
  })
}

export const MIN_PLAYERS = 3
export const MAX_PLAYERS = 20
export const MIN_MINUTES = 1
export const MAX_MINUTES = 20
export const MAX_NAME_LENGTH = 16
export const CODE_LENGTH = 4
export const MAX_CATEGORY_WORDS = 300
export const MAX_CATEGORY_NAME_LENGTH = 24
/** Marks the ids of categories that players made themselves. */
export const OWN_CATEGORY_PREFIX = 'own-'
export const MAX_WORD_LENGTH = 30
export const MAX_HINT_LENGTH = 60
export const MAX_HINTS_PER_WORD = 5

/** How often a phone checks in, even when nothing happens. */
export const HEARTBEAT_MS = 10_000
/** A phone that has been silent for this long counts as offline. */
export const OFFLINE_AFTER_MS = 25_000

/** Spies must always be outnumbered. */
export function maxSpiesFor(playerCount: number) {
  return Math.max(1, Math.floor((playerCount - 1) / 2))
}

export function sameText(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function normalizeCode(input: string) {
  return input.toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH)
}

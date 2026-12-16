import { randomBytes, randomInt } from 'node:crypto'
import type { Category, LobbyAction, LobbyView, Phase, RoleView, Settings, WordEntry } from '../../shared/types/game'
import {
  CODE_LENGTH, MAX_CATEGORY_NAME_LENGTH, MAX_CATEGORY_WORDS, MAX_HINT_LENGTH, MAX_HINTS_PER_WORD,
  MAX_MINUTES, MAX_NAME_LENGTH, MAX_PLAYERS, MAX_WORD_LENGTH, MIN_MINUTES, MIN_PLAYERS,
  OFFLINE_AFTER_MS, OWN_CATEGORY_PREFIX, maxSpiesFor, sameText,
} from '../../shared/utils/rules'
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORY } from './words'

/*
 * The game rules. Everything here works on a plain Lobby object that can be stored as JSON.
 * Loading, saving and telling phones about changes is up to service.ts.
 */

/** An expected failure whose message is safe to show to the player. */
export class GameError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

interface Player {
  id: string
  /** Secret that identifies the player's browser. Never sent to other players. */
  token: string
  name: string
  lastSeen: number
}

interface Round {
  number: number
  word: string
  /** Player id to name, kept here so the reveal still works when somebody leaves mid-round. */
  participants: Record<string, string>
  /** Player id to the hint that spy was dealt. */
  spies: Record<string, string>
  starterId: string
  endsAt: number
  endedBy: 'timer' | 'owner' | null
}

export interface Lobby {
  code: string
  /** Unguessable name of the channel that announces changes to this lobby. */
  channel: string
  /** Goes up with every stored change, so phones can ignore answers that arrive late. */
  version: number
  ownerId: string
  players: Player[]
  settings: Settings
  /** Built-in categories are stored by id only. */
  category: { id: string } | Category
  phase: Phase
  round: Round | null
  usedWords: string[]
}

// No I or O: they are easily misread when someone reads the code across the table.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'

export function newCode() {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
}

function pick<T>(items: T[]): T {
  return items[randomInt(items.length)]!
}

function pickMany<T>(items: T[], count: number): T[] {
  const pool = [...items]
  return Array.from({ length: count }, () => pool.splice(randomInt(pool.length), 1)[0]!)
}

function cleanText(input: unknown) {
  if (typeof input !== 'string') return ''
  // Control characters and halves of cut-off emoji cannot be stored in the database.
  return input.replace(/\p{Cs}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim()
}

function cleanCategory(input: unknown): Category {
  const { id, name: rawName, words } = (input ?? {}) as Partial<Category>
  const builtIn = BUILT_IN_CATEGORIES.find(c => c.id === id)
  if (builtIn) return builtIn

  if (typeof id !== 'string' || !id.startsWith(OWN_CATEGORY_PREFIX) || id.length > 40 || !Array.isArray(words)) {
    throw new GameError(400, 'That category does not exist.')
  }
  const name = cleanText(rawName)
  if (!name || name.length > MAX_CATEGORY_NAME_LENGTH) throw new GameError(400, 'That category name is not valid.')
  if (!words.length) throw new GameError(400, 'Add at least one word to the category first.')
  if (words.length > MAX_CATEGORY_WORDS) throw new GameError(400, `A category can have up to ${MAX_CATEGORY_WORDS} words.`)

  const entries: WordEntry[] = []
  for (const item of words) {
    const word = cleanText(item?.word)
    const hints = Array.isArray(item?.hints) ? item.hints.map(cleanText).filter(Boolean) : []
    if (!word || !hints.length) throw new GameError(400, 'Every word needs a hint for the spy.')
    if (hints.length > MAX_HINTS_PER_WORD) throw new GameError(400, `A word can have up to ${MAX_HINTS_PER_WORD} hints.`)
    if (word.length > MAX_WORD_LENGTH || hints.some(h => h.length > MAX_HINT_LENGTH)) {
      throw new GameError(400, 'That word or hint is too long.')
    }
    if (entries.some(e => sameText(e.word, word))) throw new GameError(400, `${word} is in the category twice.`)
    entries.push({ word, hints: [...new Set(hints)] })
  }
  return { id, name, words: entries }
}

function cleanName(input: unknown) {
  const name = cleanText(input)
  if (!name) throw new GameError(400, 'Enter your name first.')
  if (name.length > MAX_NAME_LENGTH) throw new GameError(400, `Names can be up to ${MAX_NAME_LENGTH} characters.`)
  return name
}

function newPlayer(name: string): Player {
  return {
    id: randomBytes(6).toString('hex'),
    token: randomBytes(24).toString('base64url'),
    name,
    lastSeen: Date.now(),
  }
}

export function createLobby(nameInput: unknown, categoryInput: unknown = DEFAULT_CATEGORY) {
  const owner = newPlayer(cleanName(nameInput))
  const lobby: Lobby = {
    code: newCode(),
    channel: `lobby-${randomBytes(16).toString('hex')}`,
    version: 1,
    ownerId: owner.id,
    players: [owner],
    settings: { minutes: 5, spies: 1, showWords: true },
    category: storedCategory(categoryInput),
    phase: 'lobby',
    round: null,
    usedWords: [],
  }
  return { lobby, token: owner.token }
}

/** Adds a player and returns their token. */
export function joinLobby(lobby: Lobby, nameInput: unknown) {
  const name = cleanName(nameInput)
  if (lobby.players.length >= MAX_PLAYERS) throw new GameError(409, 'This lobby is full.')
  if (lobby.players.some(p => sameText(p.name, name))) {
    throw new GameError(409, 'Someone in this lobby already has that name.')
  }
  const player = newPlayer(name)
  lobby.players.push(player)
  return player.token
}

export function isMember(lobby: Lobby, token: string | undefined) {
  return lobby.players.some(p => p.token === token)
}

export function act(lobby: Lobby, token: string | undefined, action: LobbyAction) {
  const player = authenticate(lobby, token)
  endRoundIfDue(lobby)

  switch (action?.type) {
    case 'start':
      requireOwner(lobby, player)
      startRound(lobby)
      break
    case 'stop':
      requireOwner(lobby, player)
      if (lobby.phase === 'lobby') throw new GameError(409, 'There is no round to stop.')
      // If time ran out just before the tap, the round is over already.
      if (lobby.phase === 'playing') endRound(lobby, 'owner')
      break
    case 'toLobby':
      requireOwner(lobby, player)
      if (lobby.phase === 'playing') throw new GameError(409, 'Stop the round first.')
      lobby.phase = 'lobby'
      break
    case 'settings':
      requireOwner(lobby, player)
      if (lobby.phase === 'playing') throw new GameError(409, 'Settings are locked during a round.')
      updateSettings(lobby, action)
      break
    case 'category':
      requireOwner(lobby, player)
      if (lobby.phase === 'playing') throw new GameError(409, 'The category is locked during a round.')
      lobby.category = storedCategory(action.category)
      break
    case 'remove':
      requireOwner(lobby, player)
      if (action.playerId === player.id) throw new GameError(400, 'You cannot remove yourself.')
      removePlayer(lobby, action.playerId)
      break
    case 'claimOwner':
      if (isOnline(ownerOf(lobby))) throw new GameError(409, 'The host is back.')
      lobby.ownerId = player.id
      break
    case 'leave':
      removePlayer(lobby, player.id)
      break
    default:
      throw new GameError(400, 'Unknown action.')
  }
}

/** Is the round still running although its time is up? Nothing runs in between requests to end it. */
export function isRoundDue(lobby: Lobby) {
  return lobby.phase === 'playing' && Date.now() >= lobby.round!.endsAt
}

export function endRoundIfDue(lobby: Lobby) {
  if (isRoundDue(lobby)) endRound(lobby, 'timer')
}

/** Notes that the player's phone is still there. */
export function markSeen(lobby: Lobby, token: string | undefined) {
  authenticate(lobby, token).lastSeen = Date.now()
}

/** How long ago the player's phone was last heard from, and whether others see it as offline. */
export function presenceOf(lobby: Lobby, token: string | undefined) {
  const player = authenticate(lobby, token)
  return { age: Date.now() - player.lastSeen, online: isOnline(player) }
}

/** The lobby as one player may see it. */
export function viewOf(lobby: Lobby, token: string | undefined): LobbyView {
  const player = authenticate(lobby, token)
  const { round, phase } = lobby
  const owner = ownerOf(lobby)
  const category = categoryOf(lobby)
  return {
    code: lobby.code,
    version: lobby.version,
    you: player.id,
    ownerId: lobby.ownerId,
    ownerAway: !isOnline(owner),
    phase,
    players: lobby.players.map(p => ({ id: p.id, name: p.name, connected: isOnline(p) })),
    settings: { ...lobby.settings, spies: effectiveSpies(lobby) },
    maxSpies: maxSpiesFor(lobby.players.length),
    category: { id: category.id, name: category.name },
    possibleWords: phase !== 'reveal' && lobby.settings.showWords ? category.words.map(w => w.word) : null,
    round: round && phase === 'playing'
      ? {
          number: round.number,
          endsAt: round.endsAt,
          starterName: round.participants[round.starterId]!,
          playerCount: Object.keys(round.participants).length,
          spyCount: Object.keys(round.spies).length,
          role: roleFor(round, player.id),
        }
      : null,
    reveal: round && phase === 'reveal'
      ? {
          word: round.word,
          spies: Object.entries(round.spies)
            .map(([id, hint]) => ({ name: round.participants[id]!, hint }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          endedBy: round.endedBy!,
        }
      : null,
    serverNow: Date.now(),
  }
}

function roleFor(round: Round, playerId: string): RoleView {
  if (!round.participants[playerId]) return { kind: 'spectator' }
  const hint = round.spies[playerId]
  if (hint) return { kind: 'spy', hint }
  return { kind: 'player', word: round.word }
}

function startRound(lobby: Lobby) {
  if (lobby.phase === 'playing') throw new GameError(409, 'A round is already running.')
  if (lobby.players.length < MIN_PLAYERS) {
    throw new GameError(409, `You need at least ${MIN_PLAYERS} players.`)
  }

  const pool = categoryOf(lobby).words
  let available = pool.filter(w => !lobby.usedWords.includes(w.word))
  if (!available.length) {
    lobby.usedWords = lobby.usedWords.filter(used => !pool.some(w => w.word === used))
    // Start over, but not with the word that was just played.
    const last = lobby.round?.word
    available = pool.length > 1 ? pool.filter(w => w.word !== last) : pool
  }
  const entry = pick(available)
  lobby.usedWords.push(entry.word)

  const ids = lobby.players.map(p => p.id)
  // Shuffled, so several spies get different hints for as long as there are enough.
  const hints = pickMany(entry.hints, entry.hints.length)
  lobby.round = {
    number: (lobby.round?.number ?? 0) + 1,
    word: entry.word,
    participants: Object.fromEntries(lobby.players.map(p => [p.id, p.name])),
    spies: Object.fromEntries(pickMany(ids, effectiveSpies(lobby)).map((id, i) => [id, hints[i % hints.length]!])),
    starterId: pick(ids),
    endsAt: Date.now() + lobby.settings.minutes * 60_000,
    endedBy: null,
  }
  lobby.phase = 'playing'
}

function endRound(lobby: Lobby, endedBy: 'timer' | 'owner') {
  lobby.round!.endedBy = endedBy
  lobby.phase = 'reveal'
}

function updateSettings(lobby: Lobby, { minutes, spies, showWords }: Partial<Record<keyof Settings, unknown>>) {
  const inRange = (n: unknown, min: number, max: number): n is number =>
    Number.isInteger(n) && (n as number) >= min && (n as number) <= max
  if (!inRange(minutes, MIN_MINUTES, MAX_MINUTES) || !inRange(spies, 1, maxSpiesFor(lobby.players.length))
    || typeof showWords !== 'boolean') {
    throw new GameError(400, 'Those settings are not possible.')
  }
  lobby.settings = { minutes, spies, showWords }
}

/** May leave the lobby without players, in which case it should be deleted. */
function removePlayer(lobby: Lobby, playerId: string) {
  lobby.players = lobby.players.filter(p => p.id !== playerId)
  if (lobby.ownerId === playerId && lobby.players.length) {
    lobby.ownerId = (lobby.players.find(isOnline) ?? lobby.players[0]!).id
  }
}

function storedCategory(input: unknown): Lobby['category'] {
  const category = cleanCategory(input)
  return BUILT_IN_CATEGORIES.includes(category) ? { id: category.id } : category
}

function categoryOf({ category }: Lobby): Category {
  if ('words' in category) return category
  return BUILT_IN_CATEGORIES.find(c => c.id === category.id) ?? DEFAULT_CATEGORY
}

/** The chosen number of spies, lowered if players have left since it was set. */
function effectiveSpies(lobby: Lobby) {
  return Math.min(lobby.settings.spies, maxSpiesFor(lobby.players.length))
}

function isOnline(player: Player) {
  return Date.now() - player.lastSeen < OFFLINE_AFTER_MS
}

function ownerOf(lobby: Lobby) {
  return lobby.players.find(p => p.id === lobby.ownerId)!
}

function requireOwner(lobby: Lobby, player: Player) {
  if (lobby.ownerId !== player.id) throw new GameError(403, 'Only the host can do that.')
}

function authenticate(lobby: Lobby, token: string | undefined) {
  const player = lobby.players.find(p => p.token === token)
  if (!player) throw new GameError(403, 'You are not in this lobby.')
  return player
}

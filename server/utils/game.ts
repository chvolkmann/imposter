import { randomBytes, randomInt } from 'node:crypto'
import type { Category, LobbyAction, LobbyView, Phase, RoleView, Settings, WordEntry } from '../../shared/types/game'
import {
  CODE_LENGTH, MAX_CATEGORY_NAME_LENGTH, MAX_CATEGORY_WORDS, MAX_HINT_LENGTH, MAX_HINTS_PER_WORD,
  MAX_MINUTES, MAX_NAME_LENGTH,
  MAX_PLAYERS, MAX_WORD_LENGTH, MIN_MINUTES, MIN_PLAYERS, OWNER_AWAY_MS, OWN_CATEGORY_PREFIX,
  maxSpiesFor, normalizeCode, sameText,
} from '../../shared/utils/rules'
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORY } from './words'

/** An expected failure whose message is safe to show to the player. */
export class GameError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export interface Connection {
  send: (view: LobbyView) => void
  /** Called when the player is no longer part of the lobby. */
  end: () => void
}

interface Player {
  id: string
  /** Secret that identifies the player's browser. Never sent to other players. */
  token: string
  name: string
  connections: Set<Connection>
  offlineSince: number | null
}

interface Round {
  number: number
  entry: WordEntry
  /** Names are kept here so the reveal still works when somebody leaves mid-round. */
  participants: Map<string, string>
  /** Player id to the hint that spy was dealt. */
  spies: Map<string, string>
  starterId: string
  endsAt: number
  endedBy: 'timer' | 'owner' | null
  timer: ReturnType<typeof setTimeout>
}

interface Lobby {
  code: string
  ownerId: string
  players: Player[]
  settings: Settings
  category: Category
  phase: Phase
  round: Round | null
  usedWords: Set<string>
  lastActivity: number
}

// No I or O: they are easily misread when someone reads the code across the table.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const MAX_LOBBIES = 5000
const IDLE_LOBBY_MS = 60 * 60 * 1000

function pick<T>(items: T[]): T {
  return items[randomInt(items.length)]!
}

function pickMany<T>(items: T[], count: number): T[] {
  const pool = [...items]
  return Array.from({ length: count }, () => pool.splice(randomInt(pool.length), 1)[0]!)
}

function cleanText(input: unknown) {
  return typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : ''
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

export class GameStore {
  private lobbies = new Map<string, Lobby>()

  create(nameInput: unknown, categoryInput: unknown = DEFAULT_CATEGORY) {
    const name = cleanName(nameInput)
    const category = cleanCategory(categoryInput)
    if (this.lobbies.size >= MAX_LOBBIES) throw new GameError(503, 'The server is full. Try again later.')
    const owner = this.newPlayer(name)
    const lobby: Lobby = {
      code: this.newCode(),
      ownerId: owner.id,
      players: [owner],
      settings: { minutes: 5, spies: 1 },
      category,
      phase: 'lobby',
      round: null,
      usedWords: new Set(),
      lastActivity: Date.now(),
    }
    this.lobbies.set(lobby.code, lobby)
    return { code: lobby.code, token: owner.token }
  }

  join(code: string, nameInput: unknown) {
    const lobby = this.getLobby(code)
    const name = cleanName(nameInput)
    if (lobby.players.length >= MAX_PLAYERS) throw new GameError(409, 'This lobby is full.')
    if (lobby.players.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      throw new GameError(409, 'Someone in this lobby already has that name.')
    }
    const player = this.newPlayer(name)
    lobby.players.push(player)
    this.broadcast(lobby)
    return { code: lobby.code, token: player.token }
  }

  /** Is this browser already part of the lobby? */
  isMember(code: string, token: string | undefined) {
    return this.getLobby(code).players.some(p => p.token === token)
  }

  /** Subscribes a player to updates. Returns a function that disconnects them. */
  connect(code: string, token: string | undefined, connection: Connection) {
    const { lobby, player } = this.authenticate(code, token)
    player.connections.add(connection)
    player.offlineSince = null
    this.broadcast(lobby)

    return () => {
      if (!player.connections.delete(connection) || player.connections.size) return
      player.offlineSince = Date.now()
      this.broadcast(lobby)
    }
  }

  act(code: string, token: string | undefined, action: LobbyAction) {
    const { lobby, player } = this.authenticate(code, token)

    switch (action?.type) {
      case 'start':
        this.requireOwner(lobby, player)
        this.startRound(lobby)
        break
      case 'stop':
        this.requireOwner(lobby, player)
        if (lobby.phase !== 'playing') throw new GameError(409, 'There is no round to stop.')
        this.endRound(lobby, 'owner')
        break
      case 'toLobby':
        this.requireOwner(lobby, player)
        if (lobby.phase === 'playing') throw new GameError(409, 'Stop the round first.')
        lobby.phase = 'lobby'
        break
      case 'settings':
        this.requireOwner(lobby, player)
        if (lobby.phase === 'playing') throw new GameError(409, 'Settings are locked during a round.')
        this.updateSettings(lobby, action.minutes, action.spies)
        break
      case 'category':
        this.requireOwner(lobby, player)
        if (lobby.phase === 'playing') throw new GameError(409, 'The category is locked during a round.')
        lobby.category = cleanCategory(action.category)
        break
      case 'remove':
        this.requireOwner(lobby, player)
        if (action.playerId === player.id) throw new GameError(400, 'You cannot remove yourself.')
        this.removePlayer(lobby, action.playerId)
        break
      case 'claimOwner': {
        const owner = lobby.players.find(p => p.id === lobby.ownerId)!
        if (owner.offlineSince === null || Date.now() - owner.offlineSince < OWNER_AWAY_MS) {
          throw new GameError(409, 'The host is back.')
        }
        lobby.ownerId = player.id
        break
      }
      case 'leave':
        this.removePlayer(lobby, player.id)
        break
      default:
        throw new GameError(400, 'Unknown action.')
    }

    this.broadcast(lobby)
  }

  /** Drop lobbies that everybody has walked away from. */
  sweep() {
    for (const lobby of this.lobbies.values()) {
      const empty = lobby.players.every(p => !p.connections.size)
      if (empty && Date.now() - lobby.lastActivity > IDLE_LOBBY_MS) this.deleteLobby(lobby)
    }
  }

  private startRound(lobby: Lobby) {
    if (lobby.phase === 'playing') throw new GameError(409, 'A round is already running.')
    if (lobby.players.length < MIN_PLAYERS) {
      throw new GameError(409, `You need at least ${MIN_PLAYERS} players.`)
    }

    const pool = lobby.category.words
    let available = pool.filter(w => !lobby.usedWords.has(w.word))
    if (!available.length) {
      for (const { word } of pool) lobby.usedWords.delete(word)
      // Start over, but not with the word that was just played.
      const last = lobby.round?.entry.word
      available = pool.length > 1 ? pool.filter(w => w.word !== last) : pool
    }
    const entry = pick(available)
    lobby.usedWords.add(entry.word)

    const ids = lobby.players.map(p => p.id)
    // Shuffled, so several spies get different hints for as long as there are enough.
    const hints = pickMany(entry.hints, entry.hints.length)
    const duration = lobby.settings.minutes * 60_000
    lobby.round = {
      number: (lobby.round?.number ?? 0) + 1,
      entry,
      participants: new Map(lobby.players.map(p => [p.id, p.name])),
      spies: new Map(pickMany(ids, this.effectiveSpies(lobby)).map((id, i) => [id, hints[i % hints.length]!])),
      starterId: pick(ids),
      endsAt: Date.now() + duration,
      endedBy: null,
      timer: setTimeout(() => {
        this.endRound(lobby, 'timer')
        this.broadcast(lobby)
      }, duration),
    }
    lobby.phase = 'playing'
  }

  private endRound(lobby: Lobby, endedBy: 'timer' | 'owner') {
    const round = lobby.round!
    clearTimeout(round.timer)
    round.endedBy = endedBy
    lobby.phase = 'reveal'
  }

  private updateSettings(lobby: Lobby, minutes: unknown, spies: unknown) {
    const inRange = (n: unknown, min: number, max: number): n is number =>
      Number.isInteger(n) && (n as number) >= min && (n as number) <= max
    if (!inRange(minutes, MIN_MINUTES, MAX_MINUTES) || !inRange(spies, 1, maxSpiesFor(lobby.players.length))) {
      throw new GameError(400, 'Those settings are not possible.')
    }
    lobby.settings = { minutes, spies }
  }

  private removePlayer(lobby: Lobby, playerId: string) {
    const player = lobby.players.find(p => p.id === playerId)
    if (!player) return
    lobby.players = lobby.players.filter(p => p !== player)

    const connections = [...player.connections]
    player.connections.clear()
    for (const connection of connections) connection.end()

    if (!lobby.players.length) {
      this.deleteLobby(lobby)
    }
    else if (lobby.ownerId === playerId) {
      lobby.ownerId = (lobby.players.find(p => p.connections.size) ?? lobby.players[0]!).id
    }
  }

  private viewFor(lobby: Lobby, player: Player): LobbyView {
    const { round, phase } = lobby
    const owner = lobby.players.find(p => p.id === lobby.ownerId)!
    return {
      code: lobby.code,
      you: player.id,
      ownerId: lobby.ownerId,
      ownerAwaySince: owner.offlineSince,
      phase,
      players: lobby.players.map(p => ({ id: p.id, name: p.name, connected: p.connections.size > 0 })),
      settings: { minutes: lobby.settings.minutes, spies: this.effectiveSpies(lobby) },
      maxSpies: maxSpiesFor(lobby.players.length),
      category: { id: lobby.category.id, name: lobby.category.name },
      possibleWords: phase === 'lobby' ? lobby.category.words.map(w => w.word) : null,
      round: round && phase === 'playing'
        ? {
            number: round.number,
            endsAt: round.endsAt,
            starterName: round.participants.get(round.starterId)!,
            playerCount: round.participants.size,
            spyCount: round.spies.size,
            role: this.roleFor(round, player.id),
          }
        : null,
      reveal: round && phase === 'reveal'
        ? {
            word: round.entry.word,
            spies: [...round.spies].map(([id, hint]) => ({ name: round.participants.get(id)!, hint })),
            endedBy: round.endedBy!,
          }
        : null,
      serverNow: Date.now(),
    }
  }

  private roleFor(round: Round, playerId: string): RoleView {
    if (!round.participants.has(playerId)) return { kind: 'spectator' }
    const hint = round.spies.get(playerId)
    if (hint) return { kind: 'spy', hint }
    return { kind: 'player', word: round.entry.word }
  }

  private broadcast(lobby: Lobby) {
    lobby.lastActivity = Date.now()
    for (const player of lobby.players) {
      if (!player.connections.size) continue
      const view = this.viewFor(lobby, player)
      for (const connection of player.connections) connection.send(view)
    }
  }

  /** The chosen number of spies, lowered if players have left since it was set. */
  private effectiveSpies(lobby: Lobby) {
    return Math.min(lobby.settings.spies, maxSpiesFor(lobby.players.length))
  }

  private requireOwner(lobby: Lobby, player: Player) {
    if (lobby.ownerId !== player.id) throw new GameError(403, 'Only the host can do that.')
  }

  private getLobby(code: string) {
    const lobby = this.lobbies.get(normalizeCode(code))
    if (!lobby) throw new GameError(404, 'No lobby with that code.')
    return lobby
  }

  private authenticate(code: string, token: string | undefined) {
    const lobby = this.getLobby(code)
    const player = lobby.players.find(p => p.token === token)
    if (!player) throw new GameError(403, 'You are not in this lobby.')
    return { lobby, player }
  }

  private deleteLobby(lobby: Lobby) {
    if (lobby.round) clearTimeout(lobby.round.timer)
    this.lobbies.delete(lobby.code)
  }

  private newPlayer(name: string): Player {
    return {
      id: randomBytes(6).toString('hex'),
      token: randomBytes(24).toString('base64url'),
      name,
      connections: new Set(),
      offlineSince: Date.now(),
    }
  }

  private newCode() {
    let code: string
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
    } while (this.lobbies.has(code))
    return code
  }
}

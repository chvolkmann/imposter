import type { LobbyAction, LobbyView } from '../../shared/types/game'
import { HEARTBEAT_MS } from '../../shared/utils/rules'
import {
  GameError, act, createLobby, endRoundIfDue, isMember, isRoundDue, joinLobby, markSeen, newCode, presenceOf, viewOf,
  type Lobby,
} from './game'
import type { LobbyRepository } from './repository'

const MAX_LOBBIES = 5000
const IDLE_LOBBY_MS = 6 * 60 * 60 * 1000

/** Connects the game rules to storage, and announces changes to the other phones. */
export class GameService {
  constructor(
    private repository: LobbyRepository,
    private announce: (channel: string) => Promise<void> = async () => {},
  ) {}

  async create(name: unknown, category?: unknown) {
    const { lobby, token } = createLobby(name, category)
    if (await this.repository.removeIdle(IDLE_LOBBY_MS) >= MAX_LOBBIES) {
      throw new GameError(503, 'The server is full. Try again later.')
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await this.repository.insert(lobby)) return { code: lobby.code, token }
      lobby.code = newCode()
    }
    throw new GameError(503, 'The server is full. Try again later.')
  }

  /** Returns the new player's token, or null if this browser is in the lobby already. */
  async join(code: string, token: string | undefined, name: unknown) {
    if (isMember(await this.read(code), token)) return null
    let newToken = ''
    await this.update(code, (lobby) => { newToken = joinLobby(lobby, name) })
    return newToken
  }

  /** The player's current view, or null if this browser is not in the lobby. Also counts as a sign of life. */
  async view(code: string, token: string | undefined) {
    let lobby = await this.read(code)
    if (!isMember(lobby, token)) return null

    const { age, online } = presenceOf(lobby, token)
    const due = isRoundDue(lobby)
    // Most requests change nothing, so they get by without writing.
    if (due || !online || age > HEARTBEAT_MS / 2) {
      lobby = await this.update(code, (current) => {
        markSeen(current, token)
        endRoundIfDue(current)
      }, due || !online)
    }
    return { view: viewOf(lobby, token), channel: lobby.channel }
  }

  /** Returns the player's new view, or null if they have left. */
  async act(code: string, token: string | undefined, action: LobbyAction): Promise<LobbyView | null> {
    const lobby = await this.update(code, (current) => {
      markSeen(current, token)
      act(current, token, action)
    })
    return isMember(lobby, token) ? viewOf(lobby, token) : null
  }

  private async read(code: string): Promise<Lobby> {
    const lobby = await this.repository.read(code)
    if (!lobby) throw new GameError(404, 'No lobby with that code.')
    return lobby
  }

  private async update(code: string, change: (lobby: Lobby) => void, announce = true): Promise<Lobby> {
    const lobby = await this.repository.update(code, change)
    if (!lobby) throw new GameError(404, 'No lobby with that code.')
    if (announce) await this.announce(lobby.channel)
    return lobby
  }
}

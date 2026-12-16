export type Phase = 'lobby' | 'playing' | 'reveal'

export interface Settings {
  minutes: number
  spies: number
  /** Whether the spies, and so everyone, can see the list of possible words. */
  showWords: boolean
}

export interface WordEntry {
  word: string
  /** Each spy gets one of these at random. They should help with bluffing without giving the word away. */
  hints: string[]
}

/** A themed word list. Built-in ones live on the server, players' own ones on their phones. */
export interface Category {
  id: string
  name: string
  words: WordEntry[]
}

/** Picking a built-in category takes only its id. Your own has to be sent in full. */
export type CategoryChoice = { id: string } | Category

export interface PlayerView {
  id: string
  name: string
  connected: boolean
}

/** What one player is told about their own part in the round. */
export type RoleView =
  | { kind: 'player', word: string }
  | { kind: 'spy', hint: string }
  | { kind: 'spectator' }

export interface RoundView {
  number: number
  endsAt: number
  starterName: string
  playerCount: number
  spyCount: number
  role: RoleView
}

export interface RevealView {
  word: string
  spies: { name: string, hint: string }[]
  endedBy: 'timer' | 'owner'
}

/** The lobby as seen by one player. Secrets only appear here once that player may know them. */
export interface LobbyView {
  code: string
  version: number
  you: string
  ownerId: string
  /** The owner has not been heard from for a while, so someone else may take over. */
  ownerAway: boolean
  phase: Phase
  players: PlayerView[]
  settings: Settings
  maxSpies: number
  category: { id: string, name: string }
  /**
   * The category's words without hints, in the lobby and during the round. Null for everyone if the host
   * hides them from spies: in the lobby anyone could become the spy, and in a round it would expose them.
   */
  possibleWords: string[] | null
  round: RoundView | null
  reveal: RevealView | null
  serverNow: number
}

export interface LobbyResponse {
  /** Null if this browser is not in the lobby. */
  view: LobbyView | null
  /** Where to listen for changes. Null without Supabase, as in local development. */
  live: { url: string, key: string, channel: string } | null
}

export type LobbyAction =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'toLobby' }
  | { type: 'settings' } & Settings
  | { type: 'category', category: CategoryChoice }
  | { type: 'remove', playerId: string }
  | { type: 'claimOwner' }
  | { type: 'leave' }

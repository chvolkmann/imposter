import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LobbyAction } from '../shared/types/game'
import {
  act, createLobby, endRoundIfDue, isMember, joinLobby, markSeen, viewOf, type Lobby,
} from '../server/utils/game'
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORY } from '../server/utils/words'

const WORDS = DEFAULT_CATEGORY.words

/** Plays on one lobby in memory, with every change applied to a copy, as the service does. */
class TestGame {
  lobby!: Lobby

  create(name: string, category?: unknown) {
    const { lobby, token } = createLobby(name, category)
    this.lobby = lobby
    return token
  }

  change<T>(apply: (lobby: Lobby) => T) {
    // Through JSON, because that is how lobbies are stored.
    const copy = JSON.parse(JSON.stringify(this.lobby)) as Lobby
    const result = apply(copy)
    this.lobby = copy
    return result
  }

  join(name: string) {
    return this.change(lobby => joinLobby(lobby, name))
  }

  act(token: string, action: LobbyAction) {
    this.change(lobby => act(lobby, token, action))
  }

  player(token: string) {
    const view = () => viewOf(this.lobby, token)
    return { token, get view() { return view() } }
  }
}

function setup(playerCount: number) {
  const store = new TestGame()
  const tokens = [store.create('P0')]
  for (let i = 1; i < playerCount; i++) tokens.push(store.join(`P${i}`))
  const players = tokens.map(token => store.player(token))
  return { store, players, owner: players[0]! }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('dealing a round', () => {
  it('gives everyone the word except the spies, who only get the hint', () => {
    for (let i = 0; i < 50; i++) {
      const { store, players, owner } = setup(5)
      store.act(owner.token, { type: 'settings', minutes: 5, spies: 2, showWords: true })
      store.act(owner.token, { type: 'start' })

      const roles = players.map(p => p.view.round!.role)
      expect(roles.filter(r => r.kind === 'spy')).toHaveLength(2)
      const words = new Set(roles.flatMap(r => r.kind === 'player' ? [r.word] : []))
      expect(words.size).toBe(1)

      const [word] = [...words]
      const entry = WORDS.find(w => w.word === word)!
      for (const { view } of players) {
        // The list of possible words is the same for everyone, so it gives nothing away.
        const json = JSON.stringify({ ...view, possibleWords: null })
        expect(view.reveal).toBeNull()
        if (view.round!.role.kind === 'spy') {
          expect(entry.hints).toContain(view.round!.role.hint)
          expect(json).not.toContain(`"${word}"`)
        }
        else {
          expect(json).not.toContain('"spy"')
          for (const hint of entry.hints) expect(json).not.toContain(hint)
        }
        for (const p of players) expect(json).not.toContain(p.token)
      }
    }
  })

  it('makes every player the spy sooner or later', () => {
    const { store, players, owner } = setup(4)
    const seen = new Set<number>()
    for (let i = 0; i < 200; i++) {
      store.act(owner.token, { type: 'start' })
      seen.add(players.findIndex(p => p.view.round!.role.kind === 'spy'))
      store.act(owner.token, { type: 'stop' })
    }
    expect(seen.size).toBe(4)
  })

  it('does not repeat a word until all have been used', () => {
    const { store, owner } = setup(3)
    const words = new Set<string>()
    for (let i = 0; i < WORDS.length; i++) {
      store.act(owner.token, { type: 'start' })
      store.act(owner.token, { type: 'stop' })
      words.add(owner.view.reveal!.word)
    }
    expect(words.size).toBe(WORDS.length)
    store.act(owner.token, { type: 'start' })
    expect(owner.view.phase).toBe('playing')
  })

  it('needs three players', () => {
    const { store, owner } = setup(2)
    expect(() => store.act(owner.token, { type: 'start' })).toThrow('at least 3')
  })

  it('lets latecomers watch without learning anything', () => {
    const { store, owner } = setup(3)
    store.act(owner.token, { type: 'start' })
    const late = store.join('Late')
    expect(store.player(late).view.round!.role).toEqual({ kind: 'spectator' })
  })
})

describe('categories', () => {
  const own = { id: 'own-1', name: 'Our friends', words: [{ word: 'Grandma', hints: ['Family'] }, { word: 'Oslo', hints: ['Up north'] }] }

  function playWords(count: number, category: { id: string }) {
    const { store, owner } = setup(3)
    store.act(owner.token, { type: 'category', category })
    return Array.from({ length: count }, () => {
      store.act(owner.token, { type: 'start' })
      store.act(owner.token, { type: 'stop' })
      return owner.view.reveal!.word
    })
  }

  it('has sound built-in categories', () => {
    for (const { id, name, words } of BUILT_IN_CATEGORIES) {
      expect(name.length).toBeLessThanOrEqual(24)
      expect(words.length, id).toBeGreaterThanOrEqual(20)
      expect(new Set(words.map(w => w.word.toLowerCase())).size, id).toBe(words.length)
      // A copy of it has to be accepted as someone's own category.
      expect(() => createLobby('P', { id: 'own-copy', name, words })).not.toThrow()
    }
  })

  it('draws every word from the chosen built-in category', () => {
    const countries = BUILT_IN_CATEGORIES.find(c => c.id === 'countries')!
    expect(new Set(playWords(countries.words.length, { id: 'countries' }))).toEqual(new Set(countries.words.map(w => w.word)))
  })

  it('draws from an own category, never the same word twice in a row', () => {
    const played = playWords(40, own)
    expect(new Set(played)).toEqual(new Set(['Grandma', 'Oslo']))
    for (let i = 1; i < played.length; i++) expect(played[i]).not.toBe(played[i - 1])
  })

  it('shows everyone the same words without hints, in the lobby and during the round', () => {
    const { store, players, owner } = setup(3)
    store.act(owner.token, { type: 'category', category: own })
    for (const { view } of players) {
      expect(view.category).toEqual({ id: 'own-1', name: 'Our friends' })
      expect(view.possibleWords).toEqual(['Grandma', 'Oslo'])
      expect(JSON.stringify(view)).not.toContain('Up north')
    }
    store.act(owner.token, { type: 'start' })
    for (const { view } of players) expect(view.possibleWords).toEqual(['Grandma', 'Oslo'])
    store.act(owner.token, { type: 'stop' })
    for (const { view } of players) expect(view.possibleWords).toBeNull()
  })

  it('never sends the words to anyone if the host hides them from spies', () => {
    const { store, players, owner } = setup(3)
    const hide = { type: 'settings', minutes: 5, spies: 1, showWords: false } as const
    expect(() => store.act(players[1]!.token, hide)).toThrow('Only the host')
    store.act(owner.token, hide)
    for (const { view } of players) expect(view).toMatchObject({ possibleWords: null, settings: { showWords: false } })
    store.act(owner.token, { type: 'start' })
    for (const { view } of players) expect(view.possibleWords).toBeNull()
    expect(() => store.act(owner.token, { ...hide, showWords: true })).toThrow('locked')
  })

  it('rejects bad categories, changes by guests and changes mid-round', () => {
    const { store, players, owner } = setup(3)
    const save = (category: unknown, token = owner.token) =>
      store.act(token, { type: 'category', category } as never)
    const withWords = (words: unknown) => ({ ...own, words })
    expect(() => save(null)).toThrow('does not exist')
    expect(() => save({ id: 'nope' })).toThrow('does not exist')
    expect(() => save({ ...own, id: 'fake' })).toThrow('does not exist')
    expect(() => save({ ...own, name: ' ' })).toThrow('name')
    expect(() => save(withWords([]))).toThrow('at least one')
    expect(() => save(withWords([null]))).toThrow('needs a hint')
    expect(() => save(withWords([{ word: 'A', hints: [' ', 3] }]))).toThrow('needs a hint')
    expect(() => save(withWords([{ word: 'A', hints: ['1', '2', '3', '4', '5', '6'] }]))).toThrow('up to 5 hints')
    expect(() => save(withWords([{ word: 'A', hints: ['x'] }, { word: ' a', hints: ['y'] }]))).toThrow('twice')
    expect(() => save(withWords([{ word: 'A'.repeat(31), hints: ['x'] }]))).toThrow('too long')
    expect(() => save(own, players[1]!.token)).toThrow('Only the host')
    store.act(owner.token, { type: 'start' })
    expect(() => save(own)).toThrow('locked')
  })
})

describe('several hints', () => {
  const category = { id: 'own-1', name: 'One', words: [{ word: 'Oslo', hints: ['A1', 'B2', 'C3'] }] }

  it('deals a random hint, and keeps it for the whole round', () => {
    const { store, players, owner } = setup(3)
    store.act(owner.token, { type: 'category', category })
    const seen = new Set<string>()
    for (let i = 0; i < 100; i++) {
      store.act(owner.token, { type: 'start' })
      const spy = players.find(p => p.view.round!.role.kind === 'spy')!
      const role = spy.view.round!.role
      expect(spy.view.round!.role).toEqual(role)
      store.act(owner.token, { type: 'stop' })
      const { hint } = owner.view.reveal!.spies[0]!
      expect(role).toEqual({ kind: 'spy', hint })
      seen.add(hint)
    }
    expect(seen).toEqual(new Set(['A1', 'B2', 'C3']))
  })

  it('gives several spies different hints', () => {
    const { store, owner } = setup(5)
    store.act(owner.token, { type: 'category', category })
    store.act(owner.token, { type: 'settings', minutes: 5, spies: 2, showWords: true })
    for (let i = 0; i < 30; i++) {
      store.act(owner.token, { type: 'start' })
      store.act(owner.token, { type: 'stop' })
      expect(new Set(owner.view.reveal!.spies.map(s => s.hint)).size).toBe(2)
    }
  })
})

describe('ending a round', () => {
  it('reveals the word and spies to everyone when time runs out', () => {
    const { store, players, owner } = setup(3)
    store.act(owner.token, { type: 'settings', minutes: 1, spies: 1, showWords: true })
    store.act(owner.token, { type: 'start' })
    const spy = players.findIndex(p => p.view.round!.role.kind === 'spy')

    vi.advanceTimersByTime(59_999)
    store.change(endRoundIfDue)
    expect(owner.view.phase).toBe('playing')
    vi.advanceTimersByTime(1)
    store.change(endRoundIfDue)
    for (const { view } of players) {
      expect(view.phase).toBe('reveal')
      expect(view.reveal).toMatchObject({ spies: [{ name: `P${spy}` }], endedBy: 'timer' })
    }
  })

  it('accepts a stop that comes just after time ran out', () => {
    const { store, owner } = setup(3)
    store.act(owner.token, { type: 'start' })
    vi.advanceTimersByTime(5 * 60_000 + 10)
    store.act(owner.token, { type: 'stop' })
    expect(owner.view.reveal!.endedBy).toBe('timer')
  })

  it('gives a new round its full time', () => {
    const { store, owner } = setup(3)
    store.act(owner.token, { type: 'start' })
    vi.advanceTimersByTime(4 * 60_000)
    store.act(owner.token, { type: 'stop' })
    expect(owner.view.reveal!.endedBy).toBe('owner')
    store.act(owner.token, { type: 'start' })
    vi.advanceTimersByTime(4 * 60_000)
    store.change(endRoundIfDue)
    expect(owner.view.phase).toBe('playing')
    vi.advanceTimersByTime(60_000)
    store.change(endRoundIfDue)
    expect(owner.view.phase).toBe('reveal')
  })

  it('still names a spy who left mid-round', () => {
    const { store, players, owner } = setup(4)
    let spy
    do {
      if (owner.view.phase === 'playing') store.act(owner.token, { type: 'stop' })
      store.act(owner.token, { type: 'start' })
      spy = players.findIndex(p => p.view.round!.role.kind === 'spy')
    } while (spy === 0)
    store.act(players[spy]!.token, { type: 'leave' })
    store.act(owner.token, { type: 'stop' })
    expect(owner.view.reveal!.spies.map(s => s.name)).toEqual([`P${spy}`])
  })

  it('can go back to the lobby', () => {
    const { store, owner } = setup(3)
    store.act(owner.token, { type: 'start' })
    store.act(owner.token, { type: 'stop' })
    store.act(owner.token, { type: 'toLobby' })
    expect(owner.view).toMatchObject({ phase: 'lobby', round: null, reveal: null })
  })
})

describe('the lobby', () => {
  it('only lets the host run the game', () => {
    const { store, players, owner } = setup(3)
    const guest = players[1]!
    for (const type of ['start', 'stop', 'toLobby'] as const) {
      expect(() => store.act(guest.token, { type })).toThrow('Only the host')
    }
    expect(() => store.act(guest.token, { type: 'remove', playerId: owner.view.you })).toThrow('Only the host')
    expect(() => store.act('nope', { type: 'start' })).toThrow('not in this lobby')
  })

  it('rejects taken names, and empty names', () => {
    const { store } = setup(1)
    expect(() => store.join(' p0 ')).toThrow('already has that name')
    expect(() => store.join('  ')).toThrow('Enter your name')
    expect(() => store.join('\u0000\n')).toThrow('Enter your name')
  })

  it('rejects impossible settings and lowers the spy count when players leave', () => {
    const { store, players, owner } = setup(5)
    expect(() => store.act(owner.token, { type: 'settings', minutes: 5, spies: 3, showWords: true })).toThrow()
    expect(() => store.act(owner.token, { type: 'settings', minutes: 0.5, spies: 1, showWords: true })).toThrow()
    store.act(owner.token, { type: 'settings', minutes: 5, spies: 2, showWords: true })
    store.act(players[4]!.token, { type: 'leave' })
    expect(owner.view.settings.spies).toBe(1)
  })

  it('hands over to someone else when the host leaves', () => {
    const { store, players, owner } = setup(3)
    store.act(owner.token, { type: 'leave' })
    expect(isMember(store.lobby, owner.token)).toBe(false)
    expect(players[1]!.view.ownerId).toBe(players[1]!.view.you)
  })

  it('allows taking over only once the host has been gone for a while', () => {
    const { store, players, owner } = setup(3)
    const guest = players[1]!
    expect(() => store.act(guest.token, { type: 'claimOwner' })).toThrow('back')
    vi.advanceTimersByTime(24_000)
    store.change(lobby => markSeen(lobby, guest.token))
    expect(guest.view.ownerAway).toBe(false)
    expect(() => store.act(guest.token, { type: 'claimOwner' })).toThrow('back')
    vi.advanceTimersByTime(1000)
    expect(guest.view.ownerAway).toBe(true)
    expect(guest.view.players.map(p => p.connected)).toEqual([false, true, false])
    store.act(guest.token, { type: 'claimOwner' })
    expect(guest.view.ownerId).toBe(guest.view.you)
  })
})

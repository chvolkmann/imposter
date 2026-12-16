import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LobbyView } from '../shared/types/game'
import { GameStore } from '../server/utils/game'
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORY } from '../server/utils/words'

const WORDS = DEFAULT_CATEGORY.words

function setup(playerCount: number) {
  const store = new GameStore()
  const { code, token } = store.create('P0')
  const tokens = [token]
  for (let i = 1; i < playerCount; i++) tokens.push(store.join(code, `P${i}`).token)
  const players = tokens.map((token) => {
    const player = { token, view: null as unknown as LobbyView, ended: false, disconnect: () => {} }
    player.disconnect = store.connect(code, token, {
      send: (v) => { player.view = v },
      end: () => { player.ended = true },
    })
    return player
  })
  return { store, code, players, owner: players[0]! }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('dealing a round', () => {
  it('gives everyone the word except the spies, who only get the hint', () => {
    for (let i = 0; i < 50; i++) {
      const { store, code, players, owner } = setup(5)
      store.act(code, owner.token, { type: 'settings', minutes: 5, spies: 2 })
      store.act(code, owner.token, { type: 'start' })

      const roles = players.map(p => p.view.round!.role)
      expect(roles.filter(r => r.kind === 'spy')).toHaveLength(2)
      const words = new Set(roles.flatMap(r => r.kind === 'player' ? [r.word] : []))
      expect(words.size).toBe(1)

      const [word] = [...words]
      const entry = WORDS.find(w => w.word === word)!
      for (const { view } of players) {
        const json = JSON.stringify(view)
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
    const { store, code, players, owner } = setup(4)
    const seen = new Set<number>()
    for (let i = 0; i < 200; i++) {
      store.act(code, owner.token, { type: 'start' })
      seen.add(players.findIndex(p => p.view.round!.role.kind === 'spy'))
      store.act(code, owner.token, { type: 'stop' })
    }
    expect(seen.size).toBe(4)
  })

  it('does not repeat a word until all have been used', () => {
    const { store, code, owner } = setup(3)
    const words = new Set<string>()
    for (let i = 0; i < WORDS.length; i++) {
      store.act(code, owner.token, { type: 'start' })
      store.act(code, owner.token, { type: 'stop' })
      words.add(owner.view.reveal!.word)
    }
    expect(words.size).toBe(WORDS.length)
    store.act(code, owner.token, { type: 'start' })
    expect(owner.view.phase).toBe('playing')
  })

  it('needs three players', () => {
    const { store, code, owner } = setup(2)
    expect(() => store.act(code, owner.token, { type: 'start' })).toThrow('at least 3')
  })

  it('lets latecomers watch without learning anything', () => {
    const { store, code, owner } = setup(3)
    store.act(code, owner.token, { type: 'start' })
    const late = store.join(code, 'Late')
    let view: LobbyView | undefined
    store.connect(code, late.token, { send: (v) => { view = v }, end: () => {} })
    expect(view!.round!.role).toEqual({ kind: 'spectator' })
  })
})

describe('categories', () => {
  const own = { id: 'own-1', name: 'Our friends', words: [{ word: 'Grandma', hints: ['Family'] }, { word: 'Oslo', hints: ['Up north'] }] }

  function playWords(count: number, category: { id: string }) {
    const { store, code, owner } = setup(3)
    store.act(code, owner.token, { type: 'category', category })
    return Array.from({ length: count }, () => {
      store.act(code, owner.token, { type: 'start' })
      store.act(code, owner.token, { type: 'stop' })
      return owner.view.reveal!.word
    })
  }

  it('has sound built-in categories', () => {
    for (const { id, name, words } of BUILT_IN_CATEGORIES) {
      expect(name.length).toBeLessThanOrEqual(24)
      expect(words.length, id).toBeGreaterThanOrEqual(20)
      expect(new Set(words.map(w => w.word.toLowerCase())).size, id).toBe(words.length)
      // A copy of it has to be accepted as someone's own category.
      const store = new GameStore()
      expect(() => store.create('P', { id: 'own-copy', name, words })).not.toThrow()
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

  it('shows everyone the words without hints, but only in the lobby', () => {
    const { store, code, players, owner } = setup(3)
    store.act(code, owner.token, { type: 'category', category: own })
    for (const { view } of players) {
      expect(view.category).toEqual({ id: 'own-1', name: 'Our friends' })
      expect(view.possibleWords).toEqual(['Grandma', 'Oslo'])
      expect(JSON.stringify(view)).not.toContain('Up north')
    }
    store.act(code, owner.token, { type: 'start' })
    for (const { view } of players) expect(view.possibleWords).toBeNull()
    store.act(code, owner.token, { type: 'stop' })
    for (const { view } of players) expect(view.possibleWords).toBeNull()
  })

  it('rejects bad categories, changes by guests and changes mid-round', () => {
    const { store, code, players, owner } = setup(3)
    const save = (category: unknown, token = owner.token) =>
      store.act(code, token, { type: 'category', category } as never)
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
    store.act(code, owner.token, { type: 'start' })
    expect(() => save(own)).toThrow('locked')
  })
})

describe('several hints', () => {
  const category = { id: 'own-1', name: 'One', words: [{ word: 'Oslo', hints: ['A1', 'B2', 'C3'] }] }

  it('deals a random hint, and keeps it when the spy reconnects', () => {
    const { store, code, players, owner } = setup(3)
    store.act(code, owner.token, { type: 'category', category })
    const seen = new Set<string>()
    for (let i = 0; i < 100; i++) {
      store.act(code, owner.token, { type: 'start' })
      const spy = players.find(p => p.view.round!.role.kind === 'spy')!
      const role = spy.view.round!.role
      store.connect(code, spy.token, { send: v => expect(v.round?.role ?? role).toEqual(role), end: () => {} })()
      store.act(code, owner.token, { type: 'stop' })
      const { hint } = owner.view.reveal!.spies[0]!
      expect(role).toEqual({ kind: 'spy', hint })
      seen.add(hint)
    }
    expect(seen).toEqual(new Set(['A1', 'B2', 'C3']))
  })

  it('gives several spies different hints', () => {
    const { store, code, owner } = setup(5)
    store.act(code, owner.token, { type: 'category', category })
    store.act(code, owner.token, { type: 'settings', minutes: 5, spies: 2 })
    for (let i = 0; i < 30; i++) {
      store.act(code, owner.token, { type: 'start' })
      store.act(code, owner.token, { type: 'stop' })
      expect(new Set(owner.view.reveal!.spies.map(s => s.hint)).size).toBe(2)
    }
  })
})

describe('ending a round', () => {
  it('reveals the word and spies to everyone when time runs out', () => {
    const { store, code, players, owner } = setup(3)
    store.act(code, owner.token, { type: 'settings', minutes: 1, spies: 1 })
    store.act(code, owner.token, { type: 'start' })
    const spy = players.findIndex(p => p.view.round!.role.kind === 'spy')

    vi.advanceTimersByTime(59_999)
    expect(owner.view.phase).toBe('playing')
    vi.advanceTimersByTime(1)
    for (const { view } of players) {
      expect(view.phase).toBe('reveal')
      expect(view.reveal).toMatchObject({ spies: [{ name: `P${spy}` }], endedBy: 'timer' })
    }
  })

  it('cancels the old timer when the host stops and starts again', () => {
    const { store, code, owner } = setup(3)
    store.act(code, owner.token, { type: 'start' })
    vi.advanceTimersByTime(4 * 60_000)
    store.act(code, owner.token, { type: 'stop' })
    expect(owner.view.reveal!.endedBy).toBe('owner')
    store.act(code, owner.token, { type: 'start' })
    vi.advanceTimersByTime(4 * 60_000)
    expect(owner.view.phase).toBe('playing')
    vi.advanceTimersByTime(60_000)
    expect(owner.view.phase).toBe('reveal')
  })

  it('still names a spy who left mid-round', () => {
    const { store, code, players, owner } = setup(4)
    let spy
    do {
      if (owner.view.phase === 'playing') store.act(code, owner.token, { type: 'stop' })
      store.act(code, owner.token, { type: 'start' })
      spy = players.findIndex(p => p.view.round!.role.kind === 'spy')
    } while (spy === 0)
    store.act(code, players[spy]!.token, { type: 'leave' })
    store.act(code, owner.token, { type: 'stop' })
    expect(owner.view.reveal!.spies.map(s => s.name)).toEqual([`P${spy}`])
  })

  it('can go back to the lobby', () => {
    const { store, code, owner } = setup(3)
    store.act(code, owner.token, { type: 'start' })
    store.act(code, owner.token, { type: 'stop' })
    store.act(code, owner.token, { type: 'toLobby' })
    expect(owner.view).toMatchObject({ phase: 'lobby', round: null, reveal: null })
  })
})

describe('the lobby', () => {
  it('only lets the host run the game', () => {
    const { store, code, players, owner } = setup(3)
    const guest = players[1]!
    for (const type of ['start', 'stop', 'toLobby'] as const) {
      expect(() => store.act(code, guest.token, { type })).toThrow('Only the host')
    }
    expect(() => store.act(code, guest.token, { type: 'remove', playerId: owner.view.you })).toThrow('Only the host')
    expect(() => store.act(code, 'nope', { type: 'start' })).toThrow('not in this lobby')
  })

  it('rejects taken names, empty names and unknown codes', () => {
    const { store, code } = setup(1)
    expect(() => store.join(code, ' p0 ')).toThrow('already has that name')
    expect(() => store.join(code, '  ')).toThrow('Enter your name')
    expect(() => store.join('ZZZ', 'X')).toThrow('No lobby')
  })

  it('rejects impossible settings and lowers the spy count when players leave', () => {
    const { store, code, players, owner } = setup(5)
    expect(() => store.act(code, owner.token, { type: 'settings', minutes: 5, spies: 3 })).toThrow()
    expect(() => store.act(code, owner.token, { type: 'settings', minutes: 0.5, spies: 1 })).toThrow()
    store.act(code, owner.token, { type: 'settings', minutes: 5, spies: 2 })
    store.act(code, players[4]!.token, { type: 'leave' })
    expect(owner.view.settings.spies).toBe(1)
  })

  it('hands over to someone else when the host leaves', () => {
    const { store, code, players, owner } = setup(3)
    store.act(code, owner.token, { type: 'leave' })
    expect(owner.ended).toBe(true)
    expect(players[1]!.view.ownerId).toBe(players[1]!.view.you)
  })

  it('allows taking over only once the host has been gone for a while', () => {
    const { store, code, players, owner } = setup(3)
    const guest = players[1]!
    expect(() => store.act(code, guest.token, { type: 'claimOwner' })).toThrow()
    owner.disconnect()
    expect(() => store.act(code, guest.token, { type: 'claimOwner' })).toThrow()
    vi.advanceTimersByTime(20_000)
    store.act(code, guest.token, { type: 'claimOwner' })
    expect(guest.view.ownerId).toBe(guest.view.you)
  })

  it('forgets abandoned lobbies', () => {
    const { store, code, players } = setup(3)
    vi.advanceTimersByTime(2 * 60 * 60_000)
    store.sweep()
    expect(store.isMember(code, players[0]!.token)).toBe(true)
    players.forEach(p => p.disconnect())
    vi.advanceTimersByTime(2 * 60 * 60_000)
    store.sweep()
    expect(() => store.isMember(code, players[0]!.token)).toThrow('No lobby')
  })
})

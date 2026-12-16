import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { MemoryRepository, PostgresRepository, type LobbyRepository } from '../server/utils/repository'
import { GameService } from '../server/utils/service'

// Set TEST_DATABASE_URL to run the same tests against a real, disposable Postgres.
const databaseUrl = process.env.TEST_DATABASE_URL
const repositories: [string, () => LobbyRepository][] = [['memory', () => new MemoryRepository()]]
if (databaseUrl) {
  const postgres = new PostgresRepository(databaseUrl)
  afterAll(() => postgres.close())
  repositories.push(['postgres', () => postgres])
}

describe.each(repositories)('the service with %s', (_, open) => {
  let repository: LobbyRepository
  let announced: string[]
  let game: GameService

  beforeEach(() => {
    repository = open()
    announced = []
    game = new GameService(repository, async (channel) => { announced.push(channel) })
  })

  async function lobbyOf(...names: string[]) {
    const { code, token } = await game.create(names[0])
    const tokens = [token]
    for (const name of names.slice(1)) tokens.push((await game.join(code, undefined, name))!)
    return { code, tokens }
  }

  it('plays a round', async () => {
    const { code, tokens } = await lobbyOf('Ana', 'Ben', 'Zoë 🕵️')
    await game.act(code, tokens[0], { type: 'start' })
    const views = await Promise.all(tokens.map(async t => (await game.view(code, t))!.view))
    expect(views.filter(v => v.round!.role.kind === 'spy')).toHaveLength(1)
    expect(views[0]!.players.map(p => p.name)).toEqual(['Ana', 'Ben', 'Zoë 🕵️'])
    const after = await game.act(code, tokens[0], { type: 'stop' })
    expect(after!.reveal!.spies).toHaveLength(1)
    expect((await game.view(code, tokens[2]))!.view.reveal).toEqual(after!.reveal)
  })

  it('loses nobody when everyone joins at once', async () => {
    const { code, tokens } = await lobbyOf('Host')
    await Promise.all(Array.from({ length: 15 }, (_, i) => game.join(code, undefined, `P${i}`)))
    expect((await game.view(code, tokens[0]))!.view.players).toHaveLength(16)
  })

  it('announces changes, but not mere check-ins', async () => {
    const { code, tokens } = await lobbyOf('Ana', 'Ben')
    const before = announced.length
    expect(before).toBe(1)
    await game.view(code, tokens[0])
    expect(announced).toHaveLength(before)
    await game.act(code, tokens[0], { type: 'settings', minutes: 3, spies: 1 })
    expect(announced).toHaveLength(before + 1)
  })

  it('reveals for everyone once someone asks after time is up', async () => {
    const { code, tokens } = await lobbyOf('Ana', 'Ben', 'Chi')
    await game.act(code, tokens[0], { type: 'start' })
    await repository.update(code, (lobby) => { lobby.round!.endsAt = Date.now() - 1 })
    const before = announced.length
    const views = await Promise.all(tokens.map(async t => (await game.view(code, t))!.view))
    for (const view of views) expect(view).toMatchObject({ phase: 'reveal', reveal: { endedBy: 'timer' } })
    expect(announced.length).toBeGreaterThan(before)
  })

  it('saves nothing when an action is refused', async () => {
    const { code, tokens } = await lobbyOf('Ana', 'Ben')
    const before = await repository.read(code)
    await expect(game.act(code, tokens[0], { type: 'start' })).rejects.toThrow('at least 3')
    await expect(game.act(code, 'nope', { type: 'leave' })).rejects.toThrow('not in this lobby')
    expect(await repository.read(code)).toEqual(before)
  })

  it('does not add the same browser twice', async () => {
    const { code, tokens } = await lobbyOf('Ana')
    expect(await game.join(code, tokens[0], 'Ana again')).toBeNull()
  })

  it('tells members from strangers and unknown codes', async () => {
    const { code } = await lobbyOf('Ana')
    expect(await game.view(code, undefined)).toBeNull()
    await expect(game.view('ZZZ', undefined)).rejects.toThrow('No lobby')
  })

  it('deletes a lobby once the last player leaves', async () => {
    const { code, tokens } = await lobbyOf('Ana')
    expect(await game.act(code, tokens[0], { type: 'leave' })).toBeNull()
    await expect(game.view(code, tokens[0])).rejects.toThrow('No lobby')
  })

  it('removes only idle lobbies', async () => {
    const { code } = await lobbyOf('Ana')
    await repository.removeIdle(60_000)
    expect(await repository.read(code)).not.toBeNull()
    await new Promise(resolve => setTimeout(resolve, 20))
    await repository.removeIdle(5)
    expect(await repository.read(code)).toBeNull()
  })
})

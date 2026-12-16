import postgres from 'postgres'
import type { Lobby } from './game'
import { createSchema } from './schema'

/** Where lobbies are kept between requests. */
export interface LobbyRepository {
  /** Returns false if the code is already taken. */
  insert: (lobby: Lobby) => Promise<boolean>
  read: (code: string) => Promise<Lobby | null>
  /**
   * Applies a change while nobody else can touch the lobby, and returns it as stored.
   * Nothing is saved if `change` throws. A lobby left without players is deleted.
   */
  update: (code: string, change: (lobby: Lobby) => void) => Promise<Lobby | null>
  /** Deletes lobbies nobody has used for this long, and returns how many are left. */
  removeIdle: (idleMs: number) => Promise<number>
}

/** For local development and tests. Forgets everything when the server stops. */
export class MemoryRepository implements LobbyRepository {
  private lobbies = new Map<string, { lobby: Lobby, updatedAt: number }>()

  async insert(lobby: Lobby) {
    if (this.lobbies.has(lobby.code)) return false
    this.save(lobby)
    return true
  }

  async read(code: string) {
    return structuredClone(this.lobbies.get(code)?.lobby ?? null)
  }

  async update(code: string, change: (lobby: Lobby) => void) {
    // No waiting in here, or two changes at once would overwrite each other.
    const lobby = structuredClone(this.lobbies.get(code)?.lobby)
    if (!lobby) return null
    change(lobby)
    lobby.version++
    if (lobby.players.length) this.save(lobby)
    else this.lobbies.delete(code)
    return lobby
  }

  async removeIdle(idleMs: number) {
    for (const [code, { updatedAt }] of this.lobbies) {
      if (Date.now() - updatedAt > idleMs) this.lobbies.delete(code)
    }
    return this.lobbies.size
  }

  private save(lobby: Lobby) {
    this.lobbies.set(lobby.code, { lobby: structuredClone(lobby), updatedAt: Date.now() })
  }
}

type Sql = postgres.Sql | postgres.TransactionSql

/** A lobby with everything that belongs to it, as selectLobby reads it. Times inside JSON are ISO strings. */
interface LobbyRow {
  code: string
  channel: string
  version: number
  owner_id: string
  phase: Lobby['phase']
  minutes: number
  spies: number
  show_words: boolean
  category_id: string
  category_name: string | null
  players: { id: string, token: string, name: string, last_seen: string }[]
  words: { word: string, hints: string[] }[]
  used_words: string[]
  round: {
    number: number
    word: string
    starter_id: string
    ends_at: string
    ended_by: 'timer' | 'owner' | null
    players: { player_id: string, name: string, spy_hint: string | null }[]
  } | null
}

/** Keeps lobbies in Postgres, so any number of server instances can share them. See schema.ts for the tables. */
export class PostgresRepository implements LobbyRepository {
  private sql: postgres.Sql
  private ready: Promise<void> | null = null

  constructor(connectionString: string) {
    const url = new URL(connectionString)
    const local = ['localhost', '127.0.0.1'].includes(url.hostname)
    // Supabase adds parameters that only its own tools understand.
    url.search = ''
    this.sql = postgres(url.href, {
      ssl: local ? false : 'require',
      // Supabase's connection pooler does not support prepared statements.
      prepare: false,
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    })
  }

  async insert(lobby: Lobby) {
    await this.prepare()
    return await this.sql.begin(sql => insertLobby(sql, lobby))
  }

  async read(code: string) {
    await this.prepare()
    return await selectLobby(this.sql, code)
  }

  async update(code: string, change: (lobby: Lobby) => void) {
    await this.prepare()
    return await this.sql.begin(async (sql) => {
      // Locked first and read afterwards, so the read sees what the previous holder of the lock saved.
      await sql`select 1 from imposter.lobbies where code = ${code} for update`
      const before = await selectLobby(sql, code)
      if (!before) return null
      const lobby = structuredClone(before)
      change(lobby)
      lobby.version++
      if (lobby.players.length) await updateLobby(sql, lobby, before)
      // Takes everything that belongs to the lobby with it.
      else await sql`delete from imposter.lobbies where code = ${code}`
      return lobby
    })
  }

  async removeIdle(idleMs: number) {
    await this.prepare()
    await this.sql`delete from imposter.lobbies where updated_at < now() - ${idleMs} * interval '1 millisecond'`
    const [row] = await this.sql<{ count: number }[]>`select count(*)::int as count from imposter.lobbies`
    return row!.count
  }

  async close() {
    await this.sql.end()
  }

  /** Creates the tables on first use, so a new database needs no manual setup. */
  private prepare() {
    this.ready ??= createSchema(this.sql).catch((error) => {
      this.ready = null
      throw error
    })
    return this.ready
  }
}

/** One statement, so all parts are from the same moment. */
async function selectLobby(sql: Sql, code: string): Promise<Lobby | null> {
  const [row] = await sql<LobbyRow[]>`
    select l.code, l.channel, l.version, l.owner_id, l.phase, l.minutes, l.spies, l.show_words,
      l.category_id, l.category_name,
      (select coalesce(jsonb_agg(p order by p.seat), '[]')
        from imposter.players p where p.lobby_code = l.code) as players,
      (select coalesce(jsonb_agg(w order by w.position), '[]')
        from imposter.category_words w where w.lobby_code = l.code) as words,
      (select coalesce(jsonb_agg(u.word order by u.word), '[]')
        from imposter.used_words u where u.lobby_code = l.code) as used_words,
      (select to_jsonb(r) || jsonb_build_object('players', (
          select jsonb_agg(rp order by rp.player_id) from imposter.round_players rp
          where rp.lobby_code = r.lobby_code and rp.round_number = r.number))
        from imposter.rounds r where r.lobby_code = l.code order by r.number desc limit 1) as round
    from imposter.lobbies l where l.code = ${code}`
  if (!row) return null

  const { round } = row
  return {
    code: row.code,
    channel: row.channel,
    version: row.version,
    ownerId: row.owner_id,
    players: row.players.map(p => ({ id: p.id, token: p.token, name: p.name, lastSeen: Date.parse(p.last_seen) })),
    settings: { minutes: row.minutes, spies: row.spies, showWords: row.show_words },
    category: row.category_name === null
      ? { id: row.category_id }
      : { id: row.category_id, name: row.category_name, words: row.words.map(({ word, hints }) => ({ word, hints })) },
    phase: row.phase,
    round: round && {
      number: round.number,
      word: round.word,
      participants: Object.fromEntries(round.players.map(p => [p.player_id, p.name])),
      spies: Object.fromEntries(round.players.flatMap(p => p.spy_hint === null ? [] : [[p.player_id, p.spy_hint]])),
      starterId: round.starter_id,
      endsAt: Date.parse(round.ends_at),
      endedBy: round.ended_by,
    },
    usedWords: row.used_words,
  }
}

/** Returns false if the code is already taken. */
async function insertLobby(sql: Sql, lobby: Lobby) {
  const rows = await sql`
    insert into imposter.lobbies (code, channel, version, owner_id, phase, minutes, spies, show_words, category_id, category_name)
    values (${lobby.code}, ${lobby.channel}, ${lobby.version}, ${lobby.ownerId}, ${lobby.phase},
      ${lobby.settings.minutes}, ${lobby.settings.spies}, ${lobby.settings.showWords},
      ${lobby.category.id}, ${ownCategoryName(lobby)})
    on conflict (code) do nothing returning code`
  if (!rows.length) return false
  await saveParts(sql, lobby, null)
  return true
}

async function updateLobby(sql: Sql, lobby: Lobby, before: Lobby) {
  await sql`
    update imposter.lobbies set version = ${lobby.version}, owner_id = ${lobby.ownerId}, phase = ${lobby.phase},
      minutes = ${lobby.settings.minutes}, spies = ${lobby.settings.spies}, show_words = ${lobby.settings.showWords},
      category_id = ${lobby.category.id}, category_name = ${ownCategoryName(lobby)}, updated_at = now()
    where code = ${lobby.code}`
  await saveParts(sql, lobby, before)
}

/** Writes only what differs from before, because most changes touch a single row. */
async function saveParts(sql: Sql, lobby: Lobby, before: Lobby | null) {
  const { code, round } = lobby
  const json = (value: unknown) => sql.json(value as postgres.JSONValue)
  const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)

  const left = before?.players.filter(old => !lobby.players.some(p => p.id === old.id)) ?? []
  if (left.length) {
    await sql`delete from imposter.players where id in (select jsonb_array_elements_text(${json(left.map(p => p.id))}))`
  }
  const players = lobby.players.filter(p => differs(p, before?.players.find(old => old.id === p.id)))
  if (players.length) {
    const rows = players.map(p => ({ ...p, last_seen: new Date(p.lastSeen) }))
    await sql`
      insert into imposter.players (id, lobby_code, token, name, last_seen)
      select p.id, ${code}, p.token, p.name, p.last_seen
      from rows from (jsonb_to_recordset(${json(rows)}) as (id text, token text, name text, last_seen timestamptz))
        with ordinality as p (id, token, name, last_seen, nr) order by p.nr
      on conflict (id) do update set name = excluded.name, last_seen = excluded.last_seen`
  }

  if (before ? differs(lobby.category, before.category) : 'words' in lobby.category) {
    if (before) await sql`delete from imposter.category_words where lobby_code = ${code}`
    if ('words' in lobby.category) {
      const rows = lobby.category.words.map((entry, position) => ({ ...entry, position }))
      await sql`
        insert into imposter.category_words (lobby_code, position, word, hints)
        select ${code}, w.position, w.word, w.hints
        from jsonb_to_recordset(${json(rows)}) as w (position int, word text, hints text[])`
    }
  }

  if (differs(lobby.usedWords, before?.usedWords ?? [])) {
    const words = json(lobby.usedWords)
    if (before) {
      await sql`delete from imposter.used_words
        where lobby_code = ${code} and word not in (select jsonb_array_elements_text(${words}))`
    }
    await sql`
      insert into imposter.used_words (lobby_code, word) select ${code}, jsonb_array_elements_text(${words})
      on conflict do nothing`
  }

  if (round && differs(round, before?.round)) {
    await sql`
      insert into imposter.rounds (lobby_code, number, word, starter_id, ends_at, ended_by)
      values (${code}, ${round.number}, ${round.word}, ${round.starterId}, ${new Date(round.endsAt)}, ${round.endedBy})
      on conflict (lobby_code, number) do update set ends_at = excluded.ends_at, ended_by = excluded.ended_by`
    // Who plays and who spies is settled when the round starts.
    if (round.number !== before?.round?.number) {
      const rows = Object.entries(round.participants).map(([id, name]) => ({ id, name, spy_hint: round.spies[id] ?? null }))
      await sql`
        insert into imposter.round_players (lobby_code, round_number, player_id, name, spy_hint)
        select ${code}, ${round.number}, p.id, p.name, p.spy_hint
        from jsonb_to_recordset(${json(rows)}) as p (id text, name text, spy_hint text)`
    }
  }
}

function ownCategoryName({ category }: Lobby) {
  return 'words' in category ? category.name : null
}

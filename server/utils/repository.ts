import postgres from 'postgres'
import type { Lobby } from './game'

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

/** Keeps lobbies in Postgres, so any number of server instances can share them. */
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
    const rows = await this.sql`
      insert into imposter.lobbies (code, state) values (${lobby.code}, ${this.json(lobby)})
      on conflict (code) do nothing returning code`
    return rows.length > 0
  }

  async read(code: string) {
    await this.prepare()
    const [row] = await this.sql<{ state: Lobby }[]>`select state from imposter.lobbies where code = ${code}`
    return row?.state ?? null
  }

  async update(code: string, change: (lobby: Lobby) => void) {
    await this.prepare()
    return await this.sql.begin(async (sql) => {
      const [row] = await sql<{ state: Lobby }[]>`select state from imposter.lobbies where code = ${code} for update`
      if (!row) return null
      const lobby = row.state
      change(lobby)
      lobby.version++
      if (lobby.players.length) {
        await sql`update imposter.lobbies set state = ${this.json(lobby)}, updated_at = now() where code = ${code}`
      }
      else {
        await sql`delete from imposter.lobbies where code = ${code}`
      }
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

  private json(lobby: Lobby) {
    return this.sql.json(lobby as unknown as postgres.JSONValue)
  }

  /** Creates the table on first use, so a new database needs no manual setup. */
  private prepare() {
    this.ready ??= this.createTable().catch((error) => {
      this.ready = null
      throw error
    })
    return this.ready
  }

  private async createTable() {
    const [row] = await this.sql<{ exists: boolean }[]>`select to_regclass('imposter.lobbies') is not null as exists`
    if (row!.exists) return
    await this.sql.begin(async (sql) => {
      // Two instances may start at the same moment.
      await sql`select pg_advisory_xact_lock(727473)`
      // A schema of its own, because Supabase publishes tables in "public" through its web API.
      await sql`create schema if not exists imposter`
      await sql`create table if not exists imposter.lobbies (
        code text primary key,
        state jsonb not null,
        updated_at timestamptz not null default now()
      )`
      await sql`create index if not exists lobbies_updated_at on imposter.lobbies (updated_at)`
      // With no policies, this shuts out everyone except the server's own connection.
      await sql`alter table imposter.lobbies enable row level security`
    })
  }
}

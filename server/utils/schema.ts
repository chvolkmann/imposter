import type postgres from 'postgres'
import type { Lobby } from './game'

/*
 * lobbies ─┬─ players          who is in the lobby now
 *          ├─ category_words   the words, if the host made the category (built-in ones are in words.ts)
 *          ├─ used_words       already played, so they do not come up again too soon
 *          └─ rounds           every round of this lobby, the latest being the current one
 *               └─ round_players   who played it, and the hint if they were a spy
 *
 * Deleting a lobby deletes everything below it.
 */
const TABLES = `
  create table imposter.lobbies (
    code text primary key,
    channel text not null unique,
    version int not null,
    owner_id text not null,
    phase text not null check (phase in ('lobby', 'playing', 'reveal')),
    minutes int not null check (minutes > 0),
    spies int not null check (spies > 0),
    category_id text not null,
    category_name text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index lobbies_updated_at on imposter.lobbies (updated_at);
  comment on column imposter.lobbies.category_name is 'Only set if the host made the category';

  create table imposter.players (
    id text primary key,
    lobby_code text not null references imposter.lobbies on delete cascade,
    seat bigint generated always as identity,
    token text not null unique,
    name text not null,
    last_seen timestamptz not null,
    unique (lobby_code, id)
  );
  comment on column imposter.players.token is 'Secret that identifies the player''s browser';

  -- The host has to be a player in the same lobby. Checked at the end of each transaction,
  -- because a lobby and its first player are created together.
  alter table imposter.lobbies add constraint lobbies_owner_fkey
    foreign key (code, owner_id) references imposter.players (lobby_code, id) deferrable initially deferred;

  create table imposter.category_words (
    lobby_code text not null references imposter.lobbies on delete cascade,
    position int not null,
    word text not null,
    hints text[] not null,
    primary key (lobby_code, position)
  );

  create table imposter.used_words (
    lobby_code text not null references imposter.lobbies on delete cascade,
    word text not null,
    primary key (lobby_code, word)
  );

  create table imposter.rounds (
    lobby_code text not null references imposter.lobbies on delete cascade,
    number int not null,
    word text not null,
    starter_id text not null,
    ends_at timestamptz not null,
    ended_by text check (ended_by in ('timer', 'owner')),
    primary key (lobby_code, number)
  );

  create table imposter.round_players (
    lobby_code text not null,
    round_number int not null,
    player_id text not null,
    name text not null,
    spy_hint text,
    primary key (lobby_code, round_number, player_id),
    foreign key (lobby_code, round_number) references imposter.rounds on delete cascade
  );
  comment on column imposter.round_players.player_id is 'May no longer be in players, as people can leave mid-round';
  comment on column imposter.round_players.spy_hint is 'Only set for spies';

  alter table imposter.rounds add constraint rounds_starter_fkey
    foreign key (lobby_code, number, starter_id) references imposter.round_players deferrable initially deferred;

  -- With no policies, this shuts out everyone except the server's own connection.
  alter table imposter.lobbies enable row level security;
  alter table imposter.players enable row level security;
  alter table imposter.category_words enable row level security;
  alter table imposter.used_words enable row level security;
  alter table imposter.rounds enable row level security;
  alter table imposter.round_players enable row level security;
`

/** Creates the tables if they are missing. */
export async function createSchema(
  db: postgres.Sql,
  insertLobby: (sql: postgres.TransactionSql, lobby: Lobby) => Promise<unknown>,
) {
  const exists = async (sql: postgres.Sql | postgres.TransactionSql, table: string) => {
    // Not to_regclass: it may answer from a cache that has missed what another instance just created.
    const [row] = await sql<{ exists: boolean }[]>`
      select exists (select 1 from pg_tables where schemaname = 'imposter' and tablename = ${table}) as exists`
    return row!.exists
  }
  if (await exists(db, 'players')) return

  await db.begin(async (sql) => {
    // Two instances may start at the same moment.
    await sql`select pg_advisory_xact_lock(727473)`
    if (await exists(sql, 'players')) return

    // A schema of its own, because Supabase publishes tables in "public" through its web API.
    await sql`create schema if not exists imposter`
    // The first version kept each lobby as JSON in a single table. Carry those lobbies over.
    let old: { state: OldLobby }[] = []
    if (await exists(sql, 'lobbies')) {
      await sql`lock table imposter.lobbies`
      old = await sql<{ state: OldLobby }[]>`select state from imposter.lobbies`
      await sql`drop table imposter.lobbies`
    }
    await sql.unsafe(TABLES)
    for (const { state } of old) {
      await insertLobby(sql, { ...state, round: state.round && { ...state.round, word: state.round.entry.word } })
    }
  })
}

type OldLobby = Omit<Lobby, 'round'> & {
  round: (Omit<NonNullable<Lobby['round']>, 'word'> & { entry: { word: string } }) | null
}

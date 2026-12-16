# Imposter

A party game for phones, built with Nuxt 4. Everyone gets the same word except the spies, who only get a hint.

## Play

1. One person opens a lobby and becomes the host.
2. Everyone else joins with the 4-letter code or the invite link.
3. The host picks a category, such as locations, countries or movies. They can also create their own, or duplicate a built-in one and change it. Own categories are saved on the phone they were made on. A word can have up to 5 hints, and each spy gets one at random.
4. The host picks the round length, the number of spies and whether spies can see the list of possible words, then starts (3 to 20 players). Since anyone could be the spy, the list shows for everyone or for no one.
5. Each player taps their card to see the word, or that they are the spy plus a hint.
6. When time runs out, or the host ends the round, everyone sees the spies and the word.
7. The host starts a new round or goes back to the lobby.

## Run

Needs Node 22.22+ or 24.15+.

```sh
npm install
npm run dev        # also reachable from phones on the same Wi-Fi, at the "Network" address it prints
npm test
npm run typecheck
```

Production:

```sh
npm run build
npm start          # PORT and HOST set the address, default port 3000
```

## Hosting on Vercel with Supabase

1. Import this repository into Vercel.
2. In the Vercel project, connect a Supabase project under Storage. This adds the settings the game needs.
3. If your database is not in Frankfurt, change the region in `nuxt.config.ts` to the one closest to it. Otherwise every tap is slow.
4. Deploy again, because new settings only apply to new deployments.

The game creates its tables on first use, in a schema called `imposter`. In Supabase's Table Editor, switch from `public` to `imposter` to see them. `server/utils/schema.ts` describes them. Lobbies are deleted after six hours without activity.

| Setting | Used for |
| --- | --- |
| `POSTGRES_URL` | Storing lobbies |
| `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY` | Telling phones that something changed |

Without these settings, the game keeps lobbies in memory and phones check for changes every 1.5 seconds. That is meant for development, or for a single server that is always running (`npm start`).

To test against a real database, set `TEST_DATABASE_URL` to a disposable Postgres and run `npm test`.

Keeping the screen on during a round only works over HTTPS.

## How phones stay in sync

Supabase Realtime only announces that a lobby changed. Each phone then asks the game's own server for its view, so the word never reaches a spy's phone. Phones also check in every 10 seconds, and as soon as a round's time is up.

## Where things are

| Path | What |
| --- | --- |
| `server/utils/words.ts` | The built-in categories with their words and spy hints |
| `server/utils/game.ts` | All game rules, and what each player is allowed to see |
| `server/utils/service.ts` | Loads, saves and announces changes |
| `server/utils/repository.ts` | Storage in Postgres or in memory |
| `server/utils/schema.ts` | The database tables |
| `server/utils/supabase.ts` | Settings and live announcements |
| `server/api/lobbies/` | HTTP routes |
| `shared/utils/rules.ts` | Limits such as player count and round length |
| `app/components/*Screen.vue` | Lobby, round and reveal screens |
| `app/composables/useLobby.ts` | Live connection and reconnecting |

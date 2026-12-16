# Imposter

A party game for phones, built with Nuxt 4. Everyone gets the same word except the spies, who only get a hint.

## Play

1. One person opens a lobby and becomes the host.
2. Everyone else joins with the 4-letter code or the invite link.
3. The host picks a category, such as locations, countries or movies. They can also create their own, or duplicate a built-in one and change it. Own categories are saved on the phone they were made on. A word can have up to 5 hints, and each spy gets one at random.
4. The host picks the round length and number of spies, then starts (3 to 20 players).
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

## Hosting

- **Run one long-lived Node process.** Lobbies live in its memory, so serverless hosting or several instances will not work, and a restart ends all games.
- **Use HTTPS.** Keeping the screen on during a round only works over HTTPS. The rest works over plain HTTP.
- Behind a proxy, do not buffer `/api/lobbies/*/events`, and pass `X-Forwarded-Proto`.

## Where things are

| Path | What |
| --- | --- |
| `server/utils/words.ts` | The built-in categories with their words and spy hints |
| `server/utils/game.ts` | All game rules, and what each player is allowed to see |
| `server/api/lobbies/` | HTTP routes and the live update stream |
| `shared/utils/rules.ts` | Limits such as player count and round length |
| `app/components/*Screen.vue` | Lobby, round and reveal screens |
| `app/composables/useLobby.ts` | Live connection and reconnecting |

The server sends each phone only what that player may know, so the word cannot be found in a spy's browser.

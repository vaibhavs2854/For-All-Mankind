# Online board game: project notes

## Goal
A multiplayer board game I can play online with friends. I host a game, share a link,
friends join by room code. I want to write most of the code myself, so explain and
guide rather than generating everything; scaffold only when I ask.

## Decisions so far
- **Hosting:** server runs on my laptop; friends reach it through a tunnel
  (`cloudflared tunnel --url http://localhost:3000`). The same code should deploy to
  Render later without changes.
- **Architecture:** server-authoritative. Clients send move *intents*; the server
  validates them, updates state, and sends the new state to every player.
- **Stack:** Node.js server + WebSockets (Socket.IO, or `ws` with my own reconnect
  loop). Simple browser client (plain JS or React).
- **Rooms:** short room code (e.g. `ABCD`), joined via link like `/room/ABCD`.
- **Hidden info:** each player is only sent what they're allowed to see.

## Reconnection (must be solid)
1. Server issues each player a random token on first join; the client stores it in
   localStorage and sends it on every connect so they get their seat back.
2. Disconnect = mark player "away", don't remove them.
3. On reconnect, send the full current state (no move replay).
4. Persist each room's state to a JSON file after every move; load it on startup so a
   server restart resumes the game.
5. Keep the laptop awake while hosting.

## Code structure
- Rules live in their own module as pure functions, e.g.
  `applyMove(state, playerId, move) -> newState` (throws on illegal moves).
  No networking in this module, so it's easy to unit-test.
- Server code handles rooms, connections, tokens, broadcasting, and saving.

## Build order
1. Rules module + tests for a tiny placeholder game (turn loop only).
2. Server: create/join room, tokens, broadcast state.
3. Client: lobby (host/join), render state, send moves.
4. Reconnection + saving to file; test by killing tabs and restarting the server.
5. Expose with Cloudflare Tunnel and test with a friend.
6. Swap in the real game's rules.

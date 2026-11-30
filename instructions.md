
Instructions to set up For All Mankind

Languages: Javascript, Node.js

Folder Structure: TODO: FILL IN


Outline for development process:

Stage 1: Hosting/Serving MVP
    Description: This MVP will set up a generic game. I want to host it on a server that I run from this machine. 
    I want clients to access a home page, where it says "Vaibhav's Game Room". Clients will have the option to either
    host a game, or join a game from an existing code (from a person who already is hosting a game). The players upon hosting/joining
    a game will be taken to a concurrent waiting room, where the host will be able to start the game. Users should be able to change their username.
    Upon starting, all the clients should be taken to the game screen. I don't really care what's here, but I do want there to be a "leave game" option.
    If I exit the game and re-join (as a client), I should be able to re-connect to the game room. This means if a client reloads the page, as well as if they click
    out of the browser and then rejoins. The host should have an "End game" button, upon clicking this, everyone should be given a screen that gives then the option
    to exit to the lobby. The server should handle deleting the room. The server should handle managing rooms as well as players connected to a room. 
    The server should also handle player information.

---

## Stage 1 plan

### Starting point
The repo already has an uncommitted scaffold for a placeholder game, "Race to 21"
(`src/rules.js`, `src/server.js`, `public/`, `test/rules.test.js`). It already handles:
- creating and joining rooms by a 4-letter code or a `/room/ABCD` link
- secret per-player tokens kept in localStorage, so a refresh gets you your seat back
- marking disconnected players "away"
- saving rooms to `data/rooms/*.json` and loading them when the server restarts
- a host-only "Start game" button
- a server-checked move loop

That means Stage 1 is mostly about the **room lifecycle** (rename, leave, end, delete),
the **screen flow**, and **proving the hosting setup**. It doesn't start from zero.

### Requirements

**Hosting**
- H1. `npm run host` starts the server on port 3000 (the `PORT` env var overrides it) and
  keeps the Mac awake while it runs.
- H2. `npm run tunnel` prints a public https URL. A device on a *different* network (a
  phone on cellular) can load the site and play through it, WebSockets included.
- H3. The same code runs on localhost, through the tunnel, and later on Render, with no
  changes.

**Home page**
- R1. `/` shows the title "Vaibhav's Game Room", a username field, a "Host a game" button,
  and a room-code box with a "Join" button.
- R2. The username is saved in localStorage and filled in on the next visit. The server
  checks it: trims spaces, allows 1–20 characters, and uses a default name if it's blank.
- R3. An unknown code shows a clear error on the home page. Codes are not case-sensitive.
- R4. If this browser is still in a room, the home page offers "Rejoin room ABCD".

**Waiting room**
- R5. "Host a game" creates a room with a unique code. The host lands in the waiting room
  at `/room/ABCD`.
- R6. Players join by typing the code or by opening the link. If no username is set yet,
  the link asks for one first.
- R7. The waiting room shows the code and a copyable link. It also lists the players,
  marking the host, "(you)", and who is online or away. Everyone's list updates live.
- R8. Any player can change their username, and everyone else sees the change right away.
- R9. Only the host sees "Start game". It is enabled only when the player count is within
  the min/max. The server rejects a start from anyone who isn't the host.
- R10. A room holds at most 4 players, the same as the real game. Without a valid token,
  you can't join a room that is full or already playing, and you get a clear message.

**Game screen**
- R11. When the host starts, every client switches to the game screen together. This
  happens because the server broadcasts it, not because the host's client navigates.
- R12. The game screen shows the placeholder game (Race to 21). It proves the
  intent → validate → broadcast loop.
- R13. Every player sees "Leave game". The host also sees "End game".

**Leaving and ending**
- R14. **Leave game** is a deliberate exit, not a disconnect. The player's seat and token
  are given up, they go back to the home page, and the others see the change. See
  decisions D1 and D2 for what happens mid-game and when the host leaves.
- R15. **End game** (host only) makes the server delete the room, both in memory and its
  saved file. Every connected client then sees a "Game ended" screen with a "Back to
  lobby" button.
- R16. A player who was away when the room ended sees "This game has ended" when they come
  back, not a broken page. Their old token and current-room entry are cleared.
- R17. An empty room is deleted (memory and file) once its last player leaves.

**Reconnection**
- R18. Refreshing the page keeps the same seat and screen, and the full current state
  comes back.
- R19. Closing the tab or the whole browser and coming back (through the link or the home
  page) keeps the same seat.
- R20. A disconnected player shows as "away" and is never removed automatically.
- R21. Two tabs for the same seat both work and stay in sync.
- R22. After a server restart, rooms load from `data/rooms/`, clients reconnect on their
  own, and play continues.
- R23. A client whose Wi-Fi drops or whose laptop sleeps reconnects automatically when it
  comes back.

**Server responsibilities**
- R24. The server is the only source of truth for rooms, players, the host, and the room
  phase. The client only displays it.
- R25. Every client request is checked (in a room? the host? the right phase?) and gets
  an `{ ok }` or `{ ok: false, error }` reply. A bad request never crashes the server.
- R26. Several rooms can run at the same time without affecting each other.
- R27. Tokens are never sent to other players, and each player gets only their own view of
  the game (`getPlayerView`).

**Out of scope for Stage 1:** the real For All Mankind rules, bots, accounts or
passwords, chat, spectators, kicking players, deploying to Render, and mobile polish.

### Open decisions (settle in T2, before any code changes)
- D1. **Leaving mid-game.** Remove the seat completely, or mark it "left" and skip that
  player's turns? *Suggestion:* in the waiting room, remove the player. In a game, mark
  them "left" and skip their turns. The real game fills empty seats with bots, so a
  "left" seat that a bot later takes over fits well.
- D2. **The host leaves.** *Suggestion:* the host role passes to the longest-seated player
  who is still there. If nobody is left, the room is deleted. The other options are
  "the host can't leave, only end" or "host leaving = end game".
- D3. **Minimum players to start.** *Suggestion:* 1 while developing, so you can test
  alone. The real game allows 1 human because bots fill the other seats. Make it a
  constant.
- D4. **Joining a game in progress without a token.** *Suggestion:* reject it, which is
  what the code does now.
- D5. **Renaming during a game.** *Suggestion:* allow it, since it costs nothing.
- D6. **Confirmation dialogs.** *Suggestion:* show "Are you sure?" before Leave and
  before End.

### Tasks
Each task ends with a checkpoint. I explain the approach, you write the code (or ask me
to scaffold a piece), we review it, you test it, and you commit.

- **T0. Environment.**
  - This machine has Node **v17.3.0**. `package.json` requires 20 or newer, and
    `node --test` doesn't work on 17. Upgrade to Node 20 LTS or newer, through nvm or
    Homebrew.
  - Install `cloudflared` (`brew install cloudflared`); it isn't installed yet.
  - Run `npm install && npm test`, then `npm start`, and play Race to 21 in two browser
    windows (one normal, one private).
  - Make the first git commit of the scaffold so each later step can be compared against
    it.
  - *Checkpoint:* the tests pass and the local game works.

- **T1. Hosting smoke test.** Do this early, because it carries the most risk.
  - Run `npm run host` and `npm run tunnel`.
  - Open the tunnel URL on a phone with Wi-Fi off. Create or join a room, make a move,
    refresh, and toggle airplane mode.
  - The quick-tunnel URL changes on every run. That's fine for now.
  - *Checkpoint:* H1–H3 confirmed, and WebSockets work through the tunnel.

- **T2. Protocol design, on paper.** Write these into this file, settle D1–D6, and fill
  in "Folder Structure" above:
  - the room phases: `lobby` → `playing` → deleted
  - the client → server events, each with its payload and possible errors:
    `create_room`, `join_room`, `rename`, `start_game`, `move`, `leave_room`, `end_game`
  - the server → client events: `room_state` and `room_closed`
  - *Checkpoint:* review together before writing code.

- **T3. Server: room phase and rename.**
  - Add a `phase` field to the room and save it with the room.
  - Add a `rename` handler that checks the name and broadcasts the change.
  - Have errors return a machine-readable `code`, such as `ROOM_NOT_FOUND`. Right now
    the client matches on the error *text*, which breaks as soon as the wording changes.

- **T4. Server: leave.**
  - Add a `leave_room` handler: give up the seat, forget the token, apply D1 and D2,
    delete the room if it's empty, save, and broadcast.
  - If D1 needs it, add a pure `removePlayer(state, playerId)` (or similar) to `rules.js`,
    with unit tests.

- **T5. Server: end game and deletion.**
  - Add an `end_game` handler for the host only. It emits `room_closed` to every seat,
    removes their sockets from the room, deletes the room from the `Map`, and deletes its
    JSON file.
  - Optional: on startup, delete room files that haven't changed in N days.

- **T6. Server integration tests.**
  - Change `server.js` to export something like `startServer({ port, dataDir })`, so
    tests can run it on a random port with a temporary data folder. `socket.io-client`
    is already a dev dependency.
  - Test these cases:
    - create and join
    - a rename reaches every player
    - a non-host can't start or end the game
    - leaving, including when the host leaves
    - ending the game deletes the room file
    - reconnecting with a token gets the same seat
    - the server restarts and reloads its rooms

- **T7. Client: screens.**
  - Build four screens: Home, Waiting room, Game, and Game ended. A single `render()`
    chooses one based on the server state (in a room? which phase?).
  - Add the title "Vaibhav's Game Room", the rename control, and the Leave and End
    buttons.

- **T8. Client: reconnect from the home page.**
  - Store a `fam:currentRoom` entry in localStorage. Clear it on leave, on end, and on
    `ROOM_NOT_FOUND`.
  - The home page shows "Rejoin ABCD" (R4).
  - Opening `/room/ABCD` without a username asks for one first (R6).

- **T9. Manual test pass.** Use two browsers plus private windows, and go through the
  checklist below.

- **T10. Friend test over the tunnel.** One real session with at least one friend on
  their own network.

### Stage 1 acceptance checklist
| # | Do this | Expect |
|---|---|---|
| A1 | Host in window A, join by code in B, join by link in C | All three appear in every waiting-room list |
| A2 | Rename in B | A and C update immediately |
| A3 | Non-host tries to start (button hidden; also try from devtools) | Server rejects it |
| A4 | Host starts | All windows switch to the game screen |
| A5 | Refresh B mid-game | B returns to the same seat and state |
| A6 | Close B's whole browser, reopen the home page | "Rejoin" appears and works |
| A7 | Kill the server (Ctrl+C) mid-game, restart it | All clients reconnect, game continues |
| A8 | C clicks Leave game | C is on the home page, A and B see C gone or left, C's old link doesn't give the seat back |
| A9 | Host clicks End game | A and B see "Game ended" → Back to lobby; `data/rooms/ABCD.json` is gone |
| A10 | B was offline during A9, then comes back | B sees "This game has ended" and goes home |
| A11 | Two rooms at once | Neither affects the other |
| A12 | Repeat A1–A9 through the tunnel URL from a phone on cellular | Same results |

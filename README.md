# For All Mankind (online)

A browser version of the *For All Mankind* board game for up to 4 players. Bots fill the
empty seats. One person hosts the server on their own computer, and friends join from their
browsers through a link. There's nothing for players to install.

## Prerequisites

You only need these on the computer that hosts the game.

| What | Version | Why | Install (macOS) |
|---|---|---|---|
| [Node.js](https://nodejs.org) | 20 or newer | Runs the game server | `brew install node`, or the installer from nodejs.org |
| npm | Comes with Node | Installs the one dependency, Socket.IO | — |
| [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) | Any recent version | Lets friends outside your network reach your server | `brew install cloudflared` |
| Git | Any | To clone the repo | `xcode-select --install` or `brew install git` |

Check that they're installed:

```bash
node -v          # v20.x or higher
cloudflared -v
```

You don't need a Cloudflare account. The tunnel used here is a free "quick tunnel" that
works without logging in.

## Setup

```bash
git clone <this repo's URL>
cd For-All-Mankind
npm install
npm test         # optional: runs the rules tests, all should pass
```

That's it. There's no build step and no database.

## Hosting a game

You need **two terminal windows**, both in the project folder, and both have to stay open
while you play.

**Terminal 1: start the game server**

```bash
npm run host
```

Wait for `Listening on http://localhost:3000`. Open that address in your browser to check
the game loads.

`npm run host` runs the server inside macOS's `caffeinate`, so your laptop won't go to sleep
and drop everyone mid-game. It only works on macOS. On Windows or Linux, use `npm start`
and keep the computer awake yourself.

**Terminal 2: open the tunnel to the internet**

```bash
npm run tunnel
```

After a few seconds it prints an address like:

```
https://some-random-words.trycloudflare.com
```

Send that link to your friends. Then:

1. Open the link yourself, enter your name and press **Host a new game**. You get a 4-letter
   room code.
2. Friends open the same link, enter their name and the code, and press **Join**. You can also share the room
   link directly: `https://some-random-words.trycloudflare.com/room/ABCD`.
3. When everyone's in, the host presses **Start game**. Empty seats become bots.

Things to know:

- **Start the server before the tunnel.** If you get "Bad gateway, Error 502" in the browser,
  the tunnel is running but the server isn't. Start `npm run host` in the other terminal.
- **The tunnel address changes** every time you restart `npm run tunnel`. Send friends the
  new link when that happens.
- **Restarting the server is safe.** If you change code or something goes wrong, press
  Ctrl+C in terminal 1 and run `npm run host` again. Games resume where they left off (see
  below), and the tunnel can keep running.
- **Players can drop and rejoin.** Closing the tab, refreshing, or a dropped connection
  doesn't lose anyone's seat. Opening the link again puts them back in their game. A player
  can also rejoin from another device by typing the same name.

## Saved data: the `data/` folder

The server creates this folder the first time it runs. Git ignores it, so it never ends up
in the repo.

```
data/
├── rooms/          one file per room, e.g. ABCD.json
│   └── ABCD.json   the whole game state, saved after every move
└── users.json      every player's name, rating and lifetime stats
```

- **Rooms** are saved after every move and loaded when the server starts. That's why a
  restart resumes every game in progress.
- **Users** are identified by name, ignoring capitals and extra spaces. Everyone starts at a
  rating of 1000, and it updates after each finished game. The number next to a player's
  name is their rating; hover over it to see their record.
- **Cleaning up:** rooms are never deleted automatically, so old `.json` files build up in
  `data/rooms/`. To clear them out, stop the server and delete the files you don't need.
  Deleting a file ends that game for good.
- **Starting fresh:** stop the server and delete the whole `data/` folder. This also resets
  everyone's ratings.

## All commands

| Command | What it does |
|---|---|
| `npm run host` | Starts the server for a real game and keeps the Mac awake (macOS only) |
| `npm start` | Starts the server for a real game, on any OS |
| `npm run tunnel` | Opens a Cloudflare quick tunnel to `localhost:3000` and prints the public link |
| `npm test` | Runs the rules tests |
| `npm run test:watch` | Reruns the tests whenever a file changes |
| `npm run dev` | **Testing only:** restarts the server when code changes, gives everyone 100 of each resource, and shows a Restart button |
| `npm run dev:cards` | **Testing only:** like `dev`, and also deals every player one of each espionage card |

Don't use the `dev` commands for a real game.

### Settings (environment variables)

You won't normally need these. Put them before the command, e.g. `PORT=4000 npm start`.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Which port the server listens on. If you change it, point the tunnel at the same port: `cloudflared tunnel --url http://localhost:4000` |
| `DATA_DIR` | `data/rooms` | Where room files are saved. `users.json` goes in the folder above it |
| `FAM_BOT_MS` | `1000` | Milliseconds between bot moves. Lower is faster |

## Project layout

```
src/
  server.js        rooms, connections, rejoining, saving, ratings
  mankindrules.js  the game rules, with no networking (easy to test)
  elo.js           rating calculation
  users.js         the users.json store
shared/            board data and trade rules, used by both server and browser
public/            the browser client (index.html, client.js, board.js, hud.js, style.css)
test/              tests for the rules, ratings and users
RULES.md           the full rules, including how the online version handles unclear cases
```

## Troubleshooting

| Problem | Fix |
|---|---|
| "Bad gateway, Error 502" on the tunnel link | The server isn't running. Start `npm run host` first. |
| `EADDRINUSE: address already in use :::3000` | A server is already running, maybe in another terminal. Stop it with Ctrl+C, or use another `PORT`. |
| `command not found: cloudflared` | Install it: `brew install cloudflared`. |
| Friends' link stopped working | The tunnel was restarted or the laptop slept. Check both terminals are still running, and send friends the new tunnel link. |
| "Room is full" | A room holds 4 people. |
| "Game already in progress" | New people can't join once a game has started. Players already in it can rejoin with the same name. |

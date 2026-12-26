// Server: rooms, connections, tokens, broadcasting, saving.
// All game logic lives in mankindrules.js. This file never decides what a legal move
// is; it just asks applyMove and passes the result along.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import {
  createInitialState,
  applyMove,
  expireTrade,
  expireNukeDefense,
  botStep,
  botToMove,
  getPlayerView,
  isGameOver,
  vpOf,
  gameSummary,
  IllegalMoveError,
  MIN_PLAYERS,
  MAX_PLAYERS,
} from './mankindrules.js';
import { TRADE_SECONDS, NUKE_DEFENSE_SECONDS } from '../shared/trade.js';
import { createUserStore, userKey, addCareer } from './users.js';
import { placesFrom, rateGame, BOT_RATING } from './elo.js';

// Render (and most hosts) tell you which port to use via the PORT env var.
const PORT = Number(process.env.PORT) || 3000;
// Dev mode (npm run dev / dev:cards) turns on testing tools like Restart.
// Never set for real games: anyone in a room could wipe the game.
const DEV = process.env.FAM_DEV === '1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'shared');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data', 'rooms');
// Users and their ratings (users.js), next to the rooms folder, not in it
// (loadRooms reads every .json file in DATA_DIR as a room).
const users = createUserStore(path.join(path.dirname(DATA_DIR), 'users.json'));
// Time between bot actions, so people can follow them on the board and in
// the log. FAM_BOT_MS overrides it (e.g. 0 for fast testing).
const BOT_STEP_MS = Number(process.env.FAM_BOT_MS ?? 1000);

// ---------------------------------------------------------------------------
// Static files
// A fixed allow-list instead of "serve whatever path was asked for", so
// nobody can request /../../etc/passwd. Socket.IO serves its own client
// script at /socket.io/socket.io.js automatically.
// ---------------------------------------------------------------------------
const STATIC_FILES = {
  '/client.js': [path.join(PUBLIC_DIR, 'client.js'), 'text/javascript'],
  '/style.css': [path.join(PUBLIC_DIR, 'style.css'), 'text/css'],
  '/board.js': [path.join(PUBLIC_DIR, 'board.js'), 'text/javascript'],
  '/shared/board-data.js': [path.join(SHARED_DIR, 'board-data.js'), 'text/javascript'],
  '/shared/trade.js': [path.join(SHARED_DIR, 'trade.js'), 'text/javascript'],
  '/hud.js': [path.join(PUBLIC_DIR, 'hud.js'), 'text/javascript'],
};

function serveFile(res, file, type) {
  fs.readFile(file, (err, body) => {
    if (err) {
      res.writeHead(500).end('Server error');
      return;
    }
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(body);
  });
}

const httpServer = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (STATIC_FILES[pathname]) return serveFile(res, ...STATIC_FILES[pathname]);
  // "/" and "/room/ABCD" both load the same page; client.js reads the URL.
  if (pathname === '/' || /^\/room\/[A-Z]{4}$/i.test(pathname)) {
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'), 'text/html');
  }
  res.writeHead(404).end('Not found');
});

const io = new Server(httpServer);

// ---------------------------------------------------------------------------
// Rooms
// room = { code, hostId, players: [player], game: state | null, rating }
// rating: null until the game ends, then how it changed everyone's rating
// (rateIfOver). Also the "already rated" flag, so a game is rated only once.
// player = { id, name, token, connections }
//
// The name is also who they are across rooms (users.js): their rating is
// users.get(player.name).
//
// id vs token: `id` is PUBLIC (sent to everyone, used in game state).
// `token` is SECRET (only sent to that player) and proves "I own this seat".
// If they were the same, anyone could take over a seat they saw in the list.
// ---------------------------------------------------------------------------
const rooms = new Map();

// No I or O, so codes can't be misread as 1 or 0 when read aloud.
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function newRoomCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

// A name is required now that it's your user (and your rating).
function cleanName(rawName) {
  const name = String(rawName ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
  if (!name) throw new UserError('Enter your name first');
  return name;
}

function addPlayer(room, name) {
  if (room.players.length >= MAX_PLAYERS) throw new UserError('Room is full');
  users.touch(name); // a new user at the base rating if we don't know this name
  const player = {
    id: `p${room.players.length + 1}`, // players are never removed, so this stays unique
    name,
    token: crypto.randomBytes(16).toString('hex'), // unguessable
    connections: 0, // open tabs for this seat; 0 = "away"
  };
  room.players.push(player);
  return player;
}

// ---------------------------------------------------------------------------
// Persistence: one JSON file per room, rewritten after every change.
// Writing to a .tmp file and then renaming it is the standard trick for
// "atomic" saves: rename either fully happens or doesn't, so a crash mid-write
// can never leave a half-written, corrupt room file.
// ---------------------------------------------------------------------------
function saveRoom(room) {
  const data = {
    code: room.code,
    hostId: room.hostId,
    game: room.game,
    // When the open trade offer / nuke decision runs out (see syncTimer), so
    // a restart can still end it on time.
    deadline: room.deadline ?? null,
    rating: room.rating ?? null,
    // `connections` is live runtime info, so don't save it.
    players: room.players.map(({ id, name, token }) => ({ id, name, token })),
  };
  const file = path.join(DATA_DIR, `${room.code}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

function loadRooms() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const file of fs.readdirSync(DATA_DIR)) {
    if (!file.endsWith('.json')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
      // After a restart nobody is connected yet: everyone starts "away".
      data.players = data.players.map((p) => ({ ...p, connections: 0 }));
      // Rooms saved by the old Race to 21 rules have a game in a different
      // shape. Keep the room and its players, drop the old game.
      if (data.game && !data.game.slots) data.game = null;
      // Games that ended before ratings existed stay unrated (rating null,
      // and nothing calls rateIfOver for a finished game).
      data.rating ??= null;
      rooms.set(data.code, data);
      syncTimer(data); // something that ran out while we were down ends now
      scheduleBots(data); // a bot whose turn it was carries on
    } catch (err) {
      console.error(`Skipping unreadable room file ${file}: ${err.message}`);
    }
  }
  console.log(`Loaded ${rooms.size} saved room(s) from ${DATA_DIR}`);
}

// ---------------------------------------------------------------------------
// Timers: an open trade offer (30 s) and a Friendship Station "block this
// nuke?" decision (30 s). The rules don't know about time, so the server owns
// it: when one starts it records room.deadline = { kind, id, at } (saved with
// the room) and sets a timeout that ends it: expireTrade closes the offer,
// expireNukeDefense lets the nuke hit. Call syncTimer after anything that may
// start or end one. Timeouts live in a Map, not on the room, so they're never
// saved to JSON.
// ---------------------------------------------------------------------------
const timers = new Map(); // room code -> timeout
const PENDING = {
  trade: { seconds: TRADE_SECONDS, expire: expireTrade },
  nuke: { seconds: NUKE_DEFENSE_SECONDS, expire: expireNukeDefense },
};

// What the game is waiting on, if anything: { kind, id }.
function pendingOf(game) {
  if (game?.trade) return { kind: 'trade', id: game.trade.id };
  if (game?.nukeAttack) return { kind: 'nuke', id: game.nukeAttack.id };
  return null;
}

function syncTimer(room) {
  const pending = pendingOf(room.game);
  const same = pending && room.deadline?.kind === pending.kind && room.deadline?.id === pending.id;
  if (!pending) {
    room.deadline = null;
    clearTimeout(timers.get(room.code));
    timers.delete(room.code);
    return;
  }
  if (same && timers.has(room.code)) return; // already ticking
  if (!same) room.deadline = { ...pending, at: Date.now() + PENDING[pending.kind].seconds * 1000 };
  clearTimeout(timers.get(room.code));
  timers.set(room.code, setTimeout(() => {
    timers.delete(room.code);
    room.game = PENDING[pending.kind].expire(room.game, pending.id); // no-op if it already ended
    syncTimer(room);
    scheduleBots(room); // e.g. a bot's nuke decision ran out: the bot carries on
    rateIfOver(room); // ...and that nuke may have decided the game
    saveRoom(room);
    broadcast(room);
  }, Math.max(0, room.deadline.at - Date.now())));
}

// ---------------------------------------------------------------------------
// Bot turns
// When it's a bot's turn, play one step (botStep) every BOT_STEP_MS and send
// everyone the result, until a person is up, the game ends, or a person has
// to decide something (a bot's nuke at their Friendship Station). Anything
// that might hand the turn back to a bot calls scheduleBots again. The bot's
// progress is in the saved game, so a restart picks up where it left off.
// ---------------------------------------------------------------------------
const botTimers = new Map(); // room code -> timeout

function scheduleBots(room) {
  if (!room.game || !botToMove(room.game)) {
    clearTimeout(botTimers.get(room.code));
    botTimers.delete(room.code);
    return;
  }
  if (botTimers.has(room.code)) return; // a step is already on its way
  botTimers.set(room.code, setTimeout(() => {
    botTimers.delete(room.code);
    try {
      room.game = botStep(room.game);
    } catch (err) {
      // A bug in the bot code: log it and stop the bots rather than crash the server.
      console.error(`Bot step failed in room ${room.code}:`, err);
      return;
    }
    syncTimer(room); // a bot's nuke may now be waiting on someone's decision
    rateIfOver(room); // a bot can win too
    saveRoom(room);
    broadcast(room);
    scheduleBots(room);
  }, BOT_STEP_MS));
}

// ---------------------------------------------------------------------------
// Broadcasting
// Each seat gets its own Socket.IO "channel" (e.g. "ABCD:p2"). Every tab that
// player has open joins it. Then sending to one player = emitting to their
// channel, which is how each player receives only THEIR view of the game.
// ---------------------------------------------------------------------------
const seatChannel = (code, playerId) => `${code}:${playerId}`;

function broadcast(room) {
  const players = room.players.map((p) => {
    const user = users.get(p.name);
    return {
      id: p.id, name: p.name, connected: p.connections > 0,
      elo: user?.elo ?? null,
      // Lifetime record, for the hover card on the rating badge.
      career: user ? { games: user.games, wins: user.wins, ...user.career } : null,
    };
  });
  for (const p of room.players) {
    io.to(seatChannel(room.code, p.id)).emit('room_state', {
      code: room.code,
      hostId: room.hostId,
      players,
      you: p.id,
      dev: DEV, // the client shows dev-only tools (Restart) when true
      game: room.game ? withTimer(room, getPlayerView(room.game, p.id)) : null,
      rating: room.rating ?? null, // for the game over screen
    });
  }
}

// Adds timerEndsIn (milliseconds left on the open offer or nuke decision) to
// a view. Sending "time left" rather than a clock time means it works even if
// a player's computer clock is wrong.
function withTimer(room, view) {
  if (!room.deadline || !pendingOf(room.game)) return view;
  return { ...view, timerEndsIn: Math.max(0, room.deadline.at - Date.now()) };
}

// Seat a socket: remember who it is (socket.data) and join its channel.
function seat(socket, room, player) {
  unseat(socket); // a socket belongs to at most one seat
  socket.data.roomCode = room.code;
  socket.data.playerId = player.id;
  socket.join(seatChannel(room.code, player.id));
  player.connections += 1;
  broadcast(room);
}

function unseat(socket) {
  const { roomCode, playerId } = socket.data;
  if (!roomCode) return;
  socket.leave(seatChannel(roomCode, playerId));
  socket.data.roomCode = socket.data.playerId = undefined;
  const room = rooms.get(roomCode);
  const player = room?.players.find((p) => p.id === playerId);
  if (player) {
    player.connections -= 1; // reaching 0 = "away". We never remove the player.
    broadcast(room);
  }
}

// ---------------------------------------------------------------------------
// Ratings (elo.js): once a game has a winner, rate it, exactly once.
// Places come from the final VP (the winner is 1st). People play at their
// saved rating; bots are a fixed BOT_RATING that never changes. Each person
// also gets +1 game, +1 win for the winner, and this game's numbers added to
// their career totals. room.rating keeps the result
// for the game over screen: [{ id, before, after, change }], people only.
// A game with only one person in it (the rest bots) isn't rated at all: no
// rating change, no games/wins, nothing added to career totals. room.rating
// is then { unrated: reason }, which still marks the game as dealt with.
// ---------------------------------------------------------------------------
function rateIfOver(room) {
  const game = room.game;
  if (!game || !isGameOver(game) || room.rating) return;
  if (game.players.filter((p) => !p.is_bot).length < 2) {
    room.rating = { unrated: 'Unrated: only one person played' };
    return;
  }
  const places = placesFrom(game.players.map((p, seat) => ({ vp: vpOf(game, seat), won: game.winner === seat })));
  // Seats belong to room players by id; their name is who they are as a user.
  const userOf = (p) => {
    const name = room.players.find((rp) => rp.id === p.id)?.name ?? p.name;
    return { name, user: users.get(name) ?? users.touch(name) };
  };
  const results = rateGame(game.players.map((p, seat) => {
    if (p.is_bot) return { rating: BOT_RATING, place: places[seat], fixed: true };
    const { user } = userOf(p);
    return { rating: user.elo, place: places[seat], games: user.games };
  }));
  room.rating = [];
  game.players.forEach((p, seat) => {
    if (p.is_bot) return;
    const { name, user } = userOf(p);
    users.update(name, {
      elo: results[seat].after,
      games: user.games + 1,
      wins: user.wins + (game.winner === seat ? 1 : 0),
      career: addCareer(user.career, gameSummary(game, seat)),
    });
    room.rating.push({ id: p.id, ...results[seat] });
  });
}

// A new game for everyone in the room: createInitialState fills the empty
// seats with bots, shuffles the turn order (a human always goes first), and
// starts in the setup phase where everyone picks an Earth base.
function dealNewGame(room) {
  const humans = room.players.map((p) => ({ id: p.id, name: p.name }));
  // FAM_TEST_CARDS=1 (npm run dev:cards) deals every human one of each
  // espionage card, for testing. Dev mode (FAM_DEV=1) gives every human 100
  // of each resource. Never set either for a real game.
  room.rating = null; // the new game hasn't been rated
  room.game = createInitialState(humans, crypto.randomInt(2 ** 31), {
    randomSeats: true,
    chooseEarth: true, // setup phase: everyone picks an Earth base, Player 4 first
    botsPlay: true, // bots take real turns (RULES.md §14)...
    botsPaced: true, // ...one step at a time, from scheduleBots
    testCards: process.env.FAM_TEST_CARDS === '1',
    startResources: DEV ? 100 : 0,
  });
  syncTimer(room);
  clearTimeout(botTimers.get(room.code)); // anything left over from the old game
  botTimers.delete(room.code);
  scheduleBots(room);
  saveRoom(room);
  broadcast(room);
}

function seatOf(socket) {
  const room = rooms.get(socket.data.roomCode);
  const player = room?.players.find((p) => p.id === socket.data.playerId);
  if (!player) throw new UserError('You are not in a room');
  return { room, player };
}

// ---------------------------------------------------------------------------
// Request handling
// Every client event uses a Socket.IO "acknowledgement": the client passes a
// callback and we answer { ok: true, ...data } or { ok: false, error }.
// The wrapper does that in one place, so each handler can just `throw`.
// ---------------------------------------------------------------------------
class UserError extends Error {}

function handle(fn) {
  return (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      reply({ ok: true, ...fn(payload ?? {}) });
    } catch (err) {
      if (err instanceof UserError || err instanceof IllegalMoveError) {
        reply({ ok: false, error: err.message });
      } else {
        console.error(err); // a bug: log the details, give the client something vague
        reply({ ok: false, error: 'Server error' });
      }
    }
  };
}

io.on('connection', (socket) => {
  socket.on('create_room', handle(({ name }) => {
    const room = { code: newRoomCode(), hostId: null, players: [], game: null };
    const player = addPlayer(room, cleanName(name));
    room.hostId = player.id;
    rooms.set(room.code, room);
    saveRoom(room);
    seat(socket, room, player);
    return { code: room.code, token: player.token };
  }));

  // Used for joining fresh AND for reconnecting. You get a seat back if the
  // token matches it, or if it has your name (new browser, incognito, a
  // cleared cache): one name never gets two seats. Otherwise you're added.
  socket.on('join_room', handle(({ code, name, token }) => {
    const room = rooms.get(String(code ?? '').toUpperCase());
    if (!room) throw new UserError('No room with that code');

    let player = typeof token === 'string' && room.players.find((p) => p.token === token);
    if (!player) {
      const clean = cleanName(name);
      player = room.players.find((p) => userKey(p.name) === userKey(clean));
      if (!player) {
        if (room.game && !isGameOver(room.game)) throw new UserError('Game already in progress');
        player = addPlayer(room, clean);
        saveRoom(room);
      }
    }
    users.touch(player.name); // seats from before users existed get their user now
    seat(socket, room, player);
    return { code: room.code, token: player.token };
  }));

  socket.on('start_game', handle(() => {
    const { room, player } = seatOf(socket);
    if (player.id !== room.hostId) throw new UserError('Only the host can start');
    if (room.game && !isGameOver(room.game)) throw new UserError('Game already running');
    if (room.players.length < MIN_PLAYERS) throw new UserError(`Need at least ${MIN_PLAYERS} players`);
    dealNewGame(room);
    return {};
  }));

  // DEV MODE ONLY: throw the current game away and deal a fresh one to the
  // same room and players, so testing doesn't need a new room every time.
  socket.on('dev_restart', handle(() => {
    if (!DEV) throw new UserError('Restart is only available in dev mode');
    const { room } = seatOf(socket);
    dealNewGame(room);
    return {};
  }));

  // The whole server-authoritative loop: intent in, validate, save, broadcast.
  socket.on('move', handle((move) => {
    const { room, player } = seatOf(socket);
    if (!room.game) throw new UserError('Game has not started');
    room.game = applyMove(room.game, player.id, move); // throws if illegal
    syncTimer(room); // starts or stops a trade offer's / nuke decision's 30 seconds
    scheduleBots(room); // e.g. you ended your turn and a bot is next
    rateIfOver(room);
    saveRoom(room);
    broadcast(room);
    return {};
  }));

  socket.on('disconnect', () => unseat(socket));
});

loadRooms();
httpServer.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));

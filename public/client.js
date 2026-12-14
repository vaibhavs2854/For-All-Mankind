// Browser client. It holds NO game logic: it shows whatever state the server
// sends and turns button clicks into move intents. The server decides
// everything; at most the client greys out buttons for convenience.
//
// Loaded as a module (type="module" in index.html) so it can import the
// board and HUD drawing code. `io` is still a global from socket.io.js.

import { renderBoardState } from './board.js';
import { renderHud, careerText } from './hud.js';

const socket = io(); // connects to the same host that served the page; auto-reconnects
const $ = (id) => document.getElementById(id);

// One token per room, so being in two rooms at once doesn't clash.
const tokenKey = (code) => `fam:token:${code}`;
let roomCode = codeFromUrl(); // the room we're in (or trying to rejoin)
let view = null; // last room_state received from the server

function codeFromUrl() {
  const match = location.pathname.match(/^\/room\/([A-Z]{4})$/i);
  return match ? match[1].toUpperCase() : null;
}

// ---- Connection lifecycle --------------------------------------------------

// 'connect' fires on the first connection AND on every automatic reconnect.
// So reconnection is just "if I have a token for this room, rejoin". The
// server sends the full current state back; nothing gets replayed.
socket.on('connect', () => {
  setStatus('online', 'ok');
  if (roomCode && localStorage.getItem(tokenKey(roomCode))) joinRoom(roomCode);
});
socket.on('disconnect', () => setStatus('reconnecting…', 'bad'));

socket.on('room_state', (state) => {
  view = state;
  render();
});

// ---- Actions -> server ---------------------------------------------------

function myName() {
  const name = $('name').value.trim();
  localStorage.setItem('fam:name', name);
  return name;
}

function enterRoom({ code, token }) {
  localStorage.setItem(tokenKey(code), token);
  roomCode = code;
  // Put the room in the URL so a refresh (or a copied link) lands back here.
  if (location.pathname !== `/room/${code}`) history.replaceState(null, '', `/room/${code}`);
}

function joinRoom(code) {
  const token = localStorage.getItem(tokenKey(code));
  socket.emit('join_room', { code, name: myName(), token }, (res) => {
    if (res.ok) return enterRoom(res);
    showError(res.error);
    if (res.error === 'No room with that code') localStorage.removeItem(tokenKey(code));
  });
}

$('create').onclick = () =>
  socket.emit('create_room', { name: myName() }, (res) => (res.ok ? enterRoom(res) : showError(res.error)));

$('join').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code) joinRoom(code);
};

$('start').onclick = () =>
  socket.emit('start_game', {}, (res) => res.ok || showError(res.error));

function sendMove(move) {
  socket.emit('move', move, (res) => res.ok || showError(res.error));
}

// hud.js rebuilds the player bar on every update, so listen on the bar itself
// (it never gets replaced) instead of on the button.
$('player-bar').addEventListener('click', (event) => {
  if (event.target.closest('#end-turn')) sendMove({ type: 'endTurn' });
});

$('copy').onclick = () => navigator.clipboard.writeText($('share-link').value);

// Dev mode only: the server refuses this unless it was started with FAM_DEV=1.
$('dev-restart').onclick = () => {
  if (!confirm('Throw this game away and deal a new one for everyone in the room?')) return;
  socket.emit('dev_restart', {}, (res) => res.ok || showError(res.error));
};

// ---- Rendering --------------------------------------------------------
// Rebuild the room UI from `view` every time. With state this small, that's
// simpler than updating individual pieces, and it can't drift out of sync.

function render() {
  // Which screen? No room = home page. In a room but no game yet = waiting
  // room. Game started = the board.
  const inGame = Boolean(view?.game);
  $('lobby').hidden = Boolean(view);
  $('room').hidden = !view || inGame;
  $('game-screen').hidden = !inGame;
  document.body.classList.toggle('in-game', inGame); // full-width layout (style.css)
  $('turn-banner').hidden = !inGame;
  $('dev-restart').hidden = !(inGame && view.dev);
  // "(Your turn)" in the browser tab, so you notice from another tab.
  const myTurn = inGame && view.game.phase === 'play' && view.game.currentSeat === view.game.you;
  document.title = `${myTurn ? '(Your turn) ' : ''}Vaibhav's Game Room`;
  if (!view) return;
  hideError();

  const { code, players, hostId, you, game } = view;
  if (game) {
    renderBoardState(game);
    renderHud(game, {
      sendMove,
      // For the game over screen: only the host can deal a new game.
      host: { isYou: hostId === you, name: players.find((p) => p.id === hostId)?.name ?? 'the host' },
      // Each person's rating by player id, for the sidebar. Bots have none.
      ratings: Object.fromEntries(players.filter((p) => p.elo !== null).map((p) => [p.id, p.elo])),
      // How the finished game changed each person's rating (null until it's over).
      gameRating: view.rating,
      careers: Object.fromEntries(players.filter((p) => p.career).map((p) => [p.id, p.career])),
      playAgain: () => socket.emit('start_game', {}, (res) => res.ok || showError(res.error)),
    });
  }

  $('room-code').textContent = code;
  $('share-link').value = `${location.origin}/room/${code}`;

  // textContent (not innerHTML) so a player named "<script>..." is just text.
  $('players').replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent =
        p.name + (p.id === you ? ' (you)' : '') + (p.id === hostId ? ' ★ host' : '') + (p.connected ? '' : ' · away');
      if (p.elo !== null) {
        const elo = document.createElement('span');
        elo.className = 'elo';
        elo.title = careerText(p.name, p.elo, p.career); // lifetime record on hover
        elo.textContent = p.elo;
        li.append(' ', elo);
      }
      li.classList.toggle('away', !p.connected);
      return li;
    }),
  );

  // The game always has 4 seats; bots take the ones humans don't.
  const bots = 4 - players.length;
  $('bot-note').textContent = bots > 0
    ? `${bots} bot${bots === 1 ? '' : 's'} will fill the empty seat${bots === 1 ? '' : 's'}.`
    : 'All 4 seats are filled.';

  const canStart = you === hostId && !game;
  $('start').hidden = !canStart;
  $('start').textContent = 'Start game';
}

function setStatus(text, kind) {
  $('status').textContent = text;
  $('status').dataset.kind = kind;
}
function showError(msg) {
  $('error').textContent = msg;
  $('error').hidden = false;
}
function hideError() {
  $('error').hidden = true;
}

// ---- Initial page setup ---------------------------------------------------
$('name').value = localStorage.getItem('fam:name') || '';
if (roomCode) $('code').value = roomCode;

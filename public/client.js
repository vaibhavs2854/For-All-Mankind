// Browser client. It holds NO game logic: it shows whatever state the server
// sends and turns button clicks into move intents. The server decides
// everything; at most the client greys out buttons for convenience.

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

for (const btn of document.querySelectorAll('#moves button')) {
  btn.onclick = () =>
    socket.emit('move', { type: 'add', amount: Number(btn.dataset.amount) }, (res) => res.ok || showError(res.error));
}

$('copy').onclick = () => navigator.clipboard.writeText($('share-link').value);

// ---- Rendering --------------------------------------------------------
// Rebuild the room UI from `view` every time. With state this small, that's
// simpler than updating individual pieces, and it can't drift out of sync.

function render() {
  // Which screen? No room = home page. In a room but no game yet = waiting
  // room. Game started = the board (with the Race to 21 test game below it).
  const inGame = Boolean(view?.game);
  $('lobby').hidden = Boolean(view);
  $('room').hidden = !view;
  $('game-screen').hidden = !inGame;
  $('legacy-title').hidden = !inGame;
  document.body.classList.toggle('in-game', inGame); // full-width layout (style.css)
  if (!view) return;
  hideError();

  const { code, players, hostId, you, game } = view;
  const nameOf = (id) => players.find((p) => p.id === id)?.name ?? '?';
  const turnId = game && !game.winner ? game.players[game.currentPlayerIndex] : null;

  $('room-code').textContent = code;
  $('share-link').value = `${location.origin}/room/${code}`;

  // textContent (not innerHTML) so a player named "<script>..." is just text.
  $('players').replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent =
        p.name + (p.id === you ? ' (you)' : '') + (p.id === hostId ? ' ★ host' : '') + (p.connected ? '' : ' · away');
      li.classList.toggle('turn', p.id === turnId);
      li.classList.toggle('away', !p.connected);
      return li;
    }),
  );

  $('game').hidden = !game;
  if (game) {
    $('total').textContent = `${game.total} / ${game.target}`;
    $('game-status').textContent = game.winner
      ? `${nameOf(game.winner)} wins!`
      : turnId === you ? 'Your turn' : `${nameOf(turnId)}'s turn`;
    for (const btn of document.querySelectorAll('#moves button')) {
      btn.disabled = turnId !== you || game.total + Number(btn.dataset.amount) > game.target;
    }
  }

  const canStart = you === hostId && (!game || game.winner);
  $('start').hidden = !canStart;
  $('start').disabled = players.length < 2;
  $('start').textContent = game ? 'Play again' : players.length < 2 ? 'Waiting for players…' : 'Start game';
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

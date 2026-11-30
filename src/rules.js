// Rules for the placeholder game "Race to 21".
//
// Players share one counter. On your turn you add 1, 2, or 3 to it.
// Whoever makes the counter hit exactly 21 wins.
//
// This module is PURE: no networking, no files, no timers, no randomness.
// Every function takes data in and returns data out. That's what makes it
// trivial to unit-test, and it means the server is just plumbing around it.

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

// A dedicated error type lets the server tell two kinds of failure apart:
//   - IllegalMoveError -> the player did something not allowed; tell them.
//   - any other error  -> a bug in our code; log it, don't blame the player.
export class IllegalMoveError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IllegalMoveError';
  }
}

// Builds the starting state. The state must be plain JSON-able data
// (no classes, Maps, Dates, or functions) because in step 4 we'll write it
// straight to a file with JSON.stringify and read it back with JSON.parse.
export function createInitialState(playerIds, { target = 21 } = {}) {
  if (!Array.isArray(playerIds)) {
    throw new TypeError('playerIds must be an array');
  }
  if (playerIds.length < MIN_PLAYERS || playerIds.length > MAX_PLAYERS) {
    throw new RangeError(`Need ${MIN_PLAYERS}-${MAX_PLAYERS} players`);
  }
  if (new Set(playerIds).size !== playerIds.length) {
    throw new Error('Duplicate player ids');
  }

  return {
    players: [...playerIds], // seat order = turn order
    currentPlayerIndex: 0,
    total: 0,
    target,
    winner: null, // playerId once someone wins
    moveCount: 0, // handy for debugging and for clients to detect stale state
  };
}

// The heart of the module. Note the order of the checks:
//   1. Is the game still going?   2. Is this player in it?
//   3. Is it their turn?          4. Is the move itself well-formed and legal?
// Only once ALL checks pass do we build the new state. That way an illegal
// move can never leave things half-updated.
export function applyMove(state, playerId, move) {
  if (state.winner !== null) {
    throw new IllegalMoveError('The game is over');
  }
  if (!state.players.includes(playerId)) {
    throw new IllegalMoveError('You are not in this game');
  }
  if (currentPlayer(state) !== playerId) {
    throw new IllegalMoveError('It is not your turn');
  }

  // Never trust the client: `move` arrived over the network, so it could be
  // anything (null, a string, { amount: "3" }, { amount: 2.5 }...).
  if (typeof move !== 'object' || move === null) {
    throw new IllegalMoveError('Move must be an object');
  }

  switch (move.type) {
    case 'add':
      return applyAdd(state, playerId, move);
    default:
      throw new IllegalMoveError(`Unknown move type: ${move.type}`);
  }
}

function applyAdd(state, playerId, { amount }) {
  if (!Number.isInteger(amount) || amount < 1 || amount > 3) {
    throw new IllegalMoveError('Amount must be 1, 2, or 3');
  }
  if (state.total + amount > state.target) {
    throw new IllegalMoveError(`That would go past ${state.target}`);
  }

  const total = state.total + amount;
  const winner = total === state.target ? playerId : null;

  // Return a NEW object instead of mutating `state`. The caller's old state is
  // untouched, so tests can compare before/after, and the server could keep
  // history (undo, replays) later for free.
  return {
    ...state,
    total,
    winner,
    moveCount: state.moveCount + 1,
    // Advance the turn; % wraps from the last seat back to seat 0.
    // If the game just ended, leave the turn where it is.
    currentPlayerIndex: winner
      ? state.currentPlayerIndex
      : (state.currentPlayerIndex + 1) % state.players.length,
  };
}

// --- Read-only helpers (the server and client can both use these) ---------

export function currentPlayer(state) {
  return state.players[state.currentPlayerIndex];
}

export function isGameOver(state) {
  return state.winner !== null;
}

// What a given player is allowed to see. Race to 21 has no hidden info, so
// everyone sees everything. But the server should ALWAYS send
// getPlayerView(state, id) and never `state` directly. When the real game has
// hidden hands or decks, only this function changes, and the server code
// stays the same.
export function getPlayerView(state, playerId) {
  return { ...state, you: playerId };
}

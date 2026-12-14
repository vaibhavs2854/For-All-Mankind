// Ratings (Elo) for a finished game. Pure functions: no files, no server,
// so they're easy to unit-test. The server looks up everyone's rating, calls
// rateGame, and saves the results.
//
// How a multiplayer game is scored:
// Plain Elo is for one-on-one games, so every PAIR of players in the game is
// treated as one head-to-head result. If you finished above someone you
// "beat" them (1), level with them is a draw (0.5), below is a loss (0).
//
//   Expected score vs one opponent:  E = 1 / (1 + 10^((theirs - yours) / 400))
//   Your change:                     K / (N - 1) × Σ over opponents (result - E)
//
// So beating a higher-rated player is worth more than beating a lower one, and
// losing to a lower-rated player costs more. Dividing by N - 1 keeps a game
// worth about the same whether it has 2 players or 4. When everyone has the
// same K, the changes add up to zero: ratings move between players, the total
// doesn't drift.
//
// Only placement counts. The game's stats (resources, nukes, cards...) are
// left out on purpose: counting them would reward padding them instead of
// winning, and much of them is down to luck.

export const K_FACTOR = 32;
// New players move faster, so they reach their real level sooner.
export const K_NEW_PLAYER = 48;
export const NEW_PLAYER_GAMES = 10;
// Bots are rated opponents that never change, so beating bots earns a little
// and losing to them costs a little.
export const BOT_RATING = 1000;

// Places from final scores. scores = [{ vp, won }], one per seat; returns
// [place, ...] in the same order (1 = best). The winner is 1st on their own;
// everyone else is ranked by VP, and equal VP shares a place: VP 10(won), 7,
// 7, 4 -> places 1, 2, 2, 4.
export function placesFrom(scores) {
  const rank = (s) => (s.won ? Infinity : s.vp);
  return scores.map((s) => 1 + scores.filter((other) => rank(other) > rank(s)).length);
}

// The expected score of a player rated `mine` against one rated `theirs`:
// 0.5 when equal, about 0.76 when 200 points higher.
export function expectedScore(mine, theirs) {
  return 1 / (1 + 10 ** ((theirs - mine) / 400));
}

// players = [{ rating, place, games = 0, fixed = false }], everyone in one
// finished game. `games` is how many rated games they'd played BEFORE this
// one (picks their K). `fixed` (bots) keeps a rating as it is, though it
// still counts as an opponent for everyone else.
// Returns [{ before, after, change }] in the same order. Ratings are whole
// numbers; each change is rounded once, at the end.
export function rateGame(players) {
  const n = players.length;
  return players.map((me, i) => {
    if (me.fixed || n < 2) return { before: me.rating, after: me.rating, change: 0 };
    let total = 0;
    players.forEach((them, j) => {
      if (j === i) return;
      const result = me.place < them.place ? 1 : me.place === them.place ? 0.5 : 0;
      total += result - expectedScore(me.rating, them.rating);
    });
    const k = (me.games ?? 0) < NEW_PLAYER_GAMES ? K_NEW_PLAYER : K_FACTOR;
    const change = Math.round((k / (n - 1)) * total) || 0; // || 0 turns -0 into 0
    return { before: me.rating, after: me.rating + change, change };
  });
}

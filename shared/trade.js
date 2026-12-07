// Trading checks shared by the rules (src/mankindrules.js) and the browser
// (public/hud.js), so the trade window's live ✓/✗ and the server's verdict
// can never disagree. Pure functions, no state.

import { RESOURCES } from './board-data.js';

export const BANK_TRADE_RATE = 3; // RULES.md §11: 3 of one resource -> 1 of your choice
export const SHIPPING_TRADE_RATE = 2; // Optimized Shipping Lanes (RULES.md §7)
export const TRADE_SECONDS = 30; // how long a player trade offer stays open
// Not trading, but the same kind of server timer: how long a player with
// International Friendship Station has to decide whether to block a nuke.
export const NUKE_DEFENSE_SECONDS = 30;

const IDS = Object.keys(RESOURCES);
const total = (amounts) => IDS.reduce((sum, r) => sum + (amounts[r] ?? 0), 0);
const label = (r) => RESOURCES[r].label;

// Why a Bank trade isn't allowed, or null if it is.
//   give, get: { iron: 3, ... } (whole numbers >= 0)
//   rate:      3, or 2 with Optimized Shipping Lanes
//   hand:      your resources; bank: the Bank's resources
// Each resource you give must come in groups of `rate` ("3 of ONE resource"),
// and you get 1 card per group. Bundles are fine: 6 Iron -> 2 Water, or
// 3 Iron + 3 Fuel -> 1 Water + 1 Oxygen.
export function bankTradeProblem({ give, get, rate, hand, bank }) {
  const given = total(give);
  const wanted = total(get);
  if (!given && !wanted) return 'Pick what to give and what to receive';
  if (!wanted) return 'Pick what to receive';
  const both = IDS.find((r) => give[r] > 0 && get[r] > 0);
  if (both) return `You can't give and receive ${label(both)} in the same trade`;
  const uneven = IDS.find((r) => (give[r] ?? 0) % rate !== 0);
  if (uneven) return `Give ${label(uneven)} in groups of ${rate}`;
  if (given / rate !== wanted) return `Give ${rate} of one resource for each card you receive (${rate * wanted} for ${wanted})`;
  const short = IDS.find((r) => hand[r] < (give[r] ?? 0));
  if (short) return `You only have ${hand[short]} ${label(short)}`;
  const empty = IDS.find((r) => bank[r] < (get[r] ?? 0));
  if (empty) return `The Bank only has ${bank[empty]} ${label(empty)}`;
  return null;
}

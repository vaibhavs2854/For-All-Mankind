# For All Mankind: implementation steps

Tick boxes as you go. Section numbers like §6.2 point to RULES.md.
Rough order: groups 0–2 first (data and state), then build the turn loop (3–4) and get it
playable end to end before adding the actions, cards and bots one at a time.

---

## Already done
- [x] Hosting MVP: rooms, tokens, reconnection, saving to JSON, Cloudflare tunnel
- [x] Static board design (board.js, board-data.js)
- [x] HUD design sketch: player bar, players, bank, log (hud.js)

---

## 0. Missing information (needed before some tasks)
- [ ] Ruler mapping: how a distance between two pegs converts to a Ruler number 1–5 (ask friend)
  - [x] Provisional: straight line ÷ `RULER_UNIT`, rounded up, capped at 5 (Venus 295° → Earth 329.5° = 1)
  - [ ] Re-measure `RULER_UNIT` once `ORBITS` radii match the real board (1 unit = 2.2 in)
- [ ] Full FUEL cost details from the Field Guide (§6.2)
- [x] Research costs, all 9 (§7)
- [x] Research powers, all 9 (§7)
- [x] Espionage card purchase cost (§8)
- [x] Human effect and activation cost of each Espionage card
  - [x] Double Agents
  - [x] Reverse Engineering
  - [x] Stowaway Drones
  - [x] Insider Trading
  - [x] "Misplaced" Shipments
  - [x] Secret Nuclear Facilities (effect known, check activation cost)
- [ ] Suggested new-player planet layout (§3.3)
- [ ] House-rule decisions (the rules don't cover these)
  - [x] What happens when the Bank runs out of a resource? You get what's left of it, or nothing
  - [ ] What happens when the Espionage deck runs out? (reshuffle discards? stop selling?)
  - [ ] Nuke supply is 12: can Secret Nuclear Facilities fail if none are left?
  - [ ] Do we enforce turn order counter-clockwise by seat (§3.1 vs the "to the right" note)?
  - [ ] Timer or no timer per turn?

---

## 1. Game data (constants)
- [ ] Move `public/board-data.js` somewhere both server and client can import it
      (e.g. `shared/`) and serve it to the browser
- [ ] Component counts: 25 of each resource, 12 nukes, 10 ships per player (§2)
- [ ] Espionage deck makeup: 44 cards by type (§2)
- [ ] Earth locations: 4 specialties, each producing 2 of its specialty + 1 of each other (§3.2)
- [ ] Colony markers per planet (already in `COLONIES`), inner/outer groups (§6.4)
- [x] Research list with tier, cost and power (`RESEARCH`, `researchInfo`)
- [x] Bonus tokens and their conditions (§10)
- [x] Constants: `WIN_VP = 10`, `BANK_TRADE_RATE = 3`, colony base cost
      1 Iron + 1 Water + 2 Oxygen (§6.2)

---

## 2. Game state model (`src/mankindrules.js`)
- [ ] Design the state shape and write it down at the top of the file
  - [ ] `phase`: setup-earth / setup-planets / playing / finished
  - [ ] `seats`: player id or bot, colour, seat number 1–4
  - [ ] `round`, `currentSeat`
  - [ ] `planets`: peg index per orbit
  - [ ] `board`: who owns each colony slot, research slot, bonus slot, Earth slot
  - [ ] Per player: hand (4 resources), espionage cards (with round acquired), nukes,
        discard pile, ships left, activated-espionage count
  - [ ] `bank`: resources, nukes; espionage deck (shuffled, hidden)
  - [ ] `log`: list of entries
  - [x] `trade` (open offer; see §12)
  - [ ] Seeded RNG state, so shuffles and dice are reproducible and testable
- [ ] `createInitialState(seats, options)` that builds a fresh game
- [ ] Derived helpers (pure functions, no stored copies)
  - [ ] `vpOf(state, player)`: ships on the board
  - [ ] `coloniesOf`, `researchOf`, `planetsWithShips`
  - [x] `hasMonopoly(state, player, planet)`
  - [x] `productionOf(state, player)`: Earth + colonies, doubled for monopolies
- [ ] `getPlayerView(state, playerId)`: hide other hands (counts only), hide the deck order,
      hide which espionage cards others hold

---

## 3. Setup phase
- [ ] Seating
  - [x] Random turn order: a random human is Player 1, everyone else shuffled (`randomSeats`)
  - [ ] Host picks Player 1 instead (optional)
  - [x] Fill empty seats up to 4 with bots; Player 1 is always human (§14.1)
  - [x] Bots get random names (Jensen, Zuck, Elon, Dario, Sam Altman, Tim Cook)
  - [x] Assign colours by seat
  - [ ] Board corners (P1 upper right, P2 upper left, P3 lower left, P4 lower right)
- [x] Choosing Earth locations, in reverse order: P4, P3, P2, P1 (§3.2)
  - [x] Move: `chooseEarth(slot)`, only in setup, on your pick, and the spot is free
  - [x] Bots pick at random
  - [x] Place a ship on the Earth slot, give the starting hand (5 resources from the bank)
  - [x] HUD: player bar is a "Pick a starting colony" message until you've picked;
        Earth slots glow, click one → Colonize; your hand is dealt from the Bank
- [x] Each player gets 1 unactivated Secret Nuclear Facilities card from the deck
- [ ] Placing the planets (§3.3)
  - [ ] Option A: new-player layout (fixed positions)
  - [ ] Option B: draft, where players take turns choosing a planet and its peg
    - [ ] Move: `placePlanet(planet, peg)`
    - [ ] Bot draft behaviour (random?)
  - [ ] Host chooses A or B when starting the game
- [ ] Shuffle the Espionage deck
- [ ] Switch to the `playing` phase, Player 1's turn, round 1

---

## 4. Turn and round loop (§13)
- [ ] Only the current player may act (everything else is rejected)
- [ ] Action phase: any number of actions in any order (group 6)
- [ ] `endTurn` move
  - [ ] Resource gathering: pay out Earth + colony production from the bank (§13.2)
    - [x] Include colonies and monopolies gained this turn
    - [x] Monopoly doubles that planet's colonies (§6.5)
  - [ ] Advance to the next seat counter-clockwise
- [ ] End of round, after seat 4
  - [ ] Rotate every planet 1 peg forward, counter-clockwise (§13.3)
  - [ ] `round += 1`
  - [ ] Espionage cards held for a full round become usable (§8)
- [ ] Bots take their turn automatically when it's their seat (group 10)
- [ ] Optional: "Ready Player One" apology joke (§13.5), e.g. a button or log message

---

## 5. Distance and fuel cost (§6.2)
- [x] Peg → board position (angle and radius), shared with board.js (`pegPoint`)
- [x] Distance between two planets in Ruler units (`rulerDistance`, provisional mapping)
- [x] Fuel cost for building on a target planet
  - [x] Try every planet where the player has a ship; use the cheapest
  - [x] ×1 between two Inner planets, ×2 if either end is Outer
  - [x] 0 if the player already has a colony on the target planet
  - [x] Does the Earth ship count as "a ship on Earth"? (yes, §6.1)
- [ ] Unit tests with the rulebook examples: Mars → Venus = 3 fuel, Mars → Jupiter = 10 fuel

---

## 6. Actions (each is a move: validate, then update state; throws if illegal)
- [x] Build colony (§6.3)
  - [x] Slot is free; player has ships left; can pay base cost + fuel cost
  - [x] Pay the bank, place the ship
  - [x] Check for a new monopoly (automatic: `productionOf` derives it)
  - [x] Check bonus tokens (Farthest Out)
  - [x] Check for a win
- [x] Buy research (§7)
  - [x] Unowned, affordable, any tier in any order
  - [x] Pay, place the ship
  - [x] Check bonus tokens (Prestigious Universities)
  - [x] Check for a win
- [x] Buy espionage card (§8)
  - [x] Pay, draw the top card, record the round it was acquired
- [ ] Activate espionage card (§8)
  - [x] Only your turn; held at least 1 full round (unless Executive Privilege)
  - [ ] Pay the activation cost, apply the effect (group 7), move it to your discard pile
  - [x] Activated count = discard pile; check bonus tokens (Central Intelligence)
- [ ] Launch nuke (§9)
  - [x] Have a nuke; no cost; usable as soon as you have it
  - [x] Target any other player's colony or research, never an Earth base
  - [x] Nuke goes back to the bank; the slot becomes free again; the ship returns to its owner
  - [x] Defender's International Friendship Station can block it (both nukes to the Bank; optional)
  - [x] Undo monopolies; re-check bonus tokens (the target may lose Farthest Out / Universities)
- [x] Trade with the bank: groups of 3 of one resource → 1 of any other each (§11)
- [x] Trade with players (§12)
  - [x] Only the current player can start a trade
  - [x] Offer: any mix of resources, espionage cards, nukes, colonies, research,
        on either side. Not Earth bases or bonus tokens
  - [x] Asking for a player's colony/research sends the offer to just them
  - [x] Espionage cards asked for: the accepter picks which (secret); traded cards usable next round
  - [x] Players it was sent to accept / reject; the offerer picks one who accepted, or cancels; expires after 30 s (server timer, survives restarts)
  - [x] Both sides must still own what they offered when it's accepted
  - [x] Transfer items; colony/research ships swap colours on the board; ships checked
  - [x] Re-check monopolies, bonus tokens and win after the trade
  - [x] Trading with bots: not allowed

---

## 7. Espionage card effects (human versions; needs group 0)
- [x] Secret Nuclear Facilities: +1 nuke to your stockpile
- [x] Hack the Planet (2 Iron): use the powers of every Research owned by any player for the rest of your turn
- [x] Double Agents
- [x] Reverse Engineering (uses opponents' discard piles)
- [x] Stowaway Drones
- [x] Insider Trading
- [x] "Misplaced" Shipments
- [x] Silver Shield Initiative blocks stealing effects against its owner

---

## 8. Research powers (needs group 0)
- [ ] Tier 1
  - [x] X-Large Hadron Collider: research costs 1 Water less (min 0)
  - [x] Silver Shield Initiative: your resources and espionage cards can't be stolen
  - [x] International Friendship Station: use a stockpiled nuke to defend
- [ ] Tier 2
  - [x] Y.E.T.I. Institute: buy espionage cards with any 3 resource cards
  - [x] Lunar Outpost: colonies cost 1 Fuel less (min 0)
  - [x] Superspy Academy: choose from the top 2, the other goes to the bottom
- [ ] Tier 3
  - [x] Executive Privilege: activate espionage cards the turn you get them
  - [x] Ganymede Station: espionage activation costs 1 Iron less (min 0)
  - [x] Optimized Shipping Lanes: Bank trades at 2:1
- [x] Research ownership changes (nuked, traded) switch powers on/off correctly (derived from slots)

---

## 9. Bonus tokens and winning (§10, §4)
- [x] One `settleBonuses(state)` function, run after every move (and nuke timeouts)
  - [x] Farthest Out: first colony past the asteroid belt; moves to whoever has a colony on
        the planet farthest from the sun
  - [x] Prestigious Universities: first to 2 research; moves to whoever has the most
  - [x] Central Intelligence: first to 3 activated espionage; moves to whoever has the most
  - [x] Ties: the current holder keeps it
  - [x] Moving a token: the old holder's ship comes back, the new holder places theirs
  - [x] Token can be lost entirely: yes, back to the board if nobody qualifies
- [ ] Win check: 10th ship placed → game `finished`, `winner` set, no more moves accepted
  - [ ] Wins can happen mid-turn (in the middle of an action) and on a bot's turn
  - [ ] Running out of ships blocks building (can't place an 11th)

---

## 10. Bots (§14)
- [x] Bot turn runner on the server (with a short delay so humans can follow along)
- [x] Roll the die and do the action (§14.2)
  - [x] 1: Espionage
  - [x] 2: Research (first free, top to bottom; else Colony)
  - [x] 3: Colony (rule 3)
  - [x] 4: Espionage + Research
  - [x] 5: Espionage + Colony
  - [x] 6: Espionage + roll again
- [x] Rule 3 colony choice: inner planets first, primary resource then secondaries;
      then outer planets Jupiter → Pluto; fall back to Research, then Espionage
- [x] +1 resource of the colony's type whenever a bot builds a colony
- [x] Bots never pay; they still collect resources each turn (so they can be stolen from)
- [x] Bot espionage effects (§14.4)
  - [x] "Misplaced" Shipments
  - [x] Secret Nuclear Facilities (max 1 nuke, else fire at the leader)
  - [x] Insider Trading
  - [x] Reverse Engineering
  - [x] Hack the Planet
  - [x] Stowaway Drones
  - [x] Double Agents
- [x] Bot research effects (§14.3): Silver Shield, Friendship Station, Executive Privilege
- [x] "Leading opponent" helper (most VP, random tie-break)
- [ ] Later, only if we build a 1-player mode: bots never spend, so with 1 human + 3 bots
      the Bank runs dry around round 7. Kept as written for now (fine with 2-3 humans).
      Idea if needed: a bot hand cap (e.g. return cards over 7 to the Bank at end of turn).

---

## 11. Server integration
- [ ] Replace the Race to 21 rules with the real game in `applyMove`
- [ ] Define the move list (one `type` per action) and document it
- [ ] Start-game options from the host: bots on/off, planet setup A/B, who is Player 1
- [x] Run bot turns after each human move / on a timer, then broadcast
- [ ] Log entries written by the rules module (so the log matches what happened)
- [ ] Saving and loading still works with the bigger state (check after a restart)
- [ ] Away players: decide what happens when it's their turn (wait, skip, bot takes over?)
- [ ] Leftover Stage 1 tasks from instructions.md (T2–T10, D1–D6)

---

## 12. Client wiring
- [ ] Turn the demo data into real data
  - [ ] `renderBoardState(...)` from server state (planets, ships)
  - [ ] `renderHud(...)` from server state (hand, players, bank, log)
  - [ ] Remove `DEMO_STATE` and `DEMO_HUD`
- [ ] Setup screens
  - [ ] Choose Earth location (click an Earth slot)
  - [ ] Planet draft (click a peg on the orbit)
- [ ] Action UI
  - [x] Buy colony: click a free slot, show the cost (with fuel) before confirming
  - [x] Buy research: click a free research slot, show the cost
  - [x] Buy espionage
  - [x] Your espionage hand: list the cards, show which are usable, Activate button
  - [x] Launch nuke: pick a target on the board
  - [x] Bank trade dialog (3 → 1, 2 → 1 with Optimized Shipping)
  - [x] Player trade dialog: build an offer, send, accept / reject / cancel; offer box for recipients, corner panel for everyone else
  - [ ] End turn
- [ ] Disable or hide buttons when it's not your turn or you can't afford something
      (convenience only; the server still decides)
- [ ] Show whose turn it is, the round number, and a "your turn" alert
- [x] Highlight monopolies (tinted row + tag) and bonus-token holders (their ship on the token)
- [ ] Game over screen (winner, final scores, play again)
- [ ] Error messages from rejected moves shown nicely
- [ ] Remove the Race to 21 test game at the bottom

---

## 13. Testing
- [ ] Unit tests for every rule above (pure functions, no server)
  - [ ] Setup: Earth choice order, starting hands
  - [x] Production, including monopolies
  - [ ] Fuel cost examples
  - [ ] Each action: legal case + each illegal case
  - [x] Espionage timing (1-round wait, Executive Privilege)
  - [ ] Nukes: Earth protected, ship returned, bonuses re-checked
  - [x] Bonus token movement and ties
  - [ ] Win at 10, including mid-trade and bot wins
  - [x] Bot decisions with a fixed random seed
- [x] A full simulated game (1 passive human + 3 bots) runs to a winner without errors, invariants checked
- [ ] Manual playtest with friends over the tunnel

## 14. Users and ratings (Elo)
- [x] Users: your name is your user (case and extra spaces ignored), saved
  on the server in `data/users.json` with rating (start 1000). Works from any
  browser, incognito too. No password (friends only). One name never gets two
  seats in a room; typing your name gets your seat back. Rating shown next to
  each name.
- [x] Pure `rateGame(players)` + `placesFrom(scores)` in `src/elo.js`
  (pairwise Elo, K = 32, K = 48 for the first 10 games, change divided by
  N − 1) + unit tests in `test/elo.test.js`
- [x] Rate each finished game once (`room.rating`, saved with the room, is
  the result and the "already rated" flag; cleared by a new deal). Bots count
  as a fixed 1000 and never change. Users also get games/wins counts. Game
  over screen shows old → new (±change).
- [x] Career stats on the user (`career`: VP, colonies, research, bonus
  tokens, resources acquired/used, espionage cards by type, nukes), added up
  from `gameSummary` with `addCareer` when a game is rated. Not part of the
  rating. Shown on hover over a rating badge.
- [ ] When moving to Render: users.json needs a database or a persistent disk

// The "heads-up display" around the board:
//   - player bar (below the board): your resource cards, espionage cards and
//     nukes, the action buttons, and End turn
//   - sidebar (right): every player's score and card counts, the Bank, the log
//
// DESIGN SKETCH ONLY: everything is drawn from DEMO_HUD and the buttons do
// nothing yet. Later, renderHud() will be called with the state the server
// sends (and only YOUR hand will be visible to you: other players are counts).

import { RESOURCES, PLAYER_COLORS } from '/shared/board-data.js';
import { resourceIcon, shipIcon } from './board.js';

const RESOURCE_ORDER = ['iron', 'oxygen', 'water', 'fuel'];

const DEMO_HUD = {
  you: 0,
  currentTurn: 0,
  hand: { iron: 2, oxygen: 3, water: 1, fuel: 4 },
  espionage: 2,
  nukes: 1,
  players: [
    { name: 'Vaibhav', vp: 4, cards: 10, espionage: 2, nukes: 1 },
    { name: 'Player 2', vp: 3, cards: 6, espionage: 1, nukes: 0 },
    { name: 'Player 3', vp: 5, cards: 8, espionage: 3, nukes: 2 },
    { name: 'Bot', vp: 2, cards: 4, espionage: 0, nukes: 1, bot: true },
  ],
  bank: { iron: 25, oxygen: 25, water: 25, fuel: 25, espionage: 44, nukes: 12 }, // full box counts (RULES.md §Components)
  log: [
    { round: 3 },
    { player: 2, text: 'built a colony on Mars (Water)' },
    { player: 3, text: 'traded 3 Iron for 1 Fuel with the Bank' },
    { player: 1, text: 'bought Lunar Outpost' },
    { player: 1, text: 'bought an espionage card' },
    { player: 0, text: 'collected 2 Fuel, 1 Iron, 1 Oxygen, 1 Water' },
    { round: 4 },
    { player: 0, text: 'launched a nuke at Player 3\'s Saturn colony' },
  ],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function html(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// Radiation trefoil: three 60-degree blades around a dot.
function nukeIcon() {
  const blade = (deg) => {
    const p = (r, a) => {
      const rad = ((deg + a) * Math.PI) / 180;
      return `${(r * Math.cos(rad)).toFixed(2)},${(r * Math.sin(rad)).toFixed(2)}`;
    };
    return svg('path', { d: `M${p(3.2, -30)} L${p(9, -30)} A9,9 0 0 1 ${p(9, 30)} L${p(3.2, 30)} A3.2,3.2 0 0 0 ${p(3.2, -30)} Z` });
  };
  return svg('svg', { viewBox: '-10 -10 20 20', class: 'card-icon' },
    svg('g', { fill: '#f2c12e' }, blade(-90), blade(30), blade(150), svg('circle', { r: 2 })));
}

// A card. `kind` is a resource id, or a card back: 'resource-back', 'espionage', 'nuke'.
function card(kind, count, { mini = false, title } = {}) {
  const classes = ['card'];
  if (mini) classes.push('mini');
  let face = '';
  if (RESOURCES[kind]) {
    classes.push('res');
    face = resourceIcon(kind);
    face.classList.add('card-icon');
    title ??= RESOURCES[kind].label;
  } else {
    classes.push(`back-${kind}`);
    if (kind === 'nuke') face = nukeIcon();
  }
  const style = RESOURCES[kind] ? `--res: ${RESOURCES[kind].color}` : '';
  return html('div', { class: classes.join(' '), style, title: `${title ?? kind}: ${count}` },
    face, html('span', { class: 'count' }, String(count)));
}

function box(title, ...children) {
  return html('div', { class: 'hud-box' }, html('div', { class: 'hud-title' }, title), ...children);
}

const playerName = (state, i) =>
  html('span', { class: 'player-name', style: `--player: ${PLAYER_COLORS[i]}` }, state.players[i].name);

// ---------------------------------------------------------------------------
// Player bar
// ---------------------------------------------------------------------------

function drawPlayerBar(state) {
  const section = (label, ...children) =>
    html('div', { class: 'bar-section' }, html('div', { class: 'bar-label' }, label), ...children);

  const myTurn = state.currentTurn === state.you;
  document.getElementById('player-bar').replaceChildren(
    section('Your resources',
      html('div', { class: 'cards' }, ...RESOURCE_ORDER.map((r) => card(r, state.hand[r] ?? 0)))),
    section('Espionage & nukes',
      html('div', { class: 'cards' },
        card('espionage', state.espionage, { title: 'Espionage cards' }),
        card('nuke', state.nukes, { title: 'Tactical nukes' }))),
    section(myTurn ? 'Actions: your turn' : 'Actions',
      html('div', { class: 'action-buttons' },
        html('button', { type: 'button' }, 'Buy colony'),
        html('button', { type: 'button' }, 'Buy research'),
        html('button', { type: 'button' }, 'Buy espionage'),
        html('button', { type: 'button' }, 'Trade'))),
    html('button', { type: 'button', id: 'end-turn', class: 'end-turn' }, 'End turn'),
  );
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

function drawSidebar(state) {
  const players = box('Players',
    ...state.players.map((p, i) => {
      const row = html('div', { class: 'player-row' },
        html('span', { class: 'player-ship' }, shipIcon(PLAYER_COLORS[i])),
        html('div', { class: 'player-info' },
          html('div', {}, playerName(state, i), i === state.you ? ' (you)' : '', p.bot ? ' 🤖' : ''),
          html('div', { class: 'vp' }, `${p.vp} VP`)),
        html('div', { class: 'cards' },
          card('resource-back', p.cards, { mini: true, title: 'Resource cards' }),
          card('espionage', p.espionage, { mini: true, title: 'Espionage cards' }),
          card('nuke', p.nukes, { mini: true, title: 'Tactical nukes' })));
      row.classList.toggle('current', i === state.currentTurn);
      return row;
    }));

  // Resources on the left, espionage + nukes on the right (CSS pushes them apart).
  const bank = box('Bank',
    html('div', { class: 'bank-cards' },
      html('div', { class: 'cards' }, ...RESOURCE_ORDER.map((r) => card(r, state.bank[r], { mini: true }))),
      html('div', { class: 'cards' },
        card('espionage', state.bank.espionage, { mini: true, title: 'Espionage cards' }),
        card('nuke', state.bank.nukes, { mini: true, title: 'Tactical nukes' }))));

  const log = box('Log',
    html('ol', { class: 'log' }, ...state.log.map((entry) =>
      entry.round
        ? html('li', { class: 'log-round' }, `Round ${entry.round}`)
        : html('li', {}, playerName(state, entry.player), ` ${entry.text}`))));
  log.classList.add('log-box');

  document.getElementById('sidebar').replaceChildren(players, bank, log);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function renderHud(state) {
  drawPlayerBar(state);
  drawSidebar(state);
}

renderHud(DEMO_HUD);
